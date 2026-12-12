import { Node, Project } from 'ts-morph';
import type { ConfigLayer } from '../types.js';

const fields = new Set(['testDir', 'testMatch', 'testIgnore', 'tsconfig']);

function unwrap(node: Node | undefined) {
  while (
    Node.isParenthesizedExpression(node) ||
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node)
  ) {
    node = node.getExpression();
  }
  return node;
}

function analysisOptions(input: Node) {
  const node = unwrap(input);
  if (!Node.isObjectLiteralExpression(node)) return undefined;
  const entries: [string, unknown][] = [];
  for (const field of node.getProperties()) {
    if (!Node.isPropertyAssignment(field)) return undefined;
    const key = field.getNameNode();
    entries.push([
      Node.isStringLiteral(key) ? key.getLiteralValue() : field.getName(),
      literal(field.getInitializerOrThrow()) ?? null,
    ]);
  }
  return Object.fromEntries(entries);
}

function literal(input: Node): unknown {
  const node = unwrap(input);
  if (Node.isNullLiteral(node)) return null;
  if (Node.isFalseLiteral(node) || Node.isTrueLiteral(node)) return node.getLiteralValue();
  if (
    Node.isStringLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node) ||
    Node.isNumericLiteral(node)
  ) {
    return node.getLiteralValue();
  }
  if (Node.isArrayLiteralExpression(node)) {
    const values = node.getElements().map(literal);
    if (!values.includes(undefined)) return values;
  }
  return undefined;
}

export function parseConfig(
  filePath: string,
  text: string,
  kind: 'playwright' | 'spec2docs',
): ConfigLayer {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { noLib: true, noResolve: true },
  });
  const file = project.createSourceFile(filePath, text);
  const layer: ConfigLayer = { kind, values: {}, sources: {}, diagnostics: [] };

  function report(message: string, position: number) {
    const source = { filePath, ...file.getLineAndColumnAtPos(position) };
    layer.diagnostics.push({
      code: kind === 'playwright' ? 'A006' : 'C001',
      severity: kind === 'playwright' ? 'warning' : 'error',
      message,
      source,
    });
  }

  const [syntaxError] = project.getProgram().getSyntacticDiagnostics(file);
  if (syntaxError) {
    report('Invalid TypeScript configuration syntax.', syntaxError.getStart());
    return layer;
  }

  const expression = unwrap(file.getExportAssignments()[0]?.getExpression());
  const options =
    Node.isCallExpression(expression) &&
    expression.getExpression().getText() === 'defineConfig' &&
    expression.getArguments().length === 1
      ? unwrap(expression.getArguments()[0])
      : expression;
  if (!Node.isObjectLiteralExpression(options)) {
    report('Cannot statically read the exported configuration.', expression?.getStart() ?? 0);
    return layer;
  }

  for (const property of options.getProperties()) {
    const position = property.getStart();
    if (Node.isSpreadAssignment(property) || Node.isComputedPropertyName(property.getNameNode())) {
      report('A spread or computed key may override earlier configuration fields.', position);
      layer.values = {};
      layer.sources = {};
      continue;
    }
    const key = property.getNameNode();
    const name = Node.isStringLiteral(key) ? key.getLiteralValue() : property.getName();
    if (kind === 'spec2docs' && name === 'analysis' && Node.isPropertyAssignment(property)) {
      layer.values[name] = analysisOptions(property.getInitializerOrThrow()) ?? null;
      layer.sources[name] = { filePath, ...file.getLineAndColumnAtPos(position) };
      continue;
    }
    if (!fields.has(name)) {
      if (kind === 'spec2docs') report(`Unknown configuration field: ${name}.`, position);
      continue;
    }
    const value = Node.isPropertyAssignment(property)
      ? literal(property.getInitializerOrThrow())
      : undefined;
    if (value === undefined) {
      delete layer.values[name];
      delete layer.sources[name];
      report(`Cannot statically read ${name}.`, position);
      continue;
    }
    layer.values[name] = value;
    layer.sources[name] = { filePath, ...file.getLineAndColumnAtPos(position) };
  }
  return layer;
}
