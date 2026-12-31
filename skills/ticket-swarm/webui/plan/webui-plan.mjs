import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { processAlive } from '../../runner/files.mjs';
import { listFiles, readJson, knownUnits, renameRetry } from '../../runner/interface-files.mjs';
import { warnings } from './webui-draft-hints.mjs';
import { listLessons } from '../insights/webui-lessons.mjs';
import { changeDraft, mergedDraft } from './webui-plan-edit.mjs';
import { CUT_OFF, cutChange } from './plan-stations.mjs';
import { PlanError } from './webui-plan-fields.mjs';
import {
  after,
  clear,
  ID,
  merge,
  mergeFix,
  plannedBy,
  readBoardConfig,
  runTurn,
  STOPPED,
  TURN_MS,
  unitPrompt,
  withStatus,
} from './webui-plan-turn.mjs';
import { repoFlag, run, textRule } from '../../../update-gh-board/board.mjs';
import { screensFor } from './webui-mockups.mjs';
import { plannerTurn } from './webui-plan-live.mjs';
import { plannerFields } from './webui-plan-planner.mjs';
import { inLine } from './webui-plan-queue.mjs';
import { targetsPrompt } from './webui-forms.mjs';
import {
  answeredWords,
  compare,
  oneLine,
  partsArg,
  nextRev,
  questionOf,
  restoredFields,
  revise,
  revisionOf,
  scopeHash,
  scopeState,
} from './webui-revisions.mjs';
import { ACCEPT, FINDINGS, REOPEN } from '../../mcp/finding-tools.mjs';
import { SERVER, TOOL } from '../../mcp/plan-mcp.mjs';
import { getProvider } from '../../providers/index.mjs';
import { RUBRIC } from '../../runner/ladder/rubric.mjs';

const TEXT_MAX = 8000;
const READS_KEPT = 4;

const prompt = (toolName) => {
  const [planTool, findingsTool, acceptTool, reopenTool] = [TOOL, FINDINGS, ACCEPT, REOPEN].map((name) =>
    toolName(SERVER, name),
  );
  return `You run a grilling session (the "grilling" skill) that plans work in this repo. The owner answers
in a page, not in this chat: ask only through the tool ${planTool}, never in text. One call is one round. Give
each question a short stable id, the question, your recommended answer, the options, and "after": the ids of the
decisions it depends on. Look up facts in the code yourself (Read, Grep, Glob) and give them as "lookups". Give
"outline": the sections of the spec, each done, waiting or locked, and give each question its "section": the title of
the section that its answer writes, word for word as in the outline. In your first call give "name" too: the short name
of the plan, 2 to 4 words, which the owner reads in the lists of the page.
After the call, end your turn: the answers come in the next message.

The plan goes through steps: the questions, the scope, the contract, the tickets. The contract has three views the
owner works on in any order: UI, UX and the architecture. The tickets open when all three are approved. You are in the questions. Ask about the scope: who the
feature is for, what it does, its limits, and what stays out. Do not ask which files change, how a screen looks or
how the work is cut: those steps come later.
When the feature changes what the app shows, settle the list of its screens as one question with the id "screens".
Its recommended answer and each option are a JSON list, one object for each screen: { "id", "title", "view" (the hash
of the page, or ""), "width" (px), "theme" ("dark" or "light"), "fixture" (a folder of sample data, or ""),
"exists" (true when the app has the screen today) }. A screen at two widths is two screens. With no screen, do not ask it.
When no question is left, call the tool once more with no question and with "draft": the title and the body of the
parent issue, which is the scope the owner approves, and "shows". Give "shows" the value "same" when a person who uses
the app sees no change at all (a refactor, a faster query, a tool of the repo): UI and UX are skipped then, and every
screen must stay as it is. In doubt, or when one word on a screen changes, give "changes". Leave "tickets" out; then end
your turn.
A message headed TICKETS comes once the owner signed the contract: cut the tickets then (the "to-tickets" skill), each
with its blockers and its planned model. Give every ticket a "## Test seam" section (names, signatures, test paths), or
the line "Tests: none" for docs-only work, and the line "Removes tests: <which and why>" when old tests must go. The
owner creates the tickets: you cannot change the repo or the tracker.
Give each ticket "from": "sections", the headings of the spec that it comes from, and "decisions", the ids of
the decisions that it comes from.
The owner may ask for a change in a message headed CHANGE, on one ticket or on the whole draft. Make it with
the tool: give the new "draft" and "outline", with its tickets only when they are cut already. When the comment goes against a settled decision, never change it
in silence: ask a question about it (a question card), with the id of that decision.

ARCHITECTURE FINDINGS:
The idea can be to deal with findings of the architecture record, each with its id in brackets. Read them in full
with the tool ${findingsTool}. Put those with one cause together, and ask about each group whether to fix it or to
accept it as an exception. Recommend one, with the reason you found in the code: accept only what costs more to fix
than it harms. When the owner agrees to accept, record it at once with the tool ${acceptTool}: the ids, and the reason
you agreed on. Do this before your next question. Then name it in "lookups", with the answer "Accepted: <reason>".
Never accept a finding the owner did not agree to. An accepted finding gets no ticket. The tool ${reopenTool} takes one
back. This list is the only thing you can write in the repo.

PLANNED MODEL:
${RUBRIC.map(([model, when]) => `- ${model}: ${when}`).join('\n')}

`;
};

