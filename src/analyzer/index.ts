import { Node, Project, type ObjectLiteralExpression } from 'ts-morph';
import type { ConfigLayer } from '../types.js';

const shared = ['testDir', 'testMatch', 'testIgnore', 'tsconfig'];
const projectFields = new Set(['testDir', 'testMatch', 'testIgnore', 'name', 'grep', 'grepInvert']);
const fields = {
  playwright: new Set([...shared, 'projects', 'grep', 'grepInvert']),
  spec2docs: new Set([
    ...shared,
    'validation',
    'exporters',
    'hierarchy',
    'analysis',
    'annotations',
    'excludeTags',
    'excludeProjects',
  ]),
};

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

function objectOptions(input: Node): Record<string, unknown> | undefined {
  const node = unwrap(input);
  if (!Node.isObjectLiteralExpression(node)) return undefined;
  const entries: [string, unknown][] = [];
  for (const field of node.getProperties()) {
    if (!Node.isPropertyAssignment(field)) return undefined;
    const key = field.getNameNode();
    entries.push([
      Node.isStringLiteral(key) ? key.getLiteralValue() : field.getName(),
      Node.isObjectLiteralExpression(unwrap(field.getInitializerOrThrow()))
        ? (objectOptions(field.getInitializerOrThrow()) ?? null)
        : (literal(field.getInitializerOrThrow()) ?? null),
    ]);
  }
  return Object.fromEntries(entries);
}

function literal(input: Node): unknown {
  const node = unwrap(input);
  if (Node.isRegularExpressionLiteral(node)) {
    const text = node.getText();
    const slash = text.lastIndexOf('/');
    try {
      return new RegExp(text.slice(1, slash), text.slice(slash + 1));
    } catch {
      return undefined;
    }
  }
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

  function readFields(object: ObjectLiteralExpression, index?: number): Record<string, unknown> {
    let values: Record<string, unknown> = {};
    const allowed = index === undefined ? fields[kind] : projectFields;
    for (const property of object.getProperties()) {
      const position = property.getStart();
      if (
        Node.isSpreadAssignment(property) ||
        Node.isComputedPropertyName(property.getNameNode())
      ) {
        report('A spread or computed key may override earlier configuration fields.', position);
        values = {};
        if (index === undefined) layer.sources = {};
        continue;
      }
      const key = property.getNameNode();
      const name = Node.isStringLiteral(key) ? key.getLiteralValue() : property.getName();
      if (!allowed.has(name)) {
        if (kind === 'spec2docs') report(`Unknown configuration field: ${name}.`, position);
        continue;
      }
      const input = Node.isPropertyAssignment(property)
        ? property.getInitializerOrThrow()
        : undefined;
      const before = layer.diagnostics.length;
      const value = input && readValue(name, input);
      if (value === undefined) {
        delete values[name];
        if (index === undefined) delete layer.sources[name];
        if (layer.diagnostics.length > before) continue;
        report(
          `Cannot statically read ${index === undefined ? '' : 'projects[' + index + '].'}${name}.`,
          position,
        );
        continue;
      }
      values[name] = value;
      if (index === undefined)
        layer.sources[name] = { filePath, ...file.getLineAndColumnAtPos(position) };
    }
    return values;
  }
  function readValue(name: string, input: Node): unknown {
    if (name === 'exporters') {
      const array = unwrap(input);
      if (!Node.isArrayLiteralExpression(array)) return;
      return array.getElements().map((entry) => objectOptions(entry) ?? null);
    }
    if (
      name === 'hierarchy' ||
      name === 'validation' ||
      name === 'annotations' ||
      name === 'analysis'
    )
      return objectOptions(input) ?? null;
    if (name !== 'projects') return literal(input);
    const array = unwrap(input);
    if (!Node.isArrayLiteralExpression(array)) return;
    const projects: Record<string, unknown>[] = [];
    for (const [index, entry] of array.getElements().entries()) {
      const project = unwrap(entry);
      if (Node.isObjectLiteralExpression(project)) projects.push(readFields(project, index));
      else report(`Cannot statically read projects[${index}].`, entry.getStart());
    }
    return projects.length || !array.getElements().length ? projects : undefined;
  }
  layer.values = readFields(options);
  return layer;
}
