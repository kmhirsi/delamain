import { PICTURE_VIEWS, minutesText, openAsk, tokens as kTokens, viewName } from './pet-model.mjs';

export const ACTS = {
  idle: { tone: 'grey', orb: 'resting', busy: false },
  think: { tone: 'purple', orb: 'reasoning', busy: true },
  write: { tone: 'purple', orb: 'writing', busy: true },
  look: { tone: 'blue', orb: 'searching', busy: true },
  change: { tone: 'green', orb: 'writing', busy: true },
  run: { tone: 'text', orb: 'running', busy: true },
  helpers: { tone: 'purple', orb: 'delegating', busy: true },
  need: { tone: 'amber', orb: 'asking', busy: false },
  fail: { tone: 'red', orb: 'failed', busy: false },
  done: { tone: 'green', orb: 'done', busy: false },
};

export const KINDS = {
  think: { icon: 'think', tone: 'purple', act: 'think', one: 'thought', many: () => 'thought' },
  read: { icon: 'file', tone: 'blue', act: 'look', one: 'read 1 file', many: (n) => `read ${n} files` },
  search: { icon: 'search', tone: 'blue', act: 'look', one: 'searched once', many: (n) => `searched ${n} times` },
  web: { icon: 'globe', tone: 'blue', act: 'look', one: 'opened 1 page', many: (n) => `opened ${n} pages` },
  edit: { icon: 'pencil', tone: 'green', act: 'change', one: 'changed 1 file', many: (n) => `changed ${n} files` },
  run: { icon: 'terminal', tone: 'text', act: 'run', one: 'ran 1 command', many: (n) => `ran ${n} commands` },
  skill: { icon: 'spark', tone: 'purple', act: 'think', one: 'used 1 skill', many: (n) => `used ${n} skills` },
  helper: { icon: 'helpers', tone: 'purple', act: 'helpers', one: 'asked 1 helper', many: (n) => `asked ${n} helpers` },
  todo: { icon: 'todo', tone: 'purple', act: 'think', one: 'updated its steps', many: () => 'updated its steps' },
  other: { icon: 'plug', tone: 'blue', act: 'look', one: 'used 1 tool', many: (n) => `used ${n} tools` },
};

const LOUD = new Set(['edit', 'run', 'helper']);

const TITLE_KINDS = [
  [/^(?:read|listed)\b/iu, 'read'],
  [/^(?:searched|looked)\b/iu, 'search'],
  [/^(?:edited|wrote|changed)\b/iu, 'edit'],
  [/^ran\b/iu, 'run'],
  [/^opened\b/iu, 'web'],
  [/^thought\b/iu, 'think'],
  [/^asked a helper\b/iu, 'helper'],
];

export function kindOfStep(step) {
  if (Object.hasOwn(KINDS, step?.kind)) {
    return step.kind;
  }
  return TITLE_KINDS.find(([rule]) => rule.test(step?.title ?? ''))?.[1] ?? 'other';
}

export const isQuiet = (step) => !LOUD.has(kindOfStep(step)) && step.state !== 'fail';

export function groupSteps(steps, { unfolded = false } = {}) {
  const out = [];
  let quiet = [];
  const flush = () => {
    if (quiet.length > 1 && !unfolded) {
      out.push({ type: 'quiet', steps: quiet });
    } else {
      out.push(...quiet.map((step) => ({ type: 'step', step })));
    }
    quiet = [];
  };
  for (const step of steps) {
    if (isQuiet(step)) {
      quiet.push(step);
    } else {
      flush();
      out.push({ type: 'step', step });
    }
  }
  flush();
  return out;
}

export const stepsShown = (steps, { unfolded = false, tray = false, waits = () => false } = {}) =>
  tray && !unfolded ? steps.filter((step) => kindOfStep(step) !== 'todo' && !waits(step.id)) : steps;

export function quietSummary(steps) {
  const seen = new Map();
  for (const step of steps) {
    const kind = kindOfStep(step);
    seen.set(kind, (seen.get(kind) ?? 0) + 1);
  }
  const text = [...seen].map(([kind, n]) => (n === 1 ? KINDS[kind].one : KINDS[kind].many(n))).join(', ');
  return { kinds: [...seen.keys()], text: text.charAt(0).toUpperCase() + text.slice(1) };
}

