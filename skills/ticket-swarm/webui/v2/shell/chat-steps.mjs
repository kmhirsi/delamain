import {
  KINDS,
  groupSteps,
  kTokens,
  kindOfStep,
  openByDefault,
  quietSummary,
  stepsShown,
  tookText,
} from './chat-model.mjs';
import { btn, codeBlock, diffBlock, termBlock } from './code-block.mjs';
import { h, icon } from './dom.mjs';
import { openFile } from './editor-seat.mjs';
import { langOfFile } from './hl.mjs';
import { renderMarkdown } from './markdown.mjs';
import { orb } from './marks.mjs';
import { viewName } from './pet-model.mjs';

const NEW_LINES = 6;
const EDIT_LINES = 14;
const OUT_LINES = 6;

const SEARCH_LEAD = { Glob: 'for files ', Grep: 'the code for ', WebSearch: 'the web for ' };
const HELPER_STATE = { run: 'at work', ok: 'done', fail: 'failed', stopped: 'stopped', stopping: 'stopping' };
const HIT = /^(?<file>(?:[A-Za-z]:)?[^:\n]+):(?<n>\d+):(?<text>.*)$/u;

const slashed = (file) => String(file ?? '').replaceAll('\\', '/');
const baseName = (file) => slashed(file).split('/').at(-1);
const dirName = (file) => slashed(file).split('/').slice(0, -1).join('/');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function shortDir(dir, max = 34) {
  if (dir.length <= max) {
    return dir;
  }
  const parts = dir.split('/');
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

export function stepCtx(given = {}) {
  return {
    key: 'chat',
    folds: {},
    cache: null,
    unfolded: false,
    tray: false,
    model: null,
    openFile,
    taskOf: () => null,
    known: new Set(),
    waits: () => false,
    stopTask: null,
    showOutput: null,
    ...given,
  };
}

export function fileLink(file, ctx, opts = {}) {
  const el = h('button', { type: 'button', class: 'ck-file', title: `Open ${slashed(file)}` }, baseName(file));
  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    ctx.openFile?.(slashed(file), opts);
  });
  const dir = shortDir(dirName(file));
  return [el, dir ? h('span', { class: 'ck-path' }, dir) : null];
}

function openLink(file, ctx, opts) {
  return btn(`Open ${baseName(file)}`, ['Open file', icon('external')], () => ctx.openFile?.(slashed(file), opts), {
    cls: 'ghost kb-fold',
  });
}

export const counts = ({ added = 0, removed = 0 } = {}) => [
  added ? h('span', { class: 'ck-add' }, `+${added}`) : null,
  removed ? h('span', { class: 'ck-del' }, `−${removed}`) : null,
];

const LIVE = {
  Read: 'Reading',
  Listed: 'Listing',
  Looked: 'Looking',
  Searched: 'Searching',
  Edited: 'Editing',
  Wrote: 'Writing',
  Ran: 'Running',
  Opened: 'Opening',
  Used: 'Using',
  Asked: 'Asking',
  Updated: 'Updating',
  Thought: 'Thinking',
};

const NOT_DONE = {
  Read: 'Did not read',
  Listed: 'Did not list',
  Looked: 'Did not look',
  Searched: 'Did not search',
  Edited: 'Did not edit',
  Wrote: 'Did not write',
  Ran: 'Did not run',
  Opened: 'Did not open',
  Used: 'Did not use',
  Asked: 'Did not ask',
  Updated: 'Did not update',
  Thought: 'Thought',
};

const HALTED = { refused: 'you said no', stopped: 'stopped' };

function wordsOf(step) {
  const title = String(step.title ?? '');
  const at = title.indexOf(' ');
  const [verb, rest] = at < 0 ? [title, ''] : [title.slice(0, at), title.slice(at + 1)];
  if (!Object.hasOwn(LIVE, verb)) {
    return ['', title];
  }
  if (Object.hasOwn(HALTED, step.state)) {
    return [NOT_DONE[verb], rest];
  }
  return [step.state === 'run' ? LIVE[verb] : verb, rest];
}

