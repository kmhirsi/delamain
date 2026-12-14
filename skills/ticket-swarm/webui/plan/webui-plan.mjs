// The plan session of the Web UI (SPEC 5.5): a headless grill session. Claude asks through the `ask` tool of
// `plan-mcp.mjs`; the Web UI reads the tool input from the stream, saves the decisions and resumes the session with
// the answers. The session can read the code, but it cannot change the repo or the tracker.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { listFiles, readJson, knownUnits } from '../../runner/interface-files.mjs';
import { warnings } from './webui-draft-hints.mjs';
import { listLessons } from '../insights/webui-lessons.mjs';
import { changeDraft, mergedDraft } from './webui-plan-edit.mjs';
import { PlanError } from './webui-plan-fields.mjs';
import {
  after,
  clear,
  ID,
  merge,
  mergeFix,
  readBoardConfig,
  runTurn,
  unitPrompt,
  withStatus,
} from './webui-plan-turn.mjs';
import { run } from '../../../update-gh-board/board.mjs';
import { screensFor } from './webui-mockups.mjs';
import { compare, partsArg, restoredFields, revise, revisionOf } from './webui-revisions.mjs';
import { SERVER, TOOL } from '../../mcp/plan-mcp.mjs';
import { getProvider } from '../../providers/index.mjs';
import { RUBRIC } from '../../runner/ladder/rubric.mjs';

const TEXT_MAX = 8000;

const prompt = (
  planTool,
) => `You run a grilling session (the "grilling" skill) that plans work in this repo. The owner answers
in a page, not in this chat: ask only through the tool ${planTool}, never in text. One call is one round. Give
each question a short stable id, the question, your recommended answer, the options, and "after": the ids of the
decisions it depends on. Look up facts in the code yourself (Read, Grep, Glob) and give them as "lookups". Give
"outline": the sections of the spec, each done, waiting or locked. After the call, end your turn: the answers
come in the next message. When no question is left, call the tool once more with no question and with "draft":
the spec as a parent issue and its tickets (the "to-tickets" skill), each with its blockers and its planned
model; then end your turn. Before you return a draft, give every ticket a "## Test seam" section (names,
signatures, test paths), or the line "Tests: none" for docs-only work. The owner creates the tickets: you cannot change the repo or the tracker.
Give each ticket "from": "sections", the headings of the spec that it comes from, and "decisions", the ids of
the decisions that it comes from.
The owner may ask for a change in a message headed CHANGE, on one ticket or on the whole draft. Make it with
the tool: give the new "draft" and "outline". When the comment goes against a settled decision, never change it
in silence: ask a question about it (a question card), with the id of that decision.

PLANNED MODEL:
${RUBRIC.map(([model, when]) => `- ${model}: ${when}`).join('\n')}

`;

export { mergedDraft, PlanError };

/** The sessions with a turn that runs in this process, by file. */
const running = new Set();

const plansDir = (home) => path.join(home, '.claude', 'swarm-plan');

function fileOf(home, id) {
  if (typeof id !== 'string' || !ID.test(id)) {
    throw new PlanError(400, 'Name the session.');
  }
  return path.join(plansDir(home), `${id}.json`);
}

function save(home, session) {
  const file = fileOf(home, session.id);
  mkdirSync(path.dirname(file), { recursive: true });
  const next = { ...session, updatedAt: new Date().toISOString() };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return next;
}

/** Add `usd` (the cost of a designer turn) to the cost of the session. */
export function addCost({ home = homedir(), id, usd }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  return save(home, { ...session, costUsd: (session.costUsd ?? 0) + (Number(usd) || 0) });
}

/**
 * Add one line to the mockup chat: the ask of the owner, if any, and the answer of the designer, with `costUsd`, the
 * cost of the turn. The turn is a revision of the UI part by the designer, and the line names it (`rev`). The entry's
 * `parent` is the version the turn edited (null for a first one) and `take` the take it belongs to (A with none);
 * `mockupVersions` keeps both, and `cropped` when its PNG holds only the sheet of a component. `label` (such as `B1`)
 * names the version in the revision when the screen has takes.
 */
