// The demo repo of the journeys: one small feature with three tickets, at each moment of its life. A scene is the
// recorded data the Web UI reads (`webui-data.json`) and the saved plan sessions, so a journey shows the app on
// simple data that says the same at every capture.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SKILLS } from '../health/runtime.mjs';

const AGENTS = path.join(import.meta.dirname, '..', '..', '..', 'agents');

/** A time `minutes` before the scene is made: the page counts from the real clock, so "4m" reads the same at any date. */
const ago = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();

export const FEATURE = 12;
export const SESSION = 'dark-mode';
const PR = { n: 16, url: 'https://github.com/example/notes/pull/16' };

const TICKETS = [
  {
    n: 13,
    id: 'a',
    title: 'Theme colours as tokens',
    planned: 'Haiku',
    blockedBy: [],
    why: 'Both other tickets read them.',
  },
  {
    n: 14,
    id: 'b',
    title: 'Toggle in Settings',
    planned: 'Sonnet',
    blockedBy: [],
    why: 'The owner picks the theme here.',
  },
  {
    n: 15,
    id: 'c',
    title: 'Remember the choice',
    planned: 'Haiku',
    blockedBy: [13, 14],
    why: 'The theme stays after a reload.',
  },
];

const HEALTH = {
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

const agent = (role, model, minutes, costUsd) => ({ role, model, effort: 'medium', ms: minutes * 60e3, costUsd });
const gate = (ok) => ({ cmd: 'npm run check', ok, ms: 21e3 });
const tier = (model) => ({ model: model.toLowerCase(), effort: 'medium' });

/** One round that passed: the coder and the tester, the gates, then the reviewer. */
const passed = (round, model) => ({
  round,
  tier: tier(model),
  verdict: 'pass',
  stage: null,
  agents: [
    agent('coder', model.toLowerCase(), 6, 0.14),
    agent('tester', model.toLowerCase(), 4, 0.07),
    agent('reviewer', model.toLowerCase(), 2, 0.05),
  ],
  gates: [gate(true)],
  findings: [],
});

/** The reviewer sent round 1 back with one finding. */
const sentBack = (model) => ({
  ...passed(1, model),
  verdict: 'fail',
  stage: 'review',
  findings: [
    { role: 'coder', severity: 'major', text: 'The toggle does not follow the system theme on the first load' },
  ],
});

const ready = (t, status = 'Ready') => ({ ...shape(t), state: 'OPEN', status, rounds: null, cost: null });
const done = (t, rounds = 1) => ({
  ...shape(t),
  state: 'CLOSED',
  status: 'Done',
  rounds,
  cost: 0.26 * rounds,
  history: Array.from({ length: rounds }, (_, i) => (i + 1 < rounds ? sentBack(t.planned) : passed(i + 1, t.planned))),
});
const building = (t) => ({
  ...shape(t),
  state: 'OPEN',
  status: 'In progress',
  rounds: 1,
  cost: 0.12,
  step: 'code+test',
  stepAt: ago(4),
  agents: [
    { role: 'coder', model: t.planned.toLowerCase(), tool: { name: 'Edit', target: 'src/theme.css' } },
    { role: 'tester', model: t.planned.toLowerCase(), tool: { name: 'Write', target: 'src/theme.test.js' } },
  ],
  history: [{ ...passed(1, t.planned), verdict: 'running', stage: 'code+test', agents: [], gates: [] }],
});
const inReview = (t) => ({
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
      ...passed(2, t.planned),
      verdict: 'running',
      stage: 'review',
      agents: [agent('coder', 'sonnet', 5, 0.11), agent('tester', 'sonnet', 3, 0.06)],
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

/** The feature on the board at each moment after the tickets exist. */
const BOARDS = {
  planned: { parent: parent('Ready'), children: [ready(tokens), ready(toggle), ready(remember, 'Backlog')] },
  running: {
    parent: parent('In progress'),
    children: [building(tokens), building(toggle), ready(remember, 'Backlog')],
  },
  review: { parent: parent('In progress'), children: [done(tokens), inReview(toggle), ready(remember, 'Backlog')] },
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

function session(root, state) {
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
    ...(settled ? { draft: DRAFT } : {}),
  };
}

/** The moments of the demo repo, in order. */
export const SCENES = ['empty', 'asking', 'draft', 'planned', 'running', 'review', 'pr', 'shipped'];

/** What the app reads in scene `name`: the recorded data, and the plan sessions by id. */
export function scene(name, root = '/demo') {
  if (!SCENES.includes(name)) {
    throw new Error(`No scene "${name}". The scenes: ${SCENES.join(', ')}.`);
  }
  const board = BOARDS[name] ?? null;
  const plan = { empty: null, asking: 'asking' }[name];
  return {
    data: {
      now: ago(0),
      worktrees: [],
      stale: [],
      peers: [],
      boards: board ? { [FEATURE]: board } : {},
      features: board ? [board] : [],
      health: HEALTH,
    },
    sessions: plan === null ? {} : { [SESSION]: session(root, plan ?? 'done') },
  };
}

/** Put scene `name` in the folder `root`: the app shows it at its next read. */
export function writeScene(root, name) {
  const { data, sessions } = scene(name, path.resolve(root));
  const plans = path.join(root, '.claude', 'swarm-plan');
  rmSync(plans, { recursive: true, force: true });
  mkdirSync(plans, { recursive: true });
  for (const [id, saved] of Object.entries(sessions)) {
    writeFileSync(path.join(plans, `${id}.json`), `${JSON.stringify(saved, null, 2)}\n`);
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
  writeFileSync(path.join(root, 'webui-data.json'), `${JSON.stringify(data, null, 2)}\n`);
}
