// The direct edits of a Plan draft (SPEC 5.5). The session keeps, per draft ticket, the fields that the owner
// changed and a dropped flag: `edits[id] = { edit?, dropped? }`. Both functions are pure; `webui-plan.mjs` saves.
import { bodyField, modelField, PlanError, titleField, unitField } from './webui-plan-fields.mjs';

const entryOf = (session, id) => (Object.hasOwn(session.edits ?? {}, id) ? session.edits[id] : {});
const isDropped = (session, id) => entryOf(session, id).dropped === true;

/** Ticket `raw` with the edit of the owner on top. */
const edited = (session, raw) => ({ ...raw, ...entryOf(session, raw.id).edit });

/** The lines of the spec and the settled answers: what an edit can go against. */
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

/** What the spec or a decision says that the ticket said, and that the edit took out. */
function against(session, raw, ticket) {
  const before = textOfTicket(raw);
  const now = textOfTicket(ticket);
  return statements(session).filter((s) => before.includes(s.toLowerCase()) && !now.includes(s.toLowerCase()));
}

function marked(session, raw, mark) {
  const entry = entryOf(session, raw.id);
  const ticket = edited(session, raw);
  // A change turn that runs marks the tickets it rewrites.
  const rewriting = session.state === 'thinking' && (session.rewriting ?? []).includes(raw.id);
  const marks = [...(entry.edit ? ['edited'] : []), ...(rewriting ? ['rewriting'] : []), ...(mark ? [mark] : [])];
  const blockedBy = (ticket.blockedBy ?? []).filter((id) => !isDropped(session, id));
  return { ...ticket, blockedBy, marks, againstSpec: entry.edit ? against(session, raw, ticket) : [] };
}

/**
 * The draft of `session` with the edits on top and the drops removed, from the tickets and their blockers; each
 * ticket has `marks`. `dropped` holds the dropped tickets, for the undo. Null with no draft.
 */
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

/** The ids of a loop of blockers through `start`, from `start` back to it; null with no loop. */
function loopOf(tickets, start) {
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

/** The checked blockers of ticket `raw`; the edges to dropped tickets stay, so that an undo brings them back. */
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

/** True when `value` is what the draft of the session already has. */
function unchanged(raw, name, value) {
  if (name === 'blockedBy') {
    const old = new Set(raw.blockedBy);
    return old.size === value.length && value.every((id) => old.has(id));
  }
  return value === String(raw[name] ?? '').trim();
}

/**
 * Throws when the blockers of ticket `id` make a loop. The other dropped tickets do not count: their edges are
 * not in the draft, and their undo checks again.
 */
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

/** The entry of ticket `raw` with the fields of `edit` on top; a field that is as in the draft is no edit. */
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

/**
 * The fields of the suggestion of ticket `raw` that differ from what the owner sees, as an edit. An empty title,
 * text, model or unit of the suggestion changes nothing.
 */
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

/** Keep or discard of the pending suggestion of ticket `raw`; a keep saves it as an edit of the owner. */
function settle(session, raw, keep) {
  if (!raw.suggestion) {
    throw new PlanError(400, `Ticket ${raw.id} has no suggestion.`);
  }
  const edit = keep ? suggested(session, raw) : {};
  const edits =
    Object.keys(edit).length > 0 ? { ...session.edits, [raw.id]: withEdit(session, raw, edit) } : session.edits;
  const tickets = session.draft.tickets.map((t) => {
    if (t.id !== raw.id) {
      return t;
    }
    const { suggestion: _done, ...rest } = t;
    return rest;
  });
  const draft = { ...session.draft, tickets };
  if (edit.blockedBy) {
    noLoop({ ...session, draft, edits }, raw.id);
  }
  return { edits, draft, changed: [] };
}

/**
 * The edits of `session` after one change of draft ticket `ticket` (an edit, a drop or an undo of a drop), and the
 * ids of the other tickets whose blockers the drop or undo changed. Throws `PlanError` and changes nothing.
 * A keep or discard of a suggestion also gives the new `draft`.
 * @returns {{ edits: object, changed: string[], draft?: object }}
 */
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
    edit === undefined ? { ...entryOf(session, raw.id), dropped: drop === true } : withEdit(session, raw, edit);
  const edits = { ...session.edits, [raw.id]: entry };
  const next = { ...session, edits };
  // An undo brings edges back, and a later edit can make a loop with them.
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
