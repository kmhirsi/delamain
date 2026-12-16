// The demo repo of the journeys: one small feature with three tickets, at each moment of its life. A scene is the
// recorded data the Web UI reads (`webui-data.json`) and the saved plan sessions, so a journey shows the app on
// simple data that says the same at every capture.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { SKILLS } from '../health/coverage-record.mjs';

const AGENTS = path.join(import.meta.dirname, '..', '..', '..', 'agents');

/** A time `minutes` before the scene is made: the page counts from the real clock, so "4m" reads the same at any date. */
export const ago = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();

export const FEATURE = 12;
export const SESSION = 'dark-mode';
const PR = { n: 16, url: 'https://github.com/example/notes/pull/16' };

const TICKETS = [
  {
    n: 13,
    id: 'a',
    title: 'Theme colours as tokens',
    planned: 'Tier 1',
    blockedBy: [],
    why: 'Both other tickets read them.',
    file: 'src/theme.js',
  },
  {
    n: 14,
    id: 'b',
    title: 'Toggle in Settings',
    planned: 'Tier 2',
    blockedBy: [],
    why: 'The owner picks the theme here.',
    file: 'src/settings.js',
  },
  {
    n: 15,
    id: 'c',
    title: 'Remember the choice',
    planned: 'Tier 1',
    blockedBy: [13, 14],
    why: 'The theme stays after a reload.',
    file: 'src/store.js',
  },
];

export const HEALTH = {
  score: 100,
  blocking: 0,
  checks: [
    {
      id: 'claude-md',
      group: 'context',
      title: 'CLAUDE.md and its size budget',
      blocking: false,
      status: 'pass',
      detail: '2.1 KB of 10.0 KB',
    },
    {
      id: 'board',
      group: 'tracker',
      title: 'A project board with Status and Planned model',
      blocking: true,
      status: 'pass',
      detail: 'Board 1',
    },
    {
      id: 'planned-model',
      group: 'tracker',
      title: 'A planned model on each open ticket',
      blocking: true,
      status: 'pass',
      detail: '3 of 3',
    },
    {
      id: 'gates',
      group: 'standards',
      title: 'The check command of the repo',
      blocking: true,
      status: 'pass',
      detail: 'npm run check',
    },
  ],
};

/** The checks when the repo lost its check command: a blocking check fails, and it has a fix. */
const UNHEALTHY = {
  score: 70,
  blocking: 1,
  checks: HEALTH.checks.map((check) =>
    check.id === 'gates'
      ? Object.assign({}, check, {
          status: 'fail',
          detail: 'package.json has no "check" script',
          fix: { command: 'npm pkg set scripts.check="node --test"' },
        })
      : check,
  ),
};

const agent = (role, model, minutes, costUsd) => ({ role, model, effort: 'medium', ms: minutes * 60e3, costUsd });
const gate = (ok) => ({ cmd: 'npm run check', ok, ms: 21e3 });
const tier = (model) => ({ model: model.toLowerCase().replaceAll(' ', ''), effort: 'medium' });

/** How long a round takes, in minutes. */
const ROUND_MIN = 12;

/** One round that passed and ended `end` minutes ago: the coder and the tester, the gates, then the reviewer. */
const passed = (round, model, end = 20) => ({
  round,
  tier: tier(model),
  verdict: 'pass',
  stage: null,
  startedAt: ago(end + ROUND_MIN),
  endedAt: ago(end),
  agents: [
    agent('coder', model.toLowerCase(), 6, 0.14),
    agent('tester', model.toLowerCase(), 4, 0.07),
    agent('reviewer', model.toLowerCase(), 2, 0.05),
  ],
  gates: [gate(true)],
  findings: [],
});

/** The reviewer sent round 1 back with one finding. */
const sentBack = (model, end = 35) => ({
  ...passed(1, model, end),
  verdict: 'fail',
  stage: 'review',
  findings: [
    { role: 'coder', severity: 'major', text: 'The toggle does not follow the system theme on the first load' },
  ],
});

