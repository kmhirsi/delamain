// The map-update tickets of a plan (SPEC 5.12): the maps of the app that the feature makes stale, each kept up to date
// by one ticket that Create adds after the feature tickets. The Design map when the Story lens changes places or
// ways, the UI view when the UI lens adds or extends components or assets or the approved mockups add colours
// (`webui-mockup-colours.mjs`), the Codebase map (docs/MAP.md) when files
// are added or removed. The owner can drop each one before Create.

import { homedir } from 'node:os';
import { patchSession, PlanError } from './webui-plan.mjs';

const list = (value) => (Array.isArray(value) ? value : []);

/** At most this many colours are listed one by one in the ticket; the rest are counted. */
const COLOUR_LINES = 16;

/** The acceptance line of one colour the mockups add. */
function colourLine(c) {
  const where = `(${c.screens.join(', ')})`;
  if (c.kind === 'new') {
    return `- [ ] The stylesheet has the token ${c.name}: ${c.value} in dark, with a light value ${where}`;
  }
  if (c.kind === 'redrawn') {
    return `- [ ] The token ${c.name} is ${c.value} in dark as the mockups draw it, or they use ${c.app} ${where}`;
  }
  return `- [ ] ${c.name} is a token of the stylesheet, or an existing token replaces it ${where}`;
}

/** The acceptance lines of the colours the mockups add, after the first `COLOUR_LINES` a count. */
function colourLines(colours) {
  if (colours.length === 0) {
    return [
      '- [ ] Each colour the approved mockups add is a token of the stylesheet, with its contrast on both canvases',
    ];
  }
  const more = colours.length - COLOUR_LINES;
  return [
    ...colours.slice(0, COLOUR_LINES).map((c) => colourLine(c)),
    ...(more > 0 ? [`- [ ] The ${more} other colours the approved mockups add are tokens too`] : []),
    '- [ ] The UI view shows the contrast of each new token on both canvases',
  ];
}

/** The kinds of map ticket, in the order Create adds them: `[id, test, ticket]`. */
const KINDS = [
  [
    'map-design',
    (impact) => list(impact.places).length + list(impact.ways).length > 0,
    (impact) => ({
      title: 'Recapture the Design map',
      model: 'Tier 2',
      lines: [
        'The feature changes the places of the app and the ways between them. Capture the journeys again so the',
        'Design map shows the app as it is now (`npm run journeys`), and update the stories they follow.',
        '',
        '## Acceptance',
        '',
        ...list(impact.places).map((p) => `- [ ] The Design map shows place ${p.name ?? p.id} (${p.change})`),
        ...list(impact.ways).map((w) => `- [ ] The Design map shows the way ${w.from} to ${w.to} (${w.change})`),
        '- [ ] `npm run journeys:check` passes',
      ],
    }),
  ],
  [
    'map-ui',
    (impact, colours) =>
      list(impact.components).some((c) => c.change !== 'reused') ||
      list(impact.assets).length > 0 ||
      colours.length > 0,
    (impact, colours) => ({
      title: 'Update the UI view',
      model: 'Tier 2',
      lines: [
        'The feature adds to the rules of the interface. Draw each new or extended component in the UI view as its',
        'approved mockup shows it, list the assets, and give each colour the mockups add a token with its light value.',
        '',
        '## Acceptance',
        '',
        ...list(impact.components)
          .filter((c) => c.change !== 'reused')
          .map(
            (c) =>
              `- [ ] The UI view ${c.change === 'new' ? 'draws' : 'draws the new states of'} the ${c.name} component`,
          ),
        ...list(impact.assets).map(
          (a) => `- [ ] The Assets of the UI view ${a.change === 'remove' ? 'no longer list' : 'list'} ${a.path}`,
        ),
        ...colourLines(colours),
      ],
    }),
  ],
  [
    'map-code',
    (impact) => list(impact.files).some((f) => f.change === 'new' || f.change === 'remove'),
    (impact) => ({
      title: 'Refresh the Codebase map (docs/MAP.md)',
      model: 'Tier 1',
      lines: [
        'The feature adds or removes files. Name each one in docs/MAP.md, in the entry of its area, so the Codebase map',
        'and the agents that read it find it.',
        '',
        '## Acceptance',
        '',
        ...list(impact.files)
          .filter((f) => f.change === 'new' || f.change === 'remove')
          .map((f) => `- [ ] docs/MAP.md ${f.change === 'new' ? 'names' : 'no longer names'} ${f.path}`),
      ],
    }),
  ],
];

/** The ids of the map tickets. */
export const MAP_TICKETS = KINDS.map(([id]) => id);

/**
 * The map tickets of `impact` for the feature tickets `tickets`: one per map the feature makes stale, each blocked by
 * every feature ticket, with `map: true` and `dropped` from `dropped` (the ids the owner dropped). `colours` are the
 * colours the approved mockups add (`mockupColours`). None with no impact or no feature ticket.
 * @returns {{ id: string, title: string, body: string, model: string, blockedBy: string[], screens: string[],
 *   map: true, dropped: boolean }[]}
 */
export function mapTickets(impact, tickets, dropped = [], colours = []) {
  const blockedBy = list(tickets)
    .filter((t) => !MAP_TICKETS.includes(t.id))
    .map((t) => t.id);
  if (!impact || blockedBy.length === 0) {
    return [];
  }
  const seen = list(colours);
  return KINDS.filter(([, needed]) => needed(impact, seen)).map(([id, , make]) => {
    const { title, model, lines } = make(impact, seen);
    return {
      id,
      title,
      body: lines.join('\n'),
      model,
      blockedBy,
      screens: [],
      map: true,
      dropped: list(dropped).includes(id),
    };
  });
}

/** `draft` with the kept map tickets of `session` after its own tickets, as Create makes them. */
export function withMapTickets(draft, session, colours = []) {
  if (!draft) {
    return draft;
  }
  const kept = mapTickets(session.impact, draft.tickets, session.mapDropped, colours).filter((t) => !t.dropped);
  return {
    ...draft,
    tickets: [
      ...draft.tickets,
      ...kept.map(({ dropped: _dropped, ...t }) => t).filter((t) => !draft.tickets.some((d) => d.id === t.id)),
    ],
  };
}

/** Drop map ticket `ticket` of session `id` (`drop` true), or keep it again. */
export function dropMapTicket({ home = homedir(), id, ticket, drop = true }) {
  if (!MAP_TICKETS.includes(ticket)) {
    throw new PlanError(400, `Name a map ticket: ${MAP_TICKETS.join(', ')}.`);
  }
  return patchSession({
    home,
    id,
    patch: (session) => {
      if (session.published?.parent) {
        throw new PlanError(409, 'The tickets are on the board already.');
      }
      const rest = list(session.mapDropped).filter((one) => one !== ticket);
      return { mapDropped: drop ? [...rest, ticket] : rest };
    },
  });
}
