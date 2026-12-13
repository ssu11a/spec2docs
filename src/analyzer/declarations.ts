import type { Metadata } from '../ir/index.js';
import type { AnnotationOptions } from '../types.js';
import { readMetadata } from './metadata.js';
import {
  Node,
  SyntaxKind,
  VariableDeclarationKind,
  type FunctionDeclaration,
  type ArrowFunction,
  type FunctionExpression,
  type SourceFile,
  type CallExpression,
} from 'ts-morph';
import { bindForEach, bindIterations, evaluateText, type Bindings } from './evaluator.js';
import { isPlaywrightImport, staticMember, unwrap } from './syntax.js';

type Callback = ArrowFunction | FunctionExpression;
type Invocation = { callback: Callback; bindings: Bindings };
const hookNames = ['beforeAll', 'beforeEach', 'afterEach', 'afterAll'] as const;
type HookName = (typeof hookNames)[number];
type Hooks = Record<HookName, Invocation[]> & { modifiers: string[]; metadata: Metadata };
type Selection = { projects: string[]; testDir: string };
export type DeclarationFilter = {
  exclude: (metadata: Metadata) => boolean;
  select: (candidate: Metadata & { suite: string[]; title: string }) => Selection | undefined;
};
type TestCallback = Callback | FunctionDeclaration;
function testCallback(node: Node | undefined): TestCallback | undefined {
  if (Node.isArrowFunction(node) || Node.isFunctionExpression(node)) return node;
  if (!Node.isIdentifier(node)) return;
  const symbol = node.getSymbol();
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getValueDeclaration();
  if (
    !declaration ||
    declaration.getSourceFile().isInNodeModules() ||
    declaration.getSourceFile().isDeclarationFile()
  )
    return;
  if (Node.isFunctionDeclaration(declaration)) return declaration.getImplementation();
  if (
    Node.isVariableDeclaration(declaration) &&
    declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
  ) {
    const value = declaration.getInitializer();
    const fn = value && unwrap(value);
    if (Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) return fn;
  }
}
export type Declaration = {
  callback: TestCallback | undefined;
  bindings: Bindings;
  selection?: Selection;
  node: Node;
  test: Node;
  title: string;
  suite: string[];
  scopes: Hooks[];
  metadata: Metadata;
  modifiers: string[];
};
function hooks(modifiers: string[] = [], metadata: Metadata = {}): Hooks {
  return { metadata, beforeAll: [], beforeEach: [], afterEach: [], afterAll: [], modifiers };
}
const modifiers = new Set(['skip', 'fixme', 'fail', 'slow', 'only']);

function method(call: CallExpression) {
  let target = unwrap(call.getExpression());
  const parts: string[] = [];
  while (!isPlaywrightImport(target, 'test')) {
    const member = staticMember(target);
    if (!member) return;
    parts.unshift(member.name);
    target = member.target;
  }
  const name = parts.at(-1);
  const modifier = name && modifiers.has(name) ? parts.pop() : undefined;
  if (!parts.length) return { test: target, name: 'test', modifier };
  if (
    parts[0] === 'describe' &&
    (parts.length === 1 ||
      (parts.length === 2 && (parts[1] === 'parallel' || parts[1] === 'serial')))
  )
    return { test: target, name: 'describe', modifier };
  if (parts.length === 1 && hookNames.includes(parts[0] as HookName))
    return { test: target, name: parts[0] as HookName, modifier };
}

function directModifiers(body: Node) {
  const found: string[] = [];
  const nodes = Node.isBlock(body) || Node.isSourceFile(body) ? body.getStatements() : [body];
  for (const item of nodes) {
    const expr = Node.isExpressionStatement(item) ? item.getExpression() : item;
    if (!Node.isCallExpression(expr) || expr.getArguments().length) continue;
    const modifier = method(expr)?.modifier;
    if (modifier) found.push(modifier);
  }
  return found;
}

