import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { freemem, totalmem } from 'node:os';
import { MAP_DOC } from '../../health/architecture-record.mjs';
import { readMap, readStories } from '../../health/index.mjs';
import { writeSpec } from '../../../design-spec/spec.mjs';
import { lastWords, othersIn, recentArgs, setUpPrivate } from '../server/webui-private.mjs';
import { designSpecOf, SAVED_DIR } from '../server/webui-design-spec.mjs';
import { ActionError } from '../server/webui-http.mjs';
import { codebaseOf } from '../codebase/webui-codebase.mjs';
import { mapDraft, mapRun } from '../codebase/webui-codebase-map.mjs';
import { storiesDraft, storiesRun } from '../codebase/webui-codebase-stories.mjs';
import { isMapSource } from '../codebase/webui-codebase-shards.mjs';
import { DOC_PATHS, UPSTREAM_ARGS, upstreamIn } from '../../private/files.mjs';
import { forgetIgnored } from '../../runner/interface-files.mjs';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { forgetClean } from './setup-clean.mjs';
import { keepPicture } from './setup-picture.mjs';
import { wrongIn } from './setup-repair.mjs';
import { rulesFound } from './setup-rules.mjs';
import { boardAt, BOARD_DOC, hasMap, isRepair, readState, textAt, WHO_WORDS, writeState } from './setup-state.mjs';

const GIT_MS = 20e3;
const GH_MS = 60e3;
const PUSH_MS = 10 * 60e3;
const GB = 1024 ** 3;
const AGENT_GB = 1.5;
const SMALL_REPO = 40;
const HISTORY = 2000;
const SHOWN_COLOURS = 8;
const REPO_NAME = /^[\w.-]+(?:\/[\w.-]+)?$/u;
const HEALTH_IDS = ['agent-cli', 'agent-signin', 'gh-login', 'webui-skills', 'agent-definitions', 'claude-md'];

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const runFile = (file, args, { cwd, timeout = GIT_MS } = {}) =>
  new Promise((resolve) => {
    execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 64 << 20 }, (error, out, err) =>
      resolve({
        ok: !error,
        missing: error?.code === 'ENOENT',
        out: String(out ?? '').trim(),
        err: String(err || error?.message || '').trim(),
      }),
    );
  });

export async function trackedIn(root) {
  const listed = await runFile('git', ['-C', root, '-c', 'core.quotepath=off', 'ls-files']);
  return listed.out.split(/\r?\n/u).filter(Boolean);
}

const REMOTE = /github\.com[:/](?<repo>[^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/iu;

export async function remoteOf(root) {
  const { ok, out } = await runFile('git', ['-C', root, 'remote', 'get-url', 'origin']);
  return ok && out ? { url: out, repo: REMOTE.exec(out)?.groups.repo ?? null } : null;
}

async function writersOf(root) {
  const [me, log, refs] = await Promise.all([
    runFile('git', ['-C', root, 'config', 'user.email']),
    runFile('git', ['-C', root, 'log', `-${HISTORY}`, '--format=%ae']),
    runFile('git', ['-C', root, ...UPSTREAM_ARGS]),
  ]);
  const all = new Set(log.out.toLowerCase().split(/\r?\n/u).filter(Boolean));
  const mine = all.delete(me.out.toLowerCase());
  const tip = upstreamIn(refs.out);
  const recent = tip ? await runFile('git', ['-C', root, ...recentArgs(tip)]) : null;
  return { mine, others: all.size, lately: recent?.ok ? othersIn(recent.out, me.out) : 0 };
}

export async function whoFacts(root) {
  const [remote, writers] = await Promise.all([remoteOf(root), writersOf(root)]);
  return {
    remote: remote?.repo ?? null,
    elsewhere: Boolean(remote) && !remote.repo,
    others: writers.lately,
    stranger: !writers.mine && writers.others > 0,
  };
}

const putInPlace = (root) => ['setup', '--root', root, '--local', '--no-agent', '--skills-home'];

async function mustRun(run, args) {
  const result = await run(args);
  if (result.code !== 0) {
    throw new Error(lastWords(result));
  }
}

async function setWho({ root, run, input }) {
  if (input.who === 'mine') {
    const { warnings } = await setUpPrivate(root, run, input);
    return { state: 'done', result: WHO_WORDS.mine, data: { warnings } };
  }
  forgetIgnored(root, DOC_PATHS);
  forgetClean(root);
  await mustRun(run, putInPlace(root));
  const who = (await remoteOf(root)) ? 'team' : 'here';
  writeState(root, { who });
  return { state: 'done', result: WHO_WORDS[who] };
}

const row = (id, name, ok, detail, fix = null, needed = true) => ({ id, name, ok, detail, fix, needed });

async function gitRow(root) {
  const [version, name, email, head, dirty] = await Promise.all([
    runFile('git', ['--version']),
    runFile('git', ['-C', root, 'config', 'user.name']),
    runFile('git', ['-C', root, 'config', 'user.email']),
    runFile('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']),
    runFile('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no']),
  ]);
  if (!name.out || !email.out) {
    return row('git', 'Git', false, 'git does not know your name yet', {
      command: 'git config --global user.name "Your Name" && git config --global user.email "you@example.com"',
    });
  }
  if (!head.ok) {
    return row('git', 'Git', false, 'this repo has no commit yet', {
      command: 'git add -A && git commit -m "First commit"',
    });
  }
  const open = dirty.out ? dirty.out.split('\n').length : 0;
  const words = open > 0 ? `${plural(open, 'changed file')} not committed` : 'clean';
  return row('git', 'Git', true, `${version.out.replace(/^git version /u, '')} · ${words}, on ${head.out}`);
}

