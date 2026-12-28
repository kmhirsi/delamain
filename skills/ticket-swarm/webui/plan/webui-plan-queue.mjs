const tails = new Map();

export function inLine(key, work) {
  const before = tails.get(key);
  const mine = before ? before.then(work) : (async () => work())();
  const tail = mine.then(
    () => null,
    () => null,
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) {
      tails.delete(key);
    }
  });
  return mine;
}
