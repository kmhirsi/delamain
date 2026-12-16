// The Prompt tab of the agent inspector: the definition file with Write and Preview, its save through
// `POST /agent-file` (a dry run with the diff first, then the write), and the model, effort and Provider of the
// agent. The view `v` is that of `agent-editor.mjs`.
import { EFFORTS, MODELS } from '../../../../runner/interface-ladder.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { action, choice, field, request, segments } from './agent-form.mjs';
import { PROVIDER_NAMES, setStageKey, stageEntries, thousands, tokenGuess } from './agent-settings.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';

/** The most characters `GET /agent-file` gives: a longer file comes cut. */
const FILE_MAX = 100_000;

/**
 * The definition files that the inspector read, by definition name: `saved` is the text on disk and `text` the
 * edited one, so a text that is not saved stays when the inspector is drawn again.
 */
const files = new Map();

function fileOf(name) {
  if (!files.has(name)) {
    files.set(name, { file: null, saved: null, text: '', error: null, mode: 'write', check: null, message: '' });
  }
  return files.get(name);
}

/** True when the agent has a definition file: the orchestrator is a skill and has none. */
const hasFile = (v) => v.name.startsWith('swarm-');

/** Reads the definition file of the agent, unless an edit of it waits. Draws the tab again when it came. */
export async function loadPrompt(v) {
  const state = fileOf(v.name);
  if (!hasFile(v) || (state.saved !== null && state.text !== state.saved)) {
    return;
  }
  const answer = await request(`/agent-file?${new URLSearchParams({ role: v.agent.role })}`);
  if (answer.error) {
    state.error = answer.error;
  } else if (state.saved === null || state.text === state.saved) {
    Object.assign(state, { file: answer.file, saved: answer.text, text: answer.text, error: null });
  }
  if (v.tab === 'prompt') {
    v.redraw();
  }
}

/** True when the inspector can save the file: it came whole. */
const editable = (state) => state.saved !== null && state.saved.length < FILE_MAX;

const countOf = (text) =>
  `${text.split('\n').length} lines · about ${thousands(tokenGuess(text))} tokens, at 4 characters per token`;

const errorsOf = (answer) => (answer.error ? [answer.error] : answer.errors);

/** The dry run of the save: its errors and its diff come under the text. */
async function check(v) {
  const state = fileOf(v.name);
  const answer = await request('/agent-file', { name: v.name, text: state.text, dryRun: true });
  state.check = { errors: errorsOf(answer), diff: answer.diff ?? '' };
  state.message = '';
  v.redraw();
}

async function write(v) {
  const state = fileOf(v.name);
  const { text } = state;
  const answer = await request('/agent-file', { name: v.name, text, dryRun: false });
  const errors = errorsOf(answer);
  if (errors.length > 0) {
    state.check = { errors, diff: answer.diff ?? '' };
  } else {
    Object.assign(state, { saved: text, check: null, message: 'Saved. The file is not committed.' });
  }
  v.redraw();
}

/** The errors and the diff of the last dry run, with the button that writes. */
function checkBox(v, state) {
  const box = h('div', { class: 'ae-check' });
  if (!state.check) {
    return box;
  }
  const { errors, diff } = state.check;
  const cancel = () => {
    state.check = null;
    v.redraw();
  };
  box.append(
    errors.length > 0 ? h('ul', { class: 'ae-errors', role: 'alert' }, ...errors.map((e) => h('li', {}, e))) : '',
    h('pre', { class: 'ae-diff' }, diff || 'No line of the file changes.'),
    h(
      'div',
      { class: 'ae-row' },
      action('Cancel', cancel),
      action('Write file', () => void write(v), { kind: 'primary', disabled: errors.length > 0 || !diff }),
    ),
  );
  return box;
}

