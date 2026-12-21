import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';
import { parseHash } from '../../shell/router.mjs';
import { countChips } from './codebase-draft.mjs';
import { hashOf } from './codebase-focus.mjs';
import { discardRun, runEnded, runStarted } from './codebase-runs.mjs';

const DOCS = {
  map: {
    route: '/codebase/map',
    kinds: new Set(['map', 'not-on-the-map', 'gone-from-map']),
    first: 'Write the map',
    shards: {
      label: 'Write the map in shards',
      hint: 'One Tier 3 run, or many Tier 1 runs that each map a shard and one Tier 2 run that names the parts. On 20 fresh repos the shards placed every file and cost about half.',
    },
    title: 'Draft of the map',
    hint: 'The new and changed parts are marked on the map. Nothing is written until you accept.',
    lens: null,
    update: 'Update the map',
    reading: 'The agent is reading the code…',
    writing: 'Writing the map…',
    nothing: 'The map has nothing to change.',
    written: 'docs/MAP.md is written. Commit it on the checked-out branch to see it on the map.',
    wants: (snapshot) => (snapshot.findings ?? []).some((one) => one.kind === 'no-map'),
  },
  stories: {
    route: '/codebase/stories',
    kinds: new Set(['surface-no-story', 'story-step-broken', 'story-no-path']),
    first: 'Write the stories',
    title: 'Draft of the stories',
    hint: 'Pick a story to trace it on the map. Nothing is written until you accept.',
    lens: 'stories',
    update: 'Update the stories',
    reading: 'The agent is reading the code and the places of the app…',
    writing: 'Writing the stories…',
    nothing: 'The stories have nothing to change.',
    written: 'docs/STORIES.md is written. Commit it on the checked-out branch to see the stories.',
    remarks: true,
    wants: (snapshot) => (snapshot.stories ?? []).length === 0,
  },
};

const NAMES = Object.keys(DOCS);
const runs = Object.fromEntries(
  NAMES.map((name) => [
    name,
    {
      mode: null,
      way: 'single',
      busy: false,
      diff: null,
      draft: null,
      cost: 0,
      notes: '',
      note: '',
      failed: false,
      remark: '',
      ask: '',
      box: null,
    },
  ]),
);
let paint = () => {};
let opened = () => {};

export function onDraft(act) {
  opened = act;
}

export function draftShown() {
  const name = NAMES.find((one) => runs[one].draft);
  return name ? { name, snapshot: runs[name].draft, changes: runs[name].draft.changes, box: boxOf(name) } : null;
}

function showLens(name) {
  const { view, arg, query } = parseHash(location.hash);
  const lens = DOCS[name].lens;
  if (view === 'codebase' && ((query.lens ?? null) !== lens || arg)) {
    location.hash = hashOf(null, { lens, layer: query.layer });
  }
}

function setDraft(name, draft) {
  const state = runs[name];
  const was = state.draft;
  state.draft = draft;
  if (draft) {
    for (const other of NAMES.filter((one) => one !== name)) {
      Object.assign(runs[other], { diff: null, draft: null, notes: '', remark: '' });
    }
    showLens(name);
  }
  if (was !== draft) {
    opened();
  }
}

