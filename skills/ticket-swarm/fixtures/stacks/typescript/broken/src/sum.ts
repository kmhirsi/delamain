// Broken on purpose: every gate of the TypeScript pack fails here.
export function add(a: number, b: number): number {return a+b}

export const count: number = 'many';

/** Never called: the coverage gate fails. */
export function unused(): number {
  // lint-flaw: the proof writes a debugger statement here on copy
  const one = 1;
  const two = 2;
  const three = 3;
  const four = 4;
  const five = 5;
  return one + two + three + four + five;
}
