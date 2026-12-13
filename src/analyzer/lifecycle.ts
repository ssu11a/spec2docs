import type { Node } from 'ts-morph';
import type { EventIR } from '../ir/index.js';
import type { Declaration } from './declarations.js';
import type { Bindings } from './evaluator.js';
import { Fixtures } from './fixtures.js';

export function lifecycle(
  entry: Declaration,
  valid: (node: Node) => boolean,
  warn: (node: Node, message: string) => void,
  visit: (node: Node, events: EventIR[], bindings: Bindings) => void,
) {
  const fixtures = new Fixtures(entry.test, warn, valid);
  const preconditions: EventIR[] = [],
    events: EventIR[] = [],
    postconditions: EventIR[] = [];
  const { scopes, callback, bindings } = entry;
  const reverse = [...scopes].reverse();
  function fixture(nodes: Node[], target: EventIR[]) {
    for (const node of nodes) visit(node, target, bindings);
  }
  function hooks(name: 'beforeAll' | 'beforeEach' | 'afterEach' | 'afterAll', target: EventIR[]) {
    const groups = target === preconditions ? scopes : reverse;
    for (const group of groups) {
      for (const hook of group[name]) {
        fixture(fixtures.request(hook.callback, name.endsWith('All') ? 'all' : 'each'), target);
        visit(hook.callback.getBody(), target, hook.bindings);
      }
    }
  }
  hooks('beforeAll', preconditions);
  hooks('beforeEach', preconditions);
  if (callback) {
    fixture(fixtures.request(callback, 'each'), preconditions);
    visit(callback.getBody()!, events, bindings);
  } else warn(entry.node, 'Cannot resolve test callback.');
  hooks('afterEach', postconditions);
  fixture(fixtures.cleanup('test'), postconditions);
  hooks('afterAll', postconditions);
  fixture(fixtures.cleanup('worker'), postconditions);
  return {
    events,
    ...(preconditions.length && { preconditions }),
    ...(postconditions.length && { postconditions }),
  };
}