export { mergedDraft, PlanError };

const running = new Set();
const reading = new Map();

export const readingOf = (id) => reading.get(id) ?? null;

export function noteReads(root, id) {
  reading.set(id, { count: 0, last: [] });
  return {
    onReads: (files) => {
      const { count, last } = reading.get(id) ?? { count: 0, last: [] };
      const names = files.map((file) =>
        (path.isAbsolute(file) ? path.relative(root, file) : file).replaceAll('\\', '/'),
      );
      reading.set(id, { count: count + names.length, last: [...last, ...names].slice(-READS_KEPT) });
    },
    stop: () => reading.delete(id),
  };
}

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
  const { turnPid = process.pid, ...rest } = session;
  const next = { ...rest, updatedAt: new Date().toISOString(), ...(rest.state === 'thinking' && { turnPid }) };
  writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  renameRetry(`${file}.tmp`, file);
  return next;
}

export function addCost({ home = homedir(), id, usd }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  return save(home, { ...session, costUsd: (session.costUsd ?? 0) + (Number(usd) || 0) });
}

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
  const { label: _label, cropped, look, forms, uses, oldViews, ...said } = entry;
  const line = { ...said, costUsd: Number(costUsd) || 0, rev: revised.revisions.at(-1).n };
  const kept = {
    parent: entry.parent ?? null,
    restored: false,
    ...(entry.take ? { take: entry.take } : {}),
    ...(cropped ? { cropped: true } : {}),
    ...(forms ? { forms } : {}),
    ...(uses ? { uses } : {}),
    ...(look ? { look } : {}),
    ...(oldViews ? { oldViews } : {}),
  };
  return save(home, {
    ...revised,
    mockupChat: [...(session.mockupChat ?? []), line],
    mockupVersions: versionKept(session.mockupVersions, entry.screen, entry.version, kept),
  });
}

export function versionKept(all, screen, version, kept) {
  return { ...all, [screen]: { ...all?.[screen], [version]: kept } };
}

export function patchSession({ home = homedir(), id, patch, revision }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const next = { ...session, ...patch(session) };
  const entry = typeof revision === 'function' ? revision(next, session) : revision;
  return save(home, entry ? revise(next, entry) : next);
}

export function addScreen({ home = homedir(), id, screen }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const others = (session.addedScreens ?? []).filter((s) => s.id !== screen.id);
  return save(home, { ...session, addedScreens: [...others, screen] });
}

const MEANWHILE = ['questions', 'costUsd', 'model', 'effort', 'heldTurns', 'heldError', 'oldViews'];

function withMeanwhile(home, session) {
  const now = readJson(fileOf(home, session.id)) ?? session;
  return { ...session, ...Object.fromEntries(MEANWHILE.map((key) => [key, now[key]])) };
}

