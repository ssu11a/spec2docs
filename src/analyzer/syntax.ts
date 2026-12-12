import {
  Node,
  VariableDeclarationKind,
  type ImportDeclaration,
  type ExportDeclaration,
} from 'ts-morph';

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

type PlaywrightBinding = 'test' | 'expect' | 'mergeTests';

export function isPlaywrightImport(node: Node, name: 'test' | 'expect'): boolean {
  const seen = new Set<Node>();
  function fromModule(
    declaration: ImportDeclaration | ExportDeclaration,
    exported: string,
    target: PlaywrightBinding,
  ): boolean {
    if (declaration.isTypeOnly()) return false;
    if (
      ['@playwright/test', 'playwright/test'].includes(declaration.getModuleSpecifierValue() ?? '')
    )
      return exported === target || (target === 'test' && exported === 'default');
    const file = declaration.getModuleSpecifierSourceFile();
    if (!file || file.isDeclarationFile() || file.isInNodeModules()) return false;
    const symbol = file.getExportSymbols().find((item) => item.getName() === exported);
    const local = symbol?.getDeclarations().filter((d) => d.getSourceFile() === file);
    if (local?.length) return local.some((d) => binding(d, target));
    // export * may have no symbols when Playwright types are unavailable.
    if (exported === 'default') return false;
    return file.getExportDeclarations().some((star) => {
      if (!star.isNamespaceExport() || star.getNamespaceExport() || seen.has(star)) return false;
      seen.add(star);
      return fromModule(star, exported, target);
    });
  }

  function binding(declaration: Node, target: PlaywrightBinding): boolean {
    if (seen.has(declaration)) return false;
    seen.add(declaration);
    if (Node.isExportAssignment(declaration))
      return !declaration.isExportEquals() && expression(declaration.getExpression(), target);
    if (Node.isImportClause(declaration)) {
      const parent = declaration.getParent();
      return Node.isImportDeclaration(parent) && fromModule(parent, 'default', target);
    }
    if (Node.isImportSpecifier(declaration))
      return (
        !declaration.isTypeOnly() &&
        fromModule(declaration.getImportDeclaration(), declaration.getName(), target)
      );
    if (Node.isExportSpecifier(declaration)) {
      const parent = declaration.getExportDeclaration();
      if (parent.isTypeOnly() || declaration.isTypeOnly()) return false;
      return parent.getModuleSpecifier()
        ? fromModule(parent, declaration.getName(), target)
        : declaration.getLocalTargetDeclarations().some((d) => binding(d, target));
    }
    if (
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    ) {
      const init = declaration.getInitializer();
      return !!init && expression(init, target);
    }
    return false;
  }

  function expression(value: Node, target: PlaywrightBinding): boolean {
    value = unwrap(value);
    if (Node.isIdentifier(value))
      return !!value
        .getSymbol()
        ?.getDeclarations()
        .some((d) => binding(d, target));
    const access = staticMember(value);
    if (access && Node.isIdentifier(access.target)) {
      const [ns] = access.target.getSymbol()?.getDeclarations() ?? [];
      if (!Node.isNamespaceImport(ns)) return false;
      const declaration = ns.getParent().getParent();
      return Node.isImportDeclaration(declaration) && fromModule(declaration, access.name, target);
    }
    if (Node.isCallExpression(value) && target === 'test') {
      const member = staticMember(value.getExpression());
      if (member?.name === 'extend') return expression(member.target, 'test');
      return expression(value.getExpression(), 'mergeTests');
    }
    return false;
  }
  return expression(node, name);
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
