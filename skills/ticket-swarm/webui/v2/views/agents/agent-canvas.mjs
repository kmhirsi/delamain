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
import { teamOf } from './agents-team.mjs';
import { sideOf } from '../../shell/side-grip.mjs';
import { strand } from '../../shell/strand.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { commitOffer } from '../../shell/repo-acts.mjs';
import {
  fillLog,
  noteLine,
  sayBlock,
  sendButton,
  sendOnEnter,
  talkComposer,
  talkHead,
  talkInput,
  talkLog,
  workingLine,
  youBubble,
} from '../../shell/talk.mjs';
import { unitFlow } from './pipeline-draft.mjs';

const TEAM_LEAST = 640;
const TEAM_TALL = 280;
const WORDS = {
  agent: { made: 'New agent', change: 'Change agent', whole: 'Whole agent', first: 'Say what the agent must do.' },
  unit: { made: 'New unit', change: 'Change unit', whole: 'Whole unit', first: 'Say what the unit is for.' },
};

const clone = (value) => structuredClone(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const money = (usd) => `$${usd.toFixed(2)}`;
const card = (head, ...parts) => h('section', { class: 'ac-card' }, h('header', {}, ...head), ...parts);

const shown = ({ state }) => (state.at === state.drafts.length - 1 ? state.work : state.drafts[state.at]?.proposal);
const previous = ({ state }) => state.drafts[state.at - 1]?.proposal ?? null;
const isLast = ({ state }) => state.at === state.drafts.length - 1;
const numberOf = ({ ctx }, i) => i + (ctx.target || ctx.from ? 0 : 1);

export function withName(text, name) {
  const head = /^---\r?\n[\s\S]*?\r?\n---/u.exec(text)?.[0];
  return head ? head.replace(/^name:.*$/mu, `name: ${name}`) + text.slice(head.length) : text;
}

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

const PIPELINE = 'docs/agents/pipeline.json';

const errorsOf = (answer) =>
  answer.error
    ? [answer.error]
    : (answer.errors ?? []).map((e) => (typeof e === 'string' ? e : `${e.field} ${e.message}`));

async function writePipeline(change) {
  const got = await request('/pipeline');
  if (got.error) {
    return [got.error];
  }
  const { pipeline } = got;
  change(pipeline);
  return errorsOf(await request('/pipeline', { pipeline, dryRun: false }));
}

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
  c.state.wrote.add(made.file);
  return [];
}

async function keepAgent(c) {
  const { name, text, settings } = c.state.work;
  const needs = writesOf(c);
  const made = c.ctx.target ? [] : await makeAgent(c);
  if (made.length > 0) {
    return made;
  }
  const saved = needs.file ? await request('/agent-file', { name, text, dryRun: false }) : {};
  const file = errorsOf(saved);
  if (file.length > 0) {
    return c.state.made === name
      ? [`.claude/agents/${name}.md is written from the template, not from the draft.`, ...file]
      : file;
  }
  if (saved.file) {
    c.state.wrote.add(saved.file);
  }
  return needs.pipeline ? writePipeline((pipeline) => applySettings(pipeline, name, settings)) : [];
}

const keepUnit = (c) =>
  writePipeline((pipeline) => {
    pipeline.profiles = { ...pipeline.profiles, [c.state.work.name]: clone(c.state.work.unit) };
  });

function writtenTurn(c, pipeline) {
  const files = [...c.state.wrote, ...(pipeline ? [PIPELINE] : [])].filter(Boolean);
  c.state.wrote.clear();
  const words = `${files.join(' and ')} ${files.length === 1 ? 'is' : 'are'} written, and not committed yet.`;
  return files.length > 0 ? { by: 'kept', text: words, offer: commitOffer(files) } : null;
}

async function keep(c) {
  Object.assign(c.state, { keeping: true, keepErrors: [] });
  drawHead(c);
  const pipeline = c.kind === 'unit' || writesOf(c).pipeline;
  const errors = await (c.kind === 'agent' ? keepAgent(c) : keepUnit(c));
  c.state.keeping = false;
  if (errors.length > 0) {
    c.state.keepErrors = errors;
    draw(c);
    return;
  }
  c.state.done = true;
  const turn = writtenTurn(c, pipeline);
  if (turn) {
    c.state.turns.push(turn);
  }
  draw(c);
  c.ctx.kept?.();
}

function keepButton(c) {
  const { state } = c;
  const needs = writesOf(c);
  const count = Number(needs.file) + Number(needs.pipeline);
  const text = c.kind === 'unit' ? 'Keep: save the pipeline' : `Keep: write ${count} ${count === 1 ? 'file' : 'files'}`;
  const why = [
    state.done && 'Written. The chat offers the commit.',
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
  const draftChip = state.work
    ? `Draft ${numberOf(c, state.at)}${copy} · nothing is written`
    : 'No draft yet · nothing is written';
  const chip = state.done ? `Draft ${numberOf(c, state.at)} · written` : draftChip;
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
    h('span', { class: 'chip', 'data-tone': state.done ? 'green' : 'amber' }, chip),
    h('span', { class: 'ae-grow' }),
    picks.length > 1 ? segments(picks, String(state.at), pick, 'Drafts') : null,
    action('Discard', () => ctx.close?.()),
    keepButton(c),
  ];
  c.head.replaceChildren(...parts.filter(Boolean));
}

