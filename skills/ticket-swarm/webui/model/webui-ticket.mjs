// The tickets of the Web UI view model, from the state, the log and the board, the detail of one ticket, and the
// edit and the proposed fix of a ticket that has not started.
import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { ActionError } from '../server/webui-http.mjs';
import { repoArgs } from '../plan/webui-draft.mjs';
import { warnings } from '../plan/webui-draft-hints.mjs';
import { BODY_MAX, bodyField, modelField, textOf, titleField, unitField } from '../plan/webui-plan-fields.mjs';
import { listLessons } from '../insights/webui-lessons.mjs';
import { runTurn } from '../plan/webui-plan-turn.mjs';
import { attemptsOf } from '../../runner/ladder/backup.mjs';
import { changedMs, listFiles, readJson } from '../../runner/files.mjs';
import { git } from './webui-git.mjs';
import { knownUnits } from '../../runner/pipeline/pipeline.mjs';
import { setUnitLine } from '../../runner/run-files/text.mjs';
import { roundHistory } from './webui-history.mjs';
import { loggedTier } from '../../runner/run-files/runlog.mjs';
import { lockLines, waitTotals } from '../../runner/commands/lockrecord.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { ladderTier, tierAt, MODELS, STOPPED } from '../../runner/ladder/ladder.mjs';
import { gateFile } from './webui-gate-progress.mjs';
import { webuiPipeline } from '../../runner/pipeline/pipeline-copy.mjs';
import { mockupLines } from '../../runner/merge/ui-review.mjs';
import { readdirSync } from 'node:fs';

export { gateOf } from './webui-gate-progress.mjs';

/** Every tier, haiku medium first. */
const LADDER = Array.from({ length: MODELS.length * 3 }, (_, i) => tierAt(MODELS[0], i));

/**
 * The tickets of a state. One that was closed on GitHub shows `closed`: the state keeps the phase it had when
 * the run ended. A live runner still works on its tickets, so there only a stopped one changes.
 */
export function ticketStates(state, { live, closed }) {
  const entries = Object.entries(state?.tickets ?? {}).filter(([, T]) => T && typeof T === 'object');
  return Object.fromEntries(
    entries.map(([n, T]) => {
      const over = closed.has(Number(n)) && T.phase !== 'done' && (!live || STOPPED.has(T.phase));
      return [n, over ? { ...T, phase: 'closed' } : T];
    }),
  );
}

/** What the Web UI draws of the pipeline copy in `state`, a run's. */
export const runPipeline = (state) => webuiPipeline(state?.pipeline);

/** The place of a tier on the ladder: haiku medium is 0, opus xhigh is 8. Null for no known tier. */
function ladderIndex(tier) {
  const i = LADDER.findIndex((t) => t.model === tier?.model && t.effort === tier.effort);
  return i === -1 ? null : i;
}

/** The tier of the last logged round; before the first round, the one the board's planned model gives. */
function ticketTier(logged, T, planned) {
  if (logged || !MODELS.includes(String(planned).toLowerCase())) {
    return logged;
  }
  return ladderTier({ failures: T.failures ?? 0, restart: T.restart }, planned);
}

/** The ticket `key` of a run; with `dir`, `run` and `now`, its live gate from the progress file. */
export function ticketModel(lines, [key, T], cards, { dir, run, now = Date.now(), read } = {}) {
  const n = Number(key);
  const gate = gateFile(T, n, { dir, run, now, read });
  const card = cards.get(n);
  const tier = ticketTier(loggedTier(lines, n), T, card?.planned);
  return {
    n,
    title: card?.title ?? null,
    phase: T.phase ?? null,
    step: T.step ?? null,
    stepAt: T.stepAt ?? null,
    round: T.rounds ?? 0,
    tier,
    ladderIndex: ladderIndex(tier),
    softFails: T.softStreak ?? 0,
    costUsd: T.cost ?? 0,
    commit: T.commit ?? null,
    reason: T.reason ?? null,
    history: roundHistory(T),
    lockWait: T.lockWait ?? null,
    testJobs: T.testJobs ?? null,
    ...(T.waited && { waited: T.waited }),
    ...(gate && { gate }),
    ...(T.provider && { attempts: attemptsOf(T) }),
    // The resolved pipeline of the ticket: without the roles that its profiles remove.
    ...(T.pipeline && { pipeline: webuiPipeline(T.pipeline) }),
  };
}

