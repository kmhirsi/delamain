import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { scene, walkFiles, writeRepo, writeSceneFiles } from '../journeys/demo.mjs';
import { PLAN_TOOL } from '../mcp/plan-mcp.mjs';
import { startServer } from '../webui/server/webui-server.mjs';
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
      { name: 'Switch to the dark theme', change: 'extend', note: 'Settings gets a switch with Light, Dark and System.' },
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

const CHECKS = [{ id: 'switch', kind: 'present', text: 'The theme switch shows.', a: { role: 'button', name: 'Dark' } }];

const mockup = (name) => readFileSync(new URL(`../journeys/mockups/${name}.html`, import.meta.url), 'utf8');

const fence = (kind, text) => `\`\`\`${kind}\n${text}\n\`\`\``;
const answered = (text) => [{ type: 'result', result: text }];
const asked = (input) => [{ type: 'ask', input }, { type: 'result', result: 'Asked.' }];

const FILES = ['docs/MAP.md', 'src/app.js', 'src/theme.js', 'src/settings.js', 'src/store.js', 'docs/STORIES.md'];

const TURNS = [
  ['checks', /^Write the checks of version/u, () => answered(fence('json', JSON.stringify(CHECKS)))],
  ['draw', /^Draw one mockup/u, (text) => answered(fence('html', mockup(/"title": "Settings/u.test(text) ? 'settings' : 'notes')))],
  ['design', /^Say what this feature changes/u, () => answered(fence('json', JSON.stringify(DESIGN)))],
  ['code', /^The owner approved the scope and what it changes/u, () => answered(fence('json', JSON.stringify(CODE)))],
  ['tickets', /TICKETS:/u, () => asked({ questions: [], draft: { ...SCOPE, tickets: TICKETS } })],
  ['round-1', /IDEA:/u, () => asked({ questions: ROUNDS[0], outline: outline(0) })],
  ['scope', /contrast/u, () => asked({ questions: [], outline: outline(3), draft: SCOPE })],
  ['round-2', /./u, () => asked({ questions: ROUNDS[1], outline: outline(2) })],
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

export function planner({ paceOf = () => 0 } = {}) {
  const turns = [];
  const gates = new Map();
  const failing = new Map();
  const play = async (child, message, root) => {
    const [name, , answer] = TURNS.find(([, when]) => when.test(message));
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
    hold: (name) => gates.set(name, Promise.withResolvers()),
    release: (name) => {
      gates.get(name)?.resolve();
      gates.delete(name);
    },
    failNext: (name, times = 1) => failing.set(name, times),
  };
}

export async function planWalk({ paceOf, issueMs = 0 } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-walk-'));
  const root = writeRepo(home);
  writeSceneFiles(root, Object.assign(scene('empty', root), { walks: { ...walkFiles(false), 'index.html': '' } }));
  const agent = planner({ paceOf });
  const tracker = fakeTracker();
  const exec = async (argv) => {
    if (argv.includes('create')) {
      await sleep(issueMs);
    }
    return tracker.exec(argv);
  };
  const server = await startServer({ root, home, port: 0, spawn: agent.spawn, exec });
  await server.loaded?.();
  const close = async () => {
    await server.close();
    removeLater(home);
  };
  return { ...agent, server, tracker, root, home, close, url: server.url.replace(/\/$/u, '') };
}
