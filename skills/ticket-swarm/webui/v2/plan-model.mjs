// The pending state of a model select: it keeps the chosen value at once and marks it pending until the next
// message confirms it; a failure puts the old value back and keeps the error.
// A state is `{ value, pending, previous, error }`.

/** The state of a select that shows `value`, nothing pending. */
export const modelState = (value) => ({ value, pending: false, previous: null, error: null });

/** The state after the choice: the select keeps `choice`, pending, and remembers the value to revert to. */
export function pendingModel(state, choice) {
  const previous = state.pending ? state.previous : state.value;
  return { value: choice, pending: true, previous, error: null };
}

/** The state after the confirmation: the chosen value stays, no longer pending. */
export function confirmModel(state) {
  return { ...state, pending: false, previous: null, error: null };
}

/** The state after a failure: the old value is back, with the error. */
export function revertModel(state, error) {
  return { value: state.pending ? state.previous : state.value, pending: false, previous: null, error };
}

/** The state after a message that carries `served`: a pending choice is not reset to the old value. */
export function modelAfterMessage(state, served) {
  return state.pending ? state : { ...state, value: served };
}
