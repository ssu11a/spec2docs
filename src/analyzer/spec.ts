import { lifecycle } from './lifecycle.js';
import { relative, sep } from 'node:path';
import type { LocationRef, AnalysisOptions, AnnotationOptions } from '../types.js';
import { bindIterations, bindParameters, evaluateText, type Bindings } from './evaluator.js';
import { CallResolver } from './resolver.js';
import { Node, Project, type CallExpression, type SourceFile } from 'ts-morph';
import { collectDeclarations, type DeclarationFilter } from './declarations.js';
import { readAssertion } from './assertion.js';
import { isPlaywrightImport, staticMember, unwrap } from './syntax.js';
import type { Analysis, EventIR, TestIR } from '../ir/index.js';

type Scope = { events: EventIR[] };

function hasEarlyExit(node: Node): boolean {
  if (Node.isBlock(node)) return node.getStatements().some(hasEarlyExit);
  if (Node.isIfStatement(node)) {
    const otherwise = node.getElseStatement();
    return hasEarlyExit(node.getThenStatement()) || (!!otherwise && hasEarlyExit(otherwise));
  }
  return (
    Node.isReturnStatement(node) ||
    Node.isThrowStatement(node) ||
    Node.isContinueStatement(node) ||
    Node.isBreakStatement(node)
  );
}

function isConditionalChild(parent: Node, child: Node): boolean {
  if (Node.isIfStatement(parent)) return child !== parent.getExpression();
  if (Node.isConditionalExpression(parent)) return child !== parent.getCondition();
  if (Node.isCaseBlock(parent)) return true;
  return (
    Node.isBinaryExpression(parent) &&
    child === parent.getRight() &&
    ['&&', '||', '??'].includes(parent.getOperatorToken().getText())
  );
}

export function analyzeFile(filePath: string, text: string): Analysis {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { noLib: true, noResolve: true },
  });
  const file = project.createSourceFile(filePath, text);
  return analyzeSource(file, filePath);
}

