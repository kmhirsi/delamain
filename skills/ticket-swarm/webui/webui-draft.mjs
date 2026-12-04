// The tracker writes of the Plan view (SPEC 5.5): publish the draft of a session as a parent with its tickets,
// or make one quick ticket. Each step that ran goes to `done`, so that a retry makes only what is missing.
import { loadConfig } from '../../update-gh-board/board.mjs';
import { swarmExec } from './webui-control.mjs';
import { PlanError } from './webui-plan.mjs';
import { TICKET_MODELS } from './v2/rubric.mjs';

export { estimate, warnings } from './webui-draft-hints.mjs';

export const TITLE_MAX = 250;
/** Keeps a command line under the limit of Windows. */
export const BODY_MAX = 20_000;
const OUT_MAX = 600;

/** A publish that stopped part way; `parent` and `created` say what the tracker has now. */
class PublishError extends Error {
  constructor(message, done) {
    super(message);
    this.name = 'PublishError';
    this.status = 502;
    this.done = done;
    this.parent = done.parent;
    this.created = [...done.created];
  }
}

export function textOf(value, name, { max, empty = false }) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((!text && !empty) || text.length > max || text.includes('\0')) {
    throw new PlanError(400, `The ${name} must be a text of at most ${max} characters.`);
  }
  return text;
}

/** The planned model of the board for `value`, in any letter case. */
export function modelOf(value, name) {
  const model = TICKET_MODELS.find((m) => m.toLowerCase() === String(value).toLowerCase());
  if (!model) {
    throw new PlanError(400, `The planned model of ${name} must be one of ${TICKET_MODELS.join(', ')}.`);
  }
  return model;
}

const fieldsOf = (raw, name) => ({
  title: textOf(raw?.title, `title of ${name}`, { max: TITLE_MAX }),
  body: textOf(raw?.body, `text of ${name}`, { max: BODY_MAX, empty: true }),
});

/** The tickets with each blocker before the tickets it blocks. */
function inBlockerOrder(tickets) {
  const placed = new Set();
  const order = [];
  let rest = tickets;
  while (rest.length > 0) {
    const free = rest.filter((t) => t.blockedBy.every((id) => placed.has(id)));
    if (free.length === 0) {
      throw new PlanError(400, `The blockers of ${rest.map((t) => t.id).join(', ')} make a circle.`);
    }
    for (const t of free) {
      placed.add(t.id);
      order.push(t);
    }
    rest = rest.filter((t) => !placed.has(t.id));
  }
  return order;
}

/** The checked draft, its tickets in blocker order. Throws before any tracker write. */
function checkDraft(draft) {
  const list = Array.isArray(draft?.tickets) ? draft.tickets : [];
  if (list.length === 0) {
    throw new PlanError(400, 'The draft has no ticket.');
  }
  const tickets = list.map((raw) => {
    const id = String(raw?.id ?? '');
    if (!id) {
      throw new PlanError(400, 'Each ticket of the draft needs an id.');
    }
    const blockedBy = Array.isArray(raw.blockedBy) ? raw.blockedBy.map(String) : [];
    const { title, body } = fieldsOf(raw, id);
    return { id, title, body, model: modelOf(raw.model, id), blockedBy };
  });
  const ids = new Set(tickets.map((t) => t.id));
  if (ids.size !== tickets.length) {
    throw new PlanError(400, 'Two tickets of the draft have the same id.');
  }
  const unknown = tickets.flatMap((t) => t.blockedBy).find((id) => !ids.has(id));
  if (unknown !== undefined) {
    throw new PlanError(400, `No ticket ${unknown} in the draft.`);
  }
  return { ...fieldsOf(draft, 'the parent'), tickets: inBlockerOrder(tickets) };
}

export function repoArgs(root) {
  try {
    return ['--repo', loadConfig(root).repo];
  } catch {
    // With no board config, `gh` takes the repo of its folder.
    return [];
  }
}

/** What the tracker has, in words. */
function made({ parent, created }) {
  const list = [
    ...(parent ? [`#${parent} (parent)`] : []),
    ...created.map((c) => (c.draftId === null ? `#${c.number}` : `#${c.number} (${c.draftId})`)),
  ];
  return list.length > 0 ? `Created: ${list.join(', ')}.` : 'Nothing was created.';
}

