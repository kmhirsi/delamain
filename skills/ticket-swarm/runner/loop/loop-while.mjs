export function* loopWhile(more = () => true) {
  for (let i = 0; more(i); i++) {
    yield i;
  }
}
