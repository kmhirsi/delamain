import { answerOf, failureOf } from './failure.mjs';

const listeners = new Set();
const FOLLOW_MS = 2000;
let asked = 0;
let following = null;

export function onAudits(act) {
  listeners.add(act);
  return () => listeners.delete(act);
}

export function follow(attacks) {
  if (following || !Object.values(attacks ?? {}).some((one) => one.state === 'running')) {
    return;
  }
  following = setTimeout(() => {
    following = null;
    void refreshAudits().then((news) => follow(news.attacks ?? attacks));
  }, FOLLOW_MS);
}

function tell({ audits, attacks, scans }) {
  const news = { ...(audits ? { audits } : {}), ...(attacks ? { attacks } : {}), ...(scans ? { scans } : {}) };
  for (const act of listeners) {
    act(news);
  }
}

async function ask(path, body = null) {
  try {
    const sent = body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' };
    return await answerOf(await fetch(path, sent));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export async function refreshAudits() {
  asked += 1;
  const mine = asked;
  const news = await ask('/codebase/audits');
  if (news.audits && mine === asked) {
    tell(news);
  }
  return news;
}

export async function settleFinding(sent) {
  const answer = await ask('/codebase/audits/act', sent);
  if (answer.audits) {
    asked += 1;
    tell(answer);
  }
  return answer;
}

export async function actOnAttack(sent) {
  const answer = await ask('/codebase/attacks/act', sent);
  if (answer.attacks) {
    asked += 1;
    tell(answer);
    follow(answer.attacks);
  }
  return answer;
}

export const attackAskOf = (threat) => ask('/codebase/attacks/ask', { threat });

export async function runScan(kind, { join = false } = {}) {
  const answer = await ask('/codebase/scans', { kind, join });
  if (answer.scans) {
    asked += 1;
    tell(answer);
  }
  return answer;
}

export async function checklistOf(ways) {
  const answer = await ask('/codebase/audits/checklist', { ways });
  return answer.error ? { points: [], missing: answer.error } : answer;
}
