import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { nameOf } from '../../../plan/plan-name.mjs';

const list = (value) => (Array.isArray(value) ? value : []);

export const questionsOf = (session) => list(session.decisions).filter((d) => !d.lookup);

export const asking = (session) => session.decisions.filter((d) => d.status === 'asking' && !d.lookup);

export const label = (session, d) => `Q${questionsOf(session).indexOf(d) + 1}`;

export function answerText(answer) {
  if (typeof answer !== 'string' || !answer.trim().startsWith('[')) {
    return answer === undefined || answer === null ? '' : String(answer);
  }
  try {
    const items = JSON.parse(answer);
    const names = Array.isArray(items) ? items.map((one) => one?.title ?? one?.id ?? null) : [];
    return names.length > 0 && names.every((name) => typeof name === 'string') ? names.join(', ') : answer;
  } catch {
    return answer;
  }
}

export const titleOf = nameOf;

export const thinking = (session) => session.state === 'thinking';

export const firstRound = (session) => thinking(session) && (session.decisions ?? []).length === 0 && !session.draft;

export const roundWords = (session) => {
  if (firstRound(session)) {
    return 'The planner reads the code, then asks its first questions.';
  }
  return session.rewriting?.length ? 'The planner rewrites the draft.' : 'The planner writes the next round.';
};

export const writing = (text) =>
  h('div', { class: 'writing' }, orb({ role: 'planner', model: 'tier3', size: 96, act: 'writing' }), h('p', {}, text));

export const ticketName = (session, id) => session.draft?.tickets?.find((t) => t.id === id)?.title ?? id;

export function changeTarget(ui, session) {
  const { state } = ui;
  const tickets = session.draft?.tickets ?? [];
  return !state.whole && tickets.some((t) => t.id === state.ticket) ? state.ticket : null;
}

export function focused(ui, session) {
  const open = asking(session);
  return open.find((d) => d.id === ui?.state?.target) ?? open[0] ?? null;
}
