// Broken on purpose: every gate of the JavaScript pack fails here.
/**
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function add(a,b){return a+b}

/** @type {number} */
export const count = 'many';

/** Never called: the coverage gate fails. */
export function unused() {
  // lint-flaw: the proof writes a debugger statement here on copy
  const one = 1;
  const two = 2;
  const three = 3;
  const four = 4;
  const five = 5;
  return one + two + three + four + five;
}
