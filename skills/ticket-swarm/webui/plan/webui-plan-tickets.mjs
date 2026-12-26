import { spawn as nodeSpawn } from 'node:child_process';
import { homedir } from 'node:os';
import { cleanImpact, openChoices, unsigned } from './webui-impact.mjs';
import { screensFor } from './webui-mockups.mjs';
import { cutTickets, loadSession, PlanError } from './webui-plan.mjs';
import { staysSame } from './plan-stations.mjs';
import { scopeState } from './webui-revisions.mjs';

const NAME = { impact: 'the contract', story: 'UX', ui: 'UI', code: 'Architecture' };

export function ticketsMessage(session) {
  const { decisions, files, ...rest } = cleanImpact(session.impact);
  const contract = {
    ...rest,
    files: files.map(({ tickets: _tickets, read: _read, ...file }) => file),
    screens: screensFor(session).map(({ id, title, component }) => ({
      id,
      title,
      component,
      place: rest.screens.find((one) => one.id === id)?.place,
    })),
    decisions: decisions.map((d) => ({ question: d.question, chosen: session.choices?.[d.id] ?? null })),
  };
  return [
    'TICKETS:',
    'The owner approved the scope and signed the contract below. Cut the tickets now, with the tool: no question, and',
    '"draft" with the same title and body, and with "tickets". Follow the "to-tickets" skill: each ticket is one slice',
    'that works on its own, with its blockers, its planned model and its test seam.',
    'Give each ticket "files", the paths of the contract it changes, and "screens", the ids of the mockups it builds.',
    'Each file is in at least one ticket, and each screen in exactly one. Do not reopen what is signed.',
    ...(staysSame(session)
      ? [
          'Nothing changes on the screen: no ticket changes what a person sees, and each one keeps every screen as it is.',
        ]
      : []),
    '',
    'SCOPE:',
    session.draft.title,
    '',
    session.draft.body,
    '',
    'CONTRACT:',
    JSON.stringify(contract, null, 2),
    '',
  ].join('\n');
}

export async function ticketsTurn({ home = homedir(), id, spawn = nodeSpawn }) {
  const session = loadSession({ home, id });
  if (!session) {
    throw new PlanError(404, 'No such session.');
  }
  if (!session.draft || scopeState(session) !== 'approved') {
    throw new PlanError(409, 'Approve the scope first: the tickets follow from it.');
  }
  if (session.draft.tickets.length > 0) {
    throw new PlanError(409, 'The tickets are cut already: ask for a change instead.');
  }
  const open = unsigned(session);
  if (open.length > 0) {
    throw new PlanError(409, `Approve ${open.map((lens) => NAME[lens]).join(' and ')} first: the tickets follow.`);
  }
  const choices = openChoices(session);
  if (choices.length > 0) {
    throw new PlanError(409, `Choose first: ${choices.map((d) => d.question).join('; ')}`);
  }
  return cutTickets({ home, id, message: ticketsMessage(session), spawn });
}
