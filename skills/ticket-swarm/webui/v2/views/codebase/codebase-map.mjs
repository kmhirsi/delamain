// Write the map and Update the map in the Codebase view (SPEC 5.10). A click asks for a dry run; its cost and the
// diff of `docs/MAP.md` show, and the owner accepts or discards it. Nothing runs without a click.
import { h } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

/** The findings that Update the map repairs, by their kind or the prefix of their id. */
const UPDATES = new Set(['map', 'not-on-the-map', 'gone-from-map']);

/** The run on screen: it is kept while the view draws again. `diff` is null until the answer. */
const state = { mode: null, busy: false, diff: null, cost: 0, note: '', failed: false };
/** Draws the panel on screen again. */
let paint = () => {};

/** The answer of the server to a run; a refusal and a failure are `{ error }`. */
async function ask(body) {
  try {
    const response = await fetch('/codebase/map', {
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

async function send(dryRun) {
  Object.assign(state, {
    busy: true,
    failed: false,
    note: dryRun ? 'The agent is reading the code…' : 'Writing the map…',
  });
  paint();
  const answer = await ask({ mode: state.mode, dryRun });
  state.busy = false;
  if (answer.error) {
    Object.assign(state, { note: answer.error, failed: true });
    // A refused Accept drops the diff: the server has no proposal for it any more.
    if (!dryRun) {
      state.diff = null;
    }
  } else if (dryRun) {
    const nothing = answer.diff === '';
    Object.assign(state, { diff: nothing ? null : answer.diff, cost: answer.cost });
    state.note = nothing ? 'The map has nothing to change.' : '';
  } else {
    state.diff = null;
    state.note = 'docs/MAP.md is written. Commit it on the checked-out branch to see it on the map.';
  }
  paint();
}

function start(mode) {
  if (!state.busy) {
    Object.assign(state, { mode, diff: null, cost: 0 });
    void send(true);
  }
}

function action(label, act, disabled = false) {
  const el = h('button', { type: 'button', disabled }, label);
  el.addEventListener('click', act);
  return el;
}

/** Update the map, for a finding about the files of the map; null for another finding. */
export function mapButton(finding) {
  const kind = finding.kind ?? String(finding.id ?? '').split(':')[0];
  return UPDATES.has(kind) ? action('Update the map', () => start('update')) : null;
}

const lineKind = (line) => {
  if (/^(?:diff |index |--- |\+\+\+ )/u.test(line)) {
    return 'file';
  }
  return { '+': 'add', '-': 'del', '@': 'hunk' }[line[0]] ?? null;
};

function proposal() {
  const lines = state.diff.split('\n').map((line) => h('span', { 'data-kind': lineKind(line) }, `${line}\n`));
  const discard = () => {
    Object.assign(state, { diff: null, note: '', failed: false });
    paint();
  };
  return [
    h('p', {}, `Cost of this run: $${state.cost.toFixed(2)}`),
    h('pre', { class: 'diff', tabindex: '0' }, ...lines),
    h(
      'div',
      { class: 'cb-map-actions' },
      action('Accept', () => void send(false), state.busy),
      action('Discard', discard, state.busy),
    ),
  ];
}

/** The panel over the map: Write the map with no map doc, and the run on screen with its diff. */
export function mapPanel(snapshot) {
  const el = h('section', { class: 'cb-map', 'aria-label': 'Map doc' });
  const first = (snapshot.findings ?? []).some((one) => one.kind === 'no-map');
  paint = () => {
    const items = [
      first ? action('Write the map', () => start('first'), state.busy) : null,
      state.note
        ? h(
            'p',
            { class: 'banner', 'data-size': 'line', 'data-tone': state.failed ? 'red' : 'blue', role: 'status' },
            state.note,
          )
        : null,
      ...(state.diff === null ? [] : proposal()),
    ].filter(Boolean);
    el.hidden = items.length === 0;
    el.replaceChildren(...items);
  };
  paint();
  return el;
}
