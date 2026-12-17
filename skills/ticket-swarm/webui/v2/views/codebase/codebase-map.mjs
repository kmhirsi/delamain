import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const DOCS = {
  map: {
    route: '/codebase/map',
    kinds: new Set(['map', 'not-on-the-map', 'gone-from-map']),
    first: 'Write the map',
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
    { mode: null, busy: false, diff: null, cost: 0, notes: '', note: '', failed: false, remark: '' },
  ]),
);
let paint = () => {};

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
  const answer = await ask(doc.route, { mode: state.mode, dryRun, ...(remark ? { remark } : {}) });
  state.busy = false;
  if (answer.error) {
    Object.assign(state, { note: answer.error, failed: true });
    if (!dryRun) {
      state.diff = null;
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
  } else {
    Object.assign(state, { diff: null, notes: '', note: doc.written });
  }
  paint();
}

function start(name, mode) {
  const state = runs[name];
  if (!state.busy) {
    Object.assign(state, { mode, diff: null, cost: 0, notes: '', remark: '' });
    void send(name, true);
  }
}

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
    paint();
  };
  const remark = DOCS[name].remarks ? remarkOf(name) : null;
  return [
    h('p', {}, `Cost of this run: $${state.cost.toFixed(2)}`),
    h('pre', { class: 'diff', tabindex: '0' }, ...lines),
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
  ].filter(Boolean);
}

function itemsOf(name, snapshot) {
  const doc = DOCS[name];
  const state = runs[name];
  return [
    doc.wants(snapshot) && state.diff === null ? action(doc.first, () => start(name, 'first'), state.busy) : null,
    state.note
      ? h(
          'p',
          { class: 'banner', 'data-size': 'line', 'data-tone': state.failed ? 'red' : 'blue', role: 'status' },
          state.note,
        )
      : null,
    ...(state.diff === null ? [] : proposal(name)),
  ].filter(Boolean);
}

export function mapPanel(snapshot) {
  const el = h('section', { class: 'cb-map', 'aria-label': 'Map and stories docs' });
  paint = () => {
    const items = NAMES.flatMap((name) => itemsOf(name, snapshot));
    el.hidden = items.length === 0;
    el.replaceChildren(...items);
  };
  paint();
  return el;
}
