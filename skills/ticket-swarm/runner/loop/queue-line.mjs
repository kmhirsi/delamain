import { score } from './queue-order.mjs';

export function queueLine(order, graph) {
  const parts = order.map((n) => `${n}(${score(n, graph).dependents})`);
  return ['queue', ...parts].join(' ');
}
