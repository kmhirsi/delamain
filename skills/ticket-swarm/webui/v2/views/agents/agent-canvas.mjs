// The assistant canvas of the Agents view: the conversation with the assistant on the left, and on the right the
// draft of an agent or of a unit, open and editable. Each message goes to `POST /agents/assist`, which writes
// nothing; **Keep** writes the last draft with `POST /agents/new`, `POST /agent-file` and `POST /pipeline`. The
// styles are in `agent-editor.css`. The import has no DOM access.
import { h } from '../../shell/dom.mjs';
import { changedKeys, lineDiff, unitChanges } from './agent-diff.mjs';
import { action, field, request, segments, textBox } from './agent-form.mjs';
import {
  applySettings,
  baseSettings,
  frontmatterOf,
  parseSetting,
  SETTINGS,
  showSetting,
  thousands,
  tokenGuess,
} from './agent-settings.mjs';
import { roundFlow } from '../inspector/flow.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { orb } from '../../shell/marks.mjs';
import { flowPipeline, unitFlow } from './pipeline-draft.mjs';
import { writing } from '../plan/plan-session.mjs';
import { checkStages } from '../../../agents/webui-stages.mjs';

/** The ticket the flow of a unit shows: a FAIL of the review, then a PASS. */
const EXAMPLE = {
  state: 'done',
  history: [
    { round: 1, verdict: 'fail', stage: 'review', findings: [{ role: 'coder' }, { role: 'tester' }] },
    { round: 2, verdict: 'pass', agents: [{ role: 'coder' }, { role: 'tester' }] },
  ],
};
const MARK_TEXT = { added: 'added', dropped: 'dropped', changed: 'changed' };
const WORDS = {
  agent: { made: 'New agent', change: 'Change agent', whole: 'Whole agent', first: 'Say what the agent must do.' },
  unit: { made: 'New unit', change: 'Change unit', whole: 'Whole unit', first: 'Say what the unit is for.' },
};

