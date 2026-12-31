import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { scene, walkFiles, writeRepo, writeSceneFiles } from '../journeys/demo.mjs';
import { PLAN_TOOL } from '../mcp/plan-mcp.mjs';
import { startServer } from '../webui/server/webui-server.mjs';
import { standInClaude } from './claude-bin.mjs';
import { fakeTracker } from './draft-harness.mjs';
import { removeLater } from './remove-later.mjs';

const CLAUDE = '5e5a1b2c-3333-4444-8555-666677778888';
export const IDEA = 'Dark mode for the app';

const question = (id, text, recommended, options, after = []) => ({ id, question: text, recommended, options, after });

const SCREENS = JSON.stringify([
  { id: 'settings', title: 'Settings page', view: 'settings', width: 960, exists: true },
  { id: 'notes', title: 'Notes page', view: 'notes', width: 960, exists: true },
]);

export const ROUNDS = [
  [
    question('default', 'Which theme does a new user get?', 'The theme of their device', ['Always light']),
    question('where', 'Where does the owner switch the theme?', 'A switch in Settings', ['A button in the title bar']),
  ],
  [
    question('contrast', 'Which contrast does the dark theme keep?', 'AA on every text colour', ['No check']),
    question('screens', 'Which screens do we draw before we build?', SCREENS, []),
  ],
];

const OUTLINE = ['Themes and tokens', 'The switch', 'Remembering the choice'];

const outline = (done) => OUTLINE.map((title, i) => ({ title, status: i < done ? 'done' : 'waiting' }));

const SCOPE = {
  title: 'Dark mode',
  body: [
    '## The feature',
    '',
    'The app has a light and a dark theme. The owner picks one in Settings, and the app remembers it.',
    '',
    '## What the owner can do',
    '',
    '- Pick Light, Dark or System in Settings.',
    '- Find the same theme after a reload.',
    '',
    '## Rules',
    '',
    '- A new user gets the theme of their device.',
    '- Every text colour keeps AA contrast in both themes.',
    '',
    '## Not in this feature',
    '',
    'A theme of the owner: only the two that ship with the app.',
  ].join('\n'),
};

const ticket = (id, title, model, more) => ({
  id,
  title,
  model,
  why: 'One slice that works on its own.',
  blockedBy: [],
  body: [
    '## What to build',
    '',
    title,
    '',
    '## Acceptance criteria',
    '',
    `- [ ] ${title} works after a reload.`,
    '',
    '## Test seam',
    '',
    '`src/settings.js`',
  ].join('\n'),
  from: { sections: ['Rules'], decisions: ['default'] },
  ...more,
});

export const TICKETS = [
  ticket('a', 'Name each colour as a token', 'Tier 1', { files: ['src/theme.js'], screens: ['notes'] }),
  ticket('b', 'Switch the theme in Settings', 'Tier 2', { files: ['src/settings.js'], screens: ['settings'] }),
  ticket('c', 'Remember the theme', 'Tier 1', { blockedBy: ['a', 'b'], files: ['src/settings.js'] }),
];

const DESIGN = {
  story: {
    text: 'As a reader, I want a dark theme, so that the notes are easy on the eyes at night.',
    category: 'The app',
    stories: [
      {
        name: 'Switch to the dark theme',
        change: 'extend',
        note: 'Settings gets a switch with Light, Dark and System.',
      },
    ],
  },
  places: [
    { id: 'settings', change: 'modify', note: 'A switch with Light, Dark and System.' },
    { id: 'notes', change: 'modify', note: 'Every colour comes from the theme.' },
  ],
  ways: [],
  components: [],
  screens: [
    { id: 'settings', place: 'settings' },
    { id: 'notes', place: 'notes' },
  ],
  decisions: [],
};

const CODE = {
  files: [
    { path: 'src/theme.js', change: 'edit', delta: 24, read: true, note: 'A light and a dark value for each token.' },
    { path: 'src/settings.js', change: 'edit', delta: 18, read: true, note: 'The switch and the kept choice.' },
  ],
  interfaces: [{ name: 'setTheme(name)', change: 'change', note: 'Takes system too.' }],
  deps: [],
  assets: [],
};

const CHECKS = [
  { id: 'switch', kind: 'present', text: 'The theme switch shows.', a: { role: 'button', name: 'Dark' } },
];

const mockup = (name) => readFileSync(new URL(`../journeys/mockups/${name}.html`, import.meta.url), 'utf8');

const fence = (kind, text) => `\`\`\`${kind}\n${text}\n\`\`\``;
const answered = (text) => [{ type: 'result', result: text }];
const asked = (input) => [
  { type: 'ask', input },
  { type: 'result', result: 'Asked.' },
];

const FILES = ['docs/MAP.md', 'src/app.js', 'src/theme.js', 'src/settings.js', 'src/store.js', 'docs/STORIES.md'];

