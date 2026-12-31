import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { SKILLS } from '../health/coverage-record.mjs';
import { writeDrafting } from './demo-drafting.mjs';
import { sampleMachines } from './demo-machines.mjs';
import { mapOf } from './places.mjs';
import { KINDS, SCHEMES, TARGETS, folderOf, variantOf } from './targets.mjs';

const AGENTS = path.join(import.meta.dirname, '..', '..', '..', 'agents');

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

const TEST_ROWS = [
  {
    id: 'tests-split',
    title: 'Quick tests apart from the full ones',
    detail: 'a ticket runs its own tests, a feature runs all',
    levels: [
      { id: 'coding', cmd: 'node --test', about: 'One test file', time: '3 s', runs: 20 },
      { id: 'ticket', cmd: 'npm run test:unit', about: 'Only the quick tests', time: '40 s', runs: 20 },
      { id: 'feature', cmd: 'npm test', about: 'All tests', time: '6 min 10 s', runs: 8 },
    ],
  },
  { id: 'tests-one-file', title: 'One test file alone', detail: 'node --test' },
  { id: 'tests-output', title: 'Short output', detail: 'one file that passes prints 9 lines' },
  {
    id: 'tests-flaky',
    title: 'No test fails now and then',
    detail: 'none failed and then passed in the last 14 days',
  },
  { id: 'tests-parallel', title: 'Two runs side by side', detail: 'two at once passed in 55 s' },
  { id: 'tests-machines', title: 'The tests fit the machines', detail: 'all tests take 6 min 10 s on lenovo' },
  {
    id: 'tests-weakened',
    title: 'Weakened tests stop a ticket',
    detail: 'a deleted test or a lost assertion fails the gate',
  },
].map((one) => Object.assign({ group: 'tests', blocking: false, status: 'pass' }, one));

export const HEALTH = {
  done: 10,
  total: 10,
  left: 0,
  blocking: 0,
  harnesses: [{ id: 'claude', name: 'Claude Code', required: true, checked: true, bin: 'claude' }],
  checks: [
    {
      id: 'agent-cli',
      group: 'harness',
      provider: 'claude',
      title: 'Agent CLI',
      blocking: true,
      status: 'pass',
      detail: 'claude 2.1.0',
    },
    ...TEST_ROWS,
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
      id: 'gates-cover',
      group: 'gates',
      title: 'The check command of the repo',
      blocking: true,
      status: 'pass',
      detail: 'npm run check',
    },
  ],
};