/** The diff of the inspector shows at most this many lines. */
const DIFF_LINES = 2000;

/** The lines of the section `## <title>` of an issue body. */
function section(body, title) {
  const lines = body.split(/\r?\n/u);
  const heading = new RegExp(String.raw`^#+\s+${title}\s*$`, 'iu');
  const start = lines.findIndex((l) => heading.test(l));
  if (start === -1) {
    return [];
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#+\s/u.test(l));
  return end === -1 ? rest : rest.slice(0, end);
}

/** The list items of the acceptance section, a wrapped item joined; `checked` is its box in the text. */
function acceptanceItems(body) {
  const items = [];
  let open = false;
  for (const line of section(body, 'Acceptance(?: criteria)?')) {
    const item = /^\s*[-*]\s+(?:\[(?<box>[ xX])\]\s+)?(?<text>.+)$/u.exec(line)?.groups;
    if (item) {
      items.push({ text: item.text.trim(), checked: item.box?.toLowerCase() === 'x' });
      open = true;
    } else if (open && /^\s+\S/u.test(line)) {
      items.at(-1).text += ` ${line.trim()}`;
    } else {
      open = false;
    }
  }
  return items;
}

/** A review passed the round, or failed it with findings, also softly. A stop in the review leaves none. */
const isReview = (round) => round.verdict === 'pass' || (round.stage === 'review' && round.findings?.length > 0);

/**
 * The acceptance list, ticked by the last review: a PASS ticks all of it, a FAIL each item that no finding
 * of that review names. With no review, the box of the text counts.
 */
function acceptanceOf(body, T) {
  const last = roundHistory(T).findLast((round) => isReview(round));
  const passed = T?.phase === 'done' || last?.verdict === 'pass';
  const unmet = (last?.findings ?? []).map((f) => f.acceptance).filter(Boolean);
  const named = (text) => unmet.some((u) => text.includes(u) || u.includes(text));
  return acceptanceItems(body).map(({ text, checked }) => {
    const reviewed = last ? !named(text) : checked;
    return { text, done: passed || reviewed };
  });
}

/** The JSON object in the output of a command; null when there is none. */
function jsonIn(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

/** The issue `n` from `board.mjs issue`; with `error` when it cannot be read. */
async function readIssue(exec, n) {
  let streamed = '';
  const { code, out = '' } = await exec(['board.mjs', 'issue', String(n)], (chunk) => {
    streamed += chunk;
  });
  // `out` keeps only the end of a long output.
  const text = streamed.length > out.length ? streamed : out;
  const issue = code === 0 ? jsonIn(text) : null;
  return issue ?? { error: `The ticket text was not read: ${text.trim().slice(-300) || `exit ${code}`}` };
}

/** The board statuses of a ticket that waits for its start. */
const WAITING = new Set(['Todo', 'Backlog', 'Ready']);

/** Whether a stage of the ticket started, by its run state. */
const started = (T) =>
  Boolean(T && ((T.phase && T.phase !== 'new') || T.rounds || T.step || T.history?.length || T.switches?.length));

/** The parent of run `key`; null when there is none. */
const parentOf = (key, state) => Number(/^p(?<n>\d+)$/u.exec(key)?.groups.n ?? state?.parent) || null;

/** The tickets of the parent from `board.mjs json`; null when they cannot be read. */
async function siblingsOf(exec, parent) {
  if (!parent) {
    return null;
  }
  const { code, out = '' } = await exec(['board.mjs', 'json', String(parent)]);
  return (code === 0 ? jsonIn(out)?.children : null) ?? null;
}

/**
 * The issue `n` with its board `status` and `planned` model. An issue output without them takes those of the
 * parent's board. `siblings` is set when that board was read.
 */
async function boardIssue({ exec, n, parent }) {
  const issue = await readIssue(exec, n);
  if (issue.error || issue.status !== undefined) {
    return { issue, siblings: null };
  }
  const siblings = await siblingsOf(exec, parent);
  const card = siblings?.find((c) => c.n === n);
  return { issue: { ...issue, status: card?.status, planned: card?.planned }, siblings };
}

const editable = (issue, T) => WAITING.has(issue.status) && !started(T);

async function briefOf({ exec, n, T, parent, lessons, units }) {
  const { issue } = await boardIssue({ exec, n, parent });
  const body = issue.body ?? '';
  const title = issue.title ?? '';
  const model = issue.planned ?? null;
  return {
    body,
    acceptance: acceptanceOf(body, T),
    seam: section(body, 'Test seam').join('\n').trim(),
    blockedBy: issue.blockedBy ?? [],
    blocks: issue.blocks ?? [],
    title,
    model,
    warnings: issue.error ? [] : warnings({ title, body, model }, lessons, units),
    editable: !issue.error && editable(issue, T),
    updatedAt: issue.updatedAt ?? null,
    ...(issue.error ? { error: issue.error } : {}),
  };
}

/** The arguments of `git diff` for the integration branch; after it landed, for its commit. Null for neither. */
async function diffRange(root, n, { base, commit }) {
  const exists = async (ref) => (await git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) !== '';
  const branch = `ticket/${n}`;
  if (base && !base.startsWith('-') && (await exists(`refs/heads/${branch}`))) {
    const from = (await exists(base)) ? base : `origin/${base}`;
    return [`${from}...${branch}`];
  }
  return /^[\da-f]{7,40}$/u.test(commit ?? '') ? [`${commit}^`, commit] : null;
}

async function diffOf(root, n, state) {
  const T = state?.tickets?.[n];
  const range = await diffRange(root, n, { base: T?.base ?? state?.base, commit: T?.commit });
  const out = range && (await git(root, 'diff', '--no-color', '--no-ext-diff', ...range, '--'));
  const lines = (out || '').replace(/\n$/u, '').split('\n');
  return { text: lines.slice(0, DIFF_LINES).join('\n'), cut: lines.length > DIFF_LINES };
}

/** The round that ran when a stream was last written: the last one that had started then. */
function roundAt(T, ms) {
  const history = roundHistory(T);
  const found = history.findLast((r) => Date.parse(r.startedAt) <= ms) ?? history[0];
  return found?.round ?? T?.rounds ?? 1;
}

/** The agent streams of ticket `n` in run `key`, with those of earlier rounds in `old/`. */
function transcriptsOf({ root, key }, n, T) {
  const name = new RegExp(String.raw`^${n}-(?<role>[a-z]+)(?:-[a-z\d]+)?(?:\.\d+)?\.jsonl$`, 'u');
  const found = ['', 'old'].flatMap((sub) => {
    const dir = path.posix.join('.claude', 'swarm', key, sub);
    return listFiles(path.join(root, dir)).flatMap((file) => {
      const role = name.exec(file)?.groups.role;
      if (!role) {
        return [];
      }
      const round = roundAt(T, changedMs(path.join(root, dir, file)));
      return [{ round, role, path: `${dir}/${file}` }];
    });
  });
  return found.toSorted((a, b) => a.round - b.round || a.path.localeCompare(b.path));
}

/** The checked ticket number and run key, with the state of the run. A run `p<parent>` may have no state yet. */
function target({ root, key, n }) {
  if (!/^[1-9]\d{0,8}$/u.test(String(n))) {
    throw new ActionError('The ticket must be a number.');
  }
  if (typeof key !== 'string' || !/^\w[\w-]*$/u.test(key)) {
    throw new ActionError('No such run.');
  }
  const state = readJson(path.join(root, '.claude', 'swarm', `${key}.json`));
  if (!state && !/^p\d+$/u.test(key)) {
    throw new ActionError('No such run.');
  }
  const number = Number(n);
  return { number, state, T: state?.tickets?.[number], parent: parentOf(key, state) };
}

/**
 * The brief, diff and transcripts of ticket `n` of run `key`. `exec` runs `board.mjs`; `home` holds the lessons
 * for all repos. Throws an `ActionError` for bad input.
 * @param {{ root: string, key: unknown, n: unknown, exec: import('../server/webui-control.mjs').Exec, home?: string }} input
 */
export async function ticketDetail({ root, key, n, exec, home = homedir() }) {
  const { number, state, T, parent } = target({ root, key, n });
  const lessons = listLessons({ root, home });
  const [brief, diff] = await Promise.all([
    briefOf({ exec, n: number, T, parent, lessons, units: knownUnits(root) }),
    diffOf(root, number, state),
  ]);
  const waited = waitTotals(lockLines(root), number);
  const ui = uiCheckOf({ root, key, n: number });
  const mockup = mockupLines(brief.body).length > 0;
  const failed = (ui?.screens ?? []).flatMap((s) => s.checks).filter((c) => c.state === 'fail').length;
  return {
    brief,
    diff,
    transcripts: transcriptsOf({ root, key }, number, T),
    uiTab: { mockup, failed },
    ...(waited && { waited }),
  };
}

/** The URL that serves the PNG `file` of the UI check (a path in the repo or an absolute one inside it). */
function imageUrl(root, file) {
  if (!file) {
    return null;
  }
  const rel = path.isAbsolute(file) ? path.relative(root, file) : file;
  return `/ticket/ui-image?${new URLSearchParams({ path: rel.split(path.sep).join('/') })}`;
}

/** The round folders of ticket `n` in run `key`, as numbers. */
function shotRounds(dir) {
  try {
    return readdirSync(dir)
      .map(Number)
      .filter((r) => Number.isInteger(r) && r > 0);
  } catch {
    return [];
  }
}

/** The run key whose shots hold ticket `n`: the last by name. Null for none. */
function runOfShots(root, n) {
  try {
    const dir = path.join(root, '.claude', 'swarm', 'shots');
    return (
      readdirSync(dir)
        .filter((k) => shotRounds(path.join(dir, k, String(n))).length > 0)
        .toSorted()
        .at(-1) ?? null
    );
  } catch {
    return null;
  }
}

/** The UI reviewer of round `round` from the history of the ticket: `{ name, model, costUsd }` or null. */
function reviewerOf(T, round) {
  const agent = roundHistory(T)
    .find((r) => r.round === round)
    ?.agents?.find((a) => /^(?:swarm-)?ui(?:-|$)/u.test(a.role));
  return agent ? { name: agent.role, model: agent.model ?? null, costUsd: agent.costUsd ?? null } : null;
}

/**
 * The results of the UI check of ticket `n` in run `key`: the last round, or `round`. Null before the first.
 * @returns {{ round: number, verdict: 'PASS' | 'FAIL', reviewer: object | null, screens: object[] } | null}
 */
export function uiCheckOf({ root, key: given, n, round }) {
  const key = given ?? runOfShots(root, n);
  if (!key) {
    return null;
  }
  const base = path.join(root, '.claude', 'swarm', 'shots', String(key), String(n));
  const rounds = shotRounds(base);
  const at = round === undefined || round === null ? Math.max(0, ...rounds) : Number(round);
  const data = rounds.includes(at) ? readJson(path.join(base, String(at), 'ui-check.json')) : null;
  if (!data || !Array.isArray(data.screens)) {
    return null;
  }
  const screens = data.screens.map((s) => ({
    id: s.id,
    mockup: {
      path: s.mockup ?? null,
      version: /v(?<k>\d+)\.[a-z]+$/u.exec(s.mockup ?? '')?.groups.k ?? null,
      png: imageUrl(root, s.png),
    },
    width: s.width ?? null,
    theme: s.theme ?? null,
    shots: Object.fromEntries(
      Object.entries(s.shots ?? {}).map(([theme, shot]) => [theme, imageUrl(root, shot.image)]),
    ),
    checks: s.checks ?? [],
  }));
  const failed = screens.some((s) => s.checks.some((c) => c.state === 'fail')) || Boolean(data.blocked);
  const state = readJson(path.join(root, '.claude', 'swarm', `${key}.json`));
  return {
    round: at,
    verdict: failed ? 'FAIL' : 'PASS',
    reviewer: reviewerOf(state?.tickets?.[n], at),
    screens,
  };
}

const refuse = (status, message) => Object.assign(new ActionError(message), { status });

/** The checked fields of an edit: only those it has. */
function checkEdit(edit, n) {
  const out = {};
  try {
    if (edit?.title !== undefined) {
      out.title = titleField(edit.title, 'the ticket');
    }
    if (edit?.body !== undefined) {
      out.body = bodyField(edit.body, 'the ticket');
    }
    if (edit?.model !== undefined) {
      out.model = modelField(edit.model, 'the ticket');
    }
    if (edit?.unit !== undefined) {
      // An empty unit removes the line.
      out.unit = unitField(edit.unit, 'the ticket') || null;
    }
  } catch (error) {
    throw refuse(400, error.message);
  }
  if (edit?.blockedBy !== undefined) {
    const list = edit.blockedBy;
    if (!Array.isArray(list) || !list.every((b) => Number.isInteger(b) && b > 0 && b !== n)) {
      throw refuse(400, 'The blockers must be numbers of other tickets.');
    }
    out.blockedBy = [...new Set(list)];
  }
  if (Object.keys(out).length === 0) {
    throw refuse(400, 'The edit changes nothing.');
  }
  return out;
}

/** The path of a loop of blockers through ticket `n`, as `[n, …, n]`; null for none. */
function loopThrough(n, blockersOf) {
  const seen = new Set();
  const walk = (at, trail) => {
    for (const next of blockersOf.get(at) ?? []) {
      if (next === n) {
        return [...trail, n];
      }
      if (!seen.has(next)) {
        seen.add(next);
        const found = walk(next, [...trail, next]);
        if (found) {
          return found;
        }
      }
    }
    return null;
  };
  return walk(n, [n]);
}

function checkLoop({ n, blockedBy, siblings }) {
  const blockersOf = new Map(siblings.map((c) => [c.n, [...(c.blockedBy ?? []), ...(c.openBlockers ?? [])]]));
  blockersOf.set(n, blockedBy);
  const loop = loopThrough(n, blockersOf);
  if (loop) {
    throw refuse(400, `The blockers make a loop: ${loop.map((x) => `#${x}`).join(' is blocked by ')}.`);
  }
}

/** `edit` with its unit written as the `Unit:` line of the new text, or of the text of the issue. */
function withUnitLine(edit, issue) {
  if (edit.unit === undefined) {
    return edit;
  }
  const was = edit.body ?? issue.body ?? '';
  const body = setUnitLine(was, edit.unit);
  if (body === was) {
    return edit;
  }
  if (body.length > BODY_MAX) {
    throw refuse(400, `The text of the ticket must be a text of at most ${BODY_MAX} characters.`);
  }
  return { ...edit, body };
}

/** The commands that write `edit` of ticket `n`; `was` are its blockers now. */
function editCommands({ root, n, edit, was }) {
  const gh = ['gh', 'issue', 'edit', String(n), ...repoArgs(root)];
  const commands = [];
  const text = [
    ...(edit.title === undefined ? [] : ['--title', edit.title]),
    ...(edit.body === undefined ? [] : ['--body', edit.body]),
  ];
  if (text.length > 0) {
    commands.push([...gh, ...text]);
  }
  if (edit.model !== undefined) {
    commands.push(['board.mjs', 'planned', String(n), edit.model]);
  }
  if (edit.blockedBy !== undefined) {
    const add = edit.blockedBy.filter((b) => !was.includes(b));
    const remove = was.filter((b) => !edit.blockedBy.includes(b));
    const links = [
      ...(add.length > 0 ? ['--add-blocked-by', add.join(',')] : []),
      ...(remove.length > 0 ? ['--remove-blocked-by', remove.join(',')] : []),
    ];
    if (links.length > 0) {
      commands.push([...gh, ...links]);
    }
  }
  return commands;
}

/**
 * Saves `edit` of ticket `n` of run `key` on GitHub. `updatedAt` is the issue time the brief was read with. All
 * checks come before the first write. Throws an `ActionError` with `status`: 400 for a refused edit, 409 when the
 * issue changed since, 502 when a write failed.
 * @param {{ root: string, key: unknown, n: unknown, updatedAt: unknown,
 *   edit: { title?: string, body?: string, model?: string, unit?: string | null, blockedBy?: number[] },
 *   exec: import('../server/webui-control.mjs').Exec }} input
 * @returns {Promise<{ number: number }>}
 */
export async function editTicket({ root, key, n, edit, updatedAt, exec }) {
  let found;
  try {
    found = target({ root, key, n });
  } catch (error) {
    throw refuse(400, error.message);
  }
  const { number, T, parent } = found;
  const checked = checkEdit(edit, number);
  const read = Date.parse(String(updatedAt));
  if (Number.isNaN(read)) {
    throw refuse(400, 'The edit needs the time the ticket was read.');
  }
  const { issue, siblings } = await boardIssue({ exec, n: number, parent });
  if (issue.error) {
    throw refuse(502, issue.error);
  }
  if (Date.parse(issue.updatedAt) > read) {
    throw refuse(409, 'Changed on GitHub, reload');
  }
  if (!editable(issue, T)) {
    throw refuse(400, `Ticket #${number} has started or is not waiting: it cannot be edited.`);
  }
  const was = issue.blockedBy ?? [];
  if (checked.blockedBy?.some((b) => !was.includes(b))) {
    const tickets = siblings ?? (await siblingsOf(exec, parent));
    if (!tickets && parent) {
      throw refuse(502, `The tickets of #${parent} were not read, so the blockers are not checked.`);
    }
    checkLoop({ n: number, blockedBy: checked.blockedBy, siblings: tickets ?? [] });
  }
  const commands = editCommands({ root, n: number, edit: withUnitLine(checked, issue), was });
  for await (const at of loopWhile((i) => i < commands.length)) {
    const { code, out = '' } = await exec(commands[at]);
    if (code !== 0) {
      const why = out.trim().slice(-300) || `exit ${code}`;
      throw refuse(502, `The edit stopped part way: ${why}. Reload to see what was saved.`);
    }
  }
  return { number };
}

/** The longest the call of a fix may run. */
const FIX_MS = 5 * 60e3;

/** The message of the call that fixes the warnings of a ticket; `spec` is the parent issue body. */
function fixMessage({ n, title, body, found, spec }) {
  return [
    `Fix the warnings of ticket #${n} "${title}". You may read the code; change nothing.`,
    'Reply with the whole new ticket text only: no preamble, no notes, no code fence around it.',
    'Change only what the warnings need, and keep the rest of the text as it is.',
    `\nWARNINGS:\n${found.map((w) => `- ${w.text}`).join('\n')}`,
    `\nTICKET TEXT:\n${body}`,
    `\nSPEC (the parent issue):\n${spec || 'None.'}\n`,
  ].join('\n');
}

/** The ticket text of a turn; throws when the turn failed or gave none. */
function proposalOf({ result, timedOut }) {
  const failed = !result || result.is_error || result.status === 'error' || result.status === 'failed' || result.error;
  const text = typeof result?.result === 'string' ? result.result.trim() : '';
  if (failed && timedOut) {
    throw refuse(502, 'Fix took too long and was stopped.');
  }
  if (failed || !text) {
    const detail = text || result?.error?.message || (typeof result?.error === 'string' ? result.error : '');
    throw refuse(502, `Fix gave no proposal${detail ? `: ${detail.slice(0, 300)}` : ''}.`);
  }
  const body = /^```(?:markdown|md)?\r?\n(?<inner>[\s\S]*?)\r?\n```$/u.exec(text)?.groups.inner ?? text;
  try {
    return textOf(body, 'proposed text of the ticket', { max: BODY_MAX });
  } catch (error) {
    throw refuse(502, error.message);
  }
}

/**
 * The text that one read-only agent call proposes to clear the warnings of ticket `n` of run `key`. It writes
 * nothing. Throws an `ActionError` with `status`: 400 for a ticket with no warning or one that cannot be edited,
 * 502 when a read or the call failed.
 * @param {{ root: string, key: unknown, n: unknown, exec: import('../server/webui-control.mjs').Exec, spawn?: Function,
 *   home?: string, ms?: number }} input
 * @returns {Promise<{ body: string }>}
 */
export async function fixTicket({ root, key, n, exec, spawn = nodeSpawn, home = homedir(), ms = FIX_MS }) {
  let found;
  try {
    found = target({ root, key, n });
  } catch (error) {
    throw refuse(400, error.message);
  }
  const { number, T, parent } = found;
  const { issue } = await boardIssue({ exec, n: number, parent });
  if (issue.error) {
    throw refuse(502, issue.error);
  }
  if (!editable(issue, T)) {
    throw refuse(400, `Ticket #${number} has started or is not waiting: it cannot be fixed.`);
  }
  const title = issue.title ?? '';
  const body = issue.body ?? '';
  const lessons = listLessons({ root, home });
  const list = warnings({ title, body, model: issue.planned ?? null }, lessons, knownUnits(root));
  if (list.length === 0) {
    throw refuse(400, `Ticket #${number} has no warning to fix.`);
  }
  const spec = parent ? await readIssue(exec, parent) : null;
  if (spec?.error) {
    throw refuse(502, spec.error);
  }
  const message = fixMessage({ n: number, title, body, found: list, spec: spec?.body });
  let turn;
  try {
    turn = await runTurn({ root, spawn, ms }, null, message);
  } catch (error) {
    throw refuse(502, `Fix gave no proposal: ${error.message}`);
  }
  return { body: proposalOf(turn) };
}