export const ready = (t, status = 'Ready') => ({ ...shape(t), state: 'OPEN', status, rounds: null, cost: null });
/** A ticket that landed `end` minutes ago in `rounds` rounds: each round before the last was sent back. */
export const done = (t, rounds = 1, end = 20) => ({
  ...shape(t),
  state: 'CLOSED',
  status: 'Done',
  rounds,
  cost: 0.26 * rounds,
  history: Array.from({ length: rounds }, (_, i) => {
    const ended = end + (rounds - 1 - i) * (ROUND_MIN + 3);
    return i + 1 < rounds ? sentBack(t.planned, ended) : passed(i + 1, t.planned, ended);
  }),
});
export const building = (t) => ({
  ...shape(t),
  state: 'OPEN',
  status: 'In progress',
  rounds: 1,
  cost: 0.12,
  step: 'code+test',
  stepAt: ago(4),
  agents: [
    { role: 'coder', model: t.planned.toLowerCase(), tool: { name: 'Edit', target: t.file } },
    {
      role: 'tester',
      model: t.planned.toLowerCase(),
      tool: { name: 'Write', target: t.file.replace('.js', '.test.js') },
    },
  ],
  history: [
    { ...passed(1, t.planned, 0), endedAt: null, verdict: 'running', stage: 'code+test', agents: [], gates: [] },
  ],
});
export const inReview = (t) => ({
  ...shape(t),
  state: 'OPEN',
  // The board says In progress until the ticket lands: the review is a step of the round.
  status: 'In progress',
  rounds: 2,
  cost: 0.41,
  step: 'review',
  stepAt: ago(1),
  agents: [{ role: 'reviewer', model: t.planned.toLowerCase(), tool: { name: 'Bash', target: 'npm run check' } }],
  history: [
    sentBack(t.planned),
    {
      ...passed(2, t.planned, 0),
      endedAt: null,
      verdict: 'running',
      stage: 'review',
      agents: [agent('coder', 'tier2', 5, 0.11), agent('tester', 'tier2', 3, 0.06)],
    },
  ],
});

/** A ticket that the runner stopped: the reviewer sent back each round, and its ladder allowed no more. */
export const stopped = (t) => ({
  ...shape(t),
  state: 'OPEN',
  status: 'In progress',
  rounds: 2,
  cost: 0.52,
  stop: { phase: 'exhausted', reason: 'ladder exhausted' },
  history: [
    sentBack(t.planned, 18),
    {
      ...sentBack(t.planned, 3),
      round: 2,
      findings: [{ role: 'coder', severity: 'major', text: 'The theme is lost after a reload in a private window' }],
    },
  ],
});

function shape({ n, title, planned, blockedBy }) {
  return { n, title, planned, blockedBy };
}

const parent = (status, more = {}) => ({
  n: FEATURE,
  title: 'Dark mode',
  state: 'OPEN',
  status,
  base: `parent/${FEATURE}`,
  behind: 0,
  pr: null,
  ...more,
});

const [tokens, toggle, remember] = TICKETS;

/** An earlier feature, merged two days ago: with it the views that count runs have something to show. */
const EARLIER = 5;
const DAY = 24 * 60;
const SEARCH = {
  parent: parent('Done', {
    n: EARLIER,
    title: 'Search the notes',
    base: `parent/${EARLIER}`,
    state: 'CLOSED',
    closedAt: ago(2 * DAY),
    pr: { n: 8, url: 'https://github.com/example/notes/pull/8', state: 'MERGED' },
  }),
  children: [
    done({ n: 6, title: 'Index the notes', planned: 'Tier 2', blockedBy: [] }, 2, 3 * DAY),
    done({ n: 7, title: 'Search box', planned: 'Tier 1', blockedBy: [6] }, 1, 2 * DAY + 60),
  ],
};

/** The earlier feature, merged an hour ago: the Inbox tells the owner, for information. */
const MERGED = { ...SEARCH, parent: { ...SEARCH.parent, closedAt: ago(60) } };

/** The tickets of the long lane of the `busy` scene: a chain of five that are done, and two that wait. */
const BUSY = [
  ['Read the settings', 'Tier 1', []],
  ['Name the themes', 'Tier 1', [20]],
  ['Load the tokens', 'Tier 2', [21]],
  ['Apply the tokens', 'Tier 2', [22]],
  ['Switch the page', 'Tier 2', [23]],
  ['Keep the choice', 'Tier 1', [24]],
  ['Show the choice', 'Tier 1', [24]],
].map(([title, planned, blockedBy], i) => {
  const t = { n: 20 + i, title, planned, blockedBy };
  return i < 5 ? done(t) : ready(t);
});

