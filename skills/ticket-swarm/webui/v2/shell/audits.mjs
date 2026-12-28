import { answerOf, failureOf } from './failure.mjs';

const listeners = new Set();
let asked = 0;

export function onAudits(act) {
  listeners.add(act);
  return () => listeners.delete(act);
}

function tell(audits) {
  for (const act of listeners) {
    act(audits);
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
  const { audits } = await ask('/codebase/audits');
  if (audits && mine === asked) {
    tell(audits);
  }
}

export async function settleFinding(sent) {
  const answer = await ask('/codebase/audits/act', sent);
  if (answer.audits) {
    asked += 1;
    tell(answer.audits);
  }
  return answer;
}

export async function checklistOf(ways) {
  const answer = await ask('/codebase/audits/checklist', { ways });
  return answer.error ? { points: [], missing: answer.error } : answer;
}
