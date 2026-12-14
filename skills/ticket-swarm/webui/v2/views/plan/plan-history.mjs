// The History of a plan session (SPEC 5.5): the stage of the whole plan, opened from the rail, with one line per
// revision and one revision compared with now, part by part, with Restore and "Only <Part> back to rN"; and the
// History tab of one part, with Compare and Restore on each revision and, on UI, each version of each mockup with its
// parent and Restore. Nothing here deletes: a restore copies a revision, or a version, forward. `fx` is what the
// frame reads and does (`plan.mjs`); every part is optional.
import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { latestOf } from './plan-mockups.mjs';
import { glyph, mark, partName, partsOf } from './plan-rail.mjs';
import { seg } from './plan-stages.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const money = (usd) => `$${(Number(usd) || 0).toFixed(2)}`;

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

/** The time of revision `r`, as `HH:MM` on the clock of the page; empty when it has none. */
export function clock(r) {
  const at = new Date(r?.at ?? '');
  if (Number.isNaN(at.getTime())) {
    return '';
  }
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/** Who made a revision, as the stage names them. */
const byName = (by) => (by === 'you' ? 'You' : by === 'designer' ? 'Designer' : 'Planner');

/** The revisions of `session` that changed part `part` (every revision with none), newest first. */
export const revisionsOf = (session, part = null) =>
  list(session.revisions)
    .filter((r) => !part || list(r.parts).includes(part))
    .toReversed();

/** The newest revision of `session`: the plan as it stands. */
const nowOf = (session) => Number(session.rev) || list(session.revisions).at(-1)?.n || 0;

/** A value of a field, on one line. */
const shown = (v) => (v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** The fields of an item that differ between its signed and its present form, as `field: was → now`. */
export function diffLines(was, now) {
  if (!was || !now) {
    return [was ? `was ${shown(was.note ?? was.name ?? was.path ?? was)}` : `new: ${shown(now?.note ?? now)}`];
  }
  const keys = [...new Set([...Object.keys(was), ...Object.keys(now)])];
  return keys.filter((k) => shown(was[k]) !== shown(now[k])).map((k) => `${k}: ${shown(was[k])} → ${shown(now[k])}`);
}

/** What one change says on one line: a new item, an item taken out, or its first field that changed. */
export function changeLine(c) {
  if (c.change === 'added') {
    return `a new ${c.kind}${c.now?.note ? `: ${c.now.note}` : ''}`;
  }
  if (c.change === 'removed') {
    return `taken out${c.was?.note ? `: ${c.was.note}` : ''}`;
  }
  return diffLines(c.was, c.now)[0] ?? 'changed';
}

/** A line of a diff cut to `max` characters, so a long text stays on a few lines. */
const clip = (line, max = 160) => (line.length > max ? `${line.slice(0, max - 1)}…` : line);

/** What the changes of one part say on one line: `2 files changed, 1 interface new`. */
export function changesLine(changes) {
  const counts = new Map();
  for (const c of list(changes)) {
    const key = `${c.kind}\u0000${c.change}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const word = { added: 'new', removed: 'taken out', changed: 'changed' };
  return [...counts]
    .map(([key, n]) => {
      const [kind, change] = key.split('\u0000');
      return `${plural(n, kind)} ${word[change] ?? change}`;
    })
    .join(', ');
}

/** Where a lens stood with its signature, then and now: `signed then, signed now`. */
const signedLine = ({ signedThen, signedNow }) =>
  `${signedThen ? 'signed' : 'not signed'} then, ${signedNow ? 'signed now' : 'not signed now'}`;

/** The versions of the mockups that differ between `was` and `now`, one per screen: `Home v1 → v3`. */
function versionMoves(session, versions) {
  const was = versions?.was ?? {};
  const now = versions?.now ?? {};
  const titles = new Map(list(session.screens).map((one) => [one.id, one.title]));
  return [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((screen) => was[screen] !== now[screen])
    .map(
      (screen) =>
        `${titles.get(screen) ?? screen} ${was[screen] ? `v${was[screen]}` : 'none'} → v${now[screen] ?? '—'}`,
    );
}

/** The versions of the mockups that differ between `was` and `now`, on one line: `Home v1 → v3`. */
export const versionsLine = (session, versions) => versionMoves(session, versions).join(', ');

/**
 * What changed in part `part` between revision `cmp.from` and now, one entry per item: `{ title, line, lines }`, the
 * item, its change on one line and the fields that differ. On UI the versions of the mockups come first.
 */
export function diffOf(session, cmp, part) {
  const moves = part === 'ui' ? versionMoves(session, cmp?.versions) : [];
  const changes = list(cmp?.parts?.[part]?.changes);
  return [
    ...moves.map((line) => ({ title: 'mockup', line, lines: [] })),
    ...changes.map((c) => ({
      title: `${c.kind} ${c.kind === 'file' || c.kind === 'asset' ? c.key.split('/').pop() : c.key}`,
      line: clip(changeLine(c)),
      lines:
        c.change === 'changed'
          ? diffLines(c.was, c.now)
              .slice(1)
              .map((one) => clip(one))
          : [],
    })),
  ];
}

/** What the ask bar of the History sends to the planner: a question about revision `rev` compared with now. */
export const historyAsk = (rev, text) =>
  rev
    ? `A question about the History, r${rev} compared with now (answer it; change the draft only if it asks): ${text}`
    : `A question about the History of the plan (answer it; change the draft only if it asks): ${text}`;

/**
 * One card per part of revision `rev` compared with now (`cmp` is the answer of `GET /plan/compare`): what changed
 * and, for a lens, where it stood with its signature; as `{ part, kind, line, changed }`.
 */
export function compareCards(session, cmp) {
  return partsOf(session).map((part) => {
    const one = cmp?.parts?.[part] ?? { changes: [] };
    const versions = part === 'ui' ? versionsLine(session, cmp?.versions) : '';
    const changed = list(one.changes).length > 0 || versions !== '';
    const what = [changesLine(one.changes), versions].filter(Boolean).join(', ') || 'the same';
    const signed = 'signedThen' in one ? `: ${signedLine(one)}` : '';
    return { part, kind: changed ? 'changed' : 'done', line: `${what}${signed}`, changed };
  });
}

// ---- The stage of the whole plan

/**
 * A part of a revision on its row: its name, and a check when the part was signed at that revision (an open check
 * when it had a signature its content no longer matched).
 */
function partChip(r, part) {
  const signed = r.signed?.[part];
  const title =
    signed === 'signed'
      ? `${partName(part)} was signed at r${r.n}`
      : signed === 'changed'
        ? `${partName(part)} changed since it was signed, at r${r.n}`
        : `${partName(part)} was not signed at r${r.n}`;
  return h(
    'span',
    { class: 'ph-part', 'data-signed': signed ?? null, title },
    signed ? mark(signed === 'signed' ? 'done' : 'changed') : null,
    partName(part),
  );
}

/** One line of the revision table: its number, time, who, what, the parts it changed and its cost. */
function revisionRow(session, fx, r) {
  const picked = fx.histRev === r.n;
  const now = r.n === nowOf(session);
  const row = h(
    'tr',
    { 'data-rev': String(r.n), 'aria-selected': String(picked), class: picked ? 'ph-picked' : null },
    h(
      'td',
      {},
      button(
        `rev:${r.n}`,
        () => fx.histPick?.(picked ? null : r.n),
        { class: 'ph-rev', 'aria-pressed': String(picked), title: `Compare r${r.n} with now` },
        `r${r.n}`,
      ),
    ),
    h('td', { class: 'ph-time' }, clock(r)),
    h(
      'td',
      { class: 'ph-by' },
      r.by === 'you'
        ? null
        : orb({ role: r.by === 'designer' ? 'designer' : 'planner', model: 'opus', size: 14, still: true }),
      byName(r.by),
    ),
    h(
      'td',
      { class: 'ph-what' },
      r.what || '—',
      r.restored ? h('small', {}, ` · restored r${r.restored}`) : null,
      now ? h('span', { class: 'ph-tag', 'data-kind': 'now' }, 'now') : null,
      picked && !now ? h('span', { class: 'ph-tag' }, 'compared with now') : null,
    ),
    h('td', { class: 'ph-parts' }, ...list(r.parts).map((part) => partChip(r, part))),
    h('td', { class: 'ph-cost' }, r.costUsd ? money(r.costUsd) : '—'),
  );
  return row;
}

/** The side of the stage: revision `fx.histRev` compared with now, part by part, and the restores it offers. */
function compareSide(session, fx) {
  const rev = fx.histRev;
  if (!rev) {
    return [h('p', { class: 'pf-note' }, 'Pick a revision to compare it with now.')];
  }
  const cmp = fx.histData?.from === rev ? fx.histData : null;
  const head = h('h3', {}, `r${rev} compared with now`);
  if (fx.histError) {
    return [head, h('p', { class: 'pf-note', role: 'status' }, fx.histError)];
  }
  if (!cmp) {
    return [head, h('p', { class: 'pf-note' }, `Reading r${rev}…`)];
  }
  const cards = compareCards(session, cmp);
  const moved = cards.filter((c) => c.changed);
  const next = nowOf(session) + 1;
  const out = [
    head,
    ...cards.map((c) => {
      const key = `cmp:${c.part}:${rev}`;
      const open = c.changed && fx.openDiff === key;
      const items = open ? diffOf(session, cmp, c.part) : [];
      return h(
        'div',
        { class: 'pf-card', 'data-kind': c.kind, 'data-item': `cmp:${c.part}` },
        mark(c.kind),
        h(
          'div',
          { class: 'pf-card-text' },
          h('b', {}, partName(c.part)),
          h('span', {}, c.line),
          open
            ? h(
                'ul',
                { class: 'pf-diff', 'data-item': `cmp-lines:${c.part}` },
                ...items.map((one) =>
                  h(
                    'li',
                    {},
                    h('b', {}, one.title),
                    ` ${one.line}`,
                    one.lines.length > 0 ? h('ul', {}, ...one.lines.map((line) => h('li', {}, line))) : null,
                  ),
                ),
              )
            : null,
        ),
        c.changed
          ? button(
              `cmp-diff:${c.part}`,
              () => fx.diffTo?.(open ? null : key),
              {
                class: 'pf-diff-link',
                'aria-expanded': String(open),
                title: `What changed in ${partName(c.part)} between r${rev} and now`,
              },
              open ? 'Hide' : 'Diff',
            )
          : null,
      );
    }),
  ];
  if (moved.length === 0) {
    out.push(h('p', { class: 'pf-note' }, `The plan is as it stood at r${rev}: nothing to restore.`));
    return out;
  }
  out.push(
    h(
      'div',
      { class: 'ph-restores' },
      button(
        `restore-rev:${rev}`,
        () => fx.restore?.({ rev }),
        { class: 'pf-restore', disabled: fx.saving ? true : null },
        glyph('undo'),
        `Restore r${rev}`,
      ),
      ...moved.map((c) =>
        button(
          `restore-part:${c.part}:${rev}`,
          () => fx.restore?.({ rev, part: c.part }),
          { class: 'pf-restore', disabled: fx.saving ? true : null },
          `Only ${partName(c.part)} back to r${rev}`,
        ),
      ),
    ),
    h(
      'p',
      { class: 'pf-note' },
      `Restore makes r${next} a copy of r${rev}. r${rev + 1} to r${nowOf(session)} stay in this list: nothing is ` +
        'deleted, and no turn runs or is paid again.',
    ),
  );
  return out;
}

/** The History of the whole plan, in place of the stage: the revision table and one revision compared with now. */
export function historyStage(session, fx = {}) {
  const parts = partsOf(session);
  const filter = parts.includes(fx.histPart) ? fx.histPart : null;
  const rows = revisionsOf(session, filter);
  const all = list(session.revisions);
  const total = all.reduce((n, r) => n + (Number(r.costUsd) || 0), 0);
  return h(
    'section',
    { class: 'pf-stage ph', 'aria-label': 'History of the plan' },
    h(
      'header',
      { class: 'pf-head' },
      h('h2', {}, 'History of the plan'),
      h(
        'span',
        { class: 'pf-summary' },
        all.length > 0 ? `${plural(all.length, 'revision')} · r${nowOf(session)} is now` : 'no revision yet',
      ),
      h(
        'div',
        { class: 'pf-actions' },
        seg('Parts', [['all', 'All parts'], ...parts.map((part) => [part, partName(part)])], filter ?? 'all', (key) =>
          fx.histFilter?.(key === 'all' ? null : key),
        ),
        button('history-close', () => fx.historyClose?.(), { class: 'pf-act' }, '× Close'),
      ),
    ),
    h(
      'div',
      { class: 'pf-work' },
      h(
        'div',
        { class: 'pf-main' },
        fx.histNote ?? null,
        rows.length > 0
          ? h(
              'table',
              { class: 'ph-table', 'data-item': 'revisions' },
              h(
                'thead',
                {},
                h(
                  'tr',
                  {},
                  ...['Rev', 'Time', 'By', 'What changed', 'Parts', 'Cost'].map((t) => h('th', { scope: 'col' }, t)),
                ),
              ),
              h('tbody', {}, ...rows.map((r) => revisionRow(session, fx, r))),
            )
          : h('p', { class: 'pf-note' }, filter ? `No revision changed ${partName(filter)}.` : 'No revision yet.'),
        h(
          'p',
          { class: 'ph-foot' },
          h(
            'span',
            {},
            'Every turn and every signature is a revision. Each part keeps its own History too; this is all of them ' +
              'in one list.',
          ),
          h('b', {}, money(total)),
        ),
      ),
      h(
        'aside',
        { class: 'pf-side', 'aria-label': 'Compared with now' },
        h('div', { class: 'pf-side-body' }, ...compareSide(session, fx)),
      ),
    ),
    fx.histDock ?? null,
  );
}

// ---- The History tab of one part

/** The versions of each mockup, newest first, each with its parent, its cost and Restore; for the UI tab. */
function versionLists(session, fx) {
  const titles = new Map(list(session.screens).map((one) => [one.id, one.title]));
  const drawn = list(session.mockups).filter((m) => list(m.versions).length > 0);
  if (drawn.length === 0) {
    return [];
  }
  return [
    h('h3', {}, 'Versions of the mockups'),
    ...drawn.map((m) => {
      const newest = latestOf(m);
      return h(
        'div',
        { class: 'ph-versions', 'data-screen': m.screen },
        h('b', {}, titles.get(m.screen) ?? m.screen),
        h(
          'ol',
          { 'data-item': `versions:${m.screen}` },
          ...list(m.versions)
            .toReversed()
            .map((v) =>
              h(
                'li',
                { 'data-v': String(v.version) },
                h('b', {}, `v${v.version}`),
                h(
                  'span',
                  { class: 'ph-parent' },
                  v.restored
                    ? ` restored from v${v.parent}`
                    : v.parent
                      ? ` drawn from v${v.parent}`
                      : ' the first draw',
                ),
                v.costUsd ? h('small', {}, ` · ${money(v.costUsd)}`) : null,
                m.approved === v.version ? h('span', { class: 'ph-tag', 'data-kind': 'done' }, 'approved') : null,
                v.version === newest
                  ? h('span', { class: 'ph-tag', 'data-kind': 'now' }, 'newest')
                  : button(
                      `restore-v:${m.screen}:${v.version}`,
                      () => fx.restoreVersion?.(m.screen, v.version),
                      {
                        class: 'pf-link',
                        disabled: fx.saving || m.running ? true : null,
                        title: `Copy v${v.version} forward as v${newest + 1}; no turn runs`,
                      },
                      'Restore',
                    ),
              ),
            ),
        ),
      );
    }),
    h('p', { class: 'pf-note' }, 'Restore copies a version forward as the newest one, free; nothing is deleted.'),
  ];
}

/**
 * The History tab of part `part`: its revisions, newest first, each with Compare (the History of the plan, at that
 * revision) and Restore (the part as it stood after it); on UI, the versions of the mockups after them.
 */
export function partHistory(session, fx, part) {
  const turns = revisionsOf(session, part);
  // The part's newest revision is the part as it stands: a later one changed other parts only.
  const now = turns[0]?.n;
  const name = partName(part);
  const out =
    turns.length > 0
      ? [
          h('h3', {}, `${name} · ${plural(turns.length, 'revision')}`),
          h(
            'ol',
            { class: 'pf-history-list', 'data-item': 'history-list' },
            ...turns.map((r) =>
              h(
                'li',
                { 'data-rev': String(r.n) },
                h('b', {}, `r${r.n}`),
                h('span', {}, ` ${byName(r.by)} · ${r.what || '—'}`),
                r.costUsd ? h('small', {}, ` ${money(r.costUsd)}`) : null,
                h(
                  'span',
                  { class: 'ph-links' },
                  ...(r.n === now
                    ? [h('span', { class: 'ph-tag', 'data-kind': 'now' }, 'now')]
                    : [
                        button(
                          `compare-rev:${r.n}`,
                          () => fx.historyOpen?.(r.n, part),
                          { class: 'pf-link' },
                          'Compare',
                        ),
                        button(
                          `restore-rev:${part}:${r.n}`,
                          () => fx.restore?.({ rev: r.n, part }),
                          {
                            class: 'pf-link',
                            disabled: fx.saving ? true : null,
                            title: `${name} as it stood at r${r.n}, as a new revision`,
                          },
                          'Restore',
                        ),
                      ]),
                ),
              ),
            ),
          ),
        ]
      : [h('p', { class: 'pf-note' }, 'No revision of this part yet.')];
  return part === 'ui' ? [...out, ...versionLists(session, fx)] : out;
}
