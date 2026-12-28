import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { mergedDraft } from './webui-plan-edit.mjs';
import { PlanError } from './webui-plan-fields.mjs';
import { loadSession, patchSession } from './webui-plan.mjs';
import { getProvider } from '../../providers/index.mjs';
import { inLine } from './webui-plan-queue.mjs';
import { plannedBy, readBoardConfig, runTurn, turnText } from './webui-plan-turn.mjs';
import { compare, revisionOf } from './webui-revisions.mjs';

const TEXT_MAX = 8000;
const CONTEXT_MAX = 24_000;

const list = (value) => (Array.isArray(value) ? value : []);
const clip = (text) => (text.length > CONTEXT_MAX ? `${text.slice(0, CONTEXT_MAX - 1)}…` : text);

const waiting = new Map();

export const waitingQuestions = (id) => waiting.get(id) ?? [];

function subjectOf(session, rev, about) {
  const decision = list(session.decisions).find((d) => d.id === about);
  if (decision) {
    return [
      `The owner asks about your question "${decision.question}" (${decision.id}), and has not answered it with this.`,
      'It stays as it is: the owner answers it on the page.',
    ];
  }
  return [
    rev === null ? 'A question about the History of the plan.' : `A question about revision r${rev} compared with now.`,
  ];
}

export function questionMessage(session, question, rev = null, about = null) {
  const revisions = list(session.revisions).map((r) => `r${r.n} ${r.by ?? 'planner'}: ${r.what ?? ''}`);
  const cmp = rev === null ? null : compare(session, rev);
  const draft = mergedDraft(session);
  const decisions = about === null ? [] : list(session.decisions).map((d) => `- ${d.id}: ${d.answer ?? 'open'}`);
  return [
    'QUESTION:',
    ...subjectOf(session, rev, about),
    'Answer it in words. Do not call the plan tool and do not change the plan: this turn only reads it.',
    '',
    question,
    '',
    ...(decisions.length > 0 ? ['DECISIONS SO FAR:', ...decisions, ''] : []),
    'REVISIONS:',
    ...revisions,
    ...(cmp ? ['', `R${rev} COMPARED WITH NOW:`, clip(JSON.stringify(cmp.parts))] : []),
    ...(draft ? ['', 'CURRENT DRAFT:', clip(JSON.stringify(draft))] : []),
    '',
  ].join('\n');
}

function mustFind(home, id) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  return session;
}

async function answered({ home, id, spawn, extra }, { question, rev, about }) {
  const session = mustFind(home, id);
  const provider = session.provider ?? getProvider(readBoardConfig(session.root)).id;
  const turn = await runTurn(
    { root: session.root, spawn, provider, planned: plannedBy(session), extra },
    session.claudeSession ?? null,
    questionMessage(session, question, rev, about),
  );
  const costUsd = Number(turn.result?.total_cost_usd) || 0;
  try {
    return { answer: turnText(turn), costUsd };
  } catch (error) {
    patchSession({ home, id, patch: (now) => ({ costUsd: (now.costUsd ?? 0) + costUsd }) });
    throw new PlanError(error.status ?? 502, error.message);
  }
}

export async function askQuestion({
  home = homedir(),
  id,
  question,
  rev = null,
  about = null,
  extra,
  attach = [],
  spawn = nodeSpawn,
}) {
  const session = mustFind(home, id);
  const text = typeof question === 'string' ? question.trim() : '';
  if ((!text && attach.length === 0) || text.length > TEXT_MAX || text.includes('\0')) {
    throw new PlanError(400, `Write a question of at most ${TEXT_MAX} characters.`);
  }
  const n = rev === null || rev === undefined || rev === '' ? null : Number(rev);
  if (n !== null && !revisionOf(session, n)) {
    throw new PlanError(400, `No revision r${String(rev)} in the plan.`);
  }
  const on = list(session.decisions).some((d) => d.id === about) ? about : null;
  const asked = { question: text, rev: n, ...(on && { about: on }), ...(attach.length > 0 && { attach }) };
  waiting.set(id, [...waitingQuestions(id), asked]);
  let done;
  try {
    done = await inLine(id, async () => answered({ home, id, spawn, extra }, { question: text, rev: n, about: on }));
  } finally {
    waiting.set(
      id,
      waitingQuestions(id).filter((one) => one !== asked),
    );
  }
  const entry = { ...asked, ...done, at: new Date().toISOString() };
  patchSession({
    home,
    id,
    patch: (now) => ({ questions: [...list(now.questions), entry], costUsd: (now.costUsd ?? 0) + done.costUsd }),
  });
  return entry;
}