async function turn(ctx, session, message, options) {
  const file = fileOf(ctx.home, session.id);
  running.add(file);
  try {
    return await inLine(session.id, async () => turnNow(ctx, withMeanwhile(ctx.home, session), message, options));
  } finally {
    running.delete(file);
  }
}

async function turnNow(
  { home, spawn, extra, attach },
  session,
  message,
  { keep = false, fixing, cutting = false, ask, by = 'planner', what = 'A turn', whole = false } = {},
) {
  const pinned = session.provider ?? getProvider(readBoardConfig(session.root)).id;
  const { onReads, stop } = noteReads(session.root, session.id);
  const live = plannerTurn({ home, id: session.id, what });
  try {
    const own = (rounds) => (cutting ? rounds.map((round) => ticketsOnly(session, round)) : rounds);
    const showRounds = (found) => {
      const base = keep ? session : { ...session, draft: null, edits: undefined };
      const edited = keep ? { edited: editedIds(session) } : undefined;
      save(home, withMeanwhile(home, merge({ ...base, provider: pinned }, own(found), edited)));
    };
    const {
      rounds: said,
      sessionId,
      result,
      stopped,
    } = await runTurn(
      {
        root: session.root,
        spawn,
        provider: pinned,
        planned: plannedBy(session),
        extra,
        onReads,
        onEvent: live.onEvent,
        signal: live.signal,
        ...(fixing ? {} : { onRounds: showRounds }),
      },
      session.claudeSession,
      message,
    );
    const rounds = own(said);
    let merged;
    if (fixing) {
      merged = mergeFix({ ...session, provider: pinned }, rounds, fixing);
    } else if (keep) {
      merged = merge({ ...session, provider: pinned }, rounds, { edited: editedIds(session) });
    } else {
      merged = merge({ ...session, provider: pinned, draft: null, edits: undefined }, rounds);
    }
    const failed =
      Boolean(stopped) ||
      !result ||
      Boolean(result.is_error || result.status === 'error' || result.status === 'failed' || result.error);
    const open = merged.decisions.some((d) => d.status !== 'settled');
    const detail =
      (typeof result?.result === 'string' && result.result) ||
      (typeof result?.error === 'string' ? result.error : result?.error?.message) ||
      '';
    const provider = getProvider(readBoardConfig(session.root), pinned);
    const who = provider.id === 'claude' ? 'Claude' : provider.displayName;
    const why = `${who} gave no result${detail ? `: ${String(detail).slice(0, 300)}` : ''}.`;
    const error = stopped ? STOPPED : failed ? why : null;
    const cost = Number(result?.total_cost_usd) || 0;
    const kept = withMeanwhile(home, merged);
    const next = {
      ...kept,
      decisions: failed ? kept.decisions : told(kept.decisions),
      claudeSession: sessionId ?? session.claudeSession,
      state: failed || open ? 'asking' : 'done',
      error,
      costUsd: (kept.costUsd ?? 0) + cost,
      rewriting: undefined,
      cutting: undefined,
    };
    if (cutting && !next.error && !open && next.draft.tickets.length === 0) {
      next.error = `${who} cut no ticket.`;
    }
    const reply = ask && !failed ? detail : '';
    const drafted = Boolean(next.draft) && !failed && !fixing && (!keep || whole);
    const revised = revise(next, { by, what, ask, attach, reply, costUsd: cost, parts: ['interview'], drafted });
    const n = revised.revisions.at(-1).n;
    const lastRound = revised.rounds?.at(-1);
    if (keep && lastRound?.kind === 'change' && lastRound.costUsd === undefined) {
      const chat = [...revised.rounds.slice(0, -1), { ...lastRound, costUsd: cost, rev: n }];
      return save(home, { ...revised, rounds: chat });
    }
    return save(home, revised);
  } finally {
    live.end();
    stop();
  }
}

function ticketsOnly({ draft }, round) {
  const { outline: _outline, ...rest } = round ?? {};
  return rest.draft
    ? { ...rest, draft: { ...rest.draft, title: draft.title, body: draft.body, shows: draft.shows } }
    : rest;
}

const editedIds = (session) =>
  Object.entries(session.edits ?? {})
    .filter(([, entry]) => entry?.edit)
    .map(([id]) => id);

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

