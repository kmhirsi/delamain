import { loadConfig } from '../../../update-gh-board/board.mjs';
import { swarmExec } from '../server/webui-control.mjs';
import { bodyField, modelField, titleField, unitField } from './webui-plan-fields.mjs';
import { contractLine, mockupText } from './webui-mockup-create.mjs';
import { PlanError } from './webui-plan.mjs';
import { setUnitLine } from '../../runner/interface-files.mjs';

export { estimate, warnings } from './webui-draft-hints.mjs';

const OUT_MAX = 600;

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

const fieldsOf = (raw, name) => ({
  title: titleField(raw?.title, name),
  body: bodyField(raw?.body, name),
});

function withUnit(fields, unit, name) {
  const found = unitField(unit, name);
  return found ? { ...fields, body: bodyField(setUnitLine(fields.body, found), name) } : fields;
}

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
    const { title, body } = withUnit(fieldsOf(raw, id), raw.unit, id);
    const screens = Array.isArray(raw.screens) ? raw.screens.map(String) : [];
    return { id, title, body, model: modelField(raw.model, id), blockedBy, screens };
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
    return [];
  }
}

function made({ parent, created }) {
  const list = [
    ...(parent ? [`#${parent} (parent)`] : []),
    ...created.map((c) => (c.draftId === null ? `#${c.number}` : `#${c.number} (${c.draftId})`)),
  ];
  return list.length > 0 ? `Created: ${list.join(', ')}.` : 'Nothing was created.';
}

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

function progress(done) {
  done.parent ??= null;
  done.created ??= [];
  done.steps ??= [];
  return done;
}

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

const WITHOUT = 'Mockups: the owner chose Create without mockups.';

async function commitStep(run, done, parent, parentBody, { screens, uiCheck, commit, body }) {
  if (!done.steps.includes(`mockups ${parent}`)) {
    await commit(parent);
    done.steps.push(`mockups ${parent}`);
  }
  await run.once(`contract ${parent}`, [
    'gh',
    'issue',
    'edit',
    parent,
    '--body',
    `${parentBody}\n\n${contractLine(parent)}`,
  ]);
  return (ticket) => {
    const signed = { ...ticket, body: `${ticket.body}\n\n${contractLine(parent)}` };
    return mockupText(body ? { ...signed, body: body(signed) } : signed, screens, { parent, uiCheck });
  };
}

export async function publishDraft({
  root,
  draft,
  exec = swarmExec(root),
  done = {},
  mockups = null,
  withoutMockups = false,
}) {
  const checked = checkDraft(draft);
  if (withoutMockups) {
    checked.body = bodyField(
      `${checked.body}

${WITHOUT}`,
      'the parent',
    );
  }
  const state = progress(done);
  const run = stepper({ root, exec, done: state });
  if (!state.parent) {
    await run.create(checked, (number) => {
      state.parent = number;
    });
  }
  const parent = String(state.parent);
  await run.once(`planned ${parent}`, ['board.mjs', 'planned', parent, 'Parent']);
  const shown = mockups ? await commitStep(run, state, parent, checked.body, mockups) : null;
  for await (const ticket of checked.tickets) {
    await publishTicket(run, state, shown ? { ...ticket, body: shown(ticket) } : ticket);
  }
  await run.once(`sync ${parent}`, ['board.mjs', 'sync', parent]);
  return { parent: state.parent, created: structuredClone(state.created) };
}

export function checkQuick(raw) {
  const fields = fieldsOf({ title: raw?.title, body: raw?.body ?? raw?.text }, 'the ticket');
  return { ...withUnit(fields, raw?.unit, 'the ticket'), model: modelField(raw?.model, 'the ticket') };
}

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