const TURNS = [
  ['checks', /^Write the checks of version/u, () => answered(fence('json', JSON.stringify(CHECKS)))],
  [
    'draw',
    /^Draw one mockup/u,
    (text) => answered(fence('html', mockup(/"title": "Settings/u.test(text) ? 'settings' : 'notes'))),
  ],
  ['design', /^Say what this feature changes/u, () => answered(fence('json', JSON.stringify(DESIGN)))],
  [
    'code',
    /^The owner approved the scope\. Now give the architecture/u,
    () => answered(fence('json', JSON.stringify(CODE))),
  ],
  ['tickets', /TICKETS:/u, () => asked({ questions: [], draft: { ...SCOPE, tickets: TICKETS } })],
  ['round-1', /IDEA:/u, () => asked({ questions: ROUNDS[0], outline: outline(0) })],
  ['scope', /contrast/u, () => asked({ questions: [], outline: outline(3), draft: SCOPE })],
  ['round-2', /./u, () => asked({ questions: ROUNDS[1], outline: outline(2) })],
];

export const REFACTOR = 'Keep the notes behind one store';

const STORE_SCOPE = {
  title: 'One store for the notes',
  shows: 'same',
  body: [
    '## The change',
    '',
    'Every read and write of a note goes through one module. The app works as it does today.',
    '',
    '## Rules',
    '',
    '- A note saved before the change opens after it.',
    '',
    '## Not in this change',
    '',
    'A new format of the saved notes.',
  ].join('\n'),
};

const STORE_CODE = {
  files: [
    { path: 'src/store.js', change: 'edit', delta: 40, read: true, note: 'The one place that reads and writes notes.' },
    { path: 'src/app.js', change: 'edit', delta: -22, read: true, note: 'Asks the store, not the browser.' },
  ],
  interfaces: [{ name: 'readNotes()', change: 'add', note: 'Every note, newest first.' }],
  deps: [],
  assets: [],
};

const STORE_TICKETS = [
  ticket('store', 'Read and write notes in one module', 'Tier 2', { files: ['src/store.js'], from: {} }),
  ticket('callers', 'Send every caller to the store', 'Tier 1', {
    blockedBy: ['store'],
    files: ['src/app.js'],
    from: {},
  }),
];

const refactorTurns = (seen) => [
  [
    'still',
    /^The owner approved the scope below/u,
    () => answered(fence('json', JSON.stringify({ ...STORE_CODE, seen }))),
  ],
  ['tickets', /TICKETS:/u, () => asked({ questions: [], draft: { ...STORE_SCOPE, tickets: STORE_TICKETS } })],
  [
    'design',
    /^Say what this feature changes/u,
    () => answered(fence('json', JSON.stringify({ ...DESIGN, screens: [] }))),
  ],
  [
    'code',
    /^The owner approved the scope\. Now give the architecture/u,
    () => answered(fence('json', JSON.stringify(STORE_CODE))),
  ],
  ['round-1', /IDEA:/u, () => asked({ questions: ROUNDS[0].slice(0, 1), outline: outline(0) })],
  ['scope', /./u, () => asked({ questions: [], outline: outline(3), draft: STORE_SCOPE })],
];

const eventOf = ({ type, ...rest }) =>
  type === 'ask'
    ? {
        type: 'assistant',
        session_id: CLAUDE,
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'call-1', name: PLAN_TOOL, input: rest.input }],
        },
      }
    : {
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: CLAUDE,
        total_cost_usd: 0.04,
        ...rest,
      };

const readOf = (file, i) => ({
  type: 'assistant',
  session_id: CLAUDE,
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: `read-${i}`, name: 'Read', input: { file_path: file } }],
  },
});

function fakeChild() {
  const child = new EventEmitter();
  child.pid = process.pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => true;
  return child;
}

function end(child) {
  child.stdout.end();
  child.stderr.end();
  setImmediate(() => {
    child.exitCode = 0;
    child.emit('exit', 0, null);
    child.emit('close', 0, null);
  });
}

const chatCall = (id, tool, input) => ({
  type: 'assistant',
  message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: `mcp__swarm-home__${tool}`, input }] },
});

const CHANGE = {
  title: 'Keep the choice in its own file',
  set: { files: [{ path: 'src/theme-store.js', change: 'new', delta: 20, note: 'reads and writes the choice' }] },
};