/** The runner of the steps of one publish: each step runs once, also over retries. */
function stepper({ root, exec, done }) {
  const repo = repoArgs(root);
  const call = async (argv, what) => {
    let result;
    try {
      result = await exec(argv);
    } catch (error) {
      result = { code: 1, out: error.message };
    }
    return { ...result, what };
  };
  const fail = ({ what, out }) => {
    const why = String(out ?? '')
      .trim()
      .slice(-OUT_MAX);
    throw new PublishError(
      `Stopped at "${what}": ${why || 'no output'}. ${made(done)} Try again: it makes only what is missing.`,
      done,
    );
  };
  return {
    /** Make an issue; `keep` records its number, also when `gh` fails after it made the issue. */
    async create({ title, body }, keep) {
      const argv = ['gh', 'issue', 'create', ...repo, '--title', title, '--body', body];
      const result = await call(argv, `create ${title}`);
      const number = Number([...String(result.out).matchAll(/\/issues\/(?<n>\d+)/gu)].at(-1)?.groups.n);
      if (number) {
        keep(number);
      }
      if (result.code !== 0 || !number) {
        fail(result);
      }
      return number;
    },
    async once(key, argv) {
      if (done.steps.includes(key)) {
        return;
      }
      const full = argv[0] === 'gh' ? [...argv, ...repo] : argv;
      const result = await call(full, key);
      if (result.code !== 0) {
        fail(result);
      }
      done.steps.push(key);
    },
  };
}

/** `done` with each of its fields. It changes in place. */
function progress(done) {
  done.parent ??= null;
  done.created ??= [];
  done.steps ??= [];
  return done;
}

/** Make one ticket of the draft with its links and its planned model. */
async function publishTicket(run, done, ticket) {
  let entry = done.created.find((c) => c.draftId === ticket.id);
  if (!entry) {
    await run.create(ticket, (number) => {
      entry = { draftId: ticket.id, number };
      done.created.push(entry);
    });
  }
  const n = String(entry.number);
  await run.once(`parent ${n}`, ['gh', 'issue', 'edit', String(done.parent), '--add-sub-issue', n]);
  if (ticket.blockedBy.length > 0) {
    const blockers = ticket.blockedBy.map((id) => done.created.find((c) => c.draftId === id).number);
    await run.once(`blockers ${n}`, ['gh', 'issue', 'edit', n, '--add-blocked-by', blockers.join(',')]);
  }
  await run.once(`planned ${n}`, ['board.mjs', 'planned', n, ticket.model]);
}

/**
 * Make the parent of `draft`, then its tickets in blocker order, each as a sub-issue with its blocked-by links and
 * its planned model. `done` holds what an earlier try made; it grows while this one runs. A failure throws an error
 * with `parent`, `created` and `done`.
 * @param {{ root: string, exec?: import('./webui-control.mjs').Exec,
 *   draft: { title: string, body: string, tickets: { id: string, title: string, body: string, model: string,
 *   blockedBy: string[] }[] },
 *   done?: { parent?: number | null, created?: { draftId: string, number: number }[], steps?: string[] } }} input
 * @returns {Promise<{ parent: number, created: { draftId: string, number: number }[] }>}
 */
export async function publishDraft({ root, draft, exec = swarmExec(root), done = {} }) {
  const checked = checkDraft(draft);
  const state = progress(done);
  const run = stepper({ root, exec, done: state });
  if (!state.parent) {
    await run.create(checked, (number) => {
      state.parent = number;
    });
  }
  const parent = String(state.parent);
  await run.once(`planned ${parent}`, ['board.mjs', 'planned', parent, 'Parent']);
  for (const ticket of checked.tickets) {
    await publishTicket(run, state, ticket);
  }
  await run.once(`sync ${parent}`, ['board.mjs', 'sync', parent]);
  return { parent: state.parent, created: structuredClone(state.created) };
}

/** The checked fields of a quick ticket. */
export function checkQuick(raw) {
  const fields = fieldsOf({ title: raw?.title, body: raw?.body ?? raw?.text }, 'the ticket');
  return { ...fields, model: modelOf(raw?.model, 'the ticket') };
}

/**
 * Make one ticket with its planned model and its board status. `done` works as in `publishDraft`.
 * @param {{ root: string, exec?: import('./webui-control.mjs').Exec, ticket: { title: string, body: string,
 *   model: string }, done?: { created?: { draftId: null, number: number }[], steps?: string[] } }} input
 * @returns {Promise<{ number: number }>}
 */
export async function quickTicket({ root, exec = swarmExec(root), ticket, done = {} }) {
  const checked = checkQuick(ticket);
  const state = progress(done);
  const run = stepper({ root, exec, done: state });
  if (state.created.length === 0) {
    await run.create(checked, (number) => {
      state.created.push({ draftId: null, number });
    });
  }
  const [{ number }] = state.created;
  const n = String(number);
  await run.once(`planned ${n}`, ['board.mjs', 'planned', n, checked.model]);
  await run.once(`status ${n}`, ['board.mjs', 'status', n, checked.model === 'Human' ? 'Backlog' : 'Ready']);
  return { number };
}