const clone = (value) => structuredClone(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const money = (usd) => `$${usd.toFixed(2)}`;
const card = (head, ...parts) => h('section', { class: 'ac-card' }, h('header', {}, ...head), ...parts);

/** The draft that shows: the editable one when the last draft is picked, else an earlier one. */
const shown = ({ state }) => (state.at === state.drafts.length - 1 ? state.work : state.drafts[state.at]?.proposal);
const previous = ({ state }) => state.drafts[state.at - 1]?.proposal ?? null;
const isLast = ({ state }) => state.at === state.drafts.length - 1;
/** The number of the draft at `i`: the state of an agent or a unit that exists is Draft 0. */
const numberOf = ({ ctx }, i) => i + (ctx.target || ctx.from ? 0 : 1);

/** The definition `text` with `name` in the `name:` line of its frontmatter. */
export function withName(text, name) {
  const head = /^---\r?\n[\s\S]*?\r?\n---/u.exec(text)?.[0];
  return head ? head.replace(/^name:.*$/mu, `name: ${name}`) + text.slice(head.length) : text;
}

/** What **Keep** would write: the definition file and the pipeline file. */
function writesOf(c) {
  const { work, drafts } = c.state;
  if (!work) {
    return { file: false, pipeline: false };
  }
  const first = c.ctx.target ? drafts[0].proposal : null;
  if (c.kind === 'unit') {
    return { file: false, pipeline: !first || !same(first, work) };
  }
  if (!first) {
    return { file: true, pipeline: Object.keys(work.settings).length > 0 };
  }
  return { file: first.text !== work.text, pipeline: !same(first.settings, work.settings) };
}

/** The errors of an answer of `POST /pipeline` or `POST /agent-file`, as texts. */
const errorsOf = (answer) =>
  answer.error
    ? [answer.error]
    : (answer.errors ?? []).map((e) => (typeof e === 'string' ? e : `${e.field} ${e.message}`));

/** Writes the pipeline file of the repo with `change` applied. Returns the errors. */
async function writePipeline(change) {
  const got = await request('/pipeline');
  if (got.error) {
    return [got.error];
  }
  const { pipeline } = got;
  change(pipeline);
  return errorsOf(await request('/pipeline', { pipeline, dryRun: false }));
}

/** Makes the definition file of a new agent from its template. A file made by an earlier Keep stays. */
async function makeAgent(c) {
  const { name, text } = c.state.work;
  if (c.state.made === name) {
    return [];
  }
  const { description, model } = frontmatterOf(text);
  const kind = /read-only/iu.test(description) ? 'reviewer' : 'worker';
  const made = await request('/agents/new', { name, kind, description, model, prompt: '' });
  if (made.error) {
    return [made.error];
  }
  c.state.made = name;
  return [];
}

/** Writes the agent of the draft: the file first, since the pipeline check needs the name. Returns the errors. */
async function keepAgent(c) {
  const { name, text, settings } = c.state.work;
  const needs = writesOf(c);
  const made = c.ctx.target ? [] : await makeAgent(c);
  if (made.length > 0) {
    return made;
  }
  const file = needs.file ? errorsOf(await request('/agent-file', { name, text, dryRun: false })) : [];
  if (file.length > 0) {
    return c.state.made === name
      ? [`.claude/agents/${name}.md is written from the template, not from the draft.`, ...file]
      : file;
  }
  return needs.pipeline ? writePipeline((pipeline) => applySettings(pipeline, name, settings)) : [];
}

const keepUnit = (c) =>
  writePipeline((pipeline) => {
    pipeline.profiles = { ...pipeline.profiles, [c.state.work.name]: clone(c.state.work.unit) };
  });

async function keep(c) {
  Object.assign(c.state, { keeping: true, keepErrors: [] });
  drawHead(c);
  const errors = await (c.kind === 'agent' ? keepAgent(c) : keepUnit(c));
  c.state.keeping = false;
  if (errors.length > 0) {
    c.state.keepErrors = errors;
    draw(c);
    return;
  }
  // The draft is on disk now: Keep waits for the next change.
  c.state.done = true;
  draw(c);
  c.ctx.kept?.();
}

function keepButton(c) {
  const { state } = c;
  const needs = writesOf(c);
  const count = Number(needs.file) + Number(needs.pipeline);
  const text = c.kind === 'unit' ? 'Keep: save the pipeline' : `Keep: write ${count} ${count === 1 ? 'file' : 'files'}`;
  const why = [
    state.done && 'Written. The files are not committed.',
    !state.work && 'No draft yet',
    state.errors.length > 0 && !state.edited && 'The draft has errors',
    state.jsonError && 'The JSON of the unit does not parse',
    state.work && !state.work.name && 'Give the draft a name',
    !isLast(c) && 'Go to the last draft to keep it',
    state.work && count === 0 && 'Nothing changed',
  ].find(Boolean);
  const off = Boolean(why) || state.running || state.keeping;
  return action(state.done ? 'Kept' : count === 0 ? 'Keep' : text, () => void keep(c), {
    kind: 'primary',
    disabled: off,
    title: why || null,
  });
}

function drawHead(c) {
  const { state, ctx, kind } = c;
  const words = WORDS[kind];
  const draft = shown(c);
  const copy = ctx.from && state.at === 0 ? ` · a copy of ${ctx.from}` : '';
  const chip = state.work
    ? `Draft ${numberOf(c, state.at)}${copy} · nothing is written`
    : 'No draft yet · nothing is written';
  const picks = state.drafts.map((d, i) => [String(i), `Draft ${numberOf(c, i)}`]);
  const pick = (i) => {
    state.at = Number(i);
    state.mode = null;
    draw(c);
  };
  const parts = [
    action('Agents', () => ctx.close?.(), { kind: 'ac-crumb', size: null }),
    h('span', { 'aria-hidden': 'true' }, '›'),
    h('h1', {}, ctx.target ? words.change : words.made),
    h('code', {}, draft?.name || ctx.target || ''),
    h('span', { class: 'chip', 'data-tone': 'amber' }, chip),
    h('span', { class: 'ae-grow' }),
    picks.length > 1 ? segments(picks, String(state.at), pick, 'Drafts') : null,
    action('Discard', () => ctx.close?.()),
    keepButton(c),
  ];
  c.head.replaceChildren(...parts.filter(Boolean));
}

/** One turn of the conversation: a message of the owner, a reply with its draft, or a failure. */
function turnOf(c, turn) {
  if (turn.by === 'owner') {
    return h('div', { class: 'ac-msg' }, turn.text);
  }
  if (turn.by === 'error') {
    return h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, turn.text);
  }
  const show = () => {
    c.state.at = turn.draft;
    c.state.mode = null;
    draw(c);
  };
  const chip =
    turn.draft === undefined
      ? h('small', {}, 'The draft did not change.')
      : action(`Draft ${numberOf(c, turn.draft)}`, show, { title: 'Show this draft' });
  return h('div', { class: 'ac-say' }, h('div', { class: 'markdown' }, ...renderMarkdown(turn.text)), chip);
}

