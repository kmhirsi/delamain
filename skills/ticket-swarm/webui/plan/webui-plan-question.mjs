// A question about the History of a plan session (SPEC 5.5): one planner turn that answers in words. It reads the
// plan and changes nothing of it: no draft, part, decision or revision. The answer is kept in `session.questions`,
// with its cost, and the cost of the session grows by it.
import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { mergedDraft } from './webui-plan-edit.mjs';
import { PlanError } from './webui-plan-fields.mjs';
import { loadSession, patchSession } from './webui-plan.mjs';
import { getProvider } from '../../providers/index.mjs';
import { readBoardConfig, runTurn, turnText } from './webui-plan-turn.mjs';
import { compare, revisionOf } from './webui-revisions.mjs';

const TEXT_MAX = 8000;
/** The most characters of the plan that go with a question. */
const CONTEXT_MAX = 24_000;

const list = (value) => (Array.isArray(value) ? value : []);
const clip = (text) => (text.length > CONTEXT_MAX ? `${text.slice(0, CONTEXT_MAX - 1)}…` : text);

/** The message of a question turn: the question, the revisions, revision `rev` compared with now, and the draft. */
export function questionMessage(session, question, rev = null) {
  const revisions = list(session.revisions).map((r) => `r${r.n} ${r.by ?? 'planner'}: ${r.what ?? ''}`);
  const cmp = rev === null ? null : compare(session, rev);
  const draft = mergedDraft(session);
  return [
    'QUESTION:',
    rev === null ? 'A question about the History of the plan.' : `A question about revision r${rev} compared with now.`,
    'Answer it in words. Do not call the plan tool and do not change the plan: this turn only reads it.',
    '',
    question,
    '',
    'REVISIONS:',
    ...revisions,
    ...(cmp ? ['', `R${rev} COMPARED WITH NOW:`, clip(JSON.stringify(cmp.parts))] : []),
    ...(draft ? ['', 'CURRENT DRAFT:', clip(JSON.stringify(draft))] : []),
    '',
  ].join('\n');
}

/**
 * Ask session `id` a question about its History, about revision `rev` compared with now when given. One turn runs
 * in the provider session of the planner, and the session it gives is not kept. Resolves to
 * `{ question, answer, rev, costUsd, at }`, the entry added to `session.questions`.
 * @param {{ home?: string, id: string, question: string, rev?: number | null, spawn?: Function }} input
 */
export async function askQuestion({ home = homedir(), id, question, rev = null, spawn = nodeSpawn }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  const text = typeof question === 'string' ? question.trim() : '';
  if (!text || text.length > TEXT_MAX || text.includes('\0')) {
    throw new PlanError(400, `Write a question of at most ${TEXT_MAX} characters.`);
  }
  const n = rev === null || rev === undefined || rev === '' ? null : Number(rev);
  if (n !== null && !revisionOf(session, n)) {
    throw new PlanError(400, `No revision r${String(rev)} in the plan.`);
  }
  const provider = session.provider ?? getProvider(readBoardConfig(session.root)).id;
  const turn = await runTurn(
    { root: session.root, spawn, provider },
    session.claudeSession ?? null,
    questionMessage(session, text, n),
  );
  const costUsd = Number(turn.result?.total_cost_usd) || 0;
  let answer;
  try {
    answer = turnText(turn);
  } catch (error) {
    // A failed turn is still paid.
    patchSession({ home, id, patch: (now) => ({ costUsd: (now.costUsd ?? 0) + costUsd }) });
    throw new PlanError(error.status ?? 502, error.message);
  }
  const entry = { question: text, answer, rev: n, costUsd, at: new Date().toISOString() };
  // Only the questions and the cost change: a turn that ran meanwhile keeps all it saved.
  patchSession({
    home,
    id,
    patch: (now) => ({ questions: [...list(now.questions), entry], costUsd: (now.costUsd ?? 0) + costUsd }),
  });
  return entry;
}
