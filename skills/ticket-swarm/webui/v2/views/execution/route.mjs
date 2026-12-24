import { stepOut } from '../codebase/codebase-focus.mjs';
import { routeNow } from '../codebase/codebase-seat.mjs';

export function outOf(route) {
  if (route.view !== 'feature') {
    return null;
  }
  const seat = routeNow();
  const out = seat.feature ? stepOut(seat) : null;
  if (out) {
    return out;
  }
  const { sel, lens, proof, catchup } = route.query ?? {};
  return sel || lens || proof || catchup ? `#feature/${route.arg}` : '#map';
}
