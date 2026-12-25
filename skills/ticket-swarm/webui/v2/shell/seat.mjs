import { parseHash } from './router.mjs';

const OWN = { codebase: 'place', design: 'walk', ui: 'part' };
const PARTS = { code: 'codebase', story: 'design', ui: 'ui' };
const HOSTS = { feature: { key: 'lens', id: (arg) => Number(arg) || null }, plan: { key: 'tab', id: (arg) => arg } };
const HOST_WORDS = new Set(['lens', 'tab', 'at', 'as', 'proof', 'sel', 'catchup', 'auto']);
const NOWHERE = { view: null, arg: null, query: {}, host: null };
const extras = new Map();

export const VIEW_NAMES = { code: 'Architecture', story: 'UX', ui: 'UI' };

export const partOfView = (view) => Object.keys(PARTS).find((part) => PARTS[part] === view) ?? null;

export const viewOfPart = (part) => PARTS[part] ?? null;

const hashNow = () => globalThis.location?.hash ?? '';

export function seatOf(hash = hashNow()) {
  const route = parseHash(hash);
  if (Object.hasOwn(OWN, route.view)) {
    return { ...route, host: null };
  }
  const host = HOSTS[route.view];
  const id = host ? host.id(route.arg) : null;
  const view = host && id ? viewOfPart(route.query[host.key]) : null;
  if (!view) {
    return NOWHERE;
  }
  const { [OWN[view]]: arg = null, ...rest } = route.query;
  const query = Object.fromEntries(Object.entries(rest).filter(([name]) => !HOST_WORDS.has(name)));
  return { view, arg, query, host: { view: route.view, id } };
}

export function seatHash(host, view, arg = null, query = {}) {
  const kept = Object.entries({ [OWN[view]]: arg, ...query }).filter(([, value]) => value);
  const search = new URLSearchParams([[HOSTS[host.view].key, partOfView(view)], ...kept]);
  return `#${host.view}/${encodeURIComponent(host.id)}?${search}`;
}

export function setExtras(view, given) {
  if (given) {
    extras.set(view, given);
  } else {
    extras.delete(view);
  }
}

export const extrasFor = (view) => (seatOf().host ? (extras.get(view) ?? null) : null);