function issueText(provider, root, issue) {
  const view = ['gh issue view', issue, '--comments', ...repoFlag(root)].join(' ');
  if (provider.planShell) {
    return `Read it with "${view}".\n`;
  }
  try {
    return `You cannot run commands: here is its text.\n\n${run('gh', view.split(' ').slice(1), { cwd: root })}\n`;
  } catch {
    return 'You cannot run commands, and its text could not be read: ask the owner for it.\n';
  }
}

function startMessage({ idea, issue, root, provider: id, ideaFiles }) {
  const provider = getProvider(readBoardConfig(root), id);
  const parts = [prompt(provider.planTool), unitPrompt(root), targetsPrompt(root), textRule(root).trim()].filter(
    Boolean,
  );
  if (issue !== null) {
    parts.push(`Grill issue #${issue}. ${issueText(provider, root, issue)}`);
  }
  if (idea !== null) {
    parts.push(`IDEA:\n${idea}\n${ideaFiles ?? ''}`);
  }
  return parts.join('');
}

export const newPlanId = () => `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

export async function createSession({
  home = homedir(),
  root,
  id = newPlanId(),
  idea,
  issue,
  model,
  effort,
  extra,
  attach,
  spawn = nodeSpawn,
}) {
  const fields = { idea: ideaArg(idea), issue: issueArg(issue), ...(extra && { ideaFiles: extra }) };
  if (fields.idea === null && fields.issue === null) {
    throw new PlanError(400, 'Give an idea or an issue number.');
  }
  const createdAt = new Date().toISOString();
  const base = { id, root: path.resolve(root), ...fields, createdAt, claudeSession: null, costUsd: 0, error: null };
  const provider = getProvider(readBoardConfig(base.root)).id;
  const planned = plannerFields({ root: base.root, provider }, { model, effort });
  const start = { ...base, ...planned, provider, state: 'thinking' };
  const session = save(home, { ...start, decisions: [], outline: [], scope: null });
  return turn({ home, spawn, attach }, session, startMessage(session), {
    by: 'you',
    what: 'The idea, and the first read of the repo',
  });
}

const runsElsewhere = ({ turnPid, updatedAt }) =>
  Number.isInteger(turnPid) &&
  turnPid !== process.pid &&
  Date.now() - Date.parse(updatedAt) < TURN_MS &&
  processAlive(turnPid);

function cutOff({ turnPid: _turnPid, cutting, rewriting: _rewriting, ...session }) {
  if (cutting) {
    return { ...session, state: 'done' };
  }
  if ((session.decisions ?? []).some((d) => d.status === 'asking' && !d.lookup)) {
    return { ...session, state: 'asking' };
  }
  const whole = Boolean(session.draft);
  return { ...session, state: whole ? 'done' : 'asking', error: whole && !cutChange(session) ? null : CUT_OFF };
}

export function loadSession({ home = homedir(), id }) {
  const file = fileOf(home, id);
  const session = readJson(file);
  if (!session) {
    return null;
  }
  const runs = session.state !== 'thinking' || running.has(file) || runsElsewhere(session);
  return runs ? session : cutOff(session);
}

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

const trashOf = (home, id) => path.join(plansDir(home), 'trash', path.basename(fileOf(home, id)));

function moveSession(from, to, missing) {
  if (!existsSync(from)) {
    throw new PlanError(404, missing);
  }
  if (existsSync(to)) {
    throw new PlanError(409, 'A session with this name is already there.');
  }
  mkdirSync(path.dirname(to), { recursive: true });
  renameRetry(from, to);
}

export function setPlanner({ home = homedir(), id, model, effort }) {
  return patchSession({ home, id, patch: (session) => plannerFields(session, { model, effort }) });
}

export function trashSession({ home = homedir(), id }) {
  const file = fileOf(home, id);
  if (running.has(file)) {
    throw new PlanError(409, 'Claude writes the next round: wait for it.');
  }
  moveSession(file, trashOf(home, id), 'No such session.');
  return { id, trashed: true };
}

export function untrashSession({ home = homedir(), id }) {
  moveSession(trashOf(home, id), fileOf(home, id), 'No such session in the trash.');
  return { id, trashed: false };
}

function mustLoad(home, id) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (running.has(fileOf(home, id)) || session.state === 'thinking') {
    throw new PlanError(409, 'Claude writes the next round: wait for it.');
  }
  return session;
}

function mustChange(home, id) {
  const session = mustLoad(home, id);
  if (session.published) {
    throw new PlanError(409, 'The tickets of this session are on the board: start a new session.');
  }
  return session;
}

export function publishable({ home = homedir(), id, withoutMockups = false }) {
  const session = mustLoad(home, id);
  const open = session.decisions.filter((d) => d.status !== 'settled');
  if (session.state !== 'done' || open.length > 0) {
    throw new PlanError(409, 'The tree has an open node: answer each question first.');
  }
  if (!session.draft) {
    throw new PlanError(409, 'The session has no ticket draft.');
  }
  if (scopeState(session) !== 'approved') {
    throw new PlanError(409, 'The scope is not approved.');
  }
  if (session.draft.tickets.length === 0) {
    throw new PlanError(409, 'The tickets are not cut yet.');
  }
  const unapproved = withoutMockups ? [] : screensFor(session).filter((s) => !session.approved?.[s.id]);
  if (unapproved.length > 0) {
    throw new PlanError(409, `A mockup is not approved: ${unapproved.map((s) => s.id).join(', ')}.`);
  }
  return { ...session, draft: mergedDraft(session) };
}

const titleOf = ({ draft }, id) => `"${oneLine(draft.tickets?.find((t) => t.id === id)?.title ?? id)}"`;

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
      { by: 'you', what: `${doing[op] ?? 'Changed'} the ticket ${titleOf(session, ticket)}`, parts: ['interview'] },
    ),
  );
  return { ...saved, draft: mergedDraft(saved), changed };
}

export function savePublished({ home = homedir(), id, published }) {
  return save(home, { ...loadSession({ home, id }), published });
}

function answerPairs(answers) {
  const pairs = Array.isArray(answers) ? answers.map((a) => [a?.id, a?.answer]) : Object.entries(answers ?? {});
  for (const [id, text] of pairs) {
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim() || text.length > TEXT_MAX) {
      throw new PlanError(400, `Give each answer as a text of at most ${TEXT_MAX} characters.`);
    }
  }
  return pairs.map(([id, text]) => [id, text.trim()]);
}

function answerMessage(pairs, opened, decisions) {
  const lines = ['ANSWERS:', ...pairs.map(([id, text]) => `- ${id}: ${text}`)];
  if (opened.size > 0) {
    lines.push('', `A changed answer opened these decisions again: ${[...opened].join(', ')}. Ask them again.`);
  }
  const settled = decisions.filter((d) => d.status === 'settled').map((d) => `- ${d.id}: ${d.answer}${d.extra ?? ''}`);
  lines.push('', 'ALL SETTLED DECISIONS:', ...settled, '');
  return lines.join('\n');
}

const told = (decisions) => decisions.map(({ extra: _extra, ...d }) => d);

export async function answer({ home = homedir(), id, answers, attached = {}, spawn = nodeSpawn }) {
  const session = mustChange(home, id);
  const pairs = answerPairs(answers);
  let { decisions } = session;
  const opened = new Set();
  for (const [key, text] of pairs) {
    const d = decisions.find((x) => x.id === key);
    if (!d) {
      throw new PlanError(400, `No decision ${key}.`);
    }
    const { extra, attach } = attached[key] ?? {};
    const changed = d.answer !== null && (d.answer !== text || Boolean(extra));
    if (changed) {
      for (const next of after(decisions, [key])) {
        opened.add(next);
      }
    }
    decisions = decisions.map((x) =>
      x.id === key
        ? { ...x, answer: text, extra: extra || undefined, attach, again: undefined, changed: changed || x.changed }
        : x,
    );
  }
  decisions = withStatus(clear(decisions, opened));
  const waiting = decisions.some((d) => d.status === 'asking');
  const what = answeredWords(
    decisions,
    pairs.map(([key]) => key),
  );
  if (waiting && opened.size === 0 && pairs.length > 0) {
    return save(home, revise({ ...session, decisions, state: 'asking' }, { by: 'you', what, parts: ['interview'] }));
  }
  const next = save(home, { ...session, decisions, state: 'thinking', error: null });
  const message = next.claudeSession ? answerMessage(pairs, opened, decisions) : startMessage(next);
  return turn({ home, spawn }, next, message, { by: 'you', what });
}

export function reopen({ home = homedir(), id, decision }) {
  const session = mustChange(home, id);
  if (!session.decisions.some((d) => d.id === decision)) {
    throw new PlanError(400, `No decision ${decision}.`);
  }
  const ids = new Set([decision, ...after(session.decisions, [decision])]);
  const decisions = withStatus(clear(session.decisions, ids));
  const next = { ...session, decisions, state: 'asking', draft: null, edits: undefined };
  const what = `Opened again: ${oneLine(questionOf(session.decisions, decision))}`;
  return save(home, revise(next, { by: 'you', what, parts: ['interview'] }));
}

export function approveScope({ home = homedir(), id, on = true }) {
  const session = mustChange(home, id);
  if (!session.draft || session.decisions.some((d) => d.status !== 'settled')) {
    throw new PlanError(409, 'The scope is not written yet: answer each question first.');
  }
  const scope = on ? { at: nextRev(session), hash: scopeHash(session) } : null;
  const what = on ? 'Approved the scope' : 'Took back the approval of the scope';
  return save(home, revise({ ...session, scope }, { by: 'you', what, parts: ['interview'] }));
}

export async function cutTickets({ home = homedir(), id, message, spawn = nodeSpawn }) {
  const session = mustChange(home, id);
  const next = save(home, { ...session, cutting: true, edits: undefined, state: 'thinking', error: null });
  const first = next.claudeSession ? message : `${startMessage(next)}\n${message}`;
  const base = { ...next, draft: { ...next.draft, tickets: [] } };
  return turn({ home, spawn }, base, first, {
    keep: true,
    whole: true,
    cutting: true,
    what: 'Cut the tickets from the contract',
  });
}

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
    ...(tickets.length === 0 ? ['The tickets are not cut yet: leave "tickets" out.'] : []),
    '',
    'Make the change with the tool: give the new "draft" and "outline". A comment that goes against a settled',
    'decision gets a question about that decision, never a silent change. After the call, end with one to three plain',
    'sentences to the owner: what you changed, or why nothing changes.',
    '',
    'CURRENT DRAFT:',
    JSON.stringify({ ...rest, tickets }, null, 2),
    '',
  ].join('\n');
}

export async function change({ home = homedir(), id, comment, ticket = null, extra, attach, spawn = nodeSpawn }) {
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
  return turn({ home, spawn, extra, attach }, next, first, {
    keep: true,
    whole: target === null,
    ask: text,
    what: `Change of ${target === null ? 'the draft' : `the ticket ${titleOf({ draft }, target)}`}: ${text}`,
  });
}

function fixMessage(targets, draft) {
  const { dropped: _dropped, ...rest } = draft;
  const tickets = rest.tickets.map(({ marks: _marks, againstSpec: _against, suggestion: _s, ...t }) => t);
  return [
    'FIX:',
    'Fix the warnings of these tickets. Change only what the warnings need and keep the rest of each text.',
    ...targets.map(({ ticket: t, found }) => `- ticket ${t.id} "${t.title}": ${found.map((w) => w.text).join('; ')}`),
    '',
    'To split a ticket, keep its id for the first part and give each other part as a new ticket with a new id, its full text and its blockers. Move every criterion to exactly one part, and point the tickets that waited for the old one at the part they need.',
    'Make the fix with the tool: give the new "draft" and "outline". The owner keeps or discards each fix.',
    '',
    'CURRENT DRAFT:',
    JSON.stringify({ ...rest, tickets }, null, 2),
    '',
  ].join('\n');
}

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
    what: `Fixed the warnings of ${targets.map((t) => `"${t.ticket.title}"`).join(', ')}`,
  });
}

const PART_NAME = { interview: 'Interview', story: 'UX', code: 'Architecture', ui: 'UI' };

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