const UNHEALTHY = {
  done: 9,
  total: 10,
  left: 1,
  blocking: 1,
  harnesses: HEALTH.harnesses,
  checks: HEALTH.checks.map((check) =>
    check.id === 'gates-cover'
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

const ROUND_MIN = 12;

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

const sentBack = (model, end = 35) => ({
  ...passed(1, model, end),
  verdict: 'fail',
  stage: 'review',
  findings: [
    { role: 'coder', severity: 'major', text: 'The toggle does not follow the system theme on the first load' },
  ],
});

export const ready = (t, status = 'Ready') => ({ ...shape(t), state: 'OPEN', status, rounds: null, cost: null });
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
export const LOOK = { n: 18, title: 'Look at both themes and sign them off', planned: 'Human', blockedBy: [13, 14] };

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

const MERGED = { ...SEARCH, parent: { ...SEARCH.parent, closedAt: ago(60) } };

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
  orbit: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  paused: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  behind: {
    parent: parent('In progress', { behind: 3 }),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  busy: { parent: parent('In progress'), children: BUSY },
  stopped: { parent: parent('In progress'), children: [done(tokens, 1, 35), done(toggle, 2, 32), stopped(remember)] },
  pr: {
    parent: parent('In review', { pr: { ...PR, state: 'OPEN' } }),
    children: [done(tokens), done(toggle, 2), done(remember)],
  },
  turn: {
    parent: parent('In progress'),
    children: [done(tokens), done(toggle, 2), ready(LOOK), building(remember)],
  },
  landing: {
    parent: parent('In review', { pr: { ...PR, state: 'OPEN' } }),
    children: [done(tokens), done(toggle, 2), done(remember)],
  },
  ready: {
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

const SUGGESTED = { ...UNSEAMED, suggestion: { by: 'fix', ticket: ticketC } };
const FIXED = { ...DRAFT, tickets: [ticketA, ticketB, SUGGESTED] };

const DRAFTS = { warned: WARNED, fixed: FIXED };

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
  question(
    'default',
    'Which theme does a new user get?',
    'The theme of their device',
    ['Always light', 'Always dark'],
    {},
  ),
  question(
    'where',
    'Where does the owner switch the theme?',
    'A switch in Settings',
    ['A button in the title bar'],
    {},
  ),
];

const CONTRAST = question(
  'contrast',
  'Which contrast does the dark theme keep?',
  'AA on every text colour',
  ['AAA on body text', 'No check'],
  { round: 2 },
);

const LOOKUP = {
  ...question('stored', 'Where does the app keep the settings today?', null, [], { round: 2 }),
  options: [],
  lookup: true,
};

const SCREENS = [
  { id: 'settings', title: 'Settings page' },
  { id: 'notes', title: 'Notes page' },
];

const mockup = (name) => readFileSync(new URL(`mockups/${name}.html`, import.meta.url), 'utf8');

export const MOCKUPS = {
  'dark-mode/mockups/settings/v1.html': mockup('settings'),
  'dark-mode/mockups/notes/v1.html': mockup('notes'),
};

const OUTLINE = ['Themes and tokens', 'The switch', 'Remembering the choice'];

const IMPACT = {
  story: {
    text: 'As a reader, I want a dark theme, so that the notes are easy on the eyes at night.',
    category: 'Plan',
    stories: [],
  },
  places: [
    { id: 'settings', change: 'modify', name: 'Settings', note: 'A switch with Light, Dark and System.', ok: true },
    { id: 'notes', change: 'modify', name: 'Notes', note: 'The page takes the colours of the theme.', ok: true },
  ],
  ways: [],
  files: [
    { change: 'edit', path: 'src/theme.js', part: 'Theme', area: 'Tokens', tickets: ['a'], read: true, ok: true },
    {
      change: 'edit',
      path: 'src/settings.js',
      part: 'Pages',
      area: 'Settings page',
      tickets: ['b', 'c'],
      read: true,
      ok: true,
    },
  ],
  interfaces: [],
  components: [],
  decisions: [],
};

const settle = (q) => ({ ...q, status: 'settled', answer: q.recommended });

const ROUNDS = {
  writing: (decisions) => decisions.map(settle),
  round2: (decisions) => [...decisions.map(settle), CONTRAST, LOOKUP],
};

const ANSWERED = [...QUESTIONS, CONTRAST].map(settle);
const SEEN = { ...IMPACT, files: [], waits: ['code'] };

const STATIONS = {
  scoped: {},
  drawn: { impact: SEEN },
  journeys: { impact: SEEN, signoff: { ui: true }, approved: { settings: 1, notes: 1 } },
  marked: { impact: IMPACT, signoff: { story: true, ui: true }, approved: { settings: 1, notes: 1 } },
};

const GRILL = {
  writing: 'thinking',
  round2: 'asking',
  scoped: 'done',
  drawn: 'done',
  journeys: 'done',
  marked: 'done',
};

function grill(root, name) {
  const base = session(root, GRILL[name]);
  if (ROUNDS[name]) {
    return { ...base, addedScreens: SCREENS, decisions: ROUNDS[name](base.decisions) };
  }
  const { impact, signoff = {}, approved = {} } = STATIONS[name];
  return {
    ...base,
    addedScreens: SCREENS,
    decisions: ANSWERED,
    draft: { ...DRAFT, tickets: [] },
    impact,
    signoff,
    approved,
  };
}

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
    ...(settled ? { draft, impact: IMPACT, signoff: { story: true, code: true } } : {}),
  };
}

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
        tools: a.role === 'tester' ? { Grep: 2 } : { Read: 3, Grep: 1 },
        provider: 'claude',
      })),
    ),
  );
}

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

const HEAD = '4f1c2e8a9b7d3c6e5f0a1b2c3d4e5f6a7b8c9d0e';

