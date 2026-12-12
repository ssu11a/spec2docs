import { Node } from 'ts-morph';

export function unwrap(node: Node): Node {
  while (
    Node.isParenthesizedExpression(node) ||
    Node.isAsExpression(node) ||
    Node.isTypeAssertion(node) ||
    Node.isNonNullExpression(node) ||
    Node.isSatisfiesExpression(node)
  ) {
    node = node.getExpression();
  }
  return node;
}

export function isPlaywrightImport(node: Node, name: 'test' | 'expect'): boolean {
  node = unwrap(node);
  if (!Node.isIdentifier(node) || node.getText() !== name) return false;
  const [binding] = node.getSymbol()?.getDeclarations() ?? [];
  if (Node.isImportClause(binding)) {
    const parent = binding.getParent();
    return (
      name === 'test' &&
      !binding.isTypeOnly() &&
      Node.isImportDeclaration(parent) &&
      parent.getModuleSpecifierValue() === '@playwright/test'
    );
  }
  if (!Node.isImportSpecifier(binding) || binding.getName() !== name || binding.isTypeOnly())
    return false;
  const declaration = binding.getImportDeclaration();
  return !declaration.isTypeOnly() && declaration.getModuleSpecifierValue() === '@playwright/test';
}

export function literal(node: Node | undefined): string | undefined {
  if (node) node = unwrap(node);
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))
    return node.getLiteralValue();
}

export function staticMember(node: Node) {
  node = unwrap(node);
  if (Node.isPropertyAccessExpression(node))
    return { name: node.getName(), target: unwrap(node.getExpression()) };
  if (Node.isElementAccessExpression(node)) {
    const name = literal(node.getArgumentExpression());
    if (name !== undefined) return { name, target: unwrap(node.getExpression()) };
  }
}
