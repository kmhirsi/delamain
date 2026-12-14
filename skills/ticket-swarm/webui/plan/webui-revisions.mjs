// The revisions of a plan session (SPEC 5.5, 5.12): every turn and every action of the owner that changes the plan
// adds one, with who made it, what changed, the parts it touched and what it cost, and a snapshot of the plan after
// it. A signature names the revision it was made at and the hash of its lens then; a lens whose content moved on is
// "changed since signed". Restore copies a revision forward as a new one: nothing is deleted.
import { createHash } from 'node:crypto';
import { mergedDraft } from './webui-plan-edit.mjs';
import { screensFor } from './webui-mockups.mjs';

/** The parts of a plan, in order: the interview, then the three lenses. */
export const PARTS = ['interview', 'story', 'code', 'ui'];

/** The lenses the owner signs, as parts of the plan. */
const LENS_PARTS = ['story', 'code', 'ui'];

const list = (value) => (Array.isArray(value) ? value : []);

/** An item as the plan has it, without the fields of its check. */
const plain = (one) => {
  const { ok: _ok, why: _why, read: _read, fresh: _fresh, ...rest } = one ?? {};
  return rest;
};

/** The lens that holds the decisions of the impact and their choices: UI with a screen, else Code. */
const lastLens = (session) => (screensFor(session).length > 0 ? 'ui' : 'code');

/**
 * The kinds of item of each part: `part`, the items of a plan (`of`), and the key of an item. The items are what a
 * hash of the lens covers, and what a comparison lists.
 */
const KINDS = {
  question: {
    part: 'interview',
    of: (s) => list(s.decisions).map((d) => ({ id: d.id, question: d.question, answer: d.answer ?? null })),
    key: (d) => d.id,
  },
  ticket: {
    part: 'interview',
    of: (s) =>
      list(mergedDraft(s)?.tickets).map((t) => ({
        id: t.id,
        title: t.title,
        body: t.body,
        model: t.model,
        blockedBy: t.blockedBy ?? [],
      })),
    key: (t) => t.id,
  },
  story: {
    part: 'story',
    of: (s) => (s.impact ? [{ text: s.impact.story?.text ?? '', category: s.impact.story?.category ?? '' }] : []),
    key: () => 'story',
  },
  stories: { part: 'story', of: (s) => list(s.impact?.story?.stories).map(plain), key: (o) => o.name },
  place: { part: 'story', of: (s) => list(s.impact?.places).map(plain), key: (o) => o.id },
  way: { part: 'story', of: (s) => list(s.impact?.ways).map(plain), key: (o) => `${o.from} → ${o.to}` },
  file: { part: 'code', of: (s) => list(s.impact?.files).map(plain), key: (o) => o.path },
  interface: { part: 'code', of: (s) => list(s.impact?.interfaces).map(plain), key: (o) => o.name },
  dep: { part: 'code', of: (s) => list(s.impact?.deps).map(plain), key: (o) => o.name },
  asset: { part: 'code', of: (s) => list(s.impact?.assets).map(plain), key: (o) => o.path },
  screen: { part: 'ui', of: (s) => list(s.impact?.screens).map(plain), key: (o) => o.id },
  component: { part: 'ui', of: (s) => list(s.impact?.components).map(plain), key: (o) => o.name },
  mockup: {
    part: 'ui',
    of: (s) => Object.entries(s.approved ?? {}).map(([screen, approved]) => ({ screen, approved })),
    key: (o) => o.screen,
  },
  decision: {
    part: 'last',
    of: (s) =>
      list(s.impact?.decisions).map((d) => ({
        id: d.id,
        question: d.question,
        options: d.options,
        choice: s.choices?.[d.id] ?? null,
      })),
    key: (o) => o.id,
  },
};

/** The kinds of `part` for a plan whose last lens is `last`. */
const kindsOf = (part, last) =>
  Object.entries(KINDS).filter(([, k]) => k.part === part || (k.part === 'last' && part === last));

/** The items of `part` of `snap`, by kind, each a map from its key to the item. */
function contentOf(snap, part, last) {
  return Object.fromEntries(
    kindsOf(part, last).map(([kind, k]) => [kind, new Map(k.of(snap ?? {}).map((one) => [String(k.key(one)), one]))]),
  );
}

