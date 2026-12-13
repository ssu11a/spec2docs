import {
  Node,
  SyntaxKind,
  VariableDeclarationKind,
  type ParameterDeclaration,
  type CallExpression,
  type ForOfStatement,
  type ObjectLiteralExpression,
} from 'ts-morph';
import { CallResolver } from './resolver.js';
import { literal, staticMember, unwrap } from './syntax.js';

class ObjectValue extends Map<string, Value | undefined> {
  hasUnknownKeys = false;

  invalidateKeys() {
    this.clear();
    this.hasUnknownKeys = true;
  }
}

type Placeholder = { name: string };
type Value = Placeholder | string | number | boolean | null | ObjectValue | (Value | undefined)[];
export type Bindings = Map<Node, Value>;

function display(value: Value | undefined): string | undefined {
  if (value === undefined || value instanceof Map || Array.isArray(value)) return;
  return value !== null && typeof value === 'object' ? `{${value.name}}` : String(value);
}

function pathName(node: Node): string | undefined {
  if (Node.isIdentifier(node)) return node.getText();
  if (Node.isPropertyAccessExpression(node)) {
    const root = pathName(node.getExpression());
    if (root) return root + '.' + node.getName();
  }
}

function property(value: Value | undefined, key: string) {
  if (value instanceof Map) return value.get(key);
  if (Array.isArray(value)) return key === 'length' ? value.length : value[Number(key)];
  if (value && typeof value === 'object')
    return { name: value.name + (/^\d+$/.test(key) ? `[${key}]` : '.' + key) };
}

function arithmetic(left: Value | undefined, op: string, right: Value | undefined) {
  if (op === '+' && (typeof left === 'string' || typeof right === 'string')) {
    const a = display(left),
      b = display(right);
    if (a !== undefined && b !== undefined) return a + b;
  }
  if (typeof left !== 'number' || typeof right !== 'number') return;
  switch (op) {
    case '+':
      return left + right;
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      return left / right;
    case '%':
      return left % right;
    case '**':
      return left ** right;
  }
}

class Evaluator {
  private readonly memo = new Map<Node, Value | undefined>();

  constructor(
    private readonly bindings: Bindings,
    private readonly resolver?: CallResolver,
    private readonly active: Node[] = [],
  ) {}

  private declaration(declaration: Node | undefined): Value | undefined {
    if (!declaration) return;
    const file = declaration.getSourceFile();
    if (file.isDeclarationFile() || file.isInNodeModules()) return;
    if (Node.isExportAssignment(declaration)) return this.read(declaration.getExpression());
    if (this.bindings.has(declaration)) return this.bindings.get(declaration);
    if (
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    )
      return this.read(declaration.getInitializer());
    if (Node.isBindingElement(declaration)) {
      const pattern = declaration.getParent();
      const parent = this.declaration(pattern.getParent());
      const key = Node.isArrayBindingPattern(pattern)
        ? String(pattern.getElements().indexOf(declaration))
        : (declaration.getPropertyNameNode()?.getText() ?? declaration.getName());
      const absent = Array.isArray(parent)
        ? Number(key) >= parent.length
        : parent instanceof ObjectValue && !parent.hasUnknownKeys && !parent.has(key);
      return absent ? this.read(declaration.getInitializer()) : property(parent, key);
    }
  }

  read(input: Node | undefined): Value | undefined {
    if (!input) return;
    const node = unwrap(input);
    if (this.memo.has(node)) return this.memo.get(node);
    // Mark this path unresolved while following references back to it.
    this.memo.set(node, undefined);
    const value = this.evaluate(node);
    this.memo.set(node, value);
    return value;
  }

  private object(node: ObjectLiteralExpression) {
    const object = new ObjectValue();
    for (const field of node.getProperties()) {
      if (Node.isSpreadAssignment(field)) {
        const value = this.read(field.getExpression());
        if (!(value instanceof ObjectValue) || value.hasUnknownKeys) object.invalidateKeys();
        if (value instanceof ObjectValue) value.forEach((v, k) => object.set(k, v));
        continue;
      }
      if (Node.isShorthandPropertyAssignment(field)) {
        const value = this.declaration(field.getValueSymbol()?.getDeclarations()[0]);
        object.set(field.getName(), value);
        continue;
      }
      if (!Node.isPropertyAssignment(field)) return;
      const name = field.getNameNode();
      const key = Node.isComputedPropertyName(name)
        ? display(this.read(name.getExpression()))
        : (literal(name) ?? field.getName());
      if (key === undefined) object.invalidateKeys();
      else object.set(key, this.read(field.getInitializer()));
    }
    return object;
  }