function drawChat(c) {
  const { state, ctx, kind } = c;
  const start = ctx.from ? `Say how the new agent differs from ${ctx.from}.` : WORDS[kind].first;
  const first = ctx.target ? `Say what to change of ${ctx.target}.` : start;
  const empty = h(
    'p',
    { class: 'empty', 'data-size': 'line' },
    `${first} The assistant writes a draft. Nothing is written until you keep it.`,
  );
  c.chat.replaceChildren(
    ...(state.turns.length > 0 ? state.turns.map((turn) => turnOf(c, turn)) : [empty]),
    state.running ? writing('The assistant works on the draft.') : '',
  );
}

/** Sends the typed message; the draft goes with it when the owner edited it since the last proposal. */
async function send(c) {
  const { state, ctx, kind } = c;
  const message = state.message.trim();
  if (!message || state.running) {
    return;
  }
  const body = { kind, message };
  if (state.id) {
    body.id = state.id;
  }
  if (ctx.target) {
    body.target = ctx.target;
  }
  if (state.edited) {
    // The edit of the owner is a draft of its own, so the next one shows what the assistant changed in it.
    state.drafts.push({ proposal: clone(state.work), by: 'owner' });
  }
  // The first turn of a copy starts from the copy, edited or not.
  if (state.work && (state.edited || (ctx.from && !state.id))) {
    body.draft = clone(state.work);
  }
  state.turns.push({ by: 'owner', text: message });
  Object.assign(state, { message: '', running: true, edited: false, at: Math.max(0, state.drafts.length - 1) });
  draw(c);
  const answer = await request('/agents/assist', body);
  state.running = false;
  if (answer.error) {
    state.turns.push({ by: 'error', text: answer.error });
  } else {
    state.id = answer.id ?? state.id;
    state.cost += Number(answer.cost) || 0;
    if (answer.proposal) {
      state.drafts.push({ proposal: answer.proposal, by: 'assistant' });
      Object.assign(state, {
        work: clone(answer.proposal),
        at: state.drafts.length - 1,
        errors: answer.errors ?? [],
        keepErrors: [],
        done: false,
        mode: null,
        jsonText: null,
        jsonError: '',
      });
    }
    state.turns.push({ by: 'assistant', text: answer.reply ?? '', draft: answer.proposal ? state.at : undefined });
  }
  draw(c);
}

