import { bodyField, modelField, PlanError, titleField, unitField } from './webui-plan-fields.mjs';

const entryOf = (session, id) => (Object.hasOwn(session.edits ?? {}, id) ? session.edits[id] : {});
const isDropped = (session, id) => entryOf(session, id).dropped === true;

const edited = (session, raw) => ({ ...raw, ...entryOf(session, raw.id).edit });

function statements(session) {
  const spec = String(session.draft.body ?? '')
    .split(/\r?\n/u)
    .filter((line) => !/^\s*#/u.test(line))
    .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/u, '').trim())
    .filter((line) => line.length >= 12);
  const answers = (session.decisions ?? [])
    .filter((d) => d.status === 'settled' && !d.lookup)
    .map((d) => String(d.answer ?? '').trim())
    .filter((answer) => answer.length >= 4);
  return [...new Set([...spec, ...answers])];
}

const textOfTicket = (t) => `${t.title}\n${t.body}`.toLowerCase();

function against(session, raw, ticket) {
  const before = textOfTicket(raw);
  const now = textOfTicket(ticket);
  return statements(session).filter((s) => before.includes(s.toLowerCase()) && !now.includes(s.toLowerCase()));
}

function marked(session, raw, mark) {
  const entry = entryOf(session, raw.id);
  const ticket = edited(session, raw);
  const rewriting = session.state === 'thinking' && (session.rewriting ?? []).includes(raw.id);
  const by = entry.by === 'planner' ? 'rewritten' : 'edited';
  const marks = [...(entry.edit ? [by] : []), ...(rewriting ? ['rewriting'] : []), ...(mark ? [mark] : [])];
  const blockedBy = (ticket.blockedBy ?? []).filter((id) => !isDropped(session, id));
  return { ...ticket, blockedBy, marks, againstSpec: entry.edit ? against(session, raw, ticket) : [] };
}

export function mergedDraft(session) {
  const { draft } = session;
  if (!draft) {
    return null;
  }
  const all = draft.tickets ?? [];
  return {
    ...draft,
    tickets: all.filter((t) => !isDropped(session, t.id)).map((t) => marked(session, t)),
    dropped: all.filter((t) => isDropped(session, t.id)).map((t) => marked(session, t, 'dropped')),
  };
}

export function loopOf(tickets, start) {
  const blockers = new Map(tickets.map((t) => [t.id, t.blockedBy ?? []]));
  const seen = new Set();
  const walk = (id, path) => {
    for (const next of blockers.get(id) ?? []) {
      if (next === start) {
        return [...path, start];
      }
      if (!seen.has(next)) {
        seen.add(next);
        const found = walk(next, [...path, next]);
        if (found) {
          return found;
        }
      }
    }
    return null;
  };
  return walk(start, [start]);
}

function blockersField(session, raw, value) {
  if (!Array.isArray(value) || value.some((id) => !session.draft.tickets.some((t) => t.id === id))) {
    throw new PlanError(400, `The blockers of ${raw.id} must be a list of tickets of the draft.`);
  }
  const hidden = (edited(session, raw).blockedBy ?? []).filter((id) => isDropped(session, id));
  return [...new Set([...value, ...hidden])];
}

const FIELDS = {
  title: (_session, raw, value) => titleField(value, raw.id),
  body: (_session, raw, value) => bodyField(value, raw.id),
  model: (_session, raw, value) => modelField(value, raw.id),
  blockedBy: blockersField,
  unit: (_session, raw, value) => unitField(value, raw.id),
};

function unchanged(raw, name, value) {
  if (name === 'blockedBy') {
    const old = new Set(raw.blockedBy);
    return old.size === value.length && value.every((id) => old.has(id));
  }
  return value === String(raw[name] ?? '').trim();
}

function noLoop(session, id) {
  const tickets = session.draft.tickets
    .filter((t) => t.id === id || !isDropped(session, t.id))
    .map((t) => edited(session, t));
  const loop = loopOf(tickets, id);
  if (loop) {
    const names = loop.map((at) => `${at} "${tickets.find((t) => t.id === at)?.title ?? at}"`);
    throw new PlanError(400, `These blockers make a loop: ${names.join(' is blocked by ')}.`);
  }
}

function withEdit(session, raw, edit) {
  const names = edit && typeof edit === 'object' && !Array.isArray(edit) ? Object.keys(edit) : [];
  if (names.length === 0 || names.some((name) => !Object.hasOwn(FIELDS, name))) {
    throw new PlanError(400, `An edit changes ${Object.keys(FIELDS).join(', ')}.`);
  }
  const entry = entryOf(session, raw.id);
  const next = { ...entry.edit };
  for (const name of names) {
    const value = FIELDS[name](session, raw, edit[name]);
    if (unchanged(raw, name, value)) {
      delete next[name];
    } else {
      next[name] = value;
    }
  }
  return { ...entry, edit: Object.keys(next).length > 0 ? next : undefined };
}