function computerRow() {
  const [free, all] = [freemem() / GB, totalmem() / GB];
  const agents = Math.max(1, Math.floor(free / AGENT_GB));
  return row(
    'computer',
    'This computer',
    free >= AGENT_GB,
    `${free.toFixed(1)} of ${Math.round(all)} GB of memory free, enough for ${plural(Math.min(agents, 12), 'agent')} at once`,
    free >= AGENT_GB ? null : { words: 'Close what you do not need before agents build.' },
    false,
  );
}

const passed = (checks, id, provider) =>
  checks.find((one) => one.id === id && (!provider || one.provider === provider));

function agentRow(checks) {
  const lead = checks.find((one) => one.id === 'agent-cli' && !one.extra);
  const cli = lead ?? passed(checks, 'agent-cli');
  const name = cli?.provider === 'antigravity' ? 'Antigravity' : 'Claude Code';
  const login = passed(checks, 'agent-signin', cli?.provider);
  if (cli?.status !== 'pass') {
    return row('agent', name, false, cli?.detail ?? 'not found', cli?.fix ?? null);
  }
  const ok = login?.status === 'pass';
  const version = /^[\d.]+/u.exec(cli.detail)?.[0] ?? 'found';
  return row('agent', name, ok, ok ? `${version}, signed in` : login?.detail, ok ? null : (login?.fix ?? null));
}

function partsRow(checks, provider) {
  const own = ['webui-skills', 'agent-definitions'].map((id) => passed(checks, id, provider)).filter(Boolean);
  const bad = own.find((one) => one.status !== 'pass');
  const count = own.map((one) => /^\d+/u.exec(one.detail)?.[0]).filter(Boolean);
  const words = count.length === 2 ? `${count[0]} skills and ${count[1]} agents in place` : 'in place';
  return row('skills', 'Skills and agents', !bad, bad ? bad.detail : words, bad?.fix ?? null);
}

export function healthRows(checks) {
  const lead = checks.find((one) => one.id === 'agent-cli' && !one.extra)?.provider ?? 'claude';
  const gh = passed(checks, 'gh-login');
  const guide = passed(checks, 'claude-md');
  return [
    agentRow(checks),
    row('github', 'GitHub', gh?.status === 'pass', gh?.detail ?? 'not read', gh?.fix ?? null, false),
    partsRow(checks, lead),
    row('guide', 'CLAUDE.md', guide?.status === 'pass', guide?.detail ?? 'not read', guide?.fix ?? null, false),
  ];
}

const HEALTH_FIXES = { copies: (root) => ['copies', 'out', '--root', root], parts: putInPlace };

const OFFERED = new Set(['skills', 'guide']);

function healthAsks(checks, rows) {
  const copies = checks.find((one) => one.id === 'own-copies')?.choice ?? null;
  const parts = !copies && rows.some((one) => !one.ok && OFFERED.has(one.id));
  return { copies, parts };
}