export function collectDeclarations(
  file: SourceFile,
  maxCases = 1000,
  options?: AnnotationOptions,
  filter?: DeclarationFilter,
) {
  const counts = new Map<Node, number>();
  let exceeded = false;
  const tests: (Declaration | { node: Node; message: string; code?: string })[] = [];
  function warn(node: Node, message: string) {
    tests.push({ node, message });
  }
  function expand(
    node: Node,
    body: Node,
    rows: Bindings[] | undefined,
    suite: string[],
    scopes: Hooks[],
  ) {
    if (!rows) {
      if (node.getDescendantsOfKind(SyntaxKind.CallExpression).some(method))
        tests.push({ node, code: 'A004', message: 'Cannot determine test parameters statically.' });
      return;
    }
    for (const row of rows) {
      if (exceeded) break;
      const signal = scan(body, suite, scopes, row);
      if (signal === 'break') break;
      if (signal === 'return' && Node.isForOfStatement(node)) return signal;
    }
  }
  function scan(
    node: Node,
    suite: string[],
    scopes: Hooks[],
    bindings: Bindings,
  ): void | 'break' | 'continue' | 'return' {
    if (Node.isBlock(node)) {
      for (const statement of node.getStatements()) {
        const signal = scan(statement, suite, scopes, bindings);
        if (signal) return signal;
      }
      return;
    }
    if (Node.isBreakStatement(node)) return 'break';
    if (Node.isContinueStatement(node)) return 'continue';
    if (Node.isReturnStatement(node)) {
      const value = node.getExpression();
      if (value) scan(value, suite, scopes, bindings);
      return 'return';
    }
    if (Node.isFunctionLikeDeclaration(node) || Node.isClassLikeDeclarationBase(node)) return;
    if (Node.isForOfStatement(node)) {
      return expand(node, node.getStatement(), bindIterations(node, bindings), suite, scopes);
    }
    if (
      Node.isForInStatement(node) ||
      Node.isForStatement(node) ||
      Node.isWhileStatement(node) ||
      Node.isDoStatement(node)
    ) {
      expand(node, node.getStatement(), undefined, suite, scopes);
      return;
    }
    if (Node.isCallExpression(node)) {
      if (staticMember(node.getExpression())?.name === 'forEach') {
        const first = node.getArguments()[0];
        const callback = first && unwrap(first);
        if (Node.isArrowFunction(callback) || Node.isFunctionExpression(callback)) {
          expand(node, callback.getBody(), bindForEach(node, bindings), suite, scopes);
        }
        return;
      }
      const api = method(node);
      if (!api) return;
      const { name, modifier, test } = api;
      const scope = scopes[scopes.length - 1]!;
      const args = node.getArguments().map(unwrap);
      if (modifier && !args.length) {
        return;
      }
      const details = readMetadata(args.length === 3 ? args[1] : undefined, bindings, options);
      const metadata = inherit(scope.metadata, details);
      if ((name === 'test' || name === 'describe') && filter?.exclude(metadata)) return;
      const last = args.at(-1);
      if (modifier && args.length < 2) return;
      const inline = Node.isArrowFunction(last) || Node.isFunctionExpression(last);
      if (name !== 'test') {
        if (!inline) {
          warn(node, `Skipping ${name}: expected an inline callback.`);
          return;
        }
        if (name !== 'describe') {
          scope[name as HookName].push({ callback: last, bindings });
          return;
        }
      }
      // Conditional modifiers take a predicate and a reason, not a test body.
      if (
        modifier &&
        modifier !== 'only' &&
        !inline &&
        args.length === 2 &&
        !Node.isStringLiteral(args[0]) &&
        !Node.isTemplateExpression(args[0]) &&
        !Node.isNoSubstitutionTemplateLiteral(args[0])
      )
        return;
      const callback = testCallback(last);
      const first = args[0];
      const title = first && evaluateText(first, bindings);
      if (title === undefined && !(name === 'describe' && args.length === 1)) {
        warn(node, `Skipping ${name}: cannot determine title.`);
        return;
      }
      const own = modifier ? [modifier] : [];
      if (name === 'describe') {
        if (!callback) return;
        scan(
          callback.getBody()!,
          title === undefined ? suite : [...suite, title],
          [...scopes, hooks([...own, ...directModifiers(callback.getBody()!)], metadata)],
          bindings,
        );
      } else if (title !== undefined) {
        const selection = filter?.select({ ...metadata, suite, title });
        if (filter && !selection) return;
        const count = (counts.get(node) ?? 0) + 1;
        counts.set(node, count);
        if (count > maxCases) {
          exceeded = true;
          tests.push({
            node,
            code: 'A005',
            message: `More than ${maxCases} parameter sets for one declaration.`,
          });
          return;
        }
        tests.push({
          node,
          ...(selection && { selection }),
          test,
          callback,
          bindings,
          title,
          suite,
          scopes,
          metadata,
          modifiers: [...own, ...(callback ? directModifiers(callback.getBody()!) : [])],
        });
      }
      return;
    }
    node.forEachChild((child) => {
      scan(child, suite, scopes, bindings);
    });
  }
  scan(file, [], [hooks(directModifiers(file))], new Map());
  return tests;
}

function inherit(parent: Metadata, child: Metadata): Metadata {
  const result = { ...child };
  if (parent.priority !== undefined) result.priority = child.priority ?? parent.priority;
  if (parent.tags) result.tags = [...new Set([...parent.tags, ...(child.tags ?? [])])];
  if (parent.annotations)
    result.annotations = [...parent.annotations, ...(child.annotations ?? [])];
  if (parent.testData) result.testData = { ...parent.testData, ...child.testData };
  if (parent.customFields) result.customFields = { ...parent.customFields, ...child.customFields };
  return result;
}