function drawAsk(c) {
  const { state, kind } = c;
  const area = h('textarea', {
    rows: 2,
    placeholder: 'Ask for a change, or edit the draft on the right…',
    'aria-label': 'Message to the assistant',
    maxlength: 8000,
  });
  area.value = state.message;
  area.addEventListener('input', () => {
    state.message = area.value;
  });
  area.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void send(c);
    }
  });
  const asked = state.turns.filter((t) => t.by === 'owner').length;
  const sendButton = action(['Send ', h('kbd', {}, 'Ctrl ↵')], () => void send(c), {
    kind: 'primary',
    disabled: state.running,
  });
  c.ask.replaceChildren(
    h(
      'div',
      { class: 'ae-row' },
      h('small', {}, 'Change'),
      h('span', { class: 'chip', 'data-tone': 'blue' }, WORDS[kind].whole),
    ),
    // The assistant listens while it waits for you; while it works, the orb that writes in the chat is the one.
    h(
      'label',
      { class: 'ac-ask-box' },
      state.running ? null : orb({ role: 'listener', pattern: 'listening', model: 'tier3', size: 24 }),
      area,
    ),
    h(
      'div',
      { class: 'ae-row' },
      h('small', {}, `${asked} ${asked === 1 ? 'turn' : 'turns'} · ${money(state.cost)}`),
      h('span', { class: 'ae-grow' }),
      sendButton,
    ),
  );
}

/** Notes an edit of the owner: the head follows, and the checks of the server are old. */
function edited(c) {
  Object.assign(c.state, { edited: true, done: false });
  drawHead(c);
  c.stale?.removeAttribute('hidden');
}

/** The lines of `text` with their numbers; those that `before` did not have, or lost, have a mark. */
function linesOf(before, text) {
  const rows = lineDiff(before, text).map(({ n, text: line, mark }) =>
    h('div', { 'data-mark': mark }, h('span', {}, n === null ? '' : String(n)), h('span', {}, line)),
  );
  return h('div', { class: 'ac-lines' }, ...rows);
}

const countOf = (text) =>
  `${text.split('\n').length} lines · about ${thousands(tokenGuess(text))} tokens, at 4 characters per token`;

/** The definition file of the draft `draft`: the editable text, what changed in it, or its Markdown. */
function definitionCard(c, draft, can) {
  const { state, ctx } = c;
  const before = previous(c)?.text ?? null;
  const differs = before !== null && before !== draft.text;
  const mode = state.mode ?? (differs ? 'changes' : 'write');
  const pick = (next) => {
    state.mode = next;
    drawDoc(c);
  };
  const modes = [['write', 'Write'], differs ? ['changes', 'Changes'] : null, ['preview', 'Preview']].filter(Boolean);
  const count = h('small', {}, countOf(draft.text));
  const area = h('textarea', {
    class: 'ae-text',
    rows: 22,
    spellcheck: 'false',
    readonly: !can,
    'aria-label': 'Definition file',
  });
  area.value = draft.text;
  area.addEventListener('input', () => {
    draft.text = area.value;
    count.textContent = countOf(draft.text);
    edited(c);
  });
  const views = {
    write: () => area,
    changes: () => linesOf(before, draft.text),
    preview: () => h('div', { class: 'markdown ae-preview' }, ...renderMarkdown(draft.text)),
  };
  const pathOf = () => `.claude/agents/${draft.name || '<name>'}.md`;
  const file = h('code', {}, pathOf());
  const rename = (name) => {
    draft.name = name.trim();
    file.textContent = pathOf();
    if (ctx.from) {
      // The file of a copy has the name of the agent it came from.
      draft.text = withName(draft.text, draft.name);
      area.value = draft.text;
    }
    edited(c);
  };
  return card(
    [
      h('b', {}, 'Definition'),
      file,
      h('span', { class: 'ae-grow' }),
      ctx.target ? null : h('span', { class: 'chip', 'data-tone': 'green' }, 'new file'),
      segments(modes, mode, pick, 'Text view'),
    ],
    h(
      'div',
      { class: 'ac-body' },
      field('Name', textBox(draft.name, { set: rename, disabled: !can || Boolean(ctx.target) })),
    ),
    views[mode](),
    h('div', { class: 'ac-body' }, count),
  );
}