function turnOf(c, turn) {
  if (turn.by === 'owner') {
    return [youBubble({ text: turn.text })];
  }
  if (turn.by === 'error') {
    return [noteLine(turn.text, 'bad')];
  }
  if (turn.by === 'kept') {
    return [noteLine(turn.text), turn.offer];
  }
  const show = () => {
    c.state.at = turn.draft;
    c.state.mode = null;
    draw(c);
  };
  const chip =
    turn.draft === undefined
      ? 'The draft did not change.'
      : action(`Draft ${numberOf(c, turn.draft)}`, show, { title: 'Show this draft' });
  return [sayBlock(turn.text), noteLine(chip)];
}

function drawChat(c) {
  const { state, ctx, kind } = c;
  const start = ctx.from ? `Say how the new agent differs from ${ctx.from}.` : WORDS[kind].first;
  const first = ctx.target ? `Say what to change of ${ctx.target}.` : start;
  const empty = h(
    'div',
    { class: 'talk-empty' },
    h('p', {}, `${first} The assistant writes a draft. Nothing is written until you keep it.`),
  );
  fillLog(
    c.chat,
    [
      ...(state.turns.length > 0 ? state.turns.flatMap((turn) => turnOf(c, turn)) : [empty]),
      state.running ? workingLine('The assistant works on the draft.') : null,
    ].filter(Boolean),
  );
}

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
    state.drafts.push({ proposal: clone(state.work), by: 'owner' });
  }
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
  const area = talkInput({
    rows: 2,
    placeholder: state.work ? 'Ask for a change, or edit the draft yourself…' : 'Say what the agent must do…',
    'aria-label': 'Message to the assistant',
  });
  area.value = state.message;
  area.addEventListener('input', () => {
    state.message = area.value;
  });
  sendOnEnter(area, () => void send(c));
  const go = sendButton({ onSend: () => void send(c) });
  go.disabled = state.running;
  const asked = state.turns.filter((t) => t.by === 'owner').length;
  c.ask.replaceChildren(
    talkComposer({
      input: area,
      send: go,
      before: h(
        'div',
        { class: 'ae-row' },
        h('small', {}, 'Change'),
        h('span', { class: 'chip', 'data-tone': 'blue' }, WORDS[kind].whole),
      ),
      foot: h('small', {}, `${asked} ${asked === 1 ? 'turn' : 'turns'} · ${money(state.cost)}`),
    }),
  );
}

function edited(c) {
  Object.assign(c.state, { edited: true, done: false });
  drawHead(c);
  c.stale?.removeAttribute('hidden');
}

function linesOf(before, text) {
  const rows = lineDiff(before, text).map(({ n, text: line, mark }) =>
    h('div', { 'data-mark': mark }, h('span', {}, n === null ? '' : String(n)), h('span', {}, line)),
  );
  return h('div', { class: 'ac-lines' }, ...rows);
}

const countOf = (text) =>
  `${text.split('\n').length} lines · about ${thousands(tokenGuess(text))} tokens, at 4 characters per token`;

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

function drawTeam(pipeline, draft, place) {
  const { name, unit } = draft;
  const merged = { ...clone(pipeline), profiles: { ...pipeline.profiles, [name]: clone(unit) } };
  const touched = (id) => Boolean(unit.stages?.[id] ?? unit.agents?.[id]);
  const { tree, backs } = teamOf(unitFlow(merged, name), { marked: true, touched });
  if (!(place.clientWidth > 0)) {
    return;
  }
  const el = strand(tree, { id: 'draft', size: 'l', w: Math.max(TEAM_LEAST, place.clientWidth), h: TEAM_TALL, backs });
  if (el.parentElement !== place) {
    place.replaceChildren(el);
  }
}

function drawFlow(c, draft, place, changes) {
  if (c.ctx.draft) {
    try {
      drawTeam(c.ctx.draft, draft, place);
    } catch (error) {
      console.warn(error);
      const words = 'The team cannot be drawn from this pipeline. Check its stages.';
      place.replaceChildren(h('p', { class: 'banner', 'data-tone': 'red' }, words));
    }
  } else {
    place.replaceChildren(h('p', {}, 'The pipeline is not read yet.'));
  }
  const lines = unitChanges(draft.unit);
  changes.replaceChildren(
    ...(lines.length > 0 ? lines : ['The unit changes nothing.']).map((line) => h('li', {}, line)),
  );
}

const KEY_TEXT = { new: 'new', changed: 'changed', old: 'removed' };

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
  new ResizeObserver(() => drawFlow(c, draft, flow, changes)).observe(flow);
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
    card([h('b', {}, 'Team'), h('small', {}, 'against the default pipeline')], flow, changes),
    card(
      [h('b', {}, 'File'), h('code', {}, 'docs/agents/pipeline.json')],
      h('div', { class: 'ac-body' }, keys, area, bad),
    ),
  ];
}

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

const entryOf = (roster, target) =>
  (roster?.roles ?? []).find((r) => [r.definition, r.role, `swarm-${r.role}`].includes(target));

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

export function agentCanvas(kind, ctx) {
  const c = {
    kind,
    ctx,
    head: h('header', { class: 'ac-head' }),
    chat: talkLog(),
    ask: h('div', {}),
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
      wrote: new Set(),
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
  const talk = h('section', { class: 'ac-talk' }, talkHead({ role: 'Assistant', slot: true }), c.chat, c.ask);
  const cols = h('div', { class: 'ac-cols' }, talk, h('section', {}, c.doc));
  const { grip, fit } = sideOf(cols, talk, { name: () => 'agents', repo: () => ctx.root, side: 'left' });
  cols.append(grip);
  fit();
  return h('div', { class: 'ac', 'data-kind': kind }, c.head, cols);
}