/** The text of the file: an editable area, or its Markdown. */
function fileSection(v) {
  const state = fileOf(v.name);
  if (!hasFile(v)) {
    const note = `This agent is a skill, with no definition file that the inspector can change. Its text is in ${v.agent.file ?? 'its skill file'}.`;
    return h('section', { class: 'ae-sec' }, h('h3', {}, 'Prompt'), h('p', {}, note));
  }
  if (state.saved === null) {
    return h('section', { class: 'ae-sec' }, h('h3', {}, 'Prompt'), h('p', {}, state.error ?? 'Reading the file.'));
  }
  const can = editable(state);
  const count = h('small', {}, countOf(state.text));
  const save = action('Save file…', () => void check(v), { disabled: !can || state.text === state.saved });
  const box = checkBox(v, state);
  const area = h('textarea', {
    class: 'ae-text',
    rows: 18,
    spellcheck: 'false',
    readonly: !can,
    'aria-label': 'Definition file',
  });
  area.value = state.text;
  area.addEventListener('input', () => {
    state.text = area.value;
    // A check of an older text says nothing of this one.
    state.check = null;
    state.message = '';
    box.replaceChildren();
    count.textContent = countOf(state.text);
    save.disabled = !can || state.text === state.saved;
  });
  const pick = (mode) => {
    state.mode = mode;
    v.redraw();
  };
  const modes = segments(
    [
      ['write', 'Write'],
      ['preview', 'Preview'],
    ],
    state.mode,
    pick,
    'Text view',
  );
  const whyNot = 'Only the start of the file is shown. Edit it in an editor.';
  return h(
    'section',
    { class: 'ae-sec' },
    h('div', { class: 'ae-row' }, h('h3', {}, 'Prompt'), modes),
    field('File', h('code', {}, state.file), { tag: 'div' }),
    state.mode === 'preview' ? h('div', { class: 'markdown ae-preview' }, ...renderMarkdown(state.text)) : area,
    count,
    can ? null : h('small', {}, whyNot),
    state.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, state.error) : null,
    h('div', { class: 'ae-row' }, h('small', {}, state.message), save),
    box,
  );
}

/** The models of each Provider that the view gives, as the mock shows them; else what the entry says. */
function runsAs(v, entry) {
  const fixed = entry?.agent.model;
  const providers = Array.isArray(v.ctx.providers) ? v.ctx.providers : [];
  if (providers.length > 0) {
    const rows = providers.map(({ id, models = [] }) => {
      const names = models.filter((m) => !fixed || m.tier === fixed).map((m) => m.label);
      return h('span', { class: 'ae-row' }, icon(`provider-${id}`), h('code', {}, names.join(' · ')));
    });
    return h('span', { class: 'ae-stack' }, ...rows);
  }
  if (fixed) {
    return h('span', {}, `${fixed}${entry.agent.effort ? ` · ${entry.agent.effort}` : ''}, fixed`);
  }
  return h('span', {}, v.agent.pinned ? `pinned ${v.agent.pinned}, from the board config` : 'the tier of the ticket');
}

/** Model and effort live in the entry of the agent in a stage; the Provider is a run setting. */
function modelSection(v) {
  if (!v.draft) {
    return h('section', { class: 'ae-sec' }, h('h3', {}, 'Model'), h('p', {}, 'The pipeline is not read yet.'));
  }
  const entries = stageEntries(v.draft, v.name, v.unit);
  const [entry] = entries;
  const inherited = v.unit ? stageEntries(v.draft, v.name)[0]?.agent : null;
  const tier = (key, values, hint) => {
    const set = (value) => {
      setStageKey(v.draft, v.name, key, value === '' ? undefined : value, v.unit);
      v.changed();
      v.redraw();
    };
    const none = inherited?.[key] && !entry.agent[key] ? `${inherited[key]} (inherited)` : 'ladder';
    const control = choice(
      entry.agent[key],
      [['', none], ...values.map((value) => [value, key === 'model' ? tierName(value) : value])],
      set,
    );
    const label = key === 'model' ? 'Model' : 'Effort';
    // In a unit, the entries of a stage are one field of the file.
    return field(label, control, { hint, path: v.unit ? entry.path : `${entry.path}.${key}` });
  };
  const many = entries.length > 1 ? ` It runs in ${entries.length} stages: each gets the value.` : '';
  const stageFields = entry
    ? [
        tier('model', MODELS, `ladder: the tier of the ticket. A fixed model does not climb.${many}`),
        tier('effort', EFFORTS, null),
      ]
    : [h('p', {}, 'No stage of the pipeline has an entry of this agent, so its model and effort are not set here.')];
  const provider = choice(
    v.own().provider,
    [
      ['', v.base().provider ? `${PROVIDER_NAMES[v.base().provider]} (inherited)` : 'run default'],
      ...Object.entries(PROVIDER_NAMES),
    ],
    (value) => v.set('provider', value === '' ? undefined : value),
  );
  return h(
    'section',
    { class: 'ae-sec' },
    h('h3', {}, 'Model'),
    ...stageFields,
    field('Provider', provider, {
      hint: 'run default: the Provider of the run, and the next one at a usage limit.',
      path: `${v.path}.provider`,
    }),
    field('Runs as', runsAs(v, entry), { tag: 'div' }),
  );
}

export function promptTab(v) {
  return [fileSection(v), modelSection(v)];
}