async function ask(route, body) {
  try {
    const response = await fetch(route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const answer = await response.json();
    return response.ok ? answer : { error: refusalWords(answer?.error) };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

async function send(name, dryRun, remark = '') {
  const doc = DOCS[name];
  const state = runs[name];
  const reading = remark ? 'The agent is redrafting with your remark…' : doc.reading;
  Object.assign(state, { busy: true, failed: false, note: dryRun ? reading : doc.writing });
  paint();
  runStarted();
  const answer = await ask(doc.route, {
    mode: state.mode,
    dryRun,
    ...(remark ? { remark } : {}),
    ...(dryRun && state.ask ? { ask: state.ask } : {}),
    ...(state.way === 'shards' ? { way: 'shards' } : {}),
  });
  runEnded();
  state.busy = false;
  if (answer.error) {
    Object.assign(state, { note: answer.error, failed: true });
    if (!dryRun) {
      state.diff = null;
      setDraft(name, null);
    }
  } else if (dryRun) {
    const nothing = answer.diff === '';
    Object.assign(state, {
      diff: nothing ? null : answer.diff,
      cost: answer.cost,
      notes: answer.notes ?? '',
      remark: '',
    });
    state.note = nothing ? doc.nothing : '';
    setDraft(name, nothing ? null : (answer.draft ?? null));
  } else {
    Object.assign(state, { diff: null, notes: '', note: doc.written });
    setDraft(name, null);
  }
  paint();
}

function start(name, mode, way = 'single', wish = '') {
  const state = runs[name];
  if (!state.busy) {
    Object.assign(state, { mode, way, ask: wish, diff: null, cost: 0, notes: '', remark: '' });
    setDraft(name, null);
    void send(name, true);
  }
}

export function joinRun(name, mode, way = 'single') {
  if (DOCS[name] && !runs[name].busy && runs[name].diff === null) {
    start(name, mode, way);
  }
}

export function askMap(wish) {
  if (!runs.map.busy) {
    start('map', 'update', 'single', wish);
  }
}

export const hasDraft = (name) => runs[name]?.diff != null;

function action(label, act, disabled = false) {
  const el = h('button', { type: 'button', disabled }, label);
  el.addEventListener('click', act);
  return el;
}

export function mapButton(finding, storiesWritten = true) {
  const kind = finding.kind ?? String(finding.id ?? '').split(':')[0];
  const name = NAMES.find((one) => DOCS[one].kinds.has(kind));
  if (!name) {
    return null;
  }
  const mode = name === 'stories' && !storiesWritten ? 'first' : 'update';
  return action(mode === 'first' ? DOCS[name].first : DOCS[name].update, () => start(name, mode));
}

const lineKind = (line) => {
  if (/^(?:diff |index |--- |\+\+\+ )/u.test(line)) {
    return 'file';
  }
  return { '+': 'add', '-': 'del', '@': 'hunk' }[line[0]] ?? null;
};

function remarkOf(name) {
  const state = runs[name];
  const field = h('textarea', {
    rows: 3,
    maxlength: 4000,
    placeholder: 'What should change? For example: split the first story, or add one for the settings.',
    disabled: state.busy,
  });
  field.value = state.remark;
  const asked = action('Ask for changes', () => void send(name, true, state.remark.trim()));
  asked.disabled = state.busy || !state.remark.trim();
  field.addEventListener('input', () => {
    state.remark = field.value;
    asked.disabled = state.busy || !field.value.trim();
  });
  return {
    field: h('label', { class: 'field cb-map-remark' }, h('span', {}, 'Ask the agent for changes'), field),
    asked,
  };
}

function proposal(name) {
  const state = runs[name];
  const lines = state.diff.split('\n').map((line) => h('span', { 'data-kind': lineKind(line) }, `${line}\n`));
  const discard = () => {
    Object.assign(state, { diff: null, notes: '', note: '', failed: false, remark: '' });
    setDraft(name, null);
    paint();
    void discardRun(name);
  };
  const remark = DOCS[name].remarks ? remarkOf(name) : null;
  return [
    h('p', {}, `Cost of this run: ${state.cost.toFixed(2)}`),
    state.draft ? null : h('pre', { class: 'diff', tabindex: '0' }, ...lines),
    state.notes
      ? h(
          'p',
          { class: 'banner', 'data-size': 'line', 'data-tone': 'amber', role: 'note' },
          `Check these: ${state.notes}`,
        )
      : null,
    remark?.field,
    h(
      'div',
      { class: 'cb-map-actions' },
      remark?.asked,
      action('Accept', () => void send(name, false), state.busy),
      action('Discard', discard, state.busy),
    ),
    state.draft
      ? h(
          'details',
          { class: 'cb-draft-text' },
          h('summary', {}, 'Show as text'),
          h('pre', { class: 'diff', tabindex: '0' }, ...lines),
        )
      : null,
  ].filter(Boolean);
}

const noteOf = (state) =>
  state.note
    ? h(
        'p',
        { class: 'banner', 'data-size': 'line', 'data-tone': state.failed ? 'red' : 'blue', role: 'status' },
        state.note,
      )
    : null;

function goneParts(changes) {
  const parts = changes.parts ? (changes.removed ?? []) : [];
  return parts.length === 0
    ? null
    : h(
        'ul',
        { class: 'cb-draft-gone', 'aria-label': 'Parts removed' },
        ...parts.map((part) =>
          h(
            'li',
            {},
            h('s', {}, part.name),
            ' ',
            h('span', { class: 'chip', 'data-tone': 'red' }, 'Removed'),
            part.purpose ? h('p', { class: 'cb-where' }, part.purpose) : null,
          ),
        ),
      );
}

function boxItems(name) {
  const doc = DOCS[name];
  const state = runs[name];
  const { changes } = state.draft;
  return [
    h('p', { class: 'banner', 'data-tone': 'blue', role: 'status' }, doc.title),
    h('div', { class: 'cb-draft-counts' }, ...countChips(changes)),
    h('p', { class: 'cb-where' }, doc.hint),
    goneParts(changes),
    noteOf(state),
    ...proposal(name),
  ].filter(Boolean);
}

function boxOf(name) {
  const state = runs[name];
  state.box ??= h('section', { class: 'cb-draft', 'aria-label': DOCS[name].title });
  state.box.replaceChildren(...(state.draft ? boxItems(name) : []));
  return state.box;
}

function firstItems(name) {
  const doc = DOCS[name];
  const state = runs[name];
  const first = action(doc.first, () => start(name, 'first'), state.busy);
  if (!doc.shards) {
    return [first];
  }
  return [
    h(
      'div',
      { class: 'cb-map-actions' },
      first,
      action(doc.shards.label, () => start(name, 'first', 'shards'), state.busy),
    ),
    h('p', { class: 'cb-where' }, doc.shards.hint),
  ];
}

function itemsOf(name, snapshot) {
  const doc = DOCS[name];
  const state = runs[name];
  return [
    ...(doc.wants(snapshot) && state.diff === null ? firstItems(name) : []),
    state.draft ? null : noteOf(state),
    ...(state.diff === null || state.draft ? [] : proposal(name)),
  ].filter(Boolean);
}

export function mapPanel(snapshot) {
  const el = h('section', { class: 'cb-map', 'aria-label': 'Map and stories docs' });
  paint = () => {
    const items = NAMES.flatMap((name) => itemsOf(name, snapshot));
    el.hidden = items.length === 0;
    el.replaceChildren(...items);
    for (const name of NAMES.filter((one) => runs[one].draft)) {
      boxOf(name);
    }
  };
  paint();
  return el;
}
