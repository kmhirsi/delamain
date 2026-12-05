// The tickets of the Web UI view model, from the state, the log and the board, and the detail of one ticket.
import path from 'node:path';
import { ActionError } from './webui-actions.mjs';
import { attemptsOf } from '../runner/backup.mjs';
import { changedMs, listFiles, readJson } from '../runner/files.mjs';
import { git } from './webui-git.mjs';
import { roundHistory } from './webui-history.mjs';
import { loggedTier } from '../runner/runlog.mjs';
import { lockLines, waitTotals } from '../runner/lockrecord.mjs';
import { ladderTier, tierAt, MODELS, STOPPED } from '../runner/ladder.mjs';
import { webuiPipeline } from '../runner/pipeline-copy.mjs';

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

export function ticketModel(lines, [key, T], cards) {
  const n = Number(key);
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
    ...(T.waited && { waited: T.waited }),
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

async function briefOf(exec, n, T) {
  const issue = await readIssue(exec, n);
  const body = issue.body ?? '';
  return {
    body,
    acceptance: acceptanceOf(body, T),
    seam: section(body, 'Test seam').join('\n').trim(),
    blockedBy: issue.blockedBy ?? [],
    blocks: issue.blocks ?? [],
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

/**
 * The brief, diff and transcripts of ticket `n` of run `key`. `exec` runs `board.mjs`. Throws an `ActionError`
 * for bad input; a run `p<parent>` may have no state yet.
 * @param {{ root: string, key: unknown, n: unknown, exec: import('./webui-control.mjs').Exec }} input
 */
export async function ticketDetail({ root, key, n, exec }) {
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
  const T = state?.tickets?.[number];
  const [brief, diff] = await Promise.all([briefOf(exec, number, T), diffOf(root, number, state)]);
  const waited = waitTotals(lockLines(root), number);
  return { brief, diff, transcripts: transcriptsOf({ root, key }, number, T), ...(waited && { waited }) };
}
