/**
 * The turns of a loop that goes on while `more(i)` holds: yields 0, 1, 2, ... and, without `more`, never ends.
 * For loops that await on purpose, one step after the other: `for await (const i of loopWhile((i) => i < 5))`.
 */
export function* loopWhile(more = () => true) {
  for (let i = 0; more(i); i++) {
    yield i;
  }
}
