import { createHash } from 'node:crypto';
import { pastScope, showsOf } from './plan-stations.mjs';
import { mergedDraft } from './webui-plan-edit.mjs';
import { screensFor } from './webui-mockups.mjs';

export const PARTS = ['interview', 'story', 'code', 'ui'];

const LENS_PARTS = ['story', 'code', 'ui'];

const list = (value) => (Array.isArray(value) ? value : []);

export function oneLine(value, max = 120) {
  const line = String(value ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  if (line.length <= max) {
    return line;
  }
  const cut = line.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:.]+$/u, '')}…`;
}

export const questionOf = (decisions, id) => list(decisions).find((d) => d.id === id)?.question || id;

export const questionsOf = (decisions, ids) => oneLine(ids.map((id) => questionOf(decisions, id)).join(' '));

export function answeredWords(decisions, ids) {
  return `${ids.length > 1 ? `Answered ${ids.length} questions` : 'Answered'}: ${questionsOf(decisions, ids)}`;
}

const plain = (one) => {
  const { ok: _ok, why: _why, read: _read, fresh: _fresh, ...rest } = one ?? {};
  return rest;
};

const lastLens = (session) => (screensFor(session).length > 0 ? 'ui' : 'code');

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

const kindsOf = (part, last) =>
  Object.entries(KINDS).filter(([, k]) => k.part === part || (k.part === 'last' && part === last));

function contentOf(snap, part, last) {
  return Object.fromEntries(
    kindsOf(part, last).map(([kind, k]) => [kind, new Map(k.of(snap ?? {}).map((one) => [String(k.key(one)), one]))]),
  );
}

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

function hashOf(snap, part, last) {
  const content = Object.entries(contentOf(snap, part, last)).map(([kind, items]) => [
    kind,
    [...items.entries()].toSorted(([a], [b]) => a.localeCompare(b)),
  ]);
  return createHash('sha256').update(stable(content)).digest('hex').slice(0, 16);
}

export const lensHash = (session, lens, last = lastLens(session)) => hashOf(session, lens, last);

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

function signatureOf(session, lens) {
  const sig = session?.signoff?.[lens];
  if (sig === true) {
    return { at: null, hash: null };
  }
  return sig && typeof sig === 'object' ? { at: sig.at ?? null, hash: sig.hash ?? null } : null;
}

export function isSigned(session, lens, last = lastLens(session)) {
  const sig = signatureOf(session, lens);
  if (!sig) {
    return false;
  }
  return sig.hash === null || sig.hash === lensHash(session, lens, last);
}

export const signedMap = (session) => Object.fromEntries(LENS_PARTS.map((lens) => [lens, isSigned(session, lens)]));

export const signature = (session, lens) => ({ at: nextRev(session), hash: lensHash(session, lens) });

export const withoutOld = (signoff, lenses = LENS_PARTS) =>
  Object.fromEntries(Object.entries(signoff ?? {}).filter(([lens, sig]) => !(lenses.includes(lens) && sig === true)));

export const nextRev = (session) => (list(session?.revisions).at(-1)?.n ?? 0) + 1;

export function scopeHash(session) {
  const { draft } = session;
  const shows = showsOf(session);
  return createHash('sha256')
    .update(stable([draft?.title ?? '', draft?.body ?? '', ...(shows ? [shows] : [])]))
    .digest('hex')
    .slice(0, 16);
}

export function scopeState(session) {
  const { scope } = session ?? {};
  if (scope) {
    return scope.hash === scopeHash(session) ? 'approved' : 'changed';
  }
  return scope === undefined && pastScope(session ?? {}) ? 'approved' : 'open';
}

const SNAP = [
  'decisions',
  'outline',
  'draft',
  'edits',
  'impact',
  'choices',
  'approved',
  'checks',
  'checked',
  'checkDropped',
  'scope',
  'shows',
  'sure',
];

function snapOf(session, versions) {
  const snap = Object.fromEntries(SNAP.map((k) => [k, session[k] ?? null]));
  return { ...snap, signoff: session.signoff ?? {}, versions };
}

export const REPLY_MAX = 2000;

export function revise(
  session,
  { by, what, ask, attach, reply, costUsd = 0, parts = [], versions = {}, restored, drafted = false, tookBack },
) {
  const revisions = list(session.revisions);
  const prev = revisions.at(-1)?.snap ?? {};
  const last = lastLens(session);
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
    ...(ask ? { ask: String(ask) } : {}),
    ...(attach?.length > 0 ? { attach } : {}),
    ...(reply ? { reply: String(reply).trim().slice(0, REPLY_MAX) } : {}),
    parts: touched,
    costUsd: Number(costUsd) || 0,
    ...(restored ? { restored } : {}),
    ...(drafted ? { drafted: true } : {}),
    ...(tookBack ? { tookBack } : {}),
    snap: snapOf(session, { ...prev.versions, ...versions }),
  };
  return { ...session, revisions: [...revisions, revision] };
}

export function approvalBefore(session, screen) {
  const steps = [];
  for (const [at, { snap, tookBack }] of list(session.revisions).entries()) {
    const version = snap?.approved?.[screen] ?? null;
    if (version === (steps.at(-1)?.version ?? null)) {
      continue;
    }
    if (tookBack === screen) {
      steps.pop();
    } else if (version === null) {
      steps.length = 0;
    } else {
      steps.push({ version, at });
    }
  }
  const [was, last] = steps.slice(-2);
  if (!last || last.version !== session.approved?.[screen]) {
    return null;
  }
  const { checks, checkDropped } = session.revisions[last.at].snap;
  const { checked } = session.revisions[last.at - 1].snap;
  return {
    version: was.version,
    checks: checks?.[screen],
    dropped: checkDropped?.[screen],
    checked: checked?.[screen],
  };
}

const LENS_NAME = { story: 'UX', code: 'Architecture', ui: 'UI' };

function draftedAt(session) {
  const all = list(session.revisions);
  const cut = (r) => list(r?.snap?.draft?.tickets).length > 0;
  return all.findLast((r) => r.drafted && cut(r)) ?? all.findLast((r, i) => cut(r) && !cut(all[i - 1])) ?? null;
}

function changeLine({ kind, key, change, now }) {
  if (kind === 'decision') {
    return `chose "${now?.choice ?? 'nothing'}" for "${now?.question ?? key}"`;
  }
  if (kind === 'mockup') {
    return now?.approved ? `approved mockup ${key} v${now.approved}` : `took back the mockup ${key}`;
  }
  if (kind === 'story') {
    return `the story now reads: ${String(now?.text ?? '').slice(0, 300)}`;
  }
  return `${change} ${kind} ${key}`;
}

const STALE_LINES = 60;

const alters = ({ kind, was, now }) => kind !== 'mockup' || Boolean(was?.approved && now?.approved);

export function staleOf(session) {
  const base = list(session?.draft?.tickets).length > 0 ? draftedAt(session) : null;
  if (!base?.snap) {
    return null;
  }
  const last = lastLens(session);
  const changed = LENS_PARTS.map((lens) => [lens, changesOf(base.snap, session, lens, last).filter(alters)]).filter(
    ([, changes]) => changes.length > 0,
  );
  if (changed.length === 0) {
    return null;
  }
  const lines = changed.flatMap(([lens, changes]) => changes.map((one) => `${LENS_NAME[lens]}: ${changeLine(one)}`));
  return {
    since: base.n,
    parts: changed.map(([lens]) => lens),
    count: lines.length,
    lines: lines.slice(0, STALE_LINES),
  };
}

export const revisionOf = (session, n) => list(session.revisions).find((r) => r.n === Number(n)) ?? null;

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

export function restoredFields(session, snap, parts) {
  if (PARTS.every((part) => parts.includes(part))) {
    const fields = Object.fromEntries(SNAP.map((k) => [k, snap[k] ?? undefined]));
    const scope = session.scope === undefined ? undefined : (snap.scope ?? null);
    return { ...fields, scope, impact: snap.impact ?? null, signoff: snap.signoff ?? {} };
  }
  const out = {};
  if (parts.includes('interview')) {
    Object.assign(out, {
      decisions: snap.decisions ?? [],
      outline: snap.outline ?? [],
      draft: snap.draft ?? null,
      edits: snap.edits ?? undefined,
      shows: snap.shows ?? undefined,
      sure: snap.sure ?? undefined,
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
      checked: snap.checked ?? {},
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

export function partsArg(part) {
  if (part === undefined || part === null || part === '') {
    return PARTS;
  }
  return PARTS.includes(part) ? [part] : null;
}

function signedAt(snap, last) {
  const out = {};
  for (const lens of LENS_PARTS) {
    if (snap && signatureOf(snap, lens)) {
      out[lens] = isSigned(snap, lens, last) ? 'signed' : 'changed';
    }
  }
  return out;
}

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
    scopeState: scopeState(session),
    signoff: signedMap(session),
    signatures,
  };
}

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
