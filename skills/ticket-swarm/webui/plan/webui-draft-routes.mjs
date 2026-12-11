// The tracker writes of the Web UI (SPEC 5.5): `POST /plan/publish` and `POST /ticket/quick`. Each one needs
// `confirm: true`: the page sets it after the owner saw the list.
import { homedir } from 'node:os';
import { checkQuick, publishDraft, quickTicket } from './webui-draft.mjs';
import { configOf } from '../../health/registry/shared.mjs';
import { shotPlaceholders } from '../../health/ui-check/ui-check.mjs';
import { commitMockups } from './webui-mockup-create.mjs';
import { mockupFile, screensFor } from './webui-mockups.mjs';
import { PlanError, publishable, savePublished } from './webui-plan.mjs';

function confirmed(body) {
  if (body?.confirm !== true) {
    throw new PlanError(400, 'Confirm the list first: send "confirm": true.');
  }
}

/** What Create does with the mockups of `session`: null with no screen. */
function mockupsOf(root, home, session) {
  const screens = screensFor(session).flatMap((s) => {
    const version = session.approved?.[s.id];
    const htmlFile = mockupFile({ home, id: session.id, screen: s.id, v: version });
    return htmlFile
      ? [
          {
            ...s,
            version,
            htmlFile,
            pngFile: mockupFile({ home, id: session.id, screen: s.id, v: version, kind: 'png' }),
            checks: session.checks?.[s.id] ?? [],
          },
        ]
      : [];
  });
  if (screens.length === 0) {
    return null;
  }
  return {
    screens,
    uiCheck: shotPlaceholders(configOf(root)?.swarm?.shot).ready,
    commit: (parent) => commitMockups({ root, parent, screens }),
  };
}

/** Publishes the draft of session `id`; the session keeps what was made. */
async function publishSession({ root, home, exec, saved }, { id, withoutMockups }) {
  const session = publishable({ home, id, withoutMockups });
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
    const result = await publishDraft({
      root,
      draft: session.draft,
      exec: saving,
      done,
      withoutMockups,
      mockups: withoutMockups ? null : mockupsOf(root, home, session),
    });
    done.complete = true;
    return result;
  } finally {
    // Not awaited: the reply does not wait for the health checks.
    void saved();
    keep();
  }
}

/**
 * The `[path, run]` posts of the tracker writes. `run` takes the request body and resolves to the reply.
 * `saved` runs once after the writes of a request, also when one failed.
 * @param {{ root: string, home?: string, exec: import('../server/webui-control.mjs').Exec, saved?: () => unknown }} options
 */
export function draftPosts({ root, home = homedir(), exec, saved = () => {} }) {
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
    return alone(`publish ${String(id)}`, async () =>
      publishSession({ root, home, exec, saved }, { id, withoutMockups: body.withoutMockups === true }),
    );
  }

  async function quick(body) {
    confirmed(body);
    const ticket = checkQuick(body);
    const key = JSON.stringify(ticket);
    return alone(`quick ${key}`, async () => {
      const done = stopped.get(key) ?? {};
      stopped.set(key, done);
      try {
        const result = await quickTicket({ root, exec, ticket, done });
        stopped.delete(key);
        return result;
      } finally {
        void saved();
      }
    });
  }

  return { '/plan/publish': publish, '/ticket/quick': quick };
}