export function addMockupChat({ home = homedir(), id, entry, costUsd = 0 }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const revised = revise(session, {
    by: 'designer',
    what: `${entry.screen} ${entry.label ? `${entry.label} (v${entry.version})` : `v${entry.version}`}${entry.ask ? `: ${entry.ask}` : ''}`,
    costUsd,
    parts: ['ui'],
    versions: { [entry.screen]: entry.version },
  });
  const { label: _label, cropped, ...said } = entry;
  const line = { ...said, costUsd: Number(costUsd) || 0, rev: revised.revisions.at(-1).n };
  const kept = {
    parent: entry.parent ?? null,
    restored: false,
    ...(entry.take ? { take: entry.take } : {}),
    ...(cropped ? { cropped: true } : {}),
  };
  return save(home, {
    ...revised,
    mockupChat: [...(session.mockupChat ?? []), line],
    mockupVersions: versionKept(session.mockupVersions, entry.screen, entry.version, kept),
  });
}

/** `mockupVersions` with `kept` (`{ parent, restored, take? }`) for version `version` of `screen`. */
export function versionKept(all, screen, version, kept) {
  return { ...all, [screen]: { ...all?.[screen], [version]: kept } };
}

/**
 * Merge the fields that `patch(session)` returns into the saved session. With `revision` (an entry of `revise`, or a
 * function of the patched session that returns one or null) the change is a revision of the plan.
 */
export function patchSession({ home = homedir(), id, patch, revision }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const next = { ...session, ...patch(session) };
  const entry = typeof revision === 'function' ? revision(next, session) : revision;
  return save(home, entry ? revise(next, entry) : next);
}

/** Keep `screen` (a screen the owner added) in the session. */
export function addScreen({ home = homedir(), id, screen }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const others = (session.addedScreens ?? []).filter((s) => s.id !== screen.id);
  return save(home, { ...session, addedScreens: [...others, screen] });
}

/**
 * Run a turn of `session` with `message` and save what it gave. A change turn (`keep`) keeps the draft when the
 * turn gives none, and the edits of the owner: an edited ticket gets the rewrite as its suggestion. A fix turn
 * (`fixing`, the targeted tickets by id) keeps the whole draft: each rewrite is only a suggestion.
 */
async function turn({ home, spawn }, session, message, { keep = false, fixing, by = 'planner', what = 'A turn' } = {}) {
  const file = fileOf(home, session.id);
  // A chat saved with no Provider runs on the default and keeps it, also when the default changes during the turn.
  const pinned = session.provider ?? getProvider(readBoardConfig(session.root)).id;
  running.add(file);
  try {
    const { rounds, sessionId, result } = await runTurn(
      { root: session.root, spawn, provider: pinned },
      session.claudeSession,
      message,
    );
    // A turn gives a new draft: an old one does not fit the new answers.
    // The edits belong to the old draft too.
    let merged;
    if (fixing) {
      merged = mergeFix({ ...session, provider: pinned }, rounds, fixing);
    } else if (keep) {
      merged = merge({ ...session, provider: pinned }, rounds, { edited: editedIds(session) });
    } else {
      merged = merge({ ...session, provider: pinned, draft: null, edits: undefined }, rounds);
    }
    const failed =
      !result || Boolean(result.is_error || result.status === 'error' || result.status === 'failed' || result.error);
    const open = merged.decisions.some((d) => d.status !== 'settled');
    const detail =
      (typeof result?.result === 'string' && result.result) ||
      (typeof result?.error === 'string' ? result.error : result?.error?.message) ||
      '';
    const provider = getProvider(readBoardConfig(session.root), pinned);
    const who = provider.id === 'claude' ? 'Claude' : provider.displayName;
    const error = failed ? `${who} gave no result${detail ? `: ${String(detail).slice(0, 300)}` : ''}.` : null;
    const cost = Number(result?.total_cost_usd) || 0;
    const next = {
      ...merged,
      claudeSession: sessionId ?? session.claudeSession,
      state: failed || open ? 'asking' : 'done',
      error,
      costUsd: (session.costUsd ?? 0) + cost,
      rewriting: undefined,
    };
    const revised = revise(next, { by, what, costUsd: cost, parts: ['interview'] });
    const n = revised.revisions.at(-1).n;
    // The change round of this turn names its cost and its revision.
    const lastRound = revised.rounds?.at(-1);
    if (keep && lastRound?.kind === 'change' && lastRound.costUsd === undefined) {
      const chat = [...revised.rounds.slice(0, -1), { ...lastRound, costUsd: cost, rev: n }];
      return save(home, { ...revised, rounds: chat });
    }
    return save(home, revised);
  } finally {
    running.delete(file);
  }
}

