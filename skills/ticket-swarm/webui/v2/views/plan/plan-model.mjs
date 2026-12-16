export const modelState = (value) => ({ value, pending: false, previous: null, error: null });

export function pendingModel(state, choice) {
  const previous = state.pending ? state.previous : state.value;
  return { value: choice, pending: true, previous, error: null };
}

export function confirmModel(state) {
  return { ...state, pending: false, previous: null, error: null };
}

export function revertModel(state, error) {
  return { value: state.pending ? state.previous : state.value, pending: false, previous: null, error };
}

export function modelAfterMessage(state, served) {
  return state.pending ? state : { ...state, value: served };
}