export function analyzeSource(
  file: SourceFile,
  filePath: string,
  cwd = '/',
  resolver = new CallResolver(),
  { maxDepth = 20, maxLoopIterations = 1000, maxParameterizedCases = 1000 }: AnalysisOptions = {},
  annotations?: AnnotationOptions,
  filter?: DeclarationFilter,
): Analysis {
  const project = file.getProject();
  const result: Analysis = { tests: [], diagnostics: [] };
  function location(owner: SourceFile, pos: number): LocationRef {
    return {
      filePath: owner === file ? filePath : relative(cwd, owner.getFilePath()).split(sep).join('/'),
      ...owner.getLineAndColumnAtPos(pos),
    };
  }
  const sourceOf = (node: Node) => location(node.getSourceFile(), node.getStart());
  const checked = new Map<SourceFile, boolean>();
  function valid(owner: SourceFile) {
    if (checked.has(owner)) return checked.get(owner);
    const [error] = project.getProgram().getSyntacticDiagnostics(owner);
    checked.set(owner, !error);
    if (error)
      result.diagnostics.push({
        severity: 'error',
        code: 'A007',
        source: location(owner, error.getStart()),
        message: 'Invalid TypeScript syntax.',
      });
    return !error;
  }
  if (!valid(file)) return result;
  let diagnostics = result.diagnostics;
  const active = new Set<Node>();
  type Frame = { bindings: Bindings; callStack: LocationRef[] };
  function followCall(
    node: CallExpression,
    scope: { events: EventIR[] },
    frame: Frame,
    conditional: boolean,
  ) {
    const { bindings, callStack } = frame;
    const callee = node.getExpression();
    const base = staticMember(callee)?.target ?? callee;
    if (
      isPlaywrightImport(callee, 'expect') ||
      isPlaywrightImport(base, 'expect') ||
      isPlaywrightImport(base, 'test')
    )
      return;
    const fn = resolver.resolve(node);
    if (!fn) {
      diagnostics.push({
        severity: 'warning',
        code: 'A001',
        source: sourceOf(node),
        callStack,
        message: 'Cannot resolve call implementation.',
      });
      return;
    }
    if (fn !== 'external' && valid(fn.getSourceFile())) {
      const body = fn.getBody();
      if (!body) return;
      if (active.has(fn)) {
        diagnostics.push({
          severity: 'warning',
          code: 'A002',
          source: sourceOf(node),
          callStack,
          message: 'Recursive helper call skipped.',
        });
        return;
      }
      if (callStack.length >= maxDepth) {
        diagnostics.push({
          severity: 'warning',
          code: 'A003',
          source: sourceOf(node),
          callStack,
          message: `Maximum helper depth ${maxDepth} exceeded.`,
        });
        return;
      }
      active.add(fn);
      try {
        visit(
          body,
          scope,
          {
            bindings: bindParameters(fn.getParameters(), node.getArguments(), bindings),
            callStack: [...callStack, sourceOf(node)],
          },
          conditional,
        );
      } finally {
        active.delete(fn);
      }
    }
  }
  function visit(
    node: Node,
    scope: Scope,
    frame: Frame,
    conditional = false,
  ): void | 'exit' | 'break' | 'continue' {
    if (Node.isBlock(node)) {
      for (const statement of node.getStatements()) {
        const signal = visit(statement, scope, frame, conditional);
        if (signal) return signal;
        if (Node.isIfStatement(statement) && hasEarlyExit(statement)) conditional = true;
      }
      return;
    }
    if (Node.isBreakStatement(node)) return 'break';
    if (Node.isContinueStatement(node)) return 'continue';
    if (Node.isReturnStatement(node) || Node.isThrowStatement(node)) {
      const value = node.getExpression();
      if (value) visit(value, scope, frame, conditional);
      return 'exit';
    }
    const { bindings, callStack } = frame;
    if (Node.isFunctionLikeDeclaration(node) || Node.isClassLikeDeclarationBase(node)) return;
    if (
      Node.isForOfStatement(node) ||
      Node.isForStatement(node) ||
      Node.isForInStatement(node) ||
      Node.isWhileStatement(node) ||
      Node.isDoStatement(node)
    ) {
      const iterations = Node.isForOfStatement(node) ? bindIterations(node, bindings) : undefined;
      if (iterations) {
        if (iterations.length > maxLoopIterations) {
          diagnostics.push({
            severity: 'error',
            code: 'A005',
            source: sourceOf(node),
            callStack,
            message: `Loop exceeds ${maxLoopIterations} iterations.`,
          });
          return;
        }
        for (const current of iterations) {
          const signal = visit(
            node.getStatement(),
            scope,
            { bindings: current, callStack },
            conditional,
          );
          if (signal === 'break') break;
          if (signal === 'exit') return signal;
        }
        return;
      }
      const events: EventIR[] = [];
      visit(node.getStatement(), { events }, frame, conditional);
      if (events.some((event) => event.kind === 'step' || event.message?.trim())) {
        diagnostics.push({
          severity: 'error',
          code: 'A004',
          source: sourceOf(node),
          callStack,
          message: 'Cannot determine iteration count for documented actions.',
        });
      }
      return;
    }
    if (Node.isCallExpression(node)) {
      const member = staticMember(node.getExpression());
      if (member?.name === 'step' && isPlaywrightImport(member.target, 'test')) {
        const [name, callback] = node.getArguments().map(unwrap);
        const title = name && evaluateText(name, bindings);
        if (
          title === undefined ||
          (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback))
        ) {
          warn(node, 'Skipping step: expected a static title and inline callback.', callStack);
          return;
        }
        const events: EventIR[] = [];
        scope.events.push({
          kind: 'step',
          title,
          conditional,
          events,
          source: sourceOf(node),
          callStack,
        });
        visit(callback.getBody(), { events }, frame, conditional);
        return;
      }
      // Visit arguments before the call. Only toPass explicitly enters its callback.
      node.forEachChild((child) => {
        visit(child, scope, frame, conditional);
      });
      const assertion = readAssertion(node, bindings);
      if (assertion) {
        const { callback, ...check } = assertion;
        scope.events.push({
          kind: 'expect',
          conditional,
          ...check,
          source: sourceOf(node),
          callStack,
        });
        if (callback) visit(callback.getBody(), scope, frame, conditional);
        return;
      }
      followCall(node, scope, frame, conditional);
      return;
    }
    node.forEachChild((child) => {
      visit(child, scope, frame, conditional || isConditionalChild(node, child));
    });
  }
  function warn(node: Node, message: string, callStack: LocationRef[] = []) {
    diagnostics.push({
      severity: 'warning',
      code: 'A001',
      source: sourceOf(node),
      callStack,
      message,
    });
  }
  for (const entry of collectDeclarations(file, maxParameterizedCases, annotations, filter)) {
    if ('message' in entry) {
      if (entry.code)
        diagnostics.push({
          severity: 'error',
          code: entry.code,
          message: entry.message,
          source: sourceOf(entry.node),
        });
      else warn(entry.node, entry.message);
      continue;
    }
    const { scopes, suite, title } = entry;
    const candidate: TestIR = {
      ...entry.metadata,
      suite,
      title,
      events: [],
      source: sourceOf(entry.node),
      callStack: [],
    };

    diagnostics = [];
    const phases = lifecycle(
      entry,
      (node) => !!valid(node.getSourceFile()),
      warn,
      (node, events, bindings) => {
        if (valid(node.getSourceFile())) visit(node, { events }, { bindings, callStack: [] });
      },
    );
    const modifiers = [...new Set([...scopes.flatMap((s) => s.modifiers), ...entry.modifiers])];
    result.tests.push({
      ...candidate,
      ...(diagnostics.length && { diagnostics }),
      ...entry.selection,
      ...phases,
      ...(modifiers.length && { modifiers }),
    });
    diagnostics = result.diagnostics;
  }
  return result;
}
