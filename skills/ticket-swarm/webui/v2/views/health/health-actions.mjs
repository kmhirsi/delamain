// The busy state of the Health buttons (Review, Run): a click marks its button at once, and the mark goes when the
// request ends. Each function takes the set of busy marks and returns a new one.

/** The marks with `mark` added: its button shows a busy state from the click on. */
export function pendingAction(busy, mark) {
  return new Set([...busy, mark]);
}

/** The marks without `mark`: the action ended, with success or with a failure. */
export function settleAction(busy, mark) {
  const next = new Set(busy);
  next.delete(mark);
  return next;
}

/** True while the action of `mark` runs. */
export const isBusy = (busy, mark) => busy.has(mark);

/** The text of a button: its word, or a busy word while its action runs. */
export const labelOf = (word, running) => (running ? 'Running…' : word);
