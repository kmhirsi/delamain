import { viewedBranch } from '../../shell/branch-menu.mjs';
import { parseHash } from '../../shell/router.mjs';
import { extrasFor, seatHash, seatOf } from '../../shell/seat.mjs';

const VIEW = 'codebase';
const ELSEWHERE = { view: null, arg: null, query: {}, host: null };
const SIDES = { built: 'changes', agreed: 'contract' };

const hashNow = () => globalThis.location?.hash ?? '';

export function agreedNow() {
  const extras = extrasFor(VIEW);
  return extras?.impact ? extras : null;
}

export function firstLens() {
  if (agreedNow()) {
    return 'contract';
  }
  return extrasFor(VIEW)?.branch ? 'changes' : 'structure';
}

export function routeNow(hash = hashNow()) {
  const seat = seatOf(hash);
  if (seat.view !== VIEW || !seat.host) {
    return { ...(seat.view === VIEW ? seat : ELSEWHERE), feature: null };
  }
  const { host, arg } = seat;
  const { show, ...query } = seat.query;
  const asked = show ?? SIDES[parseHash(hash).query.as] ?? firstLens();
  const lens = asked === 'contract' ? firstLens() : asked;
  return {
    view: VIEW,
    arg,
    host,
    feature: host.view === 'feature' ? host.id : null,
    query: lens === 'structure' ? query : { ...query, lens },
  };
}

export const seated = (hash = hashNow()) => routeNow(hash).host !== null;

export function seatedHash(host, path, { lens = 'structure', ...query }) {
  return seatHash(host, VIEW, path.join('/'), { show: lens === firstLens() ? null : lens, ...query });
}

export function branchSeen(head) {
  const name = extrasFor(VIEW)?.branch;
  const own = name && head?.branches?.find((one) => one.name === name);
  return own ? { name, sha: own.sha, checkedOut: false, query: name } : viewedBranch(head);
}