async function checkHealth({ root, run, input = {}, state = null }) {
  const again = isRepair(state);
  if (again && Object.hasOwn(HEALTH_FIXES, input.fix ?? '')) {
    await mustRun(run, HEALTH_FIXES[input.fix](root));
  }
  const only = [...HEALTH_IDS, ...(again ? ['own-copies'] : [])].flatMap((id) => ['--only', id]);
  const [git, answer] = await Promise.all([gitRow(root), run(['health', '--root', root, '--json', ...only])]);
  let checks;
  try {
    ({ checks } = JSON.parse(answer.out));
  } catch {
    throw new Error(lastWords(answer) || 'Health gave no answer.');
  }
  const [agent, ...rest] = healthRows(checks);
  const rows = [agent, git, ...rest, computerRow()];
  const blocked = rows.filter((one) => one.needed && !one.ok);
  const ok = rows.filter((one) => one.ok).length;
  if (again) {
    const asks = healthAsks(checks, rows);
    if (asks.copies || asks.parts) {
      const shown = rows.map((one) => (OFFERED.has(one.id) ? Object.assign(one, { fix: null }) : one));
      return { state: 'review', result: 'Something to repair', data: { rows: shown, ...asks } };
    }
  }
  return blocked.length > 0
    ? { state: 'review', result: `${plural(blocked.length, 'thing')} to fix first`, data: { rows } }
    : { state: 'done', result: `${ok} of ${rows.length} ready`, data: { rows } };
}

const NOTHING = { state: 'skipped', result: 'No code to read yet', data: { empty: true } };

const costOf = (cost) => (Number.isFinite(cost) ? cost : 0);

export function mapFacts(text, tracked) {
  const { parts } = readMap(text, tracked);
  return {
    files: tracked.filter(isMapSource).length,
    parts: parts.map((part) => ({ name: part.name, purpose: part.purpose ?? '', areas: part.areas.length })),
  };
}

export const modeOf = (root, id) => readState(root)?.steps[id]?.data?.mode ?? 'first';

const smallFix = (state, id) => {
  const part = isRepair(state) ? state.repair.parts.find((one) => one.id === id) : null;
  return Boolean(part && !part.ok && !part.anew);
};

async function drawMapAs(root, mode, way) {
  const { cost, draft, nothing } = await mapRun({ root, mode, dryRun: true, way });
  if (nothing) {
    return null;
  }
  const after = mapDraft(root, mode)?.after;
  if (draft && after) {
    keepPicture(root, after, draft);
  }
  return { state: 'review', costUsd: costOf(cost), data: { mode } };
}

async function drawMap({ root, state }) {
  const files = (await trackedIn(root)).filter(isMapSource).length;
  if (files === 0) {
    return NOTHING;
  }
  const way = files > SMALL_REPO ? 'shards' : 'single';
  const placed = smallFix(state, 'map') && hasMap(root) ? await drawMapAs(root, 'update', 'single') : null;
  return placed ?? drawMapAs(root, 'first', way);
}

const mapResult = ({ parts, files }) => `${plural(parts.length, 'part')} · ${plural(files, 'file')}`;

async function acceptMap({ root }) {
  await mapRun({ root, mode: modeOf(root, 'map'), dryRun: false });
  codebaseOf(root).catch(() => {});
  return { state: 'done', result: mapResult(mapFacts(textAt(root, MAP_DOC), await trackedIn(root))) };
}

export const storyFacts = (text) =>
  readStories(text).surfaces.flatMap((surface) =>
    surface.stories.map((story) => ({
      name: story.name,
      surface: surface.name,
      steps: story.steps.map((step) => step.text).slice(0, 4),
    })),
  );

const undrawn = async () => null;

async function writeStories({ root, input, state }) {
  if ((await trackedIn(root)).filter(isMapSource).length === 0) {
    return NOTHING;
  }
  const fresh = smallFix(state, 'stories') ? 'update' : 'first';
  const mode = input.remark ? modeOf(root, 'stories') : fresh;
  const { cost, nothing } = await storiesRun({
    root,
    mode,
    dryRun: true,
    remark: input.remark ?? '',
    draw: undrawn,
  });
  if (nothing) {
    return { state: 'done', result: 'Every step joins up' };
  }
  return { state: 'review', costUsd: costOf(cost), data: { mode } };
}

