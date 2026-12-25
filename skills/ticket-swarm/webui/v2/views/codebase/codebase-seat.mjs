import { viewedBranch } from '../../shell/branch-menu.mjs';
import { parseHash } from '../../shell/router.mjs';

const HERE = 'code';
const ELSEWHERE = { view: null, arg: null, query: {}, feature: null };

const hashNow = () => globalThis.location?.hash ?? '';

export function routeNow(hash = hashNow()) {
  const route = parseHash(hash);
  if (route.view === 'codebase') {
    return { ...route, feature: null };
  }
  const feature = route.view === 'feature' && route.query.lens === HERE ? Number(route.arg) || null : null;
  if (!feature || route.query.as === 'agreed') {
    return ELSEWHERE;
  }
  const { place = null, show = 'changes', lens: _here, as: _as, at: _at, ...query } = route.query;
  return { view: 'codebase', arg: place, feature, query: show === 'structure' ? query : { ...query, lens: show } };
}

export const seated = (hash = hashNow()) => routeNow(hash).feature !== null;

export function seatedHash(feature, path, { lens = 'structure', ...query }) {
  const search = new URLSearchParams({
    lens: HERE,
    as: 'built',
    ...(path.length > 0 && { place: path.join('/') }),
    ...(lens !== 'changes' && { show: lens }),
    ...query,
  });
  return `#feature/${feature}?${search}`;
}

export function branchSeen(head, feature = routeNow().feature) {
  const name = `parent/${feature}`;
  const own = feature && head?.branches?.find((one) => one.name === name);
  return own ? { name, sha: own.sha, checkedOut: false, query: name } : viewedBranch(head);
}
