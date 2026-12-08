// `queueLine`: one log line showing the queue order with each ticket's dependents score.

import { score } from './queue-order.mjs';

/**
 * Format the queue as `queue 12(3) 15(1) 9(0)`: each ticket in `order`
 * followed by its `score(n, graph).dependents` in parentheses.
 * @param {number[]} order
 * @param {Map<number, number[]>} graph
 * @returns {string}
 */
export function queueLine(order, graph) {
  const parts = order.map((n) => `${n}(${score(n, graph).dependents})`);
  return ['queue', ...parts].join(' ');
}