/** A stable text of `value`: the keys of each object sorted. */
function stable(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .toSorted()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The hash of `part` of `snap`: 16 hex characters. */
function hashOf(snap, part, last) {
  const content = Object.entries(contentOf(snap, part, last)).map(([kind, items]) => [
    kind,
    [...items.entries()].toSorted(([a], [b]) => a.localeCompare(b)),
  ]);
  return createHash('sha256').update(stable(content)).digest('hex').slice(0, 16);
}

/** The hash of lens `lens` of `session` as it stands; `last` is the lens that holds the decisions. */
export const lensHash = (session, lens, last = lastLens(session)) => hashOf(session, lens, last);

/**
 * What changed in `part` from `was` to `now`: `{ kind, key, change: 'added' | 'removed' | 'changed', was, now }`
 * each, in the order of the kinds.
 */
export function changesOf(was, now, part, last) {
  const before = contentOf(was, part, last);
  const after = contentOf(now, part, last);
  return Object.keys(after).flatMap((kind) => {
    const a = before[kind];
    const b = after[kind];
    const keys = [...new Set([...a.keys(), ...b.keys()])];
    return keys.flatMap((key) => {
      if (!a.has(key)) {
        return [{ kind, key, change: 'added', was: null, now: b.get(key) }];
      }
      if (!b.has(key)) {
        return [{ kind, key, change: 'removed', was: a.get(key), now: null }];
      }
      return stable(a.get(key)) === stable(b.get(key))
        ? []
        : [{ kind, key, change: 'changed', was: a.get(key), now: b.get(key) }];
    });
  });
}

/** The signature of `lens` in `session`: `{ at, hash }`, `{ at: null, hash: null }` for an old `true`, or null. */
function signatureOf(session, lens) {
  const sig = session?.signoff?.[lens];
  if (sig === true) {
    return { at: null, hash: null };
  }
  return sig && typeof sig === 'object' ? { at: sig.at ?? null, hash: sig.hash ?? null } : null;
}

/** True when `lens` of `session` is signed and its content is the content it was signed with. */
export function isSigned(session, lens, last = lastLens(session)) {
  const sig = signatureOf(session, lens);
  if (!sig) {
    return false;
  }
  return sig.hash === null || sig.hash === lensHash(session, lens, last);
}

/** The sign-offs of `session` as booleans, by lens: true when signed and not changed since. */
export const signedMap = (session) => Object.fromEntries(LENS_PARTS.map((lens) => [lens, isSigned(session, lens)]));

/** The signature of `lens` of `session` at the next revision, as `signOff` stores it. */
export const signature = (session, lens) => ({ at: nextRev(session), hash: lensHash(session, lens) });

/** `signoff` without the old `true` sign-offs: a change clears those, since they have no hash to compare. */
export const withoutOld = (signoff, lenses = LENS_PARTS) =>
  Object.fromEntries(Object.entries(signoff ?? {}).filter(([lens, sig]) => !(lenses.includes(lens) && sig === true)));

/** The number of the revision that `session` records next. */
export const nextRev = (session) => (list(session?.revisions).at(-1)?.n ?? 0) + 1;

/** The fields of a session that a snapshot keeps: what a restore copies back and a comparison reads. */
const SNAP = ['decisions', 'outline', 'draft', 'edits', 'impact', 'choices', 'approved', 'checks', 'checkDropped'];

/** The snapshot of `session`, with `versions`, the newest version of each screen drawn so far. */
function snapOf(session, versions) {
  const snap = Object.fromEntries(SNAP.map((k) => [k, session[k] ?? null]));
  return { ...snap, signoff: session.signoff ?? {}, versions };
}

/**
 * `session` with one more revision: `by` (planner, designer or you), `what` (one line), `costUsd`, and its `parts`:
 * those given, and each part whose content or sign-off differs from the last revision. `versions` names the mockup
 * versions the turn drew, by screen.
 * @param {object} session
 * @param {{ by: 'planner' | 'designer' | 'you', what: string, costUsd?: number, parts?: string[],
 *   versions?: Record<string, number>, restored?: number }} entry
 */
export function revise(session, { by, what, costUsd = 0, parts = [], versions = {}, restored }) {
  const revisions = list(session.revisions);
  const prev = revisions.at(-1)?.snap ?? {};
  const last = lastLens(session);
  // The first revision of a session saved before revisions has nothing to compare with: its parts are those given.
  const first = revisions.length === 0 && parts.length > 0;
  const touched = PARTS.filter(
    (part) =>
      parts.includes(part) ||
      (!first && changesOf(prev, session, part, last).length > 0) ||
      (!first && LENS_PARTS.includes(part) && stable(prev.signoff?.[part]) !== stable(session.signoff?.[part])),
  );
  const revision = {
    n: nextRev(session),
    at: new Date().toISOString(),
    by,
    what: String(what ?? '')
      .replaceAll(/\s+/gu, ' ')
      .trim()
      .slice(0, 200),
    parts: touched,
    costUsd: Number(costUsd) || 0,
    ...(restored ? { restored } : {}),
    snap: snapOf(session, { ...prev.versions, ...versions }),
  };
  return { ...session, revisions: [...revisions, revision] };
}

/** Revision `n` of `session`, or null. */
export const revisionOf = (session, n) => list(session.revisions).find((r) => r.n === Number(n)) ?? null;

/** The impact fields of each lens. */
const IMPACT_FIELDS = {
  story: ['story', 'places', 'ways'],
  code: ['files', 'interfaces', 'deps', 'assets'],
  ui: ['screens', 'components'],
};

const EMPTY_IMPACT = {
  story: { text: '', category: '', stories: [] },
  places: [],
  ways: [],
  files: [],
  interfaces: [],
  deps: [],
  assets: [],
  screens: [],
  components: [],
  decisions: [],
};

/**
 * The fields of `session` with `parts` copied back from snapshot `snap`. The interview brings back the questions, the
 * outline and the draft; a lens its items of the impact and its signature; UI the approved versions and their checks
 * too; the last lens the decisions of the impact and their choices. With every part, the whole snapshot comes back.
 */
export function restoredFields(session, snap, parts) {
  if (PARTS.every((part) => parts.includes(part))) {
    const fields = Object.fromEntries(SNAP.map((k) => [k, snap[k] ?? undefined]));
    return { ...fields, impact: snap.impact ?? null, signoff: snap.signoff ?? {} };
  }
  const out = {};
  if (parts.includes('interview')) {
    Object.assign(out, {
      decisions: snap.decisions ?? [],
      outline: snap.outline ?? [],
      draft: snap.draft ?? null,
      edits: snap.edits ?? undefined,
    });
  }
  const lenses = LENS_PARTS.filter((lens) => parts.includes(lens));
  if (lenses.length === 0) {
    return out;
  }
  const last = lastLens(session);
  const from = snap.impact ?? EMPTY_IMPACT;
  const impact = { ...(session.impact ?? EMPTY_IMPACT) };
  for (const lens of lenses) {
    for (const field of IMPACT_FIELDS[lens]) {
      impact[field] = from[field] ?? EMPTY_IMPACT[field];
    }
  }
  if (lenses.includes(last)) {
    impact.decisions = from.decisions ?? [];
    out.choices = snap.choices ?? {};
  }
  if (lenses.includes('ui')) {
    Object.assign(out, {
      approved: snap.approved ?? {},
      checks: snap.checks ?? {},
      checkDropped: snap.checkDropped ?? {},
    });
  }
  const signoff = { ...session.signoff };
  for (const lens of lenses) {
    if (snap.signoff?.[lens] === undefined) {
      delete signoff[lens];
    } else {
      signoff[lens] = snap.signoff[lens];
    }
  }
  return { ...out, impact: session.impact || snap.impact ? impact : null, signoff };
}

/** The parts named by `part`: one part, or every part when it is empty. */
export function partsArg(part) {
  if (part === undefined || part === null || part === '') {
    return PARTS;
  }
  return PARTS.includes(part) ? [part] : null;
}

/** The sign-offs of snapshot `snap`, by lens with a signature: `signed`, or `changed` when its content moved on. */
function signedAt(snap, last) {
  const out = {};
  for (const lens of LENS_PARTS) {
    if (snap && signatureOf(snap, lens)) {
      out[lens] = isSigned(snap, lens, last) ? 'signed' : 'changed';
    }
  }
  return out;
}

/**
 * What `session` shows of its revisions and signatures (SPEC 5.12): the revisions without their snapshots, the
 * newest revision `rev`, `signoff` as booleans (signed and not changed since), and `signatures`: for each lens with a
 * signature, `signedAt` (its revision, null for an old sign-off), `changed` and `changes` (what changed since). Each
 * revision carries `signed`: by lens, `signed` when the lens was signed at that revision and `changed` when it had a
 * signature that its content no longer matched.
 */
export function revisionsFor(session) {
  const revisions = list(session.revisions);
  const last = lastLens(session);
  const signatures = {};
  for (const lens of LENS_PARTS) {
    const sig = signatureOf(session, lens);
    if (!sig) {
      continue;
    }
    const changed = sig.hash !== null && sig.hash !== lensHash(session, lens);
    const then = sig.at === null ? null : revisionOf(session, sig.at)?.snap;
    signatures[lens] = {
      signedAt: sig.at,
      changed,
      changes: changed && then ? changesOf(then, session, lens, last) : [],
    };
  }
  return {
    revisions: revisions.map(({ snap, ...r }) => ({ ...r, signed: signedAt(snap, last) })),
    rev: revisions.at(-1)?.n ?? 0,
    signoff: signedMap(session),
    signatures,
  };
}

/**
 * Revision `from` of `session` compared with revision `to` (the plan as it stands when null), part by part: the
 * changes, and for a lens whether it was signed then and is signed now.
 */
export function compare(session, from, to = null) {
  const a = revisionOf(session, from);
  const b = to === null ? null : revisionOf(session, to);
  if (!a || (to !== null && !b)) {
    return null;
  }
  const now = b ? b.snap : session;
  const last = lastLens(session);
  const parts = Object.fromEntries(
    PARTS.map((part) => {
      const changes = changesOf(a.snap, now, part, last);
      if (!LENS_PARTS.includes(part)) {
        return [part, { changes }];
      }
      const signed = (snap) => isSigned(snap, part, last);
      return [part, { changes, signedThen: signed(a.snap), signedNow: signed(now) }];
    }),
  );
  const versions = {
    was: a.snap.versions ?? {},
    now: b ? (b.snap.versions ?? {}) : (list(session.revisions).at(-1)?.snap.versions ?? {}),
  };
  return { from: a.n, to: b ? b.n : null, parts, versions };
}