async function acceptStories({ root }) {
  await storiesRun({ root, mode: modeOf(root, 'stories'), dryRun: false });
  const stories = storyFacts(textAt(root, 'docs/STORIES.md'));
  return { state: 'done', result: plural(stories.length, 'story', 'stories') };
}

const specs = new Map();

function lookOf(spec) {
  return {
    colours: (spec.palette ?? []).slice(0, SHOWN_COLOURS).map(({ hex, name }) => ({ hex, name })),
    fonts: (spec.fonts ?? []).slice(0, 3).map((font) => font.family),
    stacks: (spec.stacks ?? []).filter((one) => one.files > 0).map(({ label, files }) => ({ label, files })),
    tokens: spec.tokens?.length ?? 0,
    parts: spec.parts?.total ?? 0,
  };
}

async function readLook({ root }) {
  const { spec } = await designSpecOf(root);
  specs.set(root, spec);
  const look = lookOf(spec);
  if (look.colours.length === 0 && look.parts === 0) {
    return { state: 'skipped', result: 'No screens in this repo', data: { empty: true } };
  }
  return { state: 'review', data: { look } };
}

async function saveLook({ root }) {
  const spec = specs.get(root) ?? (await designSpecOf(root)).spec;
  writeSpec(spec, path.join(root, SAVED_DIR));
  specs.delete(root);
  return { state: 'done', result: 'Saved' };
}

const checksIn = (root) => boardAt(root)?.swarm?.checks?.length ?? 0;

async function findRules({ root, state = null }) {
  const kept = isRepair(state) ? checksIn(root) : 0;
  return kept > 0
    ? { state: 'review', data: { rules: [], kept }, asks: true }
    : { state: 'review', data: { rules: rulesFound(root) } };
}

export function applyRules(root, rules) {
  const board = boardAt(root);
  if (!board || !rules) {
    return;
  }
  const checks = rules.filter((one) => one.on).map((one) => one.command);
  writeFileSync(
    path.join(root, BOARD_DOC),
    `${JSON.stringify({ ...board, swarm: { ...board.swarm, checks } }, null, 2)}\n`,
  );
}

async function saveRules({ root, input }) {
  if (input.kept) {
    return { state: 'done', result: `${plural(checksIn(root), 'rule')} kept` };
  }
  const rules = input.rules ?? [];
  writeState(root, { rules });
  applyRules(root, rules);
  const on = rules.filter((one) => one.on).length;
  return { state: 'done', result: on === 0 ? 'No rules yet' : plural(on, 'rule') };
}

const SCOPE =
  'Your GitHub sign-in may not make boards yet. Run this in a terminal, then try again: gh auth refresh -s project';

export async function boardsOf(root) {
  const remote = await remoteOf(root);
  const owner = remote?.repo?.split('/')[0];
  if (!owner) {
    return { boards: [] };
  }
  const listed = await runFile('gh', ['project', 'list', '--owner', owner, '--format', 'json', '--limit', '50'], {
    timeout: GH_MS,
  });
  if (!listed.ok) {
    return { boards: [], error: /scope/iu.test(listed.err) ? SCOPE : listed.err };
  }
  const { projects = [] } = JSON.parse(listed.out);
  return { boards: projects.map(({ number, title }) => ({ number, title })) };
}

async function publishRepo(root, { name, open }) {
  if (typeof name !== 'string' || !REPO_NAME.test(name)) {
    throw new ActionError('Give the GitHub repo a name of letters, digits, dots or dashes.');
  }
  const seen = open === true ? '--public' : '--private';
  const made = await runFile('gh', ['repo', 'create', name, seen, '--source', root, '--remote', 'origin', '--push'], {
    cwd: root,
    timeout: PUSH_MS,
  });
  if (!made.ok) {
    throw new Error(
      made.missing ? 'GitHub’s own tool, gh, is not installed: get it from https://cli.github.com.' : made.err,
    );
  }
}

const LABEL_MS = 30e3;

async function addLabel(root, name, repo) {
  const made = await runFile('gh', ['label', 'create', name, '--repo', repo], { timeout: LABEL_MS });
  if (!made.ok && !/already exists/iu.test(made.err)) {
    throw new Error(`The label ${name} was not made: ${made.err}`);
  }
}