/** One run setting as an editable cell. A key that changed since the draft before has a mark and its old value. */
function settingCell(c, draft, { key, label, unit }, can) {
  const before = previous(c)?.settings;
  const was = h('s', {});
  const cell = h('label', { class: 'ac-kv', 'data-key': key }, h('small', {}, unit ? `${label} (${unit})` : label));
  const mark = () => {
    const differs = Boolean(before) && !same(before[key], draft.settings[key]);
    cell.toggleAttribute('data-changed', differs);
    was.textContent = differs ? showSetting(before[key]) || 'default' : '';
  };
  const input = h('input', { placeholder: 'default', disabled: !can, spellcheck: 'false', autocomplete: 'off' });
  input.value = showSetting(draft.settings[key]);
  input.addEventListener('input', () => {
    const value = parseSetting(key, input.value);
    if (value === undefined) {
      delete draft.settings[key];
    } else {
      draft.settings[key] = value;
    }
    mark();
    edited(c);
  });
  cell.append(input, was);
  mark();
  return cell;
}

function settingsCard(c, draft, can) {
  return card(
    [h('b', {}, 'Run settings'), h('code', {}, `pipeline.json · agents.${draft.name || '<name>'}`)],
    h('div', { class: 'ac-body ac-kvs' }, ...SETTINGS.map((setting) => settingCell(c, draft, setting, can))),
    h('div', { class: 'ac-body' }, h('small', {}, 'An empty value is the default of the runner. A list has commas.')),
  );
}

/** What the unit does to the node of `stage`: `added`, `dropped`, `changed` or null. */
function markOf(node, stage, marks, unit) {
  if (node.dataset.kind === 'work') {
    return marks.agents[node.dataset.node] === 'added' ? 'added' : null;
  }
  const touched = unit.stages?.[stage?.id] || unit.agents?.[stage?.id];
  return marks.stages[stage?.id] ?? (touched ? 'changed' : null);
}

/** The round flow of the unit `draft` over the pipeline draft, with its marks. Throws when it cannot be drawn. */
function flowOf(pipeline, draft) {
  const merged = { ...clone(pipeline), profiles: { ...pipeline.profiles, [draft.name]: clone(draft.unit) } };
  const { stages, marks } = unitFlow(merged, draft.name);
  const graph = roundFlow(EXAMPLE, { wide: true, pipeline: flowPipeline({ stages }) });
  const place = (kind) => stages.findIndex((s) => s.kind === kind);
  const workers = flowPipeline({ stages }).workers.map(() => place('work'));
  const places = [...workers, ...checkStages({ stages }).map((s) => stages.indexOf(s)), place('land')];
  for (const [k, node] of graph.querySelectorAll('.flow-node').entries()) {
    const mark = markOf(node, stages[places[k]], marks, draft.unit);
    if (mark) {
      node.dataset.mark = mark;
      node.title = `${node.dataset.node}: ${MARK_TEXT[mark]}`;
      node.setAttribute('aria-label', node.title);
    }
  }
  return graph;
}

/** Draws the flow of the unit and the list of what it changes, in their places. */
function drawFlow(c, draft, place, changes) {
  let graph;
  try {
    graph = c.ctx.draft ? flowOf(c.ctx.draft, draft) : h('p', {}, 'The pipeline is not read yet.');
  } catch (error) {
    console.warn(error);
    graph = h(
      'p',
      { class: 'banner', 'data-tone': 'red' },
      'The flow cannot be drawn from this pipeline. Check its stages.',
    );
  }
  place.replaceChildren(graph);
  const lines = unitChanges(draft.unit);
  changes.replaceChildren(
    ...(lines.length > 0 ? lines : ['The unit changes nothing.']).map((line) => h('li', {}, line)),
  );
}

