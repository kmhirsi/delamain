import { plainState, stateOf } from './git-parts.mjs';
import { queryOf } from './git-ask.mjs';
import { D, S, fam, files, targetOf } from './git-state.mjs';

const compareQuery = () => {
  const [a, b] = [targetOf(fam(), S.cmp.a), targetOf(fam(), S.cmp.b)];
  return queryOf({ place: S.place, what: 'compare', aKind: a.kind, a: a.name, bKind: b.kind, b: b.name });
};

const oneQuery = (what, id) => queryOf({ place: S.place, what, id });

export function modeNow() {
  if (S.tab === 'branches' && S.cmpOpen) {
    return { mode: 'compare', query: compareQuery() };
  }
  if (S.tab === 'history') {
    return { mode: 'commit', query: S.commit ? oneQuery('commit', S.commit) : null };
  }
  if (S.tab === 'stashes') {
    return { mode: 'stash', query: S.stash ? oneQuery('stash', S.stash) : null };
  }
  return { mode: 'changes', query: null };
}

export const loadedOne = () => {
  const { query } = modeNow();
  return query ? (D.one.get(query) ?? null) : null;
};

const plain = (x) => ({ path: x.path, state: plainState(x), add: x.add, del: x.del, x });

export function mapModel() {
  const { mode, query } = modeNow();
  if (mode === 'changes') {
    return { mode, files: files().map((x) => ({ path: x.path, state: stateOf(x), add: x.add, del: x.del, x })) };
  }
  const one = query ? D.one.get(query) : null;
  if (!one || one.error) {
    return { mode, files: [], waits: Boolean(query && !one), error: one?.error ?? '' };
  }
  return mode === 'compare'
    ? { mode, files: one.files.map((x) => Object.assign({}, x, { x: x.left ?? x.right })), one }
    : { mode, files: one.files.map(plain), one };
}
