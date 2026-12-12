import { isBuiltin } from 'node:module';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type MethodDeclaration,
} from 'ts-morph';
import { unwrap } from './syntax.js';

export type Callable = ArrowFunction | FunctionDeclaration | FunctionExpression | MethodDeclaration;
type Resolution = Callable | 'external' | undefined;

function isBuiltinCall(call: CallExpression) {
  let root = call.getExpression();
  while (Node.isPropertyAccessExpression(root) || Node.isElementAccessExpression(root))
    root = root.getExpression();
  if (!Node.isIdentifier(root)) return false;
  const source = root
    .getSymbol()
    ?.getDeclarations()[0]
    ?.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)
    ?.getModuleSpecifierValue();
  return source !== undefined && (isBuiltin(source) || source === '@playwright/test');
}

function isExternal(node: Node) {
  const file = node.getSourceFile();
  return file.isDeclarationFile() || file.isInNodeModules() || file.isFromExternalLibrary();
}

export class CallResolver {
  private readonly cache = new Map<CallExpression, Resolution>();

  resolve(call: CallExpression): Resolution {
    if (!this.cache.has(call)) this.cache.set(call, this.find(call));
    return this.cache.get(call);
  }

  private find(call: CallExpression): Resolution {
    // The resolved signature of a typed callback may point to a type alias.
    const symbol = unwrap(call.getExpression()).getSymbol();
    const binding = (symbol?.getAliasedSymbol() ?? symbol)?.getValueDeclaration();
    if (
      Node.isVariableDeclaration(binding) ||
      Node.isPropertyDeclaration(binding) ||
      Node.isPropertyAssignment(binding)
    ) {
      if (isExternal(binding)) return 'external';
      const init = binding.getInitializer();
      const fn = init && unwrap(init);
      if (Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) return fn;
    }
    const declaration = call
      .getProject()
      .getTypeChecker()
      .getResolvedSignature(call)
      ?.getDeclaration();
    if (!declaration) return isBuiltinCall(call) ? 'external' : undefined;
    if (isExternal(declaration)) return 'external';
    if (Node.isArrowFunction(declaration) || Node.isFunctionExpression(declaration))
      return declaration;
    if (Node.isFunctionDeclaration(declaration) || Node.isMethodDeclaration(declaration))
      return declaration.getImplementation();
  }
}
