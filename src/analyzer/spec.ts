import { Node, Project, type CallExpression } from 'ts-morph';
import { readAssertion } from './assertion.js';
import { isPlaywrightImport, staticMember, unwrap } from './syntax.js';
import type { Analysis, EventIR } from '../ir/index.js';

type Scope = { suite: string[] } | { events: EventIR[] };

function testMethod(expression: Node, scope: Scope) {
  if ('suite' in scope && isPlaywrightImport(expression, 'test')) return 'test';
  const member = staticMember(expression);
  if (member && isPlaywrightImport(member.target, 'test')) {
    const method = member.name;
    if ('suite' in scope && method === 'describe') return 'describe';
    if ('events' in scope && method === 'step') return 'step';
  }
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

type TestMethod = NonNullable<ReturnType<typeof testMethod>>;

function readDefinition(call: CallExpression, method: TestMethod) {
  const args = call.getArguments().map(unwrap);
  const callback = method === 'step' ? args[1] : args.at(-1);
  if (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback)) {
    return { error: `Skipping ${method}: expected an inline callback.` };
  }
  const body = callback.getBody();
  if (method === 'describe' && args.length === 1) return { body };
  const name = args[0];
  if (!Node.isStringLiteral(name) && !Node.isNoSubstitutionTemplateLiteral(name)) {
    return { error: `Skipping ${method}: expected a literal title.` };
  }
  return { body, title: name.getLiteralValue() };
}

export function analyzeFile(filePath: string, text: string): Analysis {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { noLib: true, noResolve: true },
  });
  const file = project.createSourceFile(filePath, text);
  const result: Analysis = { tests: [], diagnostics: [] };
  const location = (pos: number) => ({ filePath, ...file.getLineAndColumnAtPos(pos) });
  const [syntaxError] = project.getProgram().getSyntacticDiagnostics(file);
  if (syntaxError) {
    result.diagnostics.push({
      severity: 'error',
      code: 'A007',
      source: location(syntaxError.getStart()),
      message: 'Invalid TypeScript test syntax.',
    });
    return result;
  }
  function visit(node: Node, scope: Scope, conditional = false): void {
    if (Node.isFunctionLikeDeclaration(node) || Node.isClassLikeDeclarationBase(node)) return;
    if (Node.isCallExpression(node)) {
      const method = testMethod(node.getExpression(), scope);
      if (method) {
        const source = location(node.getStart());
        const definition = readDefinition(node, method);
        if (definition.error !== undefined) {
          result.diagnostics.push({
            severity: 'warning',
            code: 'A001',
            source,
            message: definition.error,
          });
          return;
        }
        const { title, body } = definition;
        if (title === undefined) {
          visit(body, scope, conditional);
          return;
        }
        if ('suite' in scope && method === 'describe') {
          visit(body, { suite: [...scope.suite, title] }, conditional);
          return;
        }
        const origin = { source, callStack: [] };
        const events: EventIR[] = [];
        if ('suite' in scope) result.tests.push({ suite: scope.suite, title, events, ...origin });
        else scope.events.push({ kind: 'step', title, conditional, events, ...origin });
        visit(body, { events }, conditional);
        return;
      }
      if ('events' in scope) {
        const assertion = readAssertion(node);
        if (assertion) {
          // Arguments run before the matcher. Function bodies are skipped until toPass.
          node.forEachChild((child) => visit(child, scope, conditional));
          const { callback, ...check } = assertion;
          scope.events.push({
            kind: 'expect',
            conditional,
            ...check,
            source: location(node.getStart()),
            callStack: [],
          });
          if (callback) visit(callback.getBody(), scope, conditional);
          return;
        }
      }
    }
    node.forEachChild((child) =>
      visit(child, scope, conditional || isConditionalChild(node, child)),
    );
  }
  visit(file, { suite: [] });
  return result;
}