/** The ids of the draft tickets that the owner edited. */
const editedIds = (session) =>
  Object.entries(session.edits ?? {})
    .filter(([, entry]) => entry?.edit)
    .map(([id]) => id);

/**
 * Give `provider` to each saved session of the repo `root` that has none; its other fields stay as saved.
 * @param {{ home?: string, root: string, provider: string }} input
 */
export function pinSessions({ home = homedir(), root, provider }) {
  const dir = plansDir(home);
  for (const name of listFiles(dir).filter((f) => f.endsWith('.json'))) {
    const file = path.join(dir, name);
    const session = readJson(file);
    if (session?.root === path.resolve(root) && !session.provider) {
      writeFileSync(
        file,
        `${JSON.stringify({ ...session, provider }, null, 2)}
`,
      );
    }
  }
}

function ideaArg(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > TEXT_MAX || text.includes('\0')) {
    throw new PlanError(400, `Write an idea of at most ${TEXT_MAX} characters.`);
  }
  return text;
}

function issueArg(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new PlanError(400, 'The issue must be an issue number.');
  }
  return n;
}

/** The first message of a session: the idea, or the issue to read. */
/** How the session gets issue `issue`: it reads it, or with no shell it gets the text here. */
function issueText(provider, root, issue) {
  const view = `gh issue view ${issue} --comments`;
  if (provider.planShell) {
    return `Read it with "${view}".\n`;
  }
  try {
    return `You cannot run commands: here is its text.\n\n${run('gh', view.split(' ').slice(1), { cwd: root })}\n`;
  } catch {
    return 'You cannot run commands, and its text could not be read: ask the owner for it.\n';
  }
}

function startMessage({ idea, issue, root, provider: id }) {
  const provider = getProvider(readBoardConfig(root), id);
  const parts = [prompt(provider.planTool(SERVER, TOOL)), unitPrompt(root)];
  if (issue !== null) {
    parts.push(`Grill issue #${issue}. ${issueText(provider, root, issue)}`);
  }
  if (idea !== null) {
    parts.push(`IDEA:\n${idea}\n`);
  }
  return parts.join('');
}

/**
 * Start a session from an idea or an issue number and run its first turn. Resolves to the session after the turn.
 * @param {{ home?: string, root: string, idea?: string, issue?: number, spawn?: Function }} input
 */
export async function createSession({ home = homedir(), root, idea, issue, spawn = nodeSpawn }) {
  const fields = { idea: ideaArg(idea), issue: issueArg(issue) };
  if (fields.idea === null && fields.issue === null) {
    throw new PlanError(400, 'Give an idea or an issue number.');
  }
  const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const base = { id, root: path.resolve(root), ...fields, createdAt, claudeSession: null, costUsd: 0, error: null };
  // The chat keeps this Provider when the repo default changes.
  const provider = getProvider(readBoardConfig(base.root)).id;
  const session = save(home, { ...base, provider, state: 'thinking', decisions: [], outline: [] });
  return turn({ home, spawn }, session, startMessage(session), {
    by: 'you',
    what: 'The idea, and the first read of the repo',
  });
}