function proofFiles(milestone) {
  const dir = path.join('proofs', `p${FEATURE}`, `${milestone}-1`);
  const proof = {
    version: 1,
    parent: FEATURE,
    milestone,
    attempt: 1,
    head: HEAD,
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
}

const CI = ['Lint and format', 'Tests, Linux', 'Tests, Windows', 'Tests, macOS'];

function landingFiles(name) {
  const ended = name === 'ready';
  const landing = {
    parent: FEATURE,
    step: ended ? 'ready' : 'ci',
    state: ended ? 'done' : 'run',
    since: ago(9),
    beat: ago(0),
    reason: null,
    waiting: null,
    head: HEAD,
    pr: PR,
    checks: CI.map((check, i) => ({ name: check, bucket: ended || i < 2 ? 'pass' : 'pending', link: PR.url })),
    demo: ended ? { state: 'done', verdict: 'PASS', attempt: 1 } : { state: 'run', since: ago(3), attempt: 1 },
    shots: { state: ended ? 'done' : 'run', since: ago(4) },
  };
  const steps = [
    ['Read', { file_path: 'docs/STORIES.md' }],
    ['Bash', { command: 'npm start', description: 'Start the app' }],
    ['Bash', { command: 'node walk.mjs dark-theme', description: 'Record the switch in Settings' }],
  ].map(([tool, input], i) => ({
    type: 'assistant',
    timestamp: ago(3 - i),
    message: { role: 'assistant', content: [{ type: 'tool_use', id: `step-${i}`, name: tool, input }] },
  }));
  return {
    [`p${FEATURE}-landing.json`]: JSON.stringify(landing),
    ...(ended
      ? proofFiles('pr')
      : {
          [path.join(`p${FEATURE}`, `${FEATURE}-demonstrator-demo-pr.jsonl`)]: steps
            .map((line) => `${JSON.stringify(line)}\n`)
            .join(''),
        }),
  };
}

const WALKED = [
  { id: 'notes', name: 'Notes', action: 'The owner opens the app', caption: 'The notes, and the search box.' },
  { id: 'settings', name: 'Settings', action: 'opens Settings', caption: 'What the owner can change.' },
];

function walkOf(key) {
  const steps = WALKED.map(({ id, name, action, caption }) => ({
    id,
    action,
    caption,
    shot: `${id}.png`,
    controls: [],
    place: { id, name, kind: 'view' },
  }));
  const hashes = WALKED.map(({ id }) => ({ step: id, hash: `#${id}` }));
  return {
    id: 'theme',
    story: 'Switch to the dark theme',
    category: 'around',
    base: [folderOf(key), 'theme'].filter(Boolean).join('/'),
    size: { width: 320, height: 200 },
    steps,
    uses: { acts: [], hashes },
  };
}

export function walkFiles(withSwitch) {
  const [target] = TARGETS;
  const files = { 'capture.json': JSON.stringify({ version: 1, commit: HEAD, at: ago(5), places: {}, stories: {} }) };
  const maps = {};
  for (const scheme of SCHEMES) {
    const key = variantOf(target.id, scheme);
    const journey = walkOf(key);
    maps[key] = { ...mapOf({ journeys: [journey], coverage: [] }), target: target.id, scheme };
    for (const { shot } of journey.steps) {
      files[`${journey.base}/${shot}`] = notesPage(
        withSwitch && scheme === 'dark' ? PAGE_DARK : PAGE_LIGHT,
        withSwitch,
      );
    }
  }
  const kinds = KINDS.map((kind) => ({ id: kind.id, name: kind.name, target: kind.id === target.id }));
  return { ...files, 'map.json': JSON.stringify({ kinds, schemes: SCHEMES, maps }) };
}

const clock = (minutes) => new Date(Date.now() - minutes * 60e3).toTimeString().slice(0, 5);

const inputOf = ({ name, target }) => (name === 'Bash' ? { command: target } : { file_path: target });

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
      ...(child.agents ? { step: child.step, stepAt: child.stepAt, tier: child.history.at(-1).tier } : {}),
    },
  ]);
  return { key: `p${board.parent.n}`, base: board.parent.base, tickets: Object.fromEntries(tickets) };
}

