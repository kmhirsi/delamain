export function pendingRange(state, choice) {
  return { range: choice.range ?? state.range, scope: choice.scope ?? state.scope, loading: true };
}

export function settleRange(state) {
  return { ...state, loading: false };
}

export function markSelected(links, link) {
  for (const other of links) {
    if (other === link) {
      other.setAttribute('aria-current', 'true');
    } else {
      other.removeAttribute('aria-current');
    }
  }
}