  private evaluate(node: Node): Value | undefined {
    if (Node.isCallExpression(node) && this.resolver) {
      const fn = this.resolver.resolve(node);
      if (
        !fn ||
        fn === 'external' ||
        fn.isAsync() ||
        this.active.includes(fn) ||
        this.active.length >= 20
      )
        return;
      let expression: Node | undefined = fn.getBody();
      if (Node.isBlock(expression)) {
        const statements = expression.getStatements();
        const last = statements.pop();
        if (
          !Node.isReturnStatement(last) ||
          !statements.every(
            (statement) =>
              Node.isVariableStatement(statement) &&
              statement.getDeclarationKind() === VariableDeclarationKind.Const,
          )
        )
          return;
        expression = last.getExpression();
      }
      const bindings = bindArguments(fn.getParameters(), node.getArguments(), this.bindings, this);
      return new Evaluator(bindings, this.resolver, [...this.active, fn]).read(expression);
    }
    if (Node.isIdentifier(node)) {
      const symbol = node.getSymbol();
      return this.declaration((symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0]);
    }
    if (Node.isNumericLiteral(node) || Node.isTrueLiteral(node) || Node.isFalseLiteral(node))
      return node.getLiteralValue();
    if (Node.isNullLiteral(node)) return null;
    if (Node.isPrefixUnaryExpression(node)) {
      const value = this.read(node.getOperand());
      if (typeof value === 'number') {
        if (node.getOperatorToken() === SyntaxKind.MinusToken) return -value;
        if (node.getOperatorToken() === SyntaxKind.PlusToken) return value;
      }
      return;
    }
    if (Node.isBinaryExpression(node))
      return arithmetic(
        this.read(node.getLeft()),
        node.getOperatorToken().getText(),
        this.read(node.getRight()),
      );
    if (Node.isArrayLiteralExpression(node)) {
      const array: (Value | undefined)[] = [];
      for (const field of node.getElements()) {
        if (Node.isSpreadElement(field)) {
          const value = this.read(field.getExpression());
          if (!Array.isArray(value)) return;
          array.push(...value);
        } else {
          // Preserve known entries and positions even when a sibling is dynamic.
          array.push(this.read(field));
        }
      }
      return array;
    }
    if (Node.isObjectLiteralExpression(node)) return this.object(node);
    if (Node.isPropertyAccessExpression(node) || Node.isElementAccessExpression(node)) {
      const symbol = node.getExpression().getSymbol();
      if (symbol?.getDeclarations().some(Node.isNamespaceImport)) {
        const member = node.getSymbol();
        return this.declaration((member?.getAliasedSymbol() ?? member)?.getDeclarations()[0]);
      }
      const key = Node.isPropertyAccessExpression(node)
        ? node.getName()
        : display(this.read(node.getArgumentExpression()));
      if (key !== undefined) return property(this.read(node.getExpression()), key);
    }
    if (Node.isTemplateExpression(node)) {
      let text = node.getHead().getLiteralText();
      for (const span of node.getTemplateSpans()) {
        const expression = span.getExpression();
        const name = pathName(unwrap(expression));
        const value = display(this.read(expression)) ?? (name ? `{${name}}` : undefined);
        if (value === undefined) return;
        text += value + span.getLiteral().getLiteralText();
      }
      return text;
    }
    return literal(node);
  }
}

export function evaluateText(node: Node, bindings: Bindings): string | undefined {
  return display(new Evaluator(bindings).read(node));
}

export function evaluateMessage(node: Node, bindings: Bindings): string | undefined {
  const options = new Evaluator(bindings).read(node);
  return display(options instanceof Map ? options.get('message') : options);
}

export function bindParameters(
  parameters: ParameterDeclaration[],
  args: Node[],
  parent: Bindings,
): Bindings {
  return bindArguments(parameters, args, parent, new Evaluator(parent));
}

function bindArguments(
  parameters: ParameterDeclaration[],
  args: Node[],
  parent: Bindings,
  evaluator: Evaluator,
): Bindings {
  const values: (Value | undefined)[] = [];
  let unknownSpread = false;
  for (const arg of args) {
    if (Node.isSpreadElement(arg)) {
      const array = evaluator.read(arg.getExpression());
      if (!Array.isArray(array)) {
        unknownSpread = true;
        break;
      }
      values.push(...array);
    } else {
      const value = evaluator.read(arg);
      const name = pathName(unwrap(arg));
      values.push(value === undefined && name ? { name } : value);
    }
  }
  return bindValues(parameters, values, parent, unknownSpread);
}

function bindValues(
  parameters: ParameterDeclaration[],
  values: (Value | undefined)[],
  parent: Bindings,
  unknownSpread = false,
): Bindings {
  const result = new Map(parent);
  const runtimeParameters = parameters[0]?.getName() === 'this' ? parameters.slice(1) : parameters;
  runtimeParameters.forEach((parameter, index) => {
    let value: Value | undefined;
    if (parameter.isRestParameter()) {
      if (!unknownSpread) value = values.slice(index);
    } else if (index < values.length) value = values[index];
    else if (!unknownSpread) value = new Evaluator(result).read(parameter.getInitializer());
    result.set(parameter, value === undefined ? { name: parameter.getName() } : value);
  });
  return result;
}

export function bindIterations(loop: ForOfStatement, parent: Bindings): Bindings[] | undefined {
  const initializer = loop.getInitializer();
  if (
    !Node.isVariableDeclarationList(initializer) ||
    initializer.getDeclarationKind() !== VariableDeclarationKind.Const
  )
    return;
  const [declaration] = initializer.getDeclarations();
  if (!declaration) return;
  const items = new Evaluator(parent).read(loop.getExpression());
  if (!Array.isArray(items)) return;
  const bindings: Bindings[] = [];
  for (const item of items) {
    if (item === undefined) return;
    bindings.push(new Map(parent).set(declaration, item));
  }
  return bindings;
}

export function bindForEach(call: CallExpression, parent: Bindings): Bindings[] | undefined {
  const method = staticMember(call.getExpression());
  if (method?.name !== 'forEach') return;
  const first = call.getArguments()[0];
  const callback = first && unwrap(first);
  if (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback)) return;
  const items = new Evaluator(parent).read(method.target);
  if (!Array.isArray(items) || items.includes(undefined)) return;
  const parameters = callback.getParameters();
  return items.map((item, index) => bindValues(parameters, [item, index, items], parent));
}

export function evaluateDetails(node: Node | undefined, bindings: Bindings) {
  const value = new Evaluator(bindings, new CallResolver()).read(node);
  return value instanceof ObjectValue ? value : undefined;
}
