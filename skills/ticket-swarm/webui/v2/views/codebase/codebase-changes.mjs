import { rowsOf } from './codebase-box.mjs';
import { isHint } from './codebase-findings.mjs';
import { NO_PANEL, goWith, hashWith, plural, sizeLine } from './codebase-head.mjs';
import { findingsOf } from './codebase-lens.mjs';
import { boxHead, foldEl, segOf } from '../../shell/canvas-kit.mjs';
import { h } from '../../shell/dom.mjs';
import { branchQuery } from '../../shell/branch-menu.mjs';
import { failureOf } from '../../shell/failure.mjs';

const SINCE = [
  ['branch', 'Branch', 'What this branch adds to the default branch, with what is not committed'],
  ['day', 'Day', 'The last 24 hours'],
  ['week', 'Week', 'The last 7 days'],
];
const ROWS = 12;
const PROBLEMS = 8;
const APART = 'Not drawn on the map';
const state = { key: null, files: null, problems: null, error: null, redraw: () => {} };

const number = (value) => value.toLocaleString('en-US');

export function shortNumber(value) {
  return value < 10000 ? number(value) : `${Math.round(value / 1000)}k`;
}

const summed = (list) =>
  list.reduce((sum, one) => ({ added: sum.added + one.added, removed: sum.removed + one.removed }), {
    added: 0,
    removed: 0,
  });

export function changesOn(world, { files = [], fresh = [] }) {
  const drawn = new Map(files.map((file) => [file.path, file]));
  const parts = new Map();
  const placed = new Set();
  for (const part of world.parts) {
    const own = part.areas.flatMap((area) => area.files.map((file) => drawn.get(file.path)).filter(Boolean));
    own.forEach((file) => placed.add(file.path));
    if (own.length > 0) {
      parts.set(part.name, { ...summed(own), files: own });
    }
  }
  const pairs = fresh.flatMap((one) => one.pairs ?? []).map((pair) => pair.join('\n'));
  return {
    files: drawn,
    parts,
    apart: files.filter((file) => !placed.has(file.path)),
    pairs,
    total: { ...summed(files), files: files.length },
  };
}

export function changedWorld(world, changes) {
  const fresh = new Set(changes.pairs);
  const broken = (part) =>
    part.areas
      .flatMap((area) => area.files)
      .reduce((sum, file) => sum + changes.pairs.filter((pair) => pair.startsWith(`${file.path}\n`)).length, 0);
  const folded = world.parts.filter((part) => part.folded).map((part) => changes.parts.get(part.name));
  return {
    ...world,
    pins: [],
    fold: world.fold ? { ...world.fold, delta: summed(folded.filter(Boolean)) } : null,
    parts: world.parts.map((part) => {
      const n = fresh.size > 0 ? broken(part) : 0;
      const badges =
        n > 0 ? [{ id: 'ban', n, says: `${part.name} has ${plural(n, 'new import')} that a rule forbids` }] : [];
      return Object.assign({}, part, { badges, delta: changes.parts.get(part.name) ?? null });
    }),
  };
}

export function freshFindings(snapshot, fresh) {
  const found = findingsOf(snapshot, 'structure').filter((one) => !isHint(one));
  return fresh.flatMap(({ id, pairs }) => {
    const finding = found.find((one) => one.id === id);
    if (!finding) {
      return [];
    }
    return [
      pairs
        ? { ...finding, pairs, files: [...new Set(pairs.flat())], measure: plural(pairs.length, 'new import') }
        : finding,
    ];
  });
}

async function read(query, problems) {
  const response = await fetch(`/codebase/changes${query}${problems ? '&problems=on' : ''}`);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  return body;
}

async function step(key, query, problems) {
  try {
    const body = await read(query, problems);
    if (state.key === key) {
      state[problems ? 'problems' : 'files'] = body;
    }
  } catch (error) {
    if (state.key === key) {
      state.error = failureOf(error);
    }
  }
  if (state.key === key) {
    state.redraw();
  }
  return state.key === key && state.error === null;
}

async function load(key, query) {
  Object.assign(state, { key, error: null, problems: null });
  if (await step(key, query, false)) {
    await step(key, query, true);
  }
}

export function changesFor(snapshot, since, redraw) {
  state.redraw = redraw;
  const key = [snapshot.branch ?? '', snapshot.sha, since ?? ''].join('\n');
  if (state.key !== key) {
    const query = new URLSearchParams(branchQuery({ query: snapshot.branch ?? null }).replace(/^\?/u, ''));
    if (since) {
      query.set('since', since);
    }
    query.set('sha', snapshot.sha);
    void load(key, `?${query}`);
  }
  return {
    data: state.files,
    fresh: state.problems?.fresh ?? null,
    fixed: state.problems?.fixed ?? 0,
    error: state.error,
    key: `${state.key}\n${state.files?.sha}\n${state.files?.since}\n${state.problems !== null}\n${state.error}`,
  };
}