/**
 * The saved session `id`; null when there is none. A turn that a restart of the server cut shows as `asking`:
 * an answer runs the turn again.
 * @param {{ home?: string, id: string }} input
 */
export function loadSession({ home = homedir(), id }) {
  const file = fileOf(home, id);
  const session = readJson(file);
  if (!session) {
    return null;
  }
  return session.state === 'thinking' && !running.has(file) ? { ...session, state: 'asking' } : session;
}

/**
 * The saved sessions of the repo `root` (each repo when `root` is not given), the newest first.
 * A folder that is its own home (a fixture) keeps sessions of any root: they all show.
 * @param {{ home?: string, root?: string }} input
 */
export function listSessions({ home = homedir(), root } = {}) {
  let names = [];
  try {
    names = readdirSync(plansDir(home)).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const repo = root && path.resolve(root) !== path.resolve(home) ? path.resolve(root) : null;
  return names
    .map((name) => loadSession({ home, id: name.slice(0, -'.json'.length) }))
    .filter((s) => s && (repo === null || s.root === repo))
    .toSorted((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function mustLoad(home, id) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (running.has(fileOf(home, id))) {
    throw new PlanError(409, 'Claude writes the next round: wait for it.');
  }
  return session;
}

/** A session that may change: one whose tickets are not on the tracker. */
function mustChange(home, id) {
  const session = mustLoad(home, id);
  if (session.published) {
    throw new PlanError(409, 'The tickets of this session are on the board: start a new session.');
  }
  return session;
}

/**
 * The session `id` ready to publish: its tree has no open node and it has a draft. The draft is the merged one.
 * It refuses while a screen of the session has no approved mockup, unless `withoutMockups`.
 * @param {{ home?: string, id: string, withoutMockups?: boolean }} input
 */
export function publishable({ home = homedir(), id, withoutMockups = false }) {
  const session = mustLoad(home, id);
  const open = session.decisions.filter((d) => d.status !== 'settled');
  if (session.state !== 'done' || open.length > 0) {
    throw new PlanError(409, 'The tree has an open node: answer each question first.');
  }
  if (!session.draft) {
    throw new PlanError(409, 'The session has no ticket draft.');
  }
  const unapproved = withoutMockups ? [] : screensFor(session).filter((s) => !session.approved?.[s.id]);
  if (unapproved.length > 0) {
    throw new PlanError(409, `A mockup is not approved: ${unapproved.map((s) => s.id).join(', ')}.`);
  }
  return { ...session, draft: mergedDraft(session) };
}

/**
 * Save an edit, a drop, an undo of a drop, or the keep or discard of the pending suggestion of one draft ticket of
 * session `id`. No turn runs and the spec stays.
 * Resolves to the saved session with the merged draft, and `changed`: the tickets whose blockers a drop or undo
 * changed.
 * @param {{ home?: string, id: string, ticket: string, edit?: { title?: string, body?: string, model?: string,
 *   blockedBy?: string[] }, drop?: boolean, undo?: boolean, keep?: boolean, discard?: boolean }} input
 */
export async function editDraft({ home = homedir(), id, ticket, edit, drop, undo, keep, discard }) {
  const session = mustChange(home, id);
  if (!session.draft) {
    throw new PlanError(409, 'The session has no ticket draft.');
  }
  const { edits, changed, draft } = changeDraft(session, { ticket, edit, drop, undo, keep, discard });
  const op = ['edit', 'drop', 'undo', 'keep', 'discard'].find((k) => ({ edit, drop, undo, keep, discard })[k]);
  const doing = {
    edit: 'Edited',
    drop: 'Dropped',
    undo: 'Took back the drop of',
    keep: 'Kept the fix of',
    discard: 'Discarded the fix of',
  };
  const saved = save(
    home,
    revise(
      { ...session, edits, draft: draft ?? session.draft },
      { by: 'you', what: `${doing[op] ?? 'Changed'} ticket ${ticket}`, parts: ['interview'] },
    ),
  );
  return { ...saved, draft: mergedDraft(saved), changed };
}

/**
 * Save what the publish of session `id` made.
 * @param {{ home?: string, id: string, published: object }} input
 */
export function savePublished({ home = homedir(), id, published }) {
  return save(home, { ...loadSession({ home, id }), published });
}

/** The `[id, answer]` pairs of `{ id: answer }` or `[{ id, answer }]`. */
function answerPairs(answers) {
  const pairs = Array.isArray(answers) ? answers.map((a) => [a?.id, a?.answer]) : Object.entries(answers ?? {});
  for (const [id, text] of pairs) {
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim() || text.length > TEXT_MAX) {
      throw new PlanError(400, `Give each answer as a text of at most ${TEXT_MAX} characters.`);
    }
  }
  return pairs.map(([id, text]) => [id, text.trim()]);
}

/** The message that resumes Claude: the answers, and the decisions that a changed answer opened again. */
function answerMessage(pairs, opened, decisions) {
  const lines = ['ANSWERS:', ...pairs.map(([id, text]) => `- ${id}: ${text}`)];
  if (opened.size > 0) {
    lines.push('', `A changed answer opened these decisions again: ${[...opened].join(', ')}. Ask them again.`);
  }
  const settled = decisions.filter((d) => d.status === 'settled').map((d) => `- ${d.id}: ${d.answer}`);
  lines.push('', 'ALL SETTLED DECISIONS:', ...settled, '');
  return lines.join('\n');
}

/**
 * Give answers to session `id`. A changed answer opens the decisions after it again. When no question waits or
 * an answer changed, the answers go back to Claude and the session resolves after its next turn.
 * @param {{ home?: string, id: string, answers: Record<string, string> | { id: string, answer: string }[],
 *   spawn?: Function }} input
 */
export async function answer({ home = homedir(), id, answers, spawn = nodeSpawn }) {
  const session = mustChange(home, id);
  const pairs = answerPairs(answers);
  let { decisions } = session;
  const opened = new Set();
  for (const [key, text] of pairs) {
    const d = decisions.find((x) => x.id === key);
    if (!d) {
      throw new PlanError(400, `No decision ${key}.`);
    }
    if (d.answer !== null && d.answer !== text) {
      for (const next of after(decisions, [key])) {
        opened.add(next);
      }
    }
    decisions = decisions.map((x) => (x.id === key ? { ...x, answer: text } : x));
  }
  decisions = withStatus(clear(decisions, opened));
  const waiting = decisions.some((d) => d.status === 'asking');
  const what = `Answered ${pairs.map(([key]) => key).join(', ')}`;
  if (waiting && opened.size === 0 && pairs.length > 0) {
    return save(home, revise({ ...session, decisions, state: 'asking' }, { by: 'you', what, parts: ['interview'] }));
  }
  const next = save(home, { ...session, decisions, state: 'thinking', error: null });
  const message = next.claudeSession ? answerMessage(pairs, opened, decisions) : startMessage(next);
  return turn({ home, spawn }, next, message, { by: 'you', what });
}

/**
 * Open the settled decision `decision` of session `id` again: it and each decision after it lose their answer.
 * @param {{ home?: string, id: string, decision: string }} input
 */
export function reopen({ home = homedir(), id, decision }) {
  const session = mustChange(home, id);
  if (!session.decisions.some((d) => d.id === decision)) {
    throw new PlanError(400, `No decision ${decision}.`);
  }
  const ids = new Set([decision, ...after(session.decisions, [decision])]);
  const decisions = withStatus(clear(session.decisions, ids));
  const next = { ...session, decisions, state: 'asking', draft: null, edits: undefined };
  return save(home, revise(next, { by: 'you', what: `Opened ${decision} again`, parts: ['interview'] }));
}

/** The message of a change turn: the comment, its target and the current merged draft. */
function changeMessage(comment, ticket, draft) {
  const { dropped: _dropped, ...rest } = draft;
  const tickets = rest.tickets.map(({ marks: _marks, againstSpec: _against, suggestion: _s, ...t }) => t);
  const target =
    ticket === null ? 'the whole draft' : `ticket ${ticket} "${tickets.find((t) => t.id === ticket)?.title}"`;
  return [
    'CHANGE:',
    comment,
    '',
    `TARGET: ${target}`,
    '',
    'Make the change with the tool: give the new "draft" and "outline". A comment that goes against a settled',
    'decision gets a question about that decision, never a silent change.',
    '',
    'CURRENT DRAFT:',
    JSON.stringify({ ...rest, tickets }, null, 2),
    '',
  ].join('\n');
}

/**
 * Ask session `id` for a change of draft ticket `ticket`, or of the whole draft when `ticket` is null. One turn
 * runs in the same provider session with the comment, the target and the merged draft. Resolves to the session
 * after the turn.
 * @param {{ home?: string, id: string, comment: string, ticket?: string | null, spawn?: Function }} input
 */
export async function change({ home = homedir(), id, comment, ticket = null, spawn = nodeSpawn }) {
  const session = mustChange(home, id);
  const text = typeof comment === 'string' ? comment.trim() : '';
  if (!text || text.length > TEXT_MAX || text.includes('\0')) {
    throw new PlanError(400, `Write a change of at most ${TEXT_MAX} characters.`);
  }
  const draft = mergedDraft(session);
  if (!draft) {
    throw new PlanError(400, 'The session has no ticket draft.');
  }
  const target = ticket === undefined || ticket === null || ticket === '' ? null : ticket;
  if (target !== null && !draft.tickets.some((t) => t.id === target)) {
    throw new PlanError(400, `No ticket ${String(target)} in the draft.`);
  }
  const round = Math.max(0, ...session.decisions.map((d) => d.round ?? 1)) + 1;
  const rounds = [...(session.rounds ?? []), { kind: 'change', comment: text, ticket: target, round }];
  const rewriting = target === null ? draft.tickets.map((t) => t.id) : [target];
  const next = save(home, { ...session, rounds, rewriting, state: 'thinking', error: null });
  const message = changeMessage(text, target, draft);
  const first = next.claudeSession ? message : `${startMessage(next)}\n${message}`;
  return turn({ home, spawn }, next, first, {
    keep: true,
    what: `Change of ${target === null ? 'the draft' : `ticket ${target}`}: ${text}`,
  });
}

/** The message of a fix turn: the warnings of each targeted ticket and the current merged draft. */
function fixMessage(targets, draft) {
  const { dropped: _dropped, ...rest } = draft;
  const tickets = rest.tickets.map(({ marks: _marks, againstSpec: _against, suggestion: _s, ...t }) => t);
  return [
    'FIX:',
    'Fix the warnings of these tickets. Change only what the warnings need and keep the rest of each text.',
    ...targets.map(({ ticket: t, found }) => `- ticket ${t.id} "${t.title}": ${found.map((w) => w.text).join('; ')}`),
    '',
    'Make the fix with the tool: give the new "draft" and "outline". The owner keeps or discards each fix.',
    '',
    'CURRENT DRAFT:',
    JSON.stringify({ ...rest, tickets }, null, 2),
    '',
  ].join('\n');
}

/**
 * Ask session `id` to fix the warnings of draft ticket `ticket`, or of every ticket that has one when `ticket` is
 * null. One turn runs; each rewrite is saved as the pending suggestion of its ticket. Resolves to the session after
 * the turn.
 * @param {{ home?: string, root?: string, id: string, ticket?: string | null, spawn?: Function }} input
 */
export async function fix({ home = homedir(), root, id, ticket = null, spawn = nodeSpawn }) {
  const session = mustChange(home, id);
  const draft = mergedDraft(session);
  if (!draft) {
    throw new PlanError(400, 'The session has no ticket draft.');
  }
  const one = ticket === undefined || ticket === null || ticket === '' ? null : ticket;
  if (one !== null && !draft.tickets.some((t) => t.id === one)) {
    throw new PlanError(400, `No ticket ${String(one)} in the draft.`);
  }
  const lessons = listLessons({ root: root ?? session.root, home });
  const units = knownUnits(root ?? session.root);
  const targets = draft.tickets
    .filter((t) => one === null || t.id === one)
    .map((t) => ({ ticket: t, found: warnings(t, lessons, units) }))
    .filter(({ found }) => found.length > 0);
  if (targets.length === 0) {
    throw new PlanError(400, one === null ? 'No ticket has a warning.' : `Ticket ${one} has no warning.`);
  }
  const rewriting = targets.map((t) => t.ticket.id);
  const next = save(home, { ...session, rewriting, state: 'thinking', error: null });
  const message = fixMessage(targets, draft);
  const first = next.claudeSession ? message : `${startMessage(next)}\n${message}`;
  const byId = new Map(targets.map((t) => [t.ticket.id, t.ticket]));
  return turn({ home, spawn }, next, first, {
    fixing: byId,
    what: `Fixed the warnings of ${rewriting.join(', ')}`,
  });
}

const PART_NAME = { interview: 'Interview', story: 'Story', code: 'Code', ui: 'UI' };

/**
 * Copy revision `rev` of session `id` forward as a new revision: the whole plan, or only `part` (interview, story,
 * code or ui). With `undo` instead, the parts that revision `undo` changed go back to the revision before it. Nothing
 * is deleted and no turn runs. Resolves to the saved session.
 * @param {{ home?: string, id: string, rev?: number, part?: string, undo?: number }} input
 */
export function restore({ home = homedir(), id, rev, part, undo }) {
  const session = mustChange(home, id);
  const undoing = undo !== undefined && undo !== null && undo !== '';
  const target = undoing ? revisionOf(session, undo) : revisionOf(session, rev);
  if (!target) {
    throw new PlanError(400, `No revision ${undoing ? undo : rev}.`);
  }
  const from = undoing ? revisionOf(session, target.n - 1) : target;
  if (!from) {
    throw new PlanError(409, 'The first revision has nothing before it to go back to.');
  }
  const parts = undoing ? (target.parts.length > 0 ? target.parts : partsArg()) : partsArg(part);
  if (!parts) {
    throw new PlanError(400, 'Name a part: interview, story, code or ui.');
  }
  const fields = restoredFields(session, from.snap, parts);
  const next = { ...session, ...fields, error: null };
  const open = (next.decisions ?? []).some((d) => d.status !== 'settled');
  const state = open || !next.draft ? 'asking' : 'done';
  const whole = parts.length === partsArg().length;
  let what;
  if (undoing) {
    what = `Undid r${target.n}`;
  } else if (whole) {
    what = `Restored r${from.n}`;
  } else {
    what = `Only ${PART_NAME[parts[0]]} back to r${from.n}`;
  }
  return save(
    home,
    revise({ ...next, state }, { by: 'you', what, parts, restored: from.n, versions: from.snap.versions ?? {} }),
  );
}

/**
 * Revision `rev` of session `id` compared with revision `to`, or with the plan as it stands.
 * @param {{ home?: string, id: string, rev: number, to?: number | null }} input
 */
export function compareRevisions({ home = homedir(), id, rev, to = null }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const out = compare(session, Number(rev), to === null || to === undefined || to === '' ? null : Number(to));
  if (!out) {
    throw new PlanError(400, 'No such revision.');
  }
  return out;
}
