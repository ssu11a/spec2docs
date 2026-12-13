import {
  Node,
  SyntaxKind,
  type Block,
  VariableDeclarationKind,
  type ParameterDeclaration,
} from 'ts-morph';
import { unwrap, literal, staticMember, isPlaywrightImport } from './syntax.js';

type Scope = 'test' | 'worker';
type Definition = {
  name: string;
  previous: Definition | undefined;
  fn: Node;
  scope: Scope;
  auto: boolean;
};
function option(options: Node | undefined, key: string) {
  if (options) options = resolve(options);
  if (!Node.isObjectLiteralExpression(options)) return;
  const field = options.getProperty(key);
  if (Node.isPropertyAssignment(field)) return field.getInitializer();
}
function dependencies(callback: Node) {
  if (!Node.isFunctionLikeDeclaration(callback)) return [];
  const pattern = callback.getParameters()[0]?.getNameNode();
  if (!Node.isObjectBindingPattern(pattern)) return [];
  return pattern
    .getElements()
    .map(
      (item) =>
        literal(item.getPropertyNameNode()) ??
        item.getPropertyNameNode()?.getText() ??
        item.getName(),
    );
}

function resolve(node: Node, seen = new Set<Node>()): Node {
  node = unwrap(node);
  if (seen.has(node)) return node;
  seen.add(node);
  const symbol = Node.isShorthandPropertyAssignment(node)
    ? node.getValueSymbol()
    : node.getSymbol();
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getValueDeclaration();
  if (
    !declaration ||
    declaration.getSourceFile().isInNodeModules() ||
    declaration.getSourceFile().isDeclarationFile()
  )
    return node;
  if (Node.isFunctionDeclaration(declaration)) return declaration;
  if (Node.isExportAssignment(declaration)) return resolve(declaration.getExpression(), seen);
  if (
    Node.isVariableDeclaration(declaration) &&
    declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
  ) {
    const init = declaration.getInitializer();
    if (init) return resolve(init, seen);
  }
  return node;
}

function flatten(body: Block): Node[] {
  return body.getStatements().flatMap((stmt) => {
    if (Node.isTryStatement(stmt)) {
      const cleanup = stmt.getFinallyBlock();
      return [...flatten(stmt.getTryBlock()), ...(cleanup ? flatten(cleanup) : [])];
    }
    return [stmt];
  });
}

function useCall(statement: Node, use: ParameterDeclaration) {
  const expr =
    Node.isExpressionStatement(statement) || Node.isReturnStatement(statement)
      ? statement.getExpression()
      : statement;
  if (!expr) return;
  const value = unwrap(expr);
  const call = Node.isAwaitExpression(value) ? unwrap(value.getExpression()) : value;
  if (Node.isCallExpression(call) && unwrap(call.getExpression()).getSymbol() === use.getSymbol())
    return call;
}

export class Fixtures {
  private readonly definitions = new Map<string, Definition>();
  private readonly after: Record<Scope, Node[]> = { test: [], worker: [] };
  private readonly states = new Map<Definition, 'active' | 'done' | 'invalid'>();
  constructor(
    test: Node,
    private readonly warn: (node: Node, message: string) => void,
    private readonly valid: (node: Node) => boolean = () => true,
  ) {
    this.collect(test, new Set());
  }
  private collect(test: Node, seen: Set<Node>) {
    const call = unwrap(resolve(test));
    if (!Node.isCallExpression(call) || seen.has(call) || !isPlaywrightImport(call, 'test')) return;
    seen.add(call);
    const method = staticMember(call.getExpression());
    if (method?.name !== 'extend') {
      for (const part of call.getArguments()) this.collect(part, seen);
      return;
    }
    this.collect(method.target, seen);
    const source = call.getArguments()[0];
    if (source) this.register(source, new Set());
  }
  private register(source: Node, seen: Set<Node>) {
    const fixtures = resolve(source);
    if (!Node.isObjectLiteralExpression(fixtures) || seen.has(fixtures)) return;
    seen.add(fixtures);
    for (const field of fixtures.getProperties()) {
      if (Node.isSpreadAssignment(field)) {
        this.register(field.getExpression(), seen);
        continue;
      }
      const value = resolve(
        Node.isPropertyAssignment(field) ? field.getInitializerOrThrow() : field,
      );
      const [fn, options] = Node.isArrayLiteralExpression(value) ? value.getElements() : [value];
      if (!fn) continue;
      const name = literal(field.getNameNode()) ?? field.getName();
      const previous = this.definitions.get(name);
      const scope = options
        ? literal(option(options, 'scope')) === 'worker'
          ? 'worker'
          : 'test'
        : (previous?.scope ?? 'test');
      const auto = options
        ? Node.isTrueLiteral(option(options, 'auto'))
        : (previous?.auto ?? false);
      this.definitions.set(name, { name, previous, fn: resolve(fn), scope, auto });
    }
  }

  request(callback: Node, phase: 'all' | 'each'): Node[] {
    const before: Node[] = [];
    for (const scope of ['worker', 'test'] as const) {
      if (scope === 'test' && phase === 'all') continue;
      for (const def of this.definitions.values()) {
        if (def.scope === scope && def.auto) this.prepare(def, before);
      }
    }
    for (const name of dependencies(callback)) this.prepare(this.definitions.get(name), before);
    return before;
  }
  private prepare(def: Definition | undefined, before: Node[]): boolean {
    if (!def) return true;
    const { fn, scope } = def;
    if (!this.valid(fn)) return false;
    if (
      !Node.isArrowFunction(fn) &&
      !Node.isFunctionExpression(fn) &&
      !Node.isMethodDeclaration(fn) &&
      !Node.isFunctionDeclaration(fn)
    )
      return true;
    const state = this.states.get(def);
    if (state === 'active') this.warn(fn, `Fixture dependency cycle at ${def.name}.`);
    if (state) return state === 'done';
    this.states.set(def, 'active');
    for (const name of dependencies(fn)) {
      if (!this.prepare(name === def.name ? def.previous : this.definitions.get(name), before)) {
        this.states.set(def, 'invalid');
        return false;
      }
    }
    const use = fn.getParameters()[1];
    const body = fn.getBody();
    const statements = Node.isBlock(body) ? flatten(body) : body ? [body] : [];
    const boundaries = use
      ? statements.flatMap((node, index) => {
          const call = useCall(node, use);
          return call ? [{ index, call }] : [];
        })
      : [];
    if (boundaries.length !== 1) {
      this.warn(fn, `Cannot split fixture ${def.name}: expected a single direct use call.`);
      this.states.set(def, 'invalid');
      return false;
    }
    const { index: split, call } = boundaries[0]!;
    before.push(...statements.slice(0, split));
    for (const arg of call.getArguments()) {
      if (Node.isCallExpression(arg) || arg.getFirstDescendantByKind(SyntaxKind.CallExpression))
        before.push(arg);
    }
    this.after[scope].unshift(...statements.slice(split + 1));
    this.states.set(def, 'done');
    return true;
  }
  cleanup(scope: Scope): Node[] {
    return this.after[scope].splice(0);
  }
}