const HALTED = new Set(['refused', 'stopped']);

export function openByDefault(step, { unfolded = false, tray = false } = {}) {
  if (tray && !unfolded && step.cmd?.bg && step.state !== 'fail') {
    return false;
  }
  return unfolded || step.state === 'fail' || (!isQuiet(step) && !HALTED.has(step.state));
}

const baseName = (file) =>
  String(file ?? '')
    .split('/')
    .at(-1);

const clip = (text, max = 48) => {
  const one = String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

const DOING = {
  think: () => 'Thinking',
  read: (step) => `Reading ${baseName(step.file) || 'a file'}`,
  search: (step) => (step.query ? `Searching for “${clip(step.query, 32)}”` : 'Searching'),
  web: () => 'Looking at the web',
  edit: (step) => `${step.tool === 'Write' ? 'Writing' : 'Editing'} ${baseName(step.file) || 'a file'}`,
  run: (step) => `Running ${clip(step.cmd?.text ?? step.title, 40)}`,
  skill: (step) => `Using the skill ${step.skill ?? ''}`.trim(),
  helper: (step) => `A helper works: ${clip(step.title.replace(/^Asked a helper: /u, ''), 40)}`,
  todo: () => 'Planning its steps',
  other: (step) => `Working: ${clip(step.title, 44)}`,
};

export const doing = (step) => DOING[kindOfStep(step)](step);

function runningStep(thread) {
  const last = thread?.items?.findLast((item) => item.kind === 'work');
  return last?.steps.findLast((step) => step.state === 'run' && !(step.helper?.bg || step.cmd?.bg)) ?? null;
}

const liveTasks = (meta) => (meta?.tasks ?? []).filter((task) => task.state === 'run' || task.state === 'stopping');

const PHASES = {
  wait: ['think', 'Waiting for the model'],
  think: ['think', 'Thinking'],
  write: ['write', 'Writing the answer'],
  compact: ['think', 'Making the chat shorter'],
};

const WANTS = /^It wants to /u;

export function activityOf(thread, { sending = false, snapping = false } = {}) {
  const meta = thread?.meta;
  const ask = openAsk(thread);
  if (ask) {
    return { act: 'need', text: `Needs your OK: ${ask.title.replace(WANTS, '')}` };
  }
  if (sending) {
    return { act: 'think', text: snapping ? 'Taking a picture of the page' : 'Sending' };
  }
  if (meta?.busy) {
    const step = runningStep(thread);
    if (step) {
      return { act: KINDS[kindOfStep(step)].act, text: doing(step) };
    }
    const [act, text] = PHASES[meta.phase] ?? (meta.draft ? PHASES.write : PHASES.think);
    return { act, text };
  }
  const tasks = liveTasks(meta);
  if (tasks.length) {
    const helpers = tasks.filter((task) => task.type === 'agent').length;
    const text = helpers
      ? `${helpers} ${helpers === 1 ? 'helper' : 'helpers'} at work in the background`
      : `${tasks.length} ${tasks.length === 1 ? 'command runs' : 'commands run'} in the background`;
    return { act: helpers ? 'helpers' : 'run', text };
  }
  const last = thread?.items?.at(-1);
  if (meta?.error || (last?.kind === 'note' && last.tone === 'bad')) {
    return { act: 'fail', text: 'Stopped' };
  }
  if (last?.kind === 'say') {
    return { act: 'done', text: 'Done' };
  }
  return { act: 'idle', text: 'Ready' };
}

export function mergeThread(local, answer) {
  if (!answer || answer.same) {
    return local;
  }
  const fresh = !local || local.id !== answer.id || !Array.isArray(local.items);
  const items = fresh ? [] : [...local.items];
  for (const [at, item] of answer.changed ?? []) {
    items[at] = item;
  }
  items.length = Math.min(items.length, answer.total ?? items.length);
  return {
    id: answer.id,
    title: answer.title ?? local?.title ?? '',
    settings: answer.settings ?? local?.settings ?? {},
    seq: answer.seq,
    meta: answer.meta ?? local?.meta ?? {},
    items: Array.from(items, (item) => item ?? { kind: 'note', text: '', rev: 0 }),
  };
}

const FILES_SENT = 40;

export const tokensOf = (chars) => Math.ceil((Number(chars) || 0) / 4);

export { kTokens, openAsk };

const charsOf = (item) =>
  item.lines.reduce((sum, line) => sum + line.length + 1, 0) +
  item.files.reduce((sum, file) => sum + file.length + 1, 0);

export function seesRows(view, seen, choice = {}) {
  const chosen = (id, fallback) => (typeof choice?.[id] === 'boolean' ? choice[id] : fallback);
  const rows = [
    {
      id: 'page',
      icon: 'compass',
      label: 'The page you are on',
      detail: seen?.title || viewName(view),
      lock: true,
      on: true,
      empty: false,
      lines: [],
      files: [],
      tokens: 20,
    },
  ];
  for (const item of seen?.items ?? []) {
    const empty = item.lines.length === 0 && item.files.length === 0;
    rows.push({
      ...item,
      lock: false,
      empty,
      on: !empty && chosen(item.id, !item.off),
      tokens: tokensOf(charsOf(item)),
    });
  }
  if (PICTURE_VIEWS.has(view)) {
    rows.push({
      id: 'picture',
      icon: 'camera',
      label: 'A picture of the page',
      detail: 'Taken when you send',
      lock: false,
      empty: false,
      on: chosen('picture', true),
      lines: [],
      files: [],
      tokens: 1500,
    });
  }
  return rows;
}

const partOf = (title) => /^[^:]+: (?<part>.+)$/su.exec(String(title ?? ''))?.groups.part ?? '';

export const seesShort = (rows) => partOf(rows[0]?.detail) || 'this page';

export function seesLine(rows) {
  const on = rows.filter((row) => row.on);
  const files = Math.min(FILES_SENT, new Set(on.flatMap((row) => row.files)).size);
  const parts = [
    seesShort(rows),
    files ? `${files} ${files === 1 ? 'file' : 'files'}` : '',
    on.some((row) => row.id === 'picture') ? 'a picture of it' : '',
  ].filter(Boolean);
  return `I see ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}

export const PAGE_PARTS = new Set(['view', 'files', 'picture']);

const pagePartsOf = (item) => (item?.attach ?? []).filter((part) => PAGE_PARTS.has(part.kind));

export const sentLine = (parts) =>
  parts.map((part) => (part.kind === 'picture' ? 'a picture' : partOf(part.label) || part.label)).join(', ');

const pageKey = (item) => JSON.stringify(pagePartsOf(item).map((part) => part.label));

export function onlyNews(item, before) {
  return before && pageKey(item) === pageKey(before)
    ? { ...item, attach: (item.attach ?? []).filter((part) => !PAGE_PARTS.has(part.kind)) }
    : item;
}

export function attachOf({ view, seen, choice = {}, hash = '', width = 1280, theme = 'dark' }) {
  const rows = seesRows(view, seen, choice).filter((row) => row.on);
  return {
    view: viewName(view),
    title: seen?.title || viewName(view),
    lines: rows.flatMap((row) => row.lines).slice(0, 30),
    files: [...new Set(rows.flatMap((row) => row.files))].slice(0, FILES_SENT),
    picture: rows.some((row) => row.id === 'picture'),
    hash,
    width,
    theme,
  };
}

export function slashOf(text) {
  return /^\/(?<q>[\w:.-]*)$/u.exec(text)?.groups.q ?? null;
}

export function mentionOf(text) {
  return /(?:^|\s)@(?<q>[^\s@]*)$/u.exec(text)?.groups.q ?? null;
}

export const dropMention = (text) => text.replace(/(?<lead>^|\s)@[^\s@]*$/u, '$<lead>');

export function filterSkills(skills, query, max = 40) {
  const want = String(query ?? '').toLowerCase();
  const rank = (skill) => {
    const name = skill.name.toLowerCase();
    if (name.startsWith(want)) {
      return 0;
    }
    if (name.includes(want)) {
      return 1;
    }
    return String(skill.about ?? '')
      .toLowerCase()
      .includes(want)
      ? 2
      : 3;
  };
  return (skills ?? [])
    .map((skill, at) => ({ skill, at, rank: rank(skill) }))
    .filter((entry) => entry.rank < 3)
    .toSorted((a, b) => a.rank - b.rank || a.at - b.at)
    .slice(0, max)
    .map((entry) => entry.skill);
}

export const foldsPaste = (text) => text.split('\n').length > 8 || text.length > 800;

const seconds = (ms) => (ms < 60e3 ? `${Math.max(1, Math.round(ms / 1000))} s` : minutesText(ms));

export function taskRows(meta, now = Date.now()) {
  return liveTasks(meta).map((task) => {
    const took = task.at ? seconds(Math.max(0, now - task.at)) : '';
    const helper = task.type === 'agent';
    const note = helper
      ? [task.now, task.tools ? `${task.tools} ${task.tools === 1 ? 'tool' : 'tools'}` : '', took]
          .filter(Boolean)
          .join(' · ')
      : [task.state === 'stopping' ? 'stopping' : 'running', took].filter(Boolean).join(' · ');
    return {
      id: task.id,
      helper,
      title: task.title || (helper ? 'A helper' : 'A command'),
      note,
      stopping: task.state === 'stopping',
    };
  });
}

export function changesOf(items) {
  const files = new Map();
  const add = (step) => {
    if (step.kind === 'edit' && step.state === 'ok' && step.file && step.edit) {
      const had = files.get(step.file) ?? { file: step.file, added: 0, removed: 0, made: false, hunks: [] };
      files.set(step.file, {
        file: step.file,
        added: had.added + step.edit.added,
        removed: had.removed + step.edit.removed,
        made: had.made || step.edit.mode === 'new',
        hunks: [...had.hunks, ...step.edit.hunks],
      });
    }
    for (const inner of step.helper?.steps ?? []) {
      add(inner);
    }
  };
  for (const item of items ?? []) {
    for (const step of item.kind === 'work' ? item.steps : []) {
      add(step);
    }
  }
  return files;
}

const PATH = /^(?<file>(?:\.{1,2}\/)?(?:[\w@.-]+\/)+[\w@.-]+\.[A-Za-z0-9]{1,8})(?::(?<line>\d+))?$/u;
const NAME = /^(?<file>[\w@.-]+\.[A-Za-z0-9]{1,8})(?::(?<line>\d+))?$/u;

export function filesOf(items) {
  const files = new Set();
  const take = (steps) => {
    for (const step of steps ?? []) {
      if (step.file) {
        files.add(String(step.file).replaceAll('\\', '/'));
      }
      take(step.helper?.steps);
    }
  };
  for (const item of items ?? []) {
    take(item.steps);
  }
  return files;
}

export function fileRef(text, known = new Set()) {
  const word = String(text ?? '').trim();
  const path = PATH.exec(word)?.groups;
  if (path) {
    return { file: path.file.replace(/^\.\//u, ''), line: path.line ? Number(path.line) : null };
  }
  const name = NAME.exec(word)?.groups;
  if (!name) {
    return null;
  }
  const hits = [...known].filter((file) => file === name.file || file.endsWith(`/${name.file}`));
  return hits.length === 1 ? { file: hits[0], line: name.line ? Number(name.line) : null } : null;
}

export function tookText(ms) {
  if (!ms || ms < 1000) {
    return '';
  }
  return seconds(ms);
}

export function providerOf(options, id) {
  return options?.providers?.find((provider) => provider.id === id) ?? options?.providers?.[0] ?? null;
}

export function modelOf(options, settings) {
  const provider = providerOf(options, settings?.provider);
  const model = provider?.models.find((entry) => entry.id === settings?.model) ?? provider?.models[0] ?? null;
  return { provider, model };
}