const KEY_TEXT = { new: 'new', changed: 'changed', old: 'removed' };

/** The keys of the unit that changed since the draft before, as chips. */
function drawKeys(c, draft, place) {
  const marks = Object.entries(changedKeys(previous(c)?.unit, draft.unit));
  const chips = marks.map(([key, mark]) =>
    h(
      'span',
      { class: 'chip', 'data-tone': mark === 'old' ? 'red' : 'green', 'data-key': key },
      `${key}: ${KEY_TEXT[mark]}`,
    ),
  );
  place.replaceChildren(...(chips.length > 0 ? [h('small', {}, 'Since the draft before:'), ...chips] : []));
}

/** The cards of a unit: its name, its flow against the pipeline, and its JSON. */
function unitCards(c, draft, can) {
  const { state, ctx } = c;
  const flow = h('div', { class: 'ac-flow' });
  const changes = h('ul', { class: 'ac-changes' });
  const keys = h('div', { class: 'ae-row ac-keys' });
  const bad = h('p', { class: 'ae-error', role: 'alert' }, state.jsonError);
  const refresh = () => {
    drawFlow(c, draft, flow, changes);
    drawKeys(c, draft, keys);
  };
  const area = h('textarea', {
    class: 'ae-text',
    rows: 16,
    spellcheck: 'false',
    readonly: !can,
    'aria-label': 'Unit as JSON',
  });
  area.value = (can ? state.jsonText : null) ?? JSON.stringify(draft.unit, null, 2);
  area.addEventListener('input', () => {
    state.jsonText = area.value;
    try {
      const unit = JSON.parse(area.value);
      if (typeof unit !== 'object' || unit === null || Array.isArray(unit)) {
        throw new Error('A unit is an object.');
      }
      draft.unit = unit;
      state.jsonError = '';
      refresh();
    } catch {
      state.jsonError = 'The JSON does not parse. Check its commas, quotes and brackets.';
    }
    bad.textContent = state.jsonError;
    edited(c);
  });
  const rename = (name) => {
    draft.name = name.trim();
    edited(c);
  };
  refresh();
  return [
    card(
      [
        h('b', {}, 'Unit'),
        h('code', {}, `pipeline.json · profiles.${draft.name}`),
        h('span', { class: 'ae-grow' }),
        ctx.target ? null : h('span', { class: 'chip', 'data-tone': 'green' }, 'new unit'),
      ],
      h(
        'div',
        { class: 'ac-body' },
        field('Name', textBox(draft.name, { set: rename, disabled: !can || Boolean(ctx.target) })),
      ),
    ),
    card([h('b', {}, 'Flow'), h('small', {}, 'against the default pipeline')], flow, changes),
    card(
      [h('b', {}, 'File'), h('code', {}, 'docs/agents/pipeline.json')],
      h('div', { class: 'ac-body' }, keys, area, bad),
    ),
  ];
}

/** The errors that a Keep met, then those that the checks of the server found in the proposal. */
function checksCard(c) {
  const errors = [...c.state.keepErrors, ...c.state.errors];
  c.stale = h(
    'small',
    { hidden: !c.state.edited },
    'You edited the draft since this check. Keep, or the next message, checks it again.',
  );
  const lines =
    errors.length > 0
      ? h('ul', { class: 'ae-errors', role: 'alert' }, ...errors.map((e) => h('li', {}, e)))
      : h('p', {}, 'The checks of the server found no error.');
  return card(
    [h('b', {}, 'Checks'), h('span', { class: 'ae-grow' }), h('small', {}, `${errors.length} to fix`)],
    h('div', { class: 'ac-body' }, lines, c.stale),
  );
}

