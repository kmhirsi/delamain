export function pendingAction(busy, mark) {
  return new Set([...busy, mark]);
}

export function settleAction(busy, mark) {
  const next = new Set(busy);
  next.delete(mark);
  return next;
}

export const isBusy = (busy, mark) => busy.has(mark);

export const labelOf = (word, running) => (running ? 'Running…' : word);