export function changeLook({ data, fresh, error }) {
  if (error) {
    return { n: 0, tone: 'red', none: 'Not read' };
  }
  if (!data) {
    return { n: 0, tone: null, none: 'Reading the changes…' };
  }
  const problems = (fresh ?? []).length;
  if (problems > 0) {
    return { n: problems, tone: 'red', words: problems === 1 ? 'new problem' : 'new problems', none: '' };
  }
  return { n: data.files.length, tone: null, mark: 'changes', words: 'files changed', none: 'Nothing changed' };
}

export const deltaEl = ({ added, removed }) =>
  h(
    'span',
    { class: 'cb-delta' },
    added > 0 ? h('b', { 'data-tone': 'green' }, `+${number(added)}`) : null,
    removed > 0 ? h('b', { 'data-tone': 'red' }, `−${number(removed)}`) : null,
  );

function fileRow(file, open) {
  const name = file.path.split('/').at(-1);
  return h(
    'li',
    {},
    open && !file.deleted
      ? h('a', { href: hashWith({ ...NO_PANEL, file: file.path }), title: file.path }, name)
      : h('span', { title: file.path }, file.deleted ? h('s', {}, name) : name),
    deltaEl(file),
  );
}

function groupFold(name, files, open) {
  const rows = files.slice(0, ROWS).map((file) => fileRow(file, open));
  const el = foldEl(
    { class: 'kit-fold', 'data-change': name },
    { mark: 'folder', title: name },
    ...rowsOf(rows, files.length - rows.length),
  );
  el.querySelector('summary small').replaceChildren(deltaEl(summed(files)));
  return el;
}

function sentenceOf({ since, main, commits, files }) {
  const when = {
    branch: `not in ${main ?? 'the default branch'} yet`,
    day: 'in the last 24 hours',
    week: 'in the last 7 days',
  };
  return `${plural(files.length, 'file')} in ${plural(commits, 'commit')}, ${when[since]}.`;
}

function problemItems(snapshot, { fresh, fixed }, rowOf) {
  if (fresh === null) {
    return [h('p', { class: 'cb-say' }, 'Looking for new problems…')];
  }
  const rows = freshFindings(snapshot, fresh);
  const solved = fixed > 0 ? ` ${plural(fixed, 'old one')} ${fixed === 1 ? 'is' : 'are'} gone.` : '';
  return rows.length === 0
    ? [h('p', { class: 'cb-say' }, `No new problem.${solved}`)]
    : [
        h('h3', { class: 'cb-new' }, `${plural(rows.length, 'new problem')}.${solved}`),
        h('ol', { class: 'cb-findings cb-fresh' }, ...rows.slice(0, PROBLEMS).map((one) => rowOf(one))),
        rows.length > PROBLEMS
          ? foldEl(
              { class: 'kit-fold' },
              { mark: 'more', title: `${rows.length - PROBLEMS} more` },
              h('ol', { class: 'cb-findings cb-fresh' }, ...rows.slice(PROBLEMS).map((one) => rowOf(one))),
            )
          : null,
      ];
}

export function changeItems({ snapshot, world, changes, rowOf }) {
  const { data, error } = changes;
  const head = boxHead('Changes', { mark: 'changes', href: hashWith({ look: null }), off: 'Close' });
  const pick = segOf(
    'Since',
    SINCE.map(([id, words, title]) => ({
      words: h('span', {}, words),
      name: words,
      title,
      on: data?.since === id,
      act: () => goWith({ since: id }),
      data: { since: id },
    })),
    { class: 'seg cb-since' },
  );
  if (error || !data) {
    const said = error ? `The changes were not read: ${error}` : 'Reading the changes…';
    return [head, pick, h('p', { class: 'cb-say' }, said)];
  }
  const { parts, apart, total } = changesOn(world, data);
  const byOwner = Map.groupBy([...parts], ([name]) => world.parts.find((part) => part.name === name).of ?? name);
  const groups = [...byOwner]
    .map(([name, boxes]) => [name, boxes.flatMap(([, one]) => one.files)])
    .toSorted((a, b) => summed(b[1]).added + summed(b[1]).removed - summed(a[1]).added - summed(a[1]).removed);
  return [
    head,
    pick,
    h('p', { class: 'cb-say' }, sentenceOf(data), ' ', deltaEl(total)),
    ...(data.files.length > 0 ? problemItems(snapshot, changes, rowOf) : []),
    ...groups.map(([name, files]) => groupFold(name, files, true)),
    apart.length > 0 ? groupFold(APART, apart, false) : null,
    h('p', { class: 'cb-size' }, sizeLine(world)),
  ].filter(Boolean);
}
