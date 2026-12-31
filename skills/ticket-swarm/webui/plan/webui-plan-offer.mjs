import { homedir } from 'node:os';
import { settleOffer } from './webui-plan-cascade.mjs';
import { loopOf, mergedDraft } from './webui-plan-edit.mjs';
import { bodyField, modelField, titleField, unitField } from './webui-plan-fields.mjs';
import { loadSession, patchSession, PlanError } from './webui-plan.mjs';
import { draftOf, ID } from './webui-plan-turn.mjs';

const TITLE_MAX = 120;
const list = (value) => (Array.isArray(value) ? value : []);
const oneLine = (value, max) => (typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ').trim().slice(0, max) : '');

const plain = ({ marks: _marks, againstSpec: _against, suggestion: _suggestion, ...ticket }) => ticket;

function refusal(session) {
  if (session.published) {
    return 'The tickets of this plan are on the board, so the plan no longer changes. Answer the question only.';
  }
  if (!session.draft) {
    return 'The scope is not written yet: it follows from the questions, which the owner answers on their cards. Say so.';
  }
  return null;
}

function ticketOf(given, old) {
  if (!ID.test(String(given?.id ?? ''))) {
    throw new PlanError(400, 'Each ticket needs an "id".');
  }
  const [one] = draftOf({ tickets: [{ ...old, ...given }] }).tickets;
  return {
    ...one,
    title: titleField(one.title, one.id),
    body: bodyField(one.body, one.id),
    model: one.model === old?.model ? one.model : modelField(one.model, one.id),
    blockedBy: [...new Set(one.blockedBy)],
    ...(one.unit ? { unit: unitField(one.unit, one.id) } : {}),
  };
}

function ticketsAfter(before, { set, drop }) {
  const gone = new Set(list(drop?.tickets).map(String));
  const missing = [...gone].filter((id) => !before.some((one) => one.id === id));
  if (missing.length > 0) {
    throw new PlanError(400, `There is no ticket ${missing.join(', ')} to drop.`);
  }
  const old = new Map(before.map((one) => [one.id, one]));
  const given = list(set?.tickets).map((one) => ticketOf(one, old.get(one?.id)));
  const fresh = new Map(given.map((one) => [one.id, one]));
  const kept = before.filter(({ id }) => !gone.has(id)).map((one) => fresh.get(one.id) ?? one);
  const tickets = [...kept, ...given.filter(({ id }) => !old.has(id))].map((one) =>
    Object.assign({}, one, { blockedBy: list(one.blockedBy).filter((id) => !gone.has(id)) }),
  );
  const ids = new Set(tickets.map(({ id }) => id));
  for (const { id, blockedBy } of tickets) {
    const unknown = blockedBy.filter((by) => !ids.has(by));
    if (unknown.length > 0) {
      throw new PlanError(400, `Ticket ${id} waits for ${unknown.join(', ')}, which the plan does not have.`);
    }
    if (loopOf(tickets, id)) {
      throw new PlanError(400, `The blockers of ticket ${id} make a loop.`);
    }
  }
  const lines = [
    ...given.map((one) => ({
      noun: 'ticket',
      name: one.title,
      act: old.has(one.id) ? 'change' : 'add',
      change: null,
      note: `${one.model}${one.why ? `: ${one.why}` : ''}`,
    })),
    ...[...gone].map((id) => ({ noun: 'ticket', name: old.get(id).title, act: 'drop', change: null, note: '' })),
  ];
  return { tickets, lines };
}

export function readPlanChange(session, input) {
  const refused = refusal(session);
  if (refused) {
    return { error: refused };
  }
  const title = oneLine(input?.title, TITLE_MAX);
  if (!title) {
    return { error: 'Give "title": what changes, in one line.' };
  }
  const { dropped: _dropped, ...now } = mergedDraft(session);
  const before = now.tickets.map(plain);
  if (before.length === 0 && list(input?.set?.tickets).length > 0) {
    return {
      error: 'The tickets are not cut yet. The owner cuts them with the button at the foot of Tickets: say so.',
    };
  }
  try {
    const { tickets, lines } = ticketsAfter(before, input ?? {});
    const scope = input?.set?.scope === undefined ? now.body : bodyField(input.set.scope, 'the scope');
    const name = input?.set?.name === undefined ? now.title : titleField(input.set.name, 'the plan');
    const all = [
      ...(name === now.title ? [] : [{ noun: 'name', name, act: 'change', change: null, note: '' }]),
      ...(scope === now.body ? [] : [{ noun: 'scope', name: 'The scope', act: 'change', change: null, note: title }]),
      ...lines,
    ];
    return all.length > 0
      ? { title, lines: all, draft: { ...now, title: name, body: scope, tickets } }
      : { error: 'The change is empty: give "set" or "drop".' };
  } catch (error) {
    return { error: `The change was not offered: ${error.message}` };
  }
}

export function acceptPlanChange(ctx, { id, input, ask }) {
  const { home = homedir() } = ctx;
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (session.state === 'thinking') {
    throw new PlanError(409, 'The planner still writes: accept this when it is done.');
  }
  const read = readPlanChange(session, input);
  if (read.error) {
    throw new PlanError(409, read.error);
  }
  const next = patchSession({
    home,
    id,
    patch: () => ({ draft: read.draft, edits: undefined }),
    revision: { by: 'planner', what: read.title, ask, reply: read.title, parts: ['interview'], drafted: true },
  });
  settleOffer(ctx, { id });
  return { rev: next.revisions.at(-1).n };
}

export function planText(session) {
  const open = list(session.decisions)
    .filter((one) => one.status !== 'settled')
    .map((one) => `- ${one.question}${one.recommended ? ` (recommended: ${one.recommended})` : ''}`);
  const draft = mergedDraft(session);
  return [
    ...(open.length > 0 ? [`QUESTIONS THAT WAIT FOR THE OWNER:\n${open.join('\n')}`] : []),
    draft ? `SCOPE:\n${draft.body}` : 'The scope is not written yet.',
    draft?.tickets.length > 0
      ? `TICKETS:\n${JSON.stringify(draft.tickets.map(plain))}`
      : 'The tickets are not cut yet.',
  ].join('\n\n');
}