function suggested(session, raw) {
  const next = raw.suggestion.ticket;
  const now = edited(session, raw);
  const edit = Object.fromEntries(
    ['title', 'body', 'model', 'unit']
      .filter((name) => String(next[name] ?? '').trim() && String(next[name]).trim() !== String(now[name] ?? '').trim())
      .map((name) => [name, next[name]]),
  );
  const known = new Set(session.draft.tickets.map((t) => t.id));
  const wanted = (next.blockedBy ?? []).filter((id) => id !== raw.id && known.has(id) && !isDropped(session, id));
  const old = (now.blockedBy ?? []).filter((id) => !isDropped(session, id));
  if (wanted.length !== old.length || wanted.some((id) => !old.includes(id))) {
    edit.blockedBy = wanted;
  }
  return edit;
}

function withAdded(session, raw) {
  const known = new Set(session.draft.tickets.map((t) => t.id));
  const added = (raw.suggestion.added ?? []).filter((t) => !known.has(t.id));
  const ids = new Set([...known, ...added.map((t) => t.id)]);
  const fresh = added.map((t) =>
    Object.assign({}, t, { blockedBy: t.blockedBy.filter((id) => id !== t.id && ids.has(id)) }),
  );
  const tickets = session.draft.tickets.flatMap((t) => (t.id === raw.id ? [t, ...fresh] : [t]));
  return { next: { ...session, draft: { ...session.draft, tickets } }, fresh };
}

function waitingEdits(session, raw) {
  const ids = new Set(session.draft.tickets.map((t) => t.id));
  return Object.entries(raw.suggestion.waiting ?? {})
    .filter(([id]) => ids.has(id) && !isDropped(session, id))
    .map(([id, blockedBy]) => {
      const value = blockedBy.filter((by) => by !== id && ids.has(by) && !isDropped(session, by));
      const ticket = session.draft.tickets.find((t) => t.id === id);
      return [id, byPlanner(session, withEdit(session, ticket, { blockedBy: value }), id)];
    });
}

function byPlanner(session, entry, id) {
  return entryOf(session, id).edit && entryOf(session, id).by !== 'planner' ? entry : { ...entry, by: 'planner' };
}

function kept(session, raw) {
  const { next, fresh } = withAdded(session, raw);
  const edit = suggested(next, raw);
  const waiting = waitingEdits(next, raw);
  const own = Object.keys(edit).length > 0 ? [[raw.id, byPlanner(session, withEdit(next, raw, edit), raw.id)]] : [];
  const edits = { ...session.edits, ...Object.fromEntries([...waiting, ...own]) };
  const moved = [...(edit.blockedBy ? [raw.id] : []), ...fresh.map((t) => t.id), ...waiting.map(([id]) => id)];
  for (const id of moved) {
    noLoop({ ...next, edits }, id);
  }
  return { edits, tickets: next.draft.tickets };
}

function settle(session, raw, keep) {
  if (!raw.suggestion) {
    throw new PlanError(400, `Ticket ${raw.id} has no suggestion.`);
  }
  const { edits, tickets } = keep ? kept(session, raw) : { edits: session.edits, tickets: session.draft.tickets };
  const settled = tickets.map((t) => {
    if (t.id !== raw.id) {
      return t;
    }
    const { suggestion: _done, ...rest } = t;
    return rest;
  });
  return { edits, draft: { ...session.draft, tickets: settled }, changed: [] };
}

export function changeDraft(session, { ticket, edit, drop, undo, keep, discard }) {
  const raw = session.draft.tickets.find((t) => t.id === ticket);
  if (!raw) {
    throw new PlanError(400, `No ticket ${String(ticket)} in the draft.`);
  }
  const asked = [edit !== undefined, drop === true, undo === true, keep === true, discard === true];
  if (asked.filter(Boolean).length !== 1) {
    throw new PlanError(400, 'Send one of "edit", "drop", "undo", "keep" or "discard".');
  }
  if (keep === true || discard === true) {
    return settle(session, raw, keep === true);
  }
  const entry =
    edit === undefined
      ? { ...entryOf(session, raw.id), dropped: drop === true }
      : { ...withEdit(session, raw, edit), by: undefined };
  const edits = { ...session.edits, [raw.id]: entry };
  const next = { ...session, edits };
  if (undo === true || (edit !== undefined && Object.hasOwn(edit, 'blockedBy'))) {
    noLoop(next, raw.id);
  }
  if (edit !== undefined) {
    return { edits, changed: [] };
  }
  const was = isDropped(session, raw.id);
  const changed =
    was === (drop === true)
      ? []
      : session.draft.tickets
          .filter((t) => t.id !== raw.id && !isDropped(next, t.id))
          .filter((t) => (edited(next, t).blockedBy ?? []).includes(raw.id))
          .map((t) => t.id);
  return { edits, changed };
}