const firstLine = (text) =>
  String(text ?? '')
    .split('\n')
    .find((line) => line.trim())
    ?.replaceAll(/[*_`#>]/gu, '')
    .trim() ?? '';

const lineOf = (step) => step.edit?.hunks.find((hunk) => typeof hunk.new === 'number')?.new ?? null;

function whatOf(step, kind, rest, ctx) {
  if (step.file) {
    return fileLink(step.file, ctx, { line: lineOf(step) });
  }
  if (step.query && SEARCH_LEAD[step.tool]) {
    return [SEARCH_LEAD[step.tool], h('code', {}, step.query)];
  }
  if (kind === 'skill' && step.skill) {
    return ['the skill ', h('code', {}, `/${step.skill}`)];
  }
  if (kind === 'look' && step.about) {
    return ['at ', h('b', {}, step.about), ' ', h('span', { class: 'ck-path' }, viewName(step.view))];
  }
  if (kind === 'think') {
    return [h('span', { class: 'ck-dim' }, firstLine(step.result))];
  }
  return [rest];
}

const meta = (words, tone = null) =>
  words.length ? h('span', { class: 'ck-meta', 'data-tone': tone }, ...words.filter(Boolean)) : null;

function runMeta(step, task) {
  if (task && (task.state === 'run' || task.state === 'stopping')) {
    return meta([h('span', { class: 'spinner' }), task.state === 'run' ? 'runs in the background' : 'stopping']);
  }
  const bad = step.state === 'fail' || (typeof step.exit === 'number' && step.exit !== 0);
  const words = [
    typeof step.exit === 'number' ? `exit ${step.exit}` : '',
    typeof step.exit !== 'number' && step.cmd?.bg
      ? `background${task ? `, ${HELPER_STATE[task.state] ?? ''}` : ''}`
      : '',
    typeof step.exit !== 'number' && !step.cmd?.bg && step.state === 'fail' ? 'failed' : '',
    tookText(step.ms),
  ].filter(Boolean);
  return meta(words.length ? [words.join(' · ')] : [], bad ? 'bad' : null);
}

function metaOf(step, kind, ctx) {
  if (ctx.waits(step.id)) {
    return meta(['waits for your OK'], 'need');
  }
  if (step.state === 'run') {
    return meta([h('span', { class: 'spinner' }), kind === 'run' ? 'running' : '']);
  }
  if (Object.hasOwn(HALTED, step.state)) {
    return meta([HALTED[step.state]], 'halt');
  }
  if (kind === 'run') {
    return runMeta(step, step.task ? ctx.taskOf(step.task) : null);
  }
  if (step.state === 'fail') {
    return meta(['failed'], 'bad');
  }
  if (kind === 'edit' && step.edit) {
    return meta(counts(step.edit));
  }
  if (kind === 'read' && step.lines) {
    return meta([plural(step.lines, 'line', 'lines')]);
  }
  if (kind === 'look' && step.tokens) {
    return meta([`about ${step.tokens} tokens`]);
  }
  if (kind === 'other' && step.via) {
    return meta([`via ${step.via}`]);
  }
  const took = tookText(step.ms);
  return took ? meta([took]) : null;
}

const detail = (text, bad = false) =>
  text ? h('pre', { class: 'ck-detail', 'data-tone': bad ? 'bad' : null }, text) : null;

function editBody(step, ctx) {
  const bad = step.state === 'fail' ? detail(step.result, true) : null;
  if (!step.edit?.hunks.length) {
    return bad;
  }
  const lang = langOfFile(step.file);
  const tail = [
    openLink(step.file, ctx, { line: lineOf(step) }),
    step.edit.cut ? h('span', { class: 'ck-meta' }, 'Only the start is kept here') : null,
  ];
  const made = step.edit.mode === 'new';
  const text = step.edit.hunks.flatMap((hunk) => hunk.lines.map((line) => line.slice(1))).join('\n');
  const block = made
    ? codeBlock(text, { lang, numbers: true, max: ctx.unfolded ? 0 : NEW_LINES, tail, bare: true })
    : diffBlock(step.edit.hunks, { lang, max: ctx.unfolded ? 0 : EDIT_LINES, tail, bare: true });
  return bad ? [block, bad] : block;
}

function taskTail(step, task, ctx) {
  if (!task) {
    return [];
  }
  const live = task.state === 'run';
  return [
    ctx.showOutput
      ? btn('Show its output', ['Output', icon('external')], () => ctx.showOutput(task), { cls: 'ghost kb-fold' })
      : null,
    live && ctx.stopTask
      ? btn('Stop this command', [icon('stop'), 'Stop'], () => ctx.stopTask(task), { cls: 'ghost kb-fold' })
      : null,
  ];
}

function runBody(step, ctx) {
  if (!step.cmd) {
    return detail(step.result, step.state === 'fail');
  }
  const task = step.task ? ctx.taskOf(step.task) : null;
  return termBlock({
    shell: step.cmd.shell,
    command: step.cmd.text,
    output: step.out?.text ?? '',
    failed: step.state === 'fail' || (typeof step.exit === 'number' && step.exit !== 0),
    max: ctx.unfolded ? 0 : OUT_LINES,
    tail: taskTail(step, task, ctx),
  });
}

function hitsBody(step, ctx) {
  const rows = String(step.result ?? '')
    .split('\n')
    .filter((row) => row.trim());
  const hits = rows.map((row) => HIT.exec(row)?.groups ?? null);
  if (!rows.length || !hits.every(Boolean)) {
    return detail(step.result, step.state === 'fail');
  }
  return h(
    'ul',
    { class: 'ck-hits' },
    ...hits.map((hit) =>
      h(
        'li',
        {},
        h('span', { class: 'ck-hit-file' }, ...fileLink(hit.file, ctx, { line: Number(hit.n) })),
        h('span', { class: 'ck-hit-n' }, `:${hit.n}`),
        h('code', {}, hit.text.trim()),
      ),
    ),
  );
}

export function todoList(todos) {
  return h(
    'ul',
    { class: 'ck-todo' },
    ...todos.map((todo) =>
      h(
        'li',
        { 'data-state': todo.state },
        h('span', { class: 'ck-box-mark' }, todo.state === 'ok' ? icon('check') : null),
        h('span', {}, todo.text),
      ),
    ),
  );
}

function bodyOf(step, kind, ctx) {
  switch (kind) {
    case 'todo':
      return step.todos?.length ? todoList(step.todos) : null;
    case 'edit':
      return editBody(step, ctx);
    case 'run':
      return runBody(step, ctx);
    case 'search':
      return hitsBody(step, ctx);
    case 'think':
      return step.result ? h('div', { class: 'ck-thought markdown' }, ...renderMarkdown(step.result)) : null;
    case 'read':
      return step.state === 'fail' ? detail(step.result, true) : null;
    default:
      return detail(step.result, step.state === 'fail');
  }
}

function remember(el, key, ctx) {
  el.firstElementChild.addEventListener('click', () => {
    ctx.folds[key] = !el.open;
  });
  return el;
}

export function stepRow(step, ctx, key = `${ctx.key}:${step.id}`) {
  const kind = kindOfStep(step);
  const look = KINDS[kind];
  const [verb, rest] = wordsOf(step);
  const waits = ctx.waits(step.id);
  const body = waits ? null : bodyOf(step, kind, ctx);
  const head = [
    h('span', { class: 'ck-ico' }, icon(look.icon)),
    verb ? h('span', { class: 'ck-verb' }, verb) : null,
    h('span', { class: 'ck-what' }, ...whatOf(step, kind, rest, ctx)),
    metaOf(step, kind, ctx),
    body ? h('span', { class: 'ck-chev' }, icon('next')) : null,
  ];
  const props = {
    class: 'ck-step',
    'data-kind': kind,
    'data-tone': look.tone,
    'data-state': waits ? 'wait' : (step.state ?? 'ok'),
  };
  if (!body) {
    return h('div', props, h('div', { class: 'ck-line' }, ...head));
  }
  const open = ctx.folds[key] ?? openByDefault(step, ctx);
  return remember(
    h(
      'details',
      { ...props, open },
      h('summary', { class: 'ck-line' }, ...head),
      h('div', { class: 'ck-body' }, ...[body].flat()),
    ),
    key,
    ctx,
  );
}

function sub(title, key, ctx, body, count = null) {
  return remember(
    h(
      'details',
      { class: 'ck-sub', open: ctx.folds[key] ?? ctx.unfolded },
      h(
        'summary',
        { class: 'ck-line' },
        h('span', { class: 'ck-what' }, title),
        count ? h('span', { class: 'ck-meta' }, count) : null,
        h('span', { class: 'ck-chev' }, icon('next')),
      ),
      body,
    ),
    key,
    ctx,
  );
}

const helperName = (type) => (type && type !== 'helper' && type !== 'general-purpose' ? `Helper · ${type}` : 'Helper');

const HELPER_VERB = {
  run: 'Started a helper',
  stopping: 'Started a helper',
  fail: 'A helper failed',
  stopped: 'A helper stopped',
};

function helperRow(step, { state, stats, key, ctx, inner }) {
  const helper = step.helper;
  const live = state === 'run' || state === 'stopping';
  const failed = state === 'fail';
  const title = String(step.title ?? '').replace(/^Asked a helper: /u, '') || helper.task;
  return remember(
    h(
      'details',
      {
        class: 'ck-step',
        'data-kind': 'helper',
        'data-tone': failed ? 'red' : 'purple',
        'data-state': failed ? 'fail' : 'ok',
        open: ctx.folds[key] ?? failed,
      },
      h(
        'summary',
        { class: 'ck-line' },
        h('span', { class: 'ck-ico' }, icon('helpers')),
        h('span', { class: 'ck-verb' }, HELPER_VERB[state] ?? 'Asked a helper'),
        h('span', { class: 'ck-what' }, title),
        meta([live ? 'in the background' : stats], failed ? 'bad' : null),
        h('span', { class: 'ck-chev' }, icon('next')),
      ),
      h(
        'div',
        { class: 'ck-body ck-helper-body' },
        helper.task && helper.task !== title ? h('p', { class: 'ck-helper-task' }, helper.task) : null,
        helper.report ? h('div', { class: 'talk-say markdown ck-report' }, ...renderMarkdown(helper.report)) : null,
        helper.steps?.length ? trail(helper.steps, inner) : null,
      ),
    ),
    key,
    ctx,
  );
}

export function helperCard(step, ctx, key = `${ctx.key}:${step.id}`) {
  const helper = step.helper;
  const task = helper.agent ? ctx.taskOf(helper.agent) : null;
  const state = task?.state === 'stopping' ? 'stopping' : (helper.state ?? step.state);
  const running = state === 'run' || state === 'stopping';
  const model = helper.model ?? ctx.model;
  const stats = [
    helper.tools ? plural(helper.tools, 'tool', 'tools') : '',
    helper.tokens ? `${kTokens(helper.tokens)} tokens` : '',
    tookText(helper.ms || step.ms),
  ]
    .filter(Boolean)
    .join(' · ');
  const inner = { ...ctx, key, unfolded: false, tray: false };
  if (!ctx.unfolded && (!running || (helper.bg && ctx.tray))) {
    return helperRow(step, { state, stats, key, ctx, inner });
  }
  const stop =
    running && task && ctx.stopTask
      ? btn('Stop this helper', [icon('stop'), 'Stop'], () => ctx.stopTask(task), { cls: 'ghost kb-fold' })
      : null;
  return h(
    'section',
    { class: 'ck-helper', 'data-state': state, 'data-tone': running ? 'purple' : state === 'fail' ? 'red' : 'green' },
    h(
      'header',
      {},
      orb({ model, role: 'agent', size: 18, act: running ? 'searching' : 'resting' }),
      h('strong', {}, helperName(helper.type)),
      helper.model ? h('span', { class: 'ck-helper-model' }, helper.model) : null,
      helper.bg ? h('span', { class: 'ck-tag' }, icon('layers'), 'background') : null,
      h('span', { class: 'ck-helper-state' }, h('i', {}), HELPER_STATE[state] ?? state),
    ),
    h('p', { class: 'ck-helper-task' }, helper.task || step.title),
    running && helper.now
      ? h('p', { class: 'ck-helper-now' }, h('span', { class: 'ck-ico', 'data-tone': 'blue' }, icon('eye')), helper.now)
      : null,
    stats || stop ? h('p', { class: 'ck-meta' }, stats, stop) : null,
    helper.steps?.length
      ? sub(
          'What it did',
          `${key}:steps`,
          ctx,
          trail(helper.steps, inner),
          plural(helper.steps.length, 'step', 'steps'),
        )
      : null,
    helper.said && running
      ? sub(
          'What it says',
          `${key}:said`,
          ctx,
          h('div', { class: 'talk-say markdown ck-report' }, ...renderMarkdown(helper.said)),
        )
      : null,
    helper.report
      ? sub(
          'Its report',
          `${key}:report`,
          ctx,
          h('div', { class: 'talk-say markdown ck-report' }, ...renderMarkdown(helper.report)),
        )
      : null,
  );
}

function stepEl(step, at, ctx) {
  const key = `${ctx.key}:${step.id ?? at}`;
  const task = ctx.taskOf(step.task ?? step.helper?.agent ?? '');
  const sig = `${JSON.stringify(step)}|${ctx.unfolded}|${task?.state ?? ''}|${ctx.waits(step.id)}`;
  const had = ctx.cache?.get(key);
  if (had?.sig === sig) {
    return had.el;
  }
  const el = step.helper ? helperCard(step, ctx, key) : stepRow(step, ctx, key);
  ctx.cache?.set(key, { sig, el });
  return el;
}

function quietGroup(steps, all, ctx) {
  const { kinds, text } = quietSummary(steps);
  const live = steps.find((step) => step.state === 'run');
  const lead = KINDS[live ? kindOfStep(live) : kinds[0]];
  const key = `${ctx.key}:q:${steps[0].id ?? all.indexOf(steps[0])}`;
  return remember(
    h(
      'details',
      { class: 'ck-quiet', 'data-state': live ? 'run' : 'ok', open: ctx.folds[key] ?? false },
      h(
        'summary',
        { class: 'ck-line' },
        h('span', { class: 'ck-ico', 'data-tone': lead.tone }, icon(lead.icon)),
        h('span', { class: 'ck-what' }, text),
        h('span', { class: 'ck-meta' }, live ? h('span', { class: 'spinner' }) : null, `${steps.length} steps`),
        h('span', { class: 'ck-chev' }, icon('next')),
      ),
      h('div', { class: 'ck-trail ck-nest' }, ...steps.map((step) => stepEl(step, all.indexOf(step), ctx))),
    ),
    key,
    ctx,
  );
}

export function trail(steps, given) {
  const ctx = given?.taskOf ? given : stepCtx(given);
  const shown = stepsShown(steps, ctx);
  if (shown.length === 0) {
    return null;
  }
  const rows = groupSteps(shown, { unfolded: ctx.unfolded }).map((part) =>
    part.type === 'quiet' ? quietGroup(part.steps, steps, ctx) : stepEl(part.step, steps.indexOf(part.step), ctx),
  );
  return h('div', { class: 'ck-trail' }, ...rows);
}