function orchestratorFiles() {
  const orbitId = 'orbit-chat';
  const stream = `.claude/swarm/orch/p${FEATURE}-${orbitId}.jsonl`;
  const said = (minutes, text) => ({
    type: 'assistant',
    session_id: orbitId,
    timestamp: ago(minutes),
    message: { role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' },
  });
  return {
    [path.join('orch', 'settings.json')]: JSON.stringify({ chats: true }),
    [path.join('orch', `p${FEATURE}.json`)]: JSON.stringify({
      parent: FEATURE,
      pid: process.pid,
      sessionId: orbitId,
      stream,
      startedAt: ago(40),
      model: 'opus',
      mode: 'orch',
    }),
    [path.join('orch', `p${FEATURE}-${orbitId}.jsonl`)]: [
      said(30, 'The theme tokens (#13) and the settings switch (#14) are both building. #15 waits for them.'),
      said(2, 'The design has no dark value for the colour of the links, so I asked which one #13 uses.'),
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(''),
  };
}

export function swarmOf(name, boards) {
  const files = {};
  const runs = boards.filter((board) => board.children.some((child) => child.history));
  for (const board of runs) {
    const { key } = runOf(board);
    const at = clock(50);
    files[`${key}.json`] = JSON.stringify(runOf(board));
    const start = `${at} START parent #${board.parent.n} base ${board.parent.base} slots 2\n`;
    const working = board.children.filter((child) => child.agents);
    const stops = board.children
      .filter((child) => child.stop)
      .map((child) => `${clock(2)} #${child.n} STOP ${child.stop.phase}: ${child.stop.reason}\n`)
      .join('');
    const finished = stops ? clock(1) : at;
    const end = working.length > 0 ? '' : `${finished} FINISHED: ${Object.keys(runOf(board).tickets).join(', ')}\n`;
    files[`${key}.log`] = `${start}${stops}${end}`;
    if (working.length > 0) {
      files[`${key}.alive`] = JSON.stringify({ pid: process.pid, t: ago(0), webui: true });
    }
    for (const child of working) {
      for (const worker of child.agents) {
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
  if (name === 'orbit') {
    Object.assign(files, orchestratorFiles());
    files[path.join('ask', `${QUESTION.id}.json`)] = JSON.stringify({ ...QUESTION.request, since: ago(1) });
  }
  if (name === 'paused') {
    const pause = { mode: 'soft', until: null, reason: 'paused by the owner', by: 'user', t: ago(5) };
    files[`p${FEATURE}.pause.json`] = JSON.stringify(pause);
  }
  if (name === 'pr') {
    Object.assign(files, proofFiles('pr'));
  }
  if (name === 'turn') {
    Object.assign(files, proofFiles(`human-${LOOK.n}`));
  }
  if (['landing', 'ready'].includes(name)) {
    Object.assign(files, landingFiles(name));
  }
  if (name === 'ready') {
    for (const [file, bytes] of Object.entries(walkFiles(true))) {
      files[path.join('captures', `p${FEATURE}`, file)] = bytes;
    }
  }
  return files;
}

export const SCENES = [
  'empty',
  'orbit',
  'asking',
  'writing',
  'round2',
  'scoped',
  'drawn',
  'journeys',
  'marked',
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
  'turn',
  'landing',
  'ready',
  'drafting',
  'machines',
];

export function scene(name, root = '/demo') {
  if (!SCENES.includes(name)) {
    throw new Error(`No scene "${name}". The scenes: ${SCENES.join(', ')}.`);
  }
  if (['drafting', 'machines'].includes(name)) {
    return scene('tour', root);
  }
  const earlier = { tour: SEARCH, question: MERGED }[name] ?? null;
  const boards = [BOARDS[name], earlier].filter(Boolean);
  const plan = { empty: null, asking: 'asking' }[name];
  const sessions =
    name in GRILL
      ? { [SESSION]: grill(root, name) }
      : plan === null
        ? {}
        : {
            [SESSION]: {
              ...session(root, plan ?? 'done', DRAFTS[name]),
              ...(plan === 'asking' ? { addedScreens: SCREENS } : {}),
            },
          };
  return {
    data: {
      now: ago(0),
      worktrees: [],
      stale: [],
      peers: [],
      boards: Object.fromEntries(boards.map((board) => [board.parent.n, board])),
      features: name === 'loose' ? [...boards, LOOSE] : boards,
      health: name === 'unhealthy' ? UNHEALTHY : HEALTH,
    },
    sessions,
    plans: plan === 'asking' || name in GRILL ? MOCKUPS : {},
    swarm: swarmOf(name, boards),
    walks: ['landing', 'ready'].includes(name) ? walkFiles(false) : {},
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

function put(folder, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
}

const AS_DEMO = ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com'];

export function writeRepo(home) {
  const root = path.join(home, 'notes');
  const contract = `docs/mockups/p${FEATURE}/impact.json`;
  put(root, REPO);
  put(home, { [contract]: `${JSON.stringify(IMPACT, null, 2)}\n` });
  const git = (...args) => execFileSync('git', args, { cwd: home, stdio: 'ignore', windowsHide: true });
  git('init', '--quiet', '--initial-branch', 'main');
  git('config', 'user.name', 'Demo');
  git('config', 'user.email', 'demo@example.com');
  git('add', contract, ...Object.keys(REPO).map((file) => `notes/${file}`));
  git(...AS_DEMO, 'commit', '--quiet', '--no-gpg-sign', '-m', 'Notes');
  return root;
}

const BUILT = {
  'src/settings.js': [
    "import { read, write } from './store.js';",
    "import { tokens } from './theme.js';",
    '',
    "const CHOICES = ['light', 'dark', 'system'];",
    '',
    "export const savedTheme = () => read('theme') ?? 'system';",
    '',
    '/** Use the theme `name`, and keep the choice. */',
    'export function setTheme(name) {',
    '  if (CHOICES.includes(name)) {',
    "    write('theme', name);",
    '  }',
    '  return tokens(savedTheme());',
    '}',
    '',
  ].join('\n'),
};

function writeBranch(root, ticket = null) {
  const env = { ...process.env, GIT_INDEX_FILE: path.join(root, '.claude', 'demo-index') };
  const git = (args, input) =>
    execFileSync('git', args, { cwd: root, env, input, encoding: 'utf8', windowsHide: true }).trim();
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  git(['read-tree', 'main']);
  for (const [file, text] of Object.entries(BUILT)) {
    const blob = git(['hash-object', '-w', '--stdin'], text);
    git(['update-index', '--cacheinfo', `100644,${blob},notes/${file}`]);
  }
  const commit = git([...AS_DEMO, 'commit-tree', git(['write-tree']), '-p', 'main', '-m', 'Dark mode']);
  git(['branch', '--force', `parent/${FEATURE}`, ticket ? 'main' : commit]);
  if (ticket) {
    git(['branch', '--force', `ticket/${ticket}`, commit]);
  }
}

export function writeScene(root, name) {
  if (['landing', 'ready'].includes(name)) {
    writeBranch(root);
  }
  if (['review', 'tour'].includes(name)) {
    writeBranch(root, toggle.n);
  }
  if (name === 'drafting') {
    writeDrafting(root);
  }
  writeSceneFiles(root, scene(name, path.resolve(root)));
  if (name === 'machines') {
    sampleMachines({ root, home: root });
  }
}

const demoFile = (n) => TICKETS.find((t) => t.n === n).file;

export const mockupPng = (root, file) => path.join(root, '.claude', 'demo-mockups', file.replace(/\.html$/u, '.png'));

export function writeSceneFiles(root, { data, sessions, swarm, walks = {}, plans: saved = {} }, fileOf = demoFile) {
  const plans = path.join(root, '.claude', 'swarm-plan');
  rmSync(plans, { recursive: true, force: true });
  mkdirSync(plans, { recursive: true });
  for (const [id, one] of Object.entries(sessions)) {
    writeFileSync(path.join(plans, `${id}.json`), `${JSON.stringify(one, null, 2)}\n`);
  }
  for (const [file, text] of Object.entries(saved)) {
    mkdirSync(path.dirname(path.join(plans, file)), { recursive: true });
    writeFileSync(path.join(plans, file), text);
    if (existsSync(mockupPng(root, file))) {
      cpSync(mockupPng(root, file), path.join(plans, file.replace(/\.html$/u, '.png')));
    }
  }
  const runs = path.join(root, '.claude', 'swarm');
  rmSync(runs, { recursive: true, force: true });
  put(runs, swarm);
  put(path.join(root, '.claude', 'journeys'), walks);
  for (const folder of ['.claude', '.agents']) {
    for (const skill of SKILLS) {
      mkdirSync(path.join(root, folder, 'skills', skill), { recursive: true });
      writeFileSync(path.join(root, folder, 'skills', skill, 'SKILL.md'), `# ${skill}\n`);
    }
  }
  cpSync(AGENTS, path.join(root, '.claude', 'agents'), { recursive: true });
  writeWorktrees(root, data.features, fileOf);
  writeFileSync(path.join(root, 'webui-data.json'), `${JSON.stringify(data, null, 2)}\n`);
}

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
