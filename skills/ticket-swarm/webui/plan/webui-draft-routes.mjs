// The tracker writes of the Web UI (SPEC 5.5): `POST /plan/publish` and `POST /ticket/quick`. Each one needs
// `confirm: true`: the page sets it after the owner saw the list.
import { homedir } from 'node:os';
import { defaultBranch } from '../../runner/interface-processes.mjs';
import { checkQuick, publishDraft, quickTicket } from './webui-draft.mjs';
import { configOf, shotPlaceholders } from '../../health/index.mjs';
import { commitMockups } from './webui-mockup-create.mjs';
import { CONTRACT, contractFile, impactText, lensesOf, openChoices, storyFile, unsigned } from './webui-impact.mjs';
import { withMapTickets } from './webui-map-tickets.mjs';
import { mockupColours } from './webui-mockup-colours.mjs';
import { mockupFile, screensFor } from './webui-mockups.mjs';
import { PlanError, publishable, savePublished } from './webui-plan.mjs';
import { signedMap } from './webui-revisions.mjs';

function confirmed(body) {
  if (body?.confirm !== true) {
    throw new PlanError(400, 'Confirm the list first: send "confirm": true.');
  }
}

/**
 * What Create commits for `session` (SPEC 5.12): the contract, always, with the story and the impact; the approved
 * mockups and their checks too when it has screens and the owner did not leave them out.
 */
function contractOf(root, home, session, withoutMockups) {
  const screens = (withoutMockups ? [] : screensFor(session)).flatMap((s) => {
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
  const { impact, draft } = session;
  const choices = session.choices ?? {};
  const contract = (parent) =>
    contractFile({
      parent,
      draft,
      impact,
      choices,
      signoff: signedMap(session),
      screens,
      withoutMockups,
      lenses: lensesOf(session, { withoutMockups }),
    });
  return {
    screens,
    uiCheck: shotPlaceholders(configOf(root)?.swarm?.shot).ready,
    body: (ticket) => impactText(ticket, impact),
    commit: (parent) =>
      commitMockups({
        root,
        parent,
        screens,
        extra: [
          { name: CONTRACT, text: contract(parent) },
          { name: 'story.md', text: storyFile(impact, choices) },
          { name: 'impact.json', text: `${JSON.stringify({ ...impact, choices }, null, 2)}\n` },
        ],
      }),
  };
}

/** Publishes the draft of session `id`; the session keeps what was made. */
async function publishSession({ root, home, exec, saved }, { id, withoutMockups }) {
  const found = publishable({ home, id, withoutMockups });
  const session = { ...found, draft: withMapTickets(found.draft, found, mockupColours({ home, session: found })) };
  const open = unsigned(session, { withoutMockups });
  if (open[0] === 'impact') {
    throw new PlanError(409, 'The session has no contract: run the Review step first.');
  }
  if (open.length > 0) {
    throw new PlanError(409, `A lens is not signed off: ${open.join(', ')}.`);
  }
  const choices = openChoices(session);
  if (choices.length > 0) {
    throw new PlanError(409, `Choose first: ${choices.map((d) => d.question).join('; ')}`);
  }
  const done = session.published ?? { parent: null, created: [], steps: [] };
  if (!done.parent && !defaultBranch(root)) {
    throw new PlanError(409, 'The repo has no default branch: Create commits the contract to parent/<n> from it.');
  }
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
      mockups: contractOf(root, home, session, withoutMockups),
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