function drawDoc(c) {
  const draft = shown(c);
  if (!draft) {
    const text = c.state.failure || 'The draft comes with the first answer of the assistant.';
    const props = c.state.failure
      ? { class: 'banner', 'data-tone': 'red', role: 'alert' }
      : { class: 'empty', 'data-size': 'line' };
    c.doc.replaceChildren(h('p', props, text));
    return;
  }
  const can = isLast(c) && !c.state.running;
  const earlier = isLast(c)
    ? null
    : h('p', { class: 'banner', 'data-size': 'line', 'data-tone': 'blue' }, 'An earlier draft: it does not change.');
  const cards =
    c.kind === 'agent' ? [definitionCard(c, draft, can), settingsCard(c, draft, can)] : unitCards(c, draft, can);
  c.doc.replaceChildren(earlier ?? '', ...cards, checksCard(c));
}

function draw(c) {
  drawHead(c);
  drawChat(c);
  drawAsk(c);
  drawDoc(c);
}

/** The roster entry of the agent `target`: by its definition name, or by its role. */
const entryOf = (roster, target) =>
  (roster?.roles ?? []).find((r) => [r.definition, r.role, `swarm-${r.role}`].includes(target));

/** The current state of the target, as Draft 0. A failure is `{ error }`. */
async function current(c) {
  const { ctx, kind } = c;
  if (kind === 'unit') {
    const unit = ctx.draft?.profiles?.[ctx.target];
    return unit ? { kind, name: ctx.target, unit: clone(unit) } : { error: `The pipeline has no unit ${ctx.target}.` };
  }
  const source = ctx.target ?? ctx.from;
  const entry = entryOf(ctx.roster, source);
  if (!entry) {
    return { error: `No agent has the name ${source}.` };
  }
  const name = entry.definition ?? `swarm-${entry.role}`;
  const file = await request(`/agent-file?${new URLSearchParams({ role: entry.role })}`);
  if (file.error) {
    return file;
  }
  const settings = clone(baseSettings(ctx.draft, name));
  // A copy has no name yet: the owner, or the assistant, gives it one.
  return ctx.target ? { kind, name, text: file.text, settings } : { kind, name: '', text: file.text, settings };
}

async function open(c) {
  const draft = await current(c);
  if (draft.error) {
    c.state.failure = draft.error;
  } else {
    c.state.drafts = [{ proposal: draft, by: 'file' }];
    c.state.work = clone(draft);
    c.state.at = 0;
  }
  draw(c);
}

/**
 * The assistant canvas for a new or a changed agent or unit.
 * @param {'agent' | 'unit'} kind
 * @param {{ target?: string | null, from?: string | null, draft?: object | null, roster?: { roles: object[] },
 *   close?: () => void, kept?: () => void }} ctx `target` is the agent or the unit to change, which opens as
 *   Draft 0; `from` is an agent whose file and settings are Draft 0 of a new agent with no name yet; `draft` is
 *   the pipeline draft; `close` goes back to the roster view and `kept` follows a Keep that wrote.
 * @returns {HTMLElement}
 */
export function agentCanvas(kind, ctx) {
  const c = {
    kind,
    ctx,
    head: h('header', { class: 'ac-head' }),
    chat: h('div', { class: 'ac-chat', 'aria-live': 'polite' }),
    ask: h('div', { class: 'ac-ask' }),
    doc: h('div', { class: 'ac-doc' }),
    stale: null,
    state: {
      id: null,
      turns: [],
      drafts: [],
      work: null,
      at: 0,
      errors: [],
      keepErrors: [],
      cost: 0,
      running: false,
      keeping: false,
      done: false,
      edited: false,
      made: null,
      mode: null,
      message: '',
      failure: '',
      jsonText: null,
      jsonError: '',
    },
  };
  draw(c);
  if (ctx.target || (kind === 'agent' && ctx.from)) {
    void open(c);
  }
  return h(
    'div',
    { class: 'ac', 'data-kind': kind },
    c.head,
    h('div', { class: 'ac-cols' }, h('section', { class: 'ac-talk' }, c.chat, c.ask), h('section', {}, c.doc)),
  );
}
