// The tracker writes of the Web UI (SPEC 5.5): `POST /plan/publish` and `POST /ticket/quick`. Each one needs
// `confirm: true`: the page sets it after the owner saw the list.
import { homedir } from 'node:os';
import { checkQuick, publishDraft, quickTicket } from './webui-draft.mjs';
import { PlanError, publishable, savePublished } from './webui-plan.mjs';

function confirmed(body) {
  if (body?.confirm !== true) {
    throw new PlanError(400, 'Confirm the list first: send "confirm": true.');
  }
}

/** Publishes the draft of session `id`; the session keeps what was made. */
async function publishSession({ root, home, exec }, id) {
  const session = publishable({ home, id });
  const done = session.published ?? { parent: null, created: [], steps: [] };
  if (done.complete) {
    return { parent: done.parent, created: done.created };
  }
  // Saved before each command: a server that stops part way keeps what was made.
  const keep = () => {
    if (done.parent) {
      savePublished({ home, id, published: done });
    }
  };
  const saving = async (argv, onOut) => {
    keep();
    const result = await exec(argv, onOut);
    return result;
  };
  try {
    const result = await publishDraft({ root, draft: session.draft, exec: saving, done });
    done.complete = true;
    return result;
  } finally {
    keep();
  }
}

/**
 * The `[path, run]` posts of the tracker writes. `run` takes the request body and resolves to the reply.
 * @param {{ root: string, home?: string, exec: import('./webui-control.mjs').Exec }} options
 */
export function draftPosts({ root, home = homedir(), exec }) {
  /** The writes that run now. */
  const running = new Set();
  /** What each quick ticket that stopped part way made. */
  const stopped = new Map();

  const alone = async (key, run) => {
    if (running.has(key)) {
      throw new PlanError(409, 'This request still runs.');
    }
    running.add(key);
    try {
      return await run();
    } finally {
      running.delete(key);
    }
  };

  async function publish(body) {
    confirmed(body);
    const { id } = body;
    return alone(`publish ${String(id)}`, async () => publishSession({ root, home, exec }, id));
  }

  async function quick(body) {
    confirmed(body);
    const ticket = checkQuick(body);
    const key = JSON.stringify(ticket);
    return alone(`quick ${key}`, async () => {
      const done = stopped.get(key) ?? {};
      stopped.set(key, done);
      const result = await quickTicket({ root, exec, ticket, done });
      stopped.delete(key);
      return result;
    });
  }

  return { '/plan/publish': publish, '/ticket/quick': quick };
}