export function chatAgent({ paceMs = 0, change = CHANGE } = {}) {
  const heard = [];
  let calls = 0;
  const start = (argv) => {
    const child = fakeChild();
    const role = argv[argv.indexOf('--append-system-prompt') + 1];
    const chat = { role, stopped: null };
    const say = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    const done = (text) => {
      say({ type: 'assistant', message: { id: `t-${calls}`, content: [{ type: 'text', text }] } });
      say({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.03 });
    };
    const hear = async (text) => {
      const words = text.split('MESSAGE OF THE OWNER:\n').at(-1);
      heard.push({ role, text, words });
      calls += 1;
      say({ type: 'system', subtype: 'init', session_id: CLAUDE, model: 'opus' });
      say({ type: 'system', subtype: 'status', status: 'requesting' });
      const id = `call-${calls}`;
      const read = { type: 'tool_use', id: `r-${id}`, name: 'Read', input: { file_path: 'src/app.js' } };
      say({ type: 'assistant', message: { id: `w-${id}`, content: [read] } });
      await sleep(paceMs);
      if (/wait/iu.test(words)) {
        chat.stopped = Promise.withResolvers();
        await chat.stopped.promise;
        say({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.03 });
        return;
      }
      if (/redraw/iu.test(words)) {
        say(chatCall(id, 'draw_screen', { screen: 'settings', ask: words }));
        done('The designer draws it now.');
        return;
      }
      if (/^change/iu.test(words)) {
        say(chatCall(id, 'propose_change', change));
        done('It adds one file for the choice.');
        return;
      }
      done('Because `src/app.js` draws every page. This was a question, so nothing changed.');
    };
    child.stdin.on('data', (data) => {
      for (const line of String(data).trim().split('\n')) {
        const event = JSON.parse(line);
        if (event.type === 'user') {
          const { content } = event.message;
          void hear(typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('\n'));
        } else if (event.request?.subtype === 'interrupt') {
          chat.stopped?.resolve();
        }
      }
    });
    child.stdin.on('finish', () => end(child));
    return child;
  };
  return { heard, start };
}

const isChat = (argv) => Array.isArray(argv) && argv.includes('--input-format') && argv.includes('--mcp-config');

export function planner({ paceOf = () => 0, refactor = null, chat = chatAgent() } = {}) {
  const script = refactor ? refactorTurns(refactor.seen ?? []) : TURNS;
  const turns = [];
  const gates = new Map();
  const failing = new Map();
  const play = async (child, message, root) => {
    const [name, , answer] = script.find(([, when]) => when.test(message));
    turns.push({ name, message });
    const say = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
    say({ type: 'system', subtype: 'init', session_id: CLAUDE });
    const ms = paceOf(name);
    for await (const [i, file] of FILES.entries()) {
      say(readOf(path.join(root, file), i));
      if (ms > 0) {
        await sleep(ms / FILES.length);
      }
    }
    await gates.get(name)?.promise;
    const fails = failing.get(name) ?? 0;
    if (fails > 0) {
      failing.set(name, fails - 1);
      say({ ...eventOf({ type: 'result', result: 'The turn failed.' }), is_error: true, subtype: 'error' });
    } else {
      for (const event of answer(message)) {
        say(eventOf(event));
      }
    }
    end(child);
  };
  const spawn = (_command, argv, options = {}) => {
    if (isChat(argv) && argv.includes('--append-system-prompt')) {
      return chat.start(argv);
    }
    const child = fakeChild();
    let heard = '';
    child.stdin.on('data', (chunk) => {
      heard += String(chunk);
    });
    child.stdin.on('finish', () => void play(child, heard.trim(), options.cwd ?? process.cwd()));
    if (!Array.isArray(argv) || !argv.includes('-p')) {
      setImmediate(() => end(child));
    }
    return child;
  };
  return {
    spawn,
    turns,
    chat,
    hold: (name) => gates.set(name, Promise.withResolvers()),
    release: (name) => {
      gates.get(name)?.resolve();
      gates.delete(name);
    },
    failNext: (name, times = 1) => failing.set(name, times),
  };
}

async function toldPlan(url) {
  const { sessions } = await (await fetch(`${url}/plan`)).json();
  const plan = await (await fetch(`${url}/plan?id=${sessions[0]?.id}`)).json();
  const mockups = (plan.mockups ?? []).map(({ screen, running, versions }) => {
    const drawn = (versions ?? []).length;
    return `${screen}: ${running ? 'drawing' : `${drawn} drawn`}`;
  });
  const { state, error, impactRunning, impact, views } = plan;
  return JSON.stringify({ state, error, impactRunning, waits: impact?.waits ?? 'no impact', mockups, views });
}

export async function tellPlan(t, { url, turns }) {
  if (!t.passed) {
    const plan = await toldPlan(url).catch((error) => `not read: ${error.message}`);
    t.diagnostic(`The plan when the test failed: ${plan} after the turns ${turns.map(({ name }) => name).join(', ')}`);
  }
}

export async function planWalk({ paceOf, issueMs = 0, refactor = null, chat = chatAgent() } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-walk-'));
  const root = writeRepo(home);
  writeSceneFiles(root, Object.assign(scene('empty', root), { walks: { ...walkFiles(false), 'index.html': '' } }));
  const agent = planner({ paceOf, refactor, chat });
  const tracker = fakeTracker();
  const exec = async (argv) => {
    if (argv.includes('create')) {
      await sleep(issueMs);
    }
    return tracker.exec(argv);
  };
  const restoreClaude = standInClaude();
  const server = await startServer({ root, home, port: 0, spawn: agent.spawn, exec });
  await server.loaded?.();
  const close = async () => {
    await server.close();
    restoreClaude();
    removeLater(home);
  };
  return { ...agent, server, tracker, root, home, close, url: server.url.replace(/\/$/u, '') };
}
