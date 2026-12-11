// The pending state of the Insights range and scope buttons: the pressed one is selected at once, and the charts
// show a loading state until the numbers arrive.

/** The state after a press of `choice` (`{ range?, scope? }`): the choice is selected, the numbers are awaited. */
export function pendingRange(state, choice) {
  return { range: choice.range ?? state.range, scope: choice.scope ?? state.scope, loading: true };
}

/** The state once the numbers of the selection arrived (or failed): no loading. */
export function settleRange(state) {
  return { ...state, loading: false };
}

/** Marks `link` of `links` as the selected one at once, before the route changes. */
export function markSelected(links, link) {
  for (const other of links) {
    if (other === link) {
      other.setAttribute('aria-current', 'true');
    } else {
      other.removeAttribute('aria-current');
    }
  }
}
