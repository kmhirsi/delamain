import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { defaultBranch } from '../../runner/interface-processes.mjs';
import { checkQuick, publishDraft, quickTicket } from './webui-draft.mjs';
import { configOf, shotPlaceholders } from '../../health/index.mjs';
import { commitMockups } from './webui-mockup-create.mjs';
import { checkingOf } from './webui-checks.mjs';
import { unlikeOf } from './webui-look.mjs';
import {
  CONTRACT,
  contractFile,
  impactText,
  lensesOf,
  openChoices,
  storyFile,
  unsigned,
  withTicketFiles,
} from './webui-impact.mjs';
import { withMapTickets } from './webui-map-tickets.mjs';
import { mockupColours } from './webui-mockup-colours.mjs';
import { mockupFile, screensFor } from './webui-mockups.mjs';
import { PlanError, publishable, savePublished } from './webui-plan.mjs';
import { privateIn, privateWords } from './webui-private-names.mjs';
import { staysSame } from './plan-stations.mjs';
import { signedMap } from './webui-revisions.mjs';

const publishing = new Set();

export const publishingNow = (id) => publishing.has(id);

function confirmed(body) {
  if (body?.confirm !== true) {
    throw new PlanError(400, 'Confirm the list first: send "confirm": true.');
  }
}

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
            unlike: unlikeOf(session, s.id, version),
          },
        ]
      : [];
  });
  const { draft } = session;
  const filed = withTicketFiles(session.impact, draft.tickets);
  const impact = staysSame(session) ? { ...filed, shows: 'same' } : filed;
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

function published({ home, session, withoutMockups }) {
  const { draft, impact } = session;
  const screens = withoutMockups ? [] : screensFor(session);
  return [
    ...screens.map(({ id, title }) => {
      const file = mockupFile({ home, id: session.id, screen: id, v: session.approved?.[id], kind: 'html' });
      return { title: title ?? id, text: file ? readFileSync(file, 'utf8') : '' };
    }),
    { title: 'the contract', text: JSON.stringify([impact, draft.title, draft.body]) },
    ...draft.tickets.map(({ title, body }) => ({ title, text: `${title}\n${body}` })),
  ];
}

async function publishSession({ root, home, exec, saved, changed }, { id, withoutMockups }) {
  const found = publishable({ home, id, withoutMockups });
  const session = { ...found, draft: withMapTickets(found.draft, found, mockupColours({ home, session: found })) };
  const open = unsigned(session, { withoutMockups });
  if (open[0] === 'impact') {
    throw new PlanError(
      409,
      `The session has no contract: approve ${staysSame(session) ? 'Architecture' : 'UX and Architecture'} first.`,
    );
  }
  if (open.length > 0) {
    throw new PlanError(409, `A lens is not signed off: ${open.join(', ')}.`);
  }
  const choices = openChoices(session);
  if (choices.length > 0) {
    throw new PlanError(409, `Choose first: ${choices.map((d) => d.question).join('; ')}`);
  }
  const unwritten = withoutMockups
    ? []
    : screensFor(session)
        .map((s) => Object.assign({ title: s.title }, checkingOf(session, s.id)))
        .filter((s) => s.checking || s.checksMissing);
  if (unwritten.length > 0) {
    const names = unwritten.map((s) => s.title).join(', ');
    throw new PlanError(409, `The checks are not written yet: ${names}. Wait for them, or write them again.`);
  }
  const hidden = privateIn(root, published({ home, session, withoutMockups }));
  if (hidden.length > 0) {
    throw new PlanError(409, privateWords(hidden));
  }
  const done = session.published ?? { parent: null, created: [], steps: [] };
  if (!done.parent && !defaultBranch(root)) {
    throw new PlanError(409, 'The repo has no default branch: Create commits the contract to parent/<n> from it.');
  }
  if (done.complete) {
    return { parent: done.parent, created: done.created };
  }
  const keep = () => {
    if (done.parent) {
      savePublished({ home, id, published: done });
    }
  };
  let shown = -1;
  const saving = async (argv, onOut) => {
    keep();
    const made = done.parent ? done.created.length : -1;
    if (made !== shown) {
      shown = made;
      changed();
    }
    const result = await exec(argv, onOut);
    return result;
  };
  publishing.add(id);
  changed();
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
    publishing.delete(id);
    void saved();
    keep();
  }
}

export function draftPosts({ root, home = homedir(), exec, saved = () => {}, changed = () => {} }) {
  const running = new Set();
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
      publishSession({ root, home, exec, saved, changed }, { id, withoutMockups: body.withoutMockups === true }),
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