/** The feature on the board at each moment after the tickets exist. */
const BOARDS = {
  planned: { parent: parent('Ready'), children: [ready(tokens), ready(toggle), ready(remember, 'Backlog')] },
  running: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  review: { parent: parent('In progress'), children: [done(tokens), inReview(toggle), ready(remember, 'Backlog')] },
  asks: { parent: parent('In progress'), children: [done(tokens), inReview(toggle), ready(remember, 'Backlog')] },
  tour: { parent: parent('In progress'), children: [done(tokens), inReview(toggle), ready(remember, 'Backlog')] },
  unhealthy: { parent: parent('Ready'), children: [ready(tokens), ready(toggle), ready(remember, 'Backlog')] },
  question: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  paused: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  // `running` with the default branch ahead of the feature: the head offers a catch-up.
  behind: {
    parent: parent('In progress', { behind: 3 }),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  // A long lane: five tickets in a row are done, and the Map folds them into one node.
  busy: { parent: parent('In progress'), children: BUSY },
  stopped: { parent: parent('In progress'), children: [done(tokens, 1, 35), done(toggle, 2, 32), stopped(remember)] },
  pr: {
    parent: parent('In review', { pr: { ...PR, state: 'OPEN' } }),
    children: [done(tokens), done(toggle, 2), done(remember)],
  },
  shipped: {
    parent: parent('Done', { state: 'CLOSED', closedAt: ago(0), pr: { ...PR, state: 'MERGED' } }),
    children: [done(tokens), done(toggle, 2), done(remember)],
  },
};

const body = (what, seam, accept) =>
  [
    '## What to build',
    '',
    what,
    '',
    '## Test seam',
    '',
    seam,
    '',
    '## Acceptance criteria',
    '',
    ...accept.map((a) => `- [ ] ${a}`),
  ].join('\n');

const DRAFT = {
  title: 'Dark mode',
  body: 'The app has a light and a dark theme. The owner picks one in Settings, and the app remembers it.',
  tickets: [
    {
      id: 'a',
      title: tokens.title,
      why: tokens.why,
      model: tokens.planned,
      blockedBy: [],
      body: body(
        'Name each colour of the app as a token, with a light and a dark value.',
        '`tokens(theme)` in `src/theme.js`.',
        ['Each colour of the app comes from a token.', 'Both themes pass the contrast check.'],
      ),
    },
    {
      id: 'b',
      title: toggle.title,
      why: toggle.why,
      model: toggle.planned,
      blockedBy: [],
      body: body('A switch in Settings with Light, Dark and System.', '`setTheme(name)` in `src/settings.js`.', [
        'The switch changes the theme at once.',
        'System follows the theme of the device.',
      ]),
    },
    {
      id: 'c',
      title: remember.title,
      why: remember.why,
      model: remember.planned,
      blockedBy: ['a', 'b'],
      body: body(
        'Keep the theme the owner picked, and use it on the next load.',
        '`savedTheme()` in `src/settings.js`.',
        ['The theme is the same after a reload.'],
      ),
    },
  ],
};

/** The draft with a warning: the last ticket says what to build, but not how to test it. */
const [ticketA, ticketB, ticketC] = DRAFT.tickets;
const UNSEAMED = {
  ...ticketC,
  body: [
    '## What to build',
    '',
    'Keep the theme the owner picked, and use it on the next load.',
    '',
    '## Acceptance criteria',
    '',
    '- [ ] The theme is the same after a reload.',
  ].join('\n'),
};
const WARNED = { ...DRAFT, tickets: [ticketA, ticketB, UNSEAMED] };

/** The same draft after the owner asked for a fix: the agent suggests a rewrite of the ticket, with its test seam. */
const SUGGESTED = { ...UNSEAMED, suggestion: { by: 'fix', ticket: ticketC } };
const FIXED = { ...DRAFT, tickets: [ticketA, ticketB, SUGGESTED] };

/** The draft of each scene that shows one. */
const DRAFTS = { warned: WARNED, fixed: FIXED };

/** A ticket of no feature: a quick ticket the owner made for a small fix. */
const LOOSE = {
  parent: null,
  children: [ready({ n: 17, title: 'Fix the typo in the empty state', planned: 'Tier 1', blockedBy: [] })],
};

const question = (id, text, recommended, options, more = {}) => ({
  id,
  question: text,
  options: [recommended, ...options],
  recommended,
  after: [],
  round: 1,
  status: 'asking',
  answer: null,
  ...more,
});

const QUESTIONS = [
  question('default', 'Which theme does a new user get?', 'The theme of their device', ['Always light', 'Always dark']),
  question('where', 'Where does the owner switch the theme?', 'A switch in Settings', ['A button in the title bar']),
];

const OUTLINE = ['Themes and tokens', 'The switch', 'Remembering the choice'];

function session(root, state, draft = DRAFT) {
  const settled = state === 'done';
  return {
    id: SESSION,
    root,
    idea: 'Dark mode for the app',
    issue: null,
    createdAt: ago(40),
    updatedAt: ago(30),
    claudeSession: null,
    costUsd: settled ? 0.18 : 0.06,
    error: null,
    state,
    decisions: QUESTIONS.map((q) => (settled ? Object.assign({}, q, { status: 'settled', answer: q.recommended }) : q)),
    outline: OUTLINE.map((title, i) => ({ title, status: settled || i === 0 ? 'done' : 'waiting' })),
    ...(settled ? { draft } : {}),
  };
}

/** What an agent of #14 asks the owner: it shows in the Inbox. */
const ASK = {
  id: 'allow-install',
  request: {
    source: 'permission',
    key: `p${FEATURE}`,
    ticket: toggle.n,
    text: 'Allow Bash?\n{\n  "command": "npm install --save-dev color-contrast-checker"\n}',
    options: ['Allow', 'Deny'],
    timeoutMin: 30,
    default: 'Deny',
  },
};

/**
 * What the orchestrator of the feature asks the owner about #13 (`swarm.mjs ask`), with options: it shows in the
 * Inbox and pops up on the views.
 */
const QUESTION = {
  id: 'link-colour',
  request: {
    source: 'ask',
    key: `p${FEATURE}`,
    ticket: tokens.n,
    text: 'The design has no dark value for the colour of the links. Which one does #13 use?',
    options: ['A lighter blue', 'The blue of the light theme'],
    timeoutMin: 30,
    default: 'A lighter blue',
  },
};

const TOKENS = { coder: 61_000, tester: 38_000, reviewer: 22_000 };

/** The record of each agent run of the rounds of `board`, as the runner writes them to `usage.jsonl`. */
function usageOf(board) {
  return board.children.flatMap((child) =>
    (child.history ?? []).flatMap((round) =>
      round.agents.map((a) => ({
        t: round.endedAt ?? round.startedAt,
        key: `p${board.parent.n}`,
        ticket: child.n,
        role: a.role,
        model: a.model,
        effort: a.effort,
        costUsd: a.costUsd,
        costEstimate: false,
        usage: { input_tokens: TOKENS[a.role] ?? 30_000, output_tokens: 4000 },
        durationMs: a.ms,
        limitWaitMs: 0,
        compactions: 0,
        tools: a.role === 'tester' ? { Grep: 2 } : { 'mcp__cocoindex-code__search': 3, Grep: 1 },
        provider: 'claude',
      })),
    ),
  );
}

/** The CRC of a PNG chunk. */
function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

const rgb = (hex) => [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/**
 * A small picture of the Notes page as a PNG: its title bar, the search box and three notes in the colours of
 * `theme`, and the switch of the theme when `withSwitch`.
 */
function notesPage(theme, withSwitch) {
  const [width, height] = [320, 200];
  const shapes = [
    [0, 0, width, height, theme.page],
    [0, 0, width, 28, theme.bar],
    [12, 9, 60, 10, theme.text],
    [12, 40, 200, 18, theme.box],
    ...[0, 1, 2].flatMap((i) => [
      [12, 72 + i * 40, 296, 32, theme.box],
      [22, 80 + i * 40, 120 + i * 30, 6, theme.text],
      [22, 92 + i * 40, 80, 5, theme.muted],
    ]),
    ...(withSwitch
      ? [
          [262, 6, 46, 16, theme.accent],
          [288, 8, 18, 12, theme.page],
        ]
      : []),
  ];
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const [, , , , colour] = shapes.findLast(([sx, sy, w, h]) => x >= sx && x < sx + w && y >= sy && y < sy + h);
      row.set(rgb(colour), 1 + x * 3);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PAGE_LIGHT = { page: 'ffffff', bar: 'f6f8fa', box: 'eaeef2', text: '1f2328', muted: '8c959f', accent: '0969da' };
const PAGE_DARK = { page: '0d1117', bar: '161b22', box: '21262d', text: 'e6edf3', muted: '6e7681', accent: '2f81f7' };

/**
 * The proof of the pull request of the feature, as the demonstrator records it: one story, before and after, with a
 * picture of each side.
 */
const PROOF = (() => {
  const dir = path.join('proofs', `p${FEATURE}`, 'pr-1');
  const proof = {
    version: 1,
    parent: FEATURE,
    milestone: 'pr',
    attempt: 1,
    head: '4f1c2e8a9b7d3c6e5f0a1b2c3d4e5f6a7b8c9d0e',
    base: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
    startedAt: ago(12),
    endedAt: ago(8),
    verdict: 'PASS',
    reason: null,
    scenarios: [
      {
        id: 'dark-theme',
        story: 'Switch to the dark theme',
        title: 'The owner picks the dark theme in Settings',
        before: {
          status: 'not-present',
          files: ['before.png'],
          text: 'Settings: no theme switch\nPage: light',
        },
        after: {
          status: 'shown',
          files: ['after.png'],
          text: 'Settings: theme switch (Light, Dark, System)\nPage: dark',
        },
        note: 'The page stays dark after a reload.',
      },
    ],
    gaps: [],
    cost: 0.21,
  };
  return {
    [path.join(dir, 'proof.json')]: `${JSON.stringify(proof, null, 2)}\n`,
    [path.join(dir, 'before.png')]: notesPage(PAGE_LIGHT, false),
    [path.join(dir, 'after.png')]: notesPage(PAGE_DARK, true),
  };
})();

/** The time `minutes` ago as a line of the log has it: `HH:MM`. */
const clock = (minutes) => new Date(Date.now() - minutes * 60e3).toTimeString().slice(0, 5);

/** The input of a tool call that the app names by `target`. */
const inputOf = ({ name, target }) => (name === 'Bash' ? { command: target } : { file_path: target });

/** The state file of the run of `board`: each ticket that started, with its rounds. */
function runOf(board) {
  const started = board.children.filter((child) => child.history);
  const tickets = started.map((child) => [
    child.n,
    {
      phase: child.stop?.phase ?? (child.state === 'CLOSED' ? 'done' : 'running'),
      ...(child.stop ? { reason: child.stop.reason } : {}),
      failures: child.history.filter((round) => round.verdict === 'fail').length,
      rounds: child.rounds,
      rows: [],
      findings: [],
      history: child.history,
      // A ticket at work: its step, and the model of its round.
      ...(child.agents ? { step: child.step, stepAt: child.stepAt, tier: child.history.at(-1).tier } : {}),
    },
  ]);
  return { key: `p${board.parent.n}`, base: board.parent.base, tickets: Object.fromEntries(tickets) };
}

/**
 * The files of `.claude/swarm/` in a scene with `boards`: the state, the log and the spend of each run, the
 * heartbeat of a run that is at work, and what an agent asks.
 */
export function swarmOf(name, boards) {
  const files = {};
  const runs = boards.filter((board) => board.children.some((child) => child.history));
  for (const board of runs) {
    const { key } = runOf(board);
    const at = clock(50);
    files[`${key}.json`] = JSON.stringify(runOf(board));
    const start = `${at} START parent #${board.parent.n} base ${board.parent.base} slots 2\n`;
    const working = board.children.filter((child) => child.agents);
    // A stopped ticket: the line of its stop is what the Inbox answers.
    const stops = board.children
      .filter((child) => child.stop)
      .map((child) => `${clock(2)} #${child.n} STOP ${child.stop.phase}: ${child.stop.reason}\n`)
      .join('');
    const finished = stops ? clock(1) : at;
    const end = working.length > 0 ? '' : `${finished} FINISHED: ${Object.keys(runOf(board).tickets).join(', ')}\n`;
    files[`${key}.log`] = `${start}${stops}${end}`;
    if (working.length > 0) {
      // The process that makes the scene stands in for the runner: the run counts as live while it runs.
      files[`${key}.alive`] = JSON.stringify({ pid: process.pid, t: ago(0), webui: true });
    }
    for (const child of working) {
      for (const worker of child.agents) {
        // The stream of an agent that is in a tool call: the app shows the agent with that call.
        const call = { type: 'tool_use', id: 'call-1', name: worker.tool.name, input: inputOf(worker.tool) };
        const line = { type: 'assistant', message: { role: 'assistant', content: [call] } };
        files[path.join(key, `${child.n}-${worker.role}.jsonl`)] = `${JSON.stringify(line)}\n`;
      }
    }
  }
  if (runs.length > 0) {
    files['usage.jsonl'] = runs.flatMap((board) => usageOf(board).map((line) => `${JSON.stringify(line)}\n`)).join('');
  }
  if (['asks', 'tour'].includes(name)) {
    files[path.join('ask', `${ASK.id}.json`)] = JSON.stringify({ ...ASK.request, since: ago(2) });
  }
  if (name === 'question') {
    files[path.join('ask', `${QUESTION.id}.json`)] = JSON.stringify({ ...QUESTION.request, since: ago(3) });
  }
  if (name === 'paused') {
    // The owner paused the run: the agents at work finish their step, and no new one starts.
    const pause = { mode: 'soft', until: null, reason: 'paused by the owner', by: 'user', t: ago(5) };
    files[`p${FEATURE}.pause.json`] = JSON.stringify(pause);
  }
  if (name === 'pr') {
    Object.assign(files, PROOF);
  }
  return files;
}

/**
 * The moments of the demo repo, in order. After `shipped` come the scenes off that line: `tour` is `asks` in a
 * repo that shipped a feature before, and `unhealthy` is `planned` with a blocking health check that fails.
 * `question` is `running` while the orchestrator asks the owner, an hour after an earlier feature merged; `paused` is
 * `running` after the owner paused it; in `stopped` the last ticket stopped and the run ended; `behind` is `running` with the default branch ahead of the feature, and `busy` a feature of seven tickets, five of them done. The scenes between
 * `draft` and `planned` are `draft` with more: `loose` has a quick ticket of no feature on the board, `warned` a draft
 * ticket with no test seam, and `fixed` the rewrite that the agent suggests for it.
 */
export const SCENES = [
  'empty',
  'asking',
  'draft',
  'loose',
  'warned',
  'fixed',
  'planned',
  'running',
  'review',
  'asks',
  'pr',
  'shipped',
  'tour',
  'unhealthy',
  'question',
  'paused',
  'stopped',
  'behind',
  'busy',
];

/** What the app reads in scene `name`: the recorded data, the plan sessions by id, and the files of the runs. */
export function scene(name, root = '/demo') {
  if (!SCENES.includes(name)) {
    throw new Error(`No scene "${name}". The scenes: ${SCENES.join(', ')}.`);
  }
  const earlier = { tour: SEARCH, question: MERGED }[name] ?? null;
  const boards = [BOARDS[name], earlier].filter(Boolean);
  const plan = { empty: null, asking: 'asking' }[name];
  return {
    data: {
      now: ago(0),
      worktrees: [],
      stale: [],
      peers: [],
      boards: Object.fromEntries(boards.map((board) => [board.parent.n, board])),
      // The tickets of no feature are a board of their own, with no parent.
      features: name === 'loose' ? [...boards, LOOSE] : boards,
      health: name === 'unhealthy' ? UNHEALTHY : HEALTH,
    },
    sessions: plan === null ? {} : { [SESSION]: session(root, plan ?? 'done', DRAFTS[name]) },
    swarm: swarmOf(name, boards),
  };
}

const MAP = `# Notes Codebase Map

The product, its parts and their areas, from the user inward.

## Pages

The screens of the app in the browser. Surface: the Notes page and the Settings page. Interface: \`src/app.js\`. Tier: front.

- **Notes page**: the list of the notes and the search box. Surface: the Notes page. \`src/app.js\`, \`src/search.js\`.
- **Settings page**: the switch of the theme. Surface: the Settings page. \`src/settings.js\`.

## Theme

The colours of the app as tokens, with a light and a dark value. Interface: \`src/theme.js\`. Tier: middle.

- **Tokens**: each colour of the app by name. \`src/theme.js\`.

## Store

What the app keeps between two loads: the notes and the choices of the owner. Interface: \`src/store.js\`. Tier: back.

- **Notes**: read, add and remove a note. \`src/notes.js\`.
- **Storage**: one value by key in the browser. \`src/store.js\`.
- **Spare parts**: small helpers kept for later. \`src/extra/a.js\`, \`src/extra/b.js\`, \`src/extra/c.js\`, \`src/extra/d.js\`, \`src/extra/e.js\`, \`src/extra/f.js\`, \`src/extra/g.js\`, \`src/extra/h.js\`, \`src/extra/all.js\`.
`;

const STORIES = `# Notes Stories

What a person can do with Notes, as they see it.

## The app

The pages of the Pages part.

### Find a note

The owner types a word and reads the notes that hold it.

1. The owner types in the search box. \`src/app.js\` Frame: the list of the notes under the search box.
2. The search reads the notes. \`src/search.js\`
3. The notes come from the store. \`src/notes.js\`

### Switch to the dark theme

The owner picks the dark theme, and the app keeps it.

1. The owner flips the switch in Settings. \`src/settings.js\` Frame: the Settings page with the switch.
2. The tokens of the theme change. \`src/theme.js\`
3. The choice is saved. \`src/store.js\`
`;

/** The source of the demo repo: a small notes app, with the map and the stories that the Codebase view reads. */
/**
 * The board config of the demo repo, as `board.mjs init` writes it. It names no real board: the commands of the
 * runner that move the limits of a run (slots, gates, files, pause, resume) and the settings of the app only read
 * and write this file, so they work on the demo repo. Those that read GitHub still fail, as there is no board.
 */
const BOARD = {
  owner: 'example',
  number: 1,
  repo: 'example/notes',
  projectId: 'PVT_demo',
  fields: {
    status: {
      id: 'PVTSSF_status',
      options: { Backlog: 'a1', Ready: 'a2', 'In progress': 'a3', 'In review': 'a4', Done: 'a5' },
    },
    planned: {
      id: 'PVTSSF_planned',
      options: { 'Tier 3': 'b1', 'Tier 2': 'b2', 'Tier 1': 'b3', Human: 'b4', Parent: 'b5' },
    },
    rounds: { id: 'PVTF_rounds' },
    cost: { id: 'PVTF_cost' },
  },
  swarm: { checks: ['npm run check'], provider: 'claude' },
};

const REPO = {
  'docs/agents/board.json': `${JSON.stringify(BOARD, null, 2)}\n`,
  'package.json': `${JSON.stringify({ name: 'notes', version: '1.0.0', type: 'module', scripts: { check: 'node --test' } }, null, 2)}\n`,
  'CLAUDE.md': '# Notes\n\nA small notes app. `npm run check` runs the tests.\n',
  'docs/MAP.md': MAP,
  'docs/STORIES.md': STORIES,
  'src/app.js': [
    "import { allNotes } from './notes.js';",
    "import { find } from './search.js';",
    "import { savedTheme, setTheme } from './settings.js';",
    '',
    '/** The notes that the page shows for what the owner typed. */',
    'export function shown(query) {',
    '  setTheme(savedTheme());',
    '  return query ? find(query) : allNotes();',
    '}',
    '',
  ].join('\n'),
  'src/search.js': [
    "import { allNotes } from './notes.js';",
    '',
    '/** The notes whose text holds `word`. */',
    'export const find = (word) => allNotes().filter((note) => note.text.toLowerCase().includes(word.toLowerCase()));',
    '',
  ].join('\n'),
  'src/settings.js': [
    "import { read, write } from './store.js';",
    "import { tokens } from './theme.js';",
    '',
    "export const savedTheme = () => read('theme') ?? 'light';",
    '',
    '/** Use the theme `name`, and keep the choice. */',
    'export function setTheme(name) {',
    "  write('theme', name);",
    '  return tokens(name);',
    '}',
    '',
  ].join('\n'),
  'src/theme.js': [
    "import { read } from './store.js';",
    '',
    "const LIGHT = { page: '#ffffff', text: '#1f2328' };",
    "const DARK = { page: '#0d1117', text: '#e6edf3' };",
    '',
    '/** The colours of the theme `name`. */',
    "export const tokens = (name) => (name === 'dark' ? DARK : LIGHT);",
    '',
    '/** The colours the owner chose last. */',
    "export const chosen = () => tokens(read('theme'));",
    '',
    ...[...'ABCDEFGHIJ'].map((c) => `export const spare${c} = () => '${c}';`),
    '',
  ].join('\n'),
  'src/notes.js': [
    "import { read, write } from './store.js';",
    '',
    "export const allNotes = () => read('notes') ?? [];",
    '',
    "export const addNote = (text) => write('notes', [...allNotes(), { text }]);",
    '',
  ].join('\n'),
  // Small files that the map does not name: more than a group shows at once, so the list has a Show more.
  ...Object.fromEntries([...'abcdefgh'].map((c) => [`src/extra/${c}.js`, `export const ${c} = () => '${c}';\n`])),
  'src/extra/all.js': [
    ...[...'abcdefgh'].map((c) => `import { ${c} } from './${c}.js';`),
    '',
    'export const all = () => [a, b, c, d, e, f, g, h].map((one) => one());',
    '',
  ].join('\n'),
  'src/store.js': [
    "import { tokens } from './theme.js';",
    '',
    'const kept = new Map();',
    '',
    'export const read = (key) => kept.get(key) ?? null;',
    '',
    'export const write = (key, value) => kept.set(key, value);',
    '',
    'export const clear = () => kept.clear();',
    '',
    '/** The colours kept with the choice. */',
    "export const kit = () => tokens(read('theme'));",
    '',
  ].join('\n'),
};

/**
 * Make the demo repo in the folder `home`, which holds nothing else: its source, its map and its stories, in git.
 * Gives the root to start the app on. The root is a folder of the checkout and not its top, so the app reads the
 * recorded data of a scene, and the Codebase view still finds the files in git.
 */
export function writeRepo(home) {
  const root = path.join(home, 'notes');
  for (const [file, text] of Object.entries(REPO)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const git = (...args) => execFileSync('git', args, { cwd: home, stdio: 'ignore', windowsHide: true });
  git('init', '--quiet', '--initial-branch', 'main');
  git('add', ...Object.keys(REPO).map((file) => `notes/${file}`));
  git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '--quiet', '--no-gpg-sign', '-m', 'Notes');
  return root;
}

/** Put scene `name` in the folder `root`: the app shows it at its next read. */
export function writeScene(root, name) {
  writeSceneFiles(root, scene(name, path.resolve(root)));
}

/** The file that the coder of ticket `n` of the demo feature changes. */
const demoFile = (n) => TICKETS.find((t) => t.n === n).file;

/**
 * Put what the app reads of a scene in the folder `root`: the recorded `data`, the plan `sessions` by id and the
 * files of the runs (`swarm`). `fileOf` gives the file that the coder of a ticket at work changes.
 */
export function writeSceneFiles(root, { data, sessions, swarm }, fileOf = demoFile) {
  const plans = path.join(root, '.claude', 'swarm-plan');
  rmSync(plans, { recursive: true, force: true });
  mkdirSync(plans, { recursive: true });
  for (const [id, saved] of Object.entries(sessions)) {
    writeFileSync(path.join(plans, `${id}.json`), `${JSON.stringify(saved, null, 2)}\n`);
  }
  const runs = path.join(root, '.claude', 'swarm');
  rmSync(runs, { recursive: true, force: true });
  for (const [file, text] of Object.entries(swarm)) {
    mkdirSync(path.dirname(path.join(runs, file)), { recursive: true });
    writeFileSync(path.join(runs, file), text);
  }
  // The skills count as installed: the Delegate dialog then shows a Provider that can start.
  for (const folder of ['.claude', '.agents']) {
    for (const skill of SKILLS) {
      mkdirSync(path.join(root, folder, 'skills', skill), { recursive: true });
      writeFileSync(path.join(root, folder, 'skills', skill, 'SKILL.md'), `# ${skill}\n`);
    }
  }
  // The agents of the swarm, as a repo has them after `delamain init`: the pipeline of the Agents view is valid.
  cpSync(AGENTS, path.join(root, '.claude', 'agents'), { recursive: true });
  writeWorktrees(root, data.features, fileOf);
  writeFileSync(path.join(root, 'webui-data.json'), `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * The worktree of each ticket at work in `features`, where its coder changed the file of the ticket and did not
 * commit it: the Codebase view marks that file with the ticket. The app finds a worktree as the runner makes it, by a
 * pointer in `.git/worktrees/` of the root; here each is a small repo of its own, so the root stays a folder of the
 * checkout of `writeRepo`. A worktree of an earlier scene stays on disk, but with no pointer the app does not see it.
 */
function writeWorktrees(root, features, fileOf) {
  const pointers = path.join(root, '.git', 'worktrees');
  rmSync(pointers, { recursive: true, force: true });
  const working = features.flatMap((board) => board.children).filter((child) => child.agents);
  for (const { n } of working) {
    const file = fileOf(n);
    const name = `t${n}-coder`;
    const tree = path.join(root, '.claude', 'worktrees', name);
    if (!existsSync(path.join(tree, '.git'))) {
      mkdirSync(tree, { recursive: true });
      execFileSync('git', ['init', '--quiet'], { cwd: tree, stdio: 'ignore', windowsHide: true });
    }
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    writeFileSync(path.join(tree, file), `// #${n} at work\n`);
    mkdirSync(path.join(pointers, name), { recursive: true });
    writeFileSync(path.join(pointers, name, 'gitdir'), `${path.resolve(tree, '.git')}\n`);
  }
}