async function repairBoard({ root, run, health }) {
  const { owner, number, repo } = boardAt(root);
  const wrong = health?.checks ? wrongIn('board', health) : [];
  if (wrong.length === 0 || wrong.some((one) => one.id === 'board-config')) {
    const result = await run(['board', 'init', owner, String(number), repo]);
    if (result.code !== 0) {
      const said = lastWords(result);
      throw new Error(/scope/iu.test(said) ? SCOPE : said);
    }
  }
  const labels = wrong.flatMap((one) => one.missing ?? []);
  await Promise.all(labels.map((name) => addLabel(root, name, repo)));
  return { state: 'done', result: `Board ${number} of ${owner}` };
}

async function makeBoard({ root, run, input, state, health = null }) {
  if (input.kind === 'repair' && Number.isInteger(boardAt(root)?.number)) {
    return repairBoard({ root, run, health });
  }
  if (input.kind === 'publish') {
    await publishRepo(root, input);
    writeState(root, { who: 'team' });
  }
  const link = input.kind === 'link' ? ['--project', String(Number(input.number))] : [];
  const result = await run(['setup', '--root', root, '--no-agent', '--no-health', ...link]);
  const board = boardAt(root);
  if (!Number.isInteger(board?.number)) {
    const said = /board init failed: (?<why>.*)/u.exec(result.out)?.groups.why ?? lastWords(result);
    throw new Error(/scope/iu.test(said) ? SCOPE : said);
  }
  applyRules(root, state?.rules);
  return { state: 'done', result: `Board ${board.number} of ${board.owner}` };
}

export const WORK = {
  who: setWho,
  health: checkHealth,
  map: drawMap,
  stories: writeStories,
  ui: readLook,
  rules: findRules,
  board: makeBoard,
};

export const ACCEPT = { map: acceptMap, stories: acceptStories, ui: saveLook, rules: saveRules };

const SHOW = {
  map: async (root) => {
    const text = mapDraft(root, modeOf(root, 'map'))?.after ?? textAt(root, MAP_DOC);
    return text ? mapFacts(text, await trackedIn(root)) : null;
  },
  stories: async (root) => {
    const draft = storiesDraft(root, modeOf(root, 'stories'));
    const text = draft?.after ?? textAt(root, 'docs/STORIES.md');
    return text ? { stories: storyFacts(text), notes: draft?.notes ?? '' } : null;
  },
};

export const factsFor = async (root, step) => (SHOW[step] ? SHOW[step](root) : null);

const OWN_PATHS = [
  'CLAUDE.md',
  'GLOSSARY.md',
  'docs/MAP.md',
  'docs/STORIES.md',
  'docs/agents',
  'docs/design',
  '.claude/skills',
  '.claude/agents',
  '.agents',
];

const git = (root, args, options) => runFile('git', ['-C', root, ...args], options);

export async function setupChanges(root) {
  const listed = await git(root, ['status', '--porcelain', '--untracked-files=all', '--', ...OWN_PATHS]);
  const files = listed.out.split(/\r?\n/u).filter(Boolean).length;
  const { out: branch } = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return { files, branch };
}

export async function saveSetup(root) {
  const { files } = await setupChanges(root);
  if (files === 0) {
    return;
  }
  const there = OWN_PATHS.filter((file) => existsSync(path.join(root, file)));
  const before = await git(root, ['ls-tree', '--name-only', 'HEAD', '--', ...OWN_PATHS]);
  const all = new Set([...there, ...before.out.split(/\r?\n/u).filter(Boolean)]);
  const words = readState(root)?.repair ? 'Repair the Delamain setup' : 'Set up Delamain';
  const added = await git(root, ['add', '--', ...there]);
  const done = added.ok ? await git(root, ['commit', '-m', words, '--', ...all], { timeout: PUSH_MS }) : added;
  if (!done.ok) {
    throw new ActionError(done.err || done.out || 'git did not commit.');
  }
}

export const lostDraft = (root, step) =>
  (step === 'map' && !mapDraft(root, modeOf(root, step))) ||
  (step === 'stories' && !storiesDraft(root, modeOf(root, step)));

export const isPrivate = (root) => Boolean(readMark(root));
