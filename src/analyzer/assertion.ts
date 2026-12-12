import { Node, type CallExpression, type ArrowFunction, type FunctionExpression } from 'ts-morph';

import { evaluateMessage, type Bindings } from './evaluator.js';
import { isPlaywrightImport, staticMember, unwrap } from './syntax.js';

type Assertion = {
  matcher: string;
  soft: boolean;
  not: boolean;
  poll: boolean;
  message?: string;
  callback?: ArrowFunction | FunctionExpression;
};

export function readAssertion(
  call: CallExpression,
  bindings: Bindings = new Map(),
): Assertion | undefined {
  const matcher = staticMember(call.getExpression());
  if (!matcher) return;
  const modifier = staticMember(matcher.target);
  const not = modifier?.name === 'not';
  const base = not ? modifier.target : matcher.target;
  if (!Node.isCallExpression(base)) return;
  const callee = base.getExpression();
  const method = isPlaywrightImport(callee, 'expect') ? undefined : staticMember(callee);
  const variant = method?.name;
  if (variant !== undefined && variant !== 'soft' && variant !== 'poll') return;
  if (!isPlaywrightImport(method?.target ?? callee, 'expect')) return;
  const [value, options] = base.getArguments().map(unwrap);
  const callback =
    matcher.name === 'toPass' && (Node.isArrowFunction(value) || Node.isFunctionExpression(value))
      ? value
      : undefined;
  const message = options ? evaluateMessage(options, bindings) : undefined;
  return {
    matcher: matcher.name,
    soft: variant === 'soft',
    not,
    poll: variant === 'poll',
    ...(message !== undefined && { message }),
    ...(callback && { callback }),
  };
}
