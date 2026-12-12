import { Node, type CallExpression, type ArrowFunction, type FunctionExpression } from 'ts-morph';

import { isPlaywrightImport, literal, staticMember, unwrap } from './syntax.js';

type Assertion = {
  matcher: string;
  soft: boolean;
  not: boolean;
  poll: boolean;
  message?: string;
  callback?: ArrowFunction | FunctionExpression;
};

function readMessage(node: Node | undefined): string | undefined {
  if (!Node.isObjectLiteralExpression(node)) return literal(node);
  // A later spread or computed key could override an earlier message.
  for (const field of node.getProperties().reverse()) {
    if (Node.isSpreadAssignment(field)) return;
    const key = field.getNameNode();
    if (Node.isComputedPropertyName(key)) return;
    if ((literal(key) ?? field.getName()) === 'message')
      return Node.isPropertyAssignment(field) ? literal(field.getInitializer()) : undefined;
  }
}

export function readAssertion(call: CallExpression): Assertion | undefined {
  const matcher = staticMember(call.getExpression());
  if (!matcher) return;
  const modifier = staticMember(matcher.target);
  const not = modifier?.name === 'not';
  const base = not ? modifier.target : matcher.target;
  if (!Node.isCallExpression(base)) return;
  const callee = base.getExpression();
  const method = staticMember(callee);
  const variant = method?.name;
  if (variant !== undefined && variant !== 'soft' && variant !== 'poll') return;
  if (!isPlaywrightImport(method?.target ?? callee, 'expect')) return;
  const [value, options] = base.getArguments().map(unwrap);
  const callback =
    matcher.name === 'toPass' && (Node.isArrowFunction(value) || Node.isFunctionExpression(value))
      ? value
      : undefined;
  const message = readMessage(options);
  return {
    matcher: matcher.name,
    soft: variant === 'soft',
    not,
    poll: variant === 'poll',
    ...(message !== undefined && { message }),
    ...(callback && { callback }),
  };
}
