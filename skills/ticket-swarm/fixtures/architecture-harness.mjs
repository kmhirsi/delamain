// The fixture repo of the architecture record tests: a small game with a map doc, a stories doc and a glossary,
// built in a temp dir with real commits. It holds each case of the record once:
// - a use around an interface: `webui/play.mjs` imports `saves/store.mjs`, an inner file of Saves;
// - a part with no interface: Rendering, which Web UI uses;
// - a rule break: `cli/export.mjs` uses `webui/hud.mjs` of Web UI, a top (a surface and no interface);
// - a cycle: Physics uses Rendering and Rendering uses Physics;
// - a hidden pair: `saves/format.mjs` and `rendering/palette.mjs` change together in three commits, with no import;
// - a name offered and used by no part: `exportSave` of `saves/index.mjs`;
// - a story with no path: `Share a save` has no steps;
// - a step that cannot reach the next: in `Play a level`, `rendering/draw.mjs` does not import `webui/hud.mjs`;
// - a surface with no story: the `game export` command of Command line;
// - a file not on the map: `tools/stray.mjs`;
// - a scattered area: Settings, with files in four folders;
// - a part named with an avoided word: Helpers (the glossary says Tool, avoid Helpers).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** The environment of git with no GIT_* variable, so it works on the temp repo also inside a commit hook. */
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', env: ENV }).trim();

export const MAP = `# Game map

## Web UI

The pages a player sees in the browser.
Surface: the browser page (#play)

- **Play screen**: Runs one level of the game. Surface: the Play view (#play). \`webui/play.mjs\` (the screen of a level), \`webui/hud.mjs\` (the score and the lives)
- **Settings**: The options of the player, kept with the saves. \`webui/settings.mjs\`, \`saves/settings-store.mjs\`, \`rendering/settings-view.mjs\`, \`helpers/settings-defaults.mjs\`

## Command line

The commands of the game in a terminal.
Surface: game export

- **Export command**: Writes a save as a file. \`cli/export.mjs\`

## Saves

Keeps each save of a player on disk.
Interface: \`saves/index.mjs\`
Contract: files on disk, saves/format.mjs, for Command line

- **Save store**: Reads and writes the saves. \`saves/index.mjs\` (the names Saves offers), \`saves/store.mjs\`, \`saves/format.mjs\` (the file format of a save)

## Rendering

Draws the level on the canvas.

- **Draw**: Draws each frame. \`rendering/\`

## Physics

Moves the player and finds the hits.
Interface: \`physics/index.mjs\`

- **Motion**: Steps the world. \`physics/*.mjs\`

## Helpers

Small functions that the other parts share.
Interface: \`helpers/index.mjs\`

- **Numbers**: Clamps and rounds numbers. \`helpers/index.mjs\`, \`helpers/clamp.mjs\`
`;

export const STORIES = `# Stories

## In the Web UI

Part: Web UI

### Play a level

The player starts a level and sees the score.

1. The player presses Play. \`webui/play.mjs\` Frame: The play screen with the Play button
2. The level is drawn. \`rendering/draw.mjs\` Frame: The level on the canvas
3. The score shows. \`webui/hud.mjs\` Frame: The score at the top

### Save a game

The player saves the game and finds it in the list.

1. The player presses Save. \`webui/play.mjs\` Frame: The Save button
2. The save is written. \`saves/store.mjs\`

### Share a save

The player sends a save to a friend.
`;

export const GLOSSARY = `# Game

## Language

**Save**:
The state of one game of a player, kept on disk.
_Avoid_: Snapshot, slot

**Level**:
One map the player plays from start to end.
_Avoid_: Stage

**Tool**:
A small shared function with no state.
_Avoid_: Helpers, utils
`;

/** The files of the first commit, with their text. */
const FILES = {
  'README.md': '# Game\n\nA small game.\n',
  'webui/play.mjs': [
    "import { draw } from '../rendering/draw.mjs';",
    "import { writeRecord } from '../saves/store.mjs';",
    "import { step } from '../physics/index.mjs';",
    '',
    'export function play(world) {',
    '  draw(step(world));',
    '  writeRecord(world);',
    '}',
    '',
  ].join('\n'),
  'webui/hud.mjs': 'export const score = (world) => `Score ${world.score}`;\n',
  'webui/settings.mjs': 'export const settings = () => ({ sound: true });\n',
  'cli/export.mjs': [
    "import { score } from '../webui/hud.mjs';",
    "import { loadSave } from '../saves/index.mjs';",
    '',
    'export const exportSave = (name) => `${score(loadSave(name))} ${name}`;',
    '',
  ].join('\n'),
  'saves/index.mjs': [
    "export { readRecord as loadSave, writeRecord as writeSave } from './store.mjs';",
    '',
    'export function exportSave(name) {',
    '  return name;',
    '}',
    '',
  ].join('\n'),
  'saves/store.mjs': [
    "import { encode } from './format.mjs';",
    '',
    'const records = new Map();',
    'export const readRecord = (name) => records.get(name);',
    'export const writeRecord = (world) => records.set(world.name, encode(world));',
    '',
  ].join('\n'),
  'saves/format.mjs': 'export const encode = (value) => JSON.stringify(value);\n',
  'saves/settings-store.mjs': 'export const readSettings = () => ({ sound: true });\n',
  'rendering/draw.mjs': [
    "import { bounds } from '../physics/index.mjs';",
    "import { clamp } from '../helpers/index.mjs';",
    '',
    'export function draw(world) {',
    '  return clamp(bounds(world).width, 0, 100);',
    '}',
    '',
  ].join('\n'),
  'rendering/palette.mjs': "export const palette = ['black', 'white'];\n",
  'rendering/settings-view.mjs': 'export const settingsView = (settings) => Object.keys(settings);\n',
  'physics/index.mjs': [
    "import { draw } from '../rendering/draw.mjs';",
    '',
    'export const bounds = (world) => ({ width: world.width ?? 10 });',
    'export const step = (world) => ({ ...world, frame: draw(world) });',
    '',
  ].join('\n'),
  'helpers/index.mjs': "export { clamp } from './clamp.mjs';\n",
  'helpers/clamp.mjs': 'export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));\n',
  'helpers/settings-defaults.mjs': 'export const defaults = { sound: true };\n',
  'tools/stray.mjs': '// A script that no area of the map holds.\nexport const stray = true;\n',
  'docs/MAP.md': MAP,
  'docs/STORIES.md': STORIES,
  'GLOSSARY.md': GLOSSARY,
};

function write(root, file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

/**
 * The fixture repo in a temp dir, on branch `main`, with its history: a first commit of all files, then three
 * commits that change `saves/format.mjs` and `rendering/palette.mjs` together. `sha` is the last commit.
 * @param {{ map?: boolean }} [options] With `map: false` the repo has no map doc.
 * @returns {{ root: string, sha: string, cleanup: () => void }}
 */
export function makeArchitectureRepo({ map = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'architecture-'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'fixture@example.com');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  for (const [file, text] of Object.entries(FILES)) {
    if (map || file !== 'docs/MAP.md') {
      write(root, file, text);
    }
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', 'The game');
  for (const n of [1, 2, 3]) {
    // Each version has its own size: git can miss a same-size rewrite within the second of the last commit.
    write(root, 'saves/format.mjs', `${FILES['saves/format.mjs']}export const VERSION = ${'1'.repeat(n)};\n`);
    write(root, 'rendering/palette.mjs', `${FILES['rendering/palette.mjs']}export const SHADES = ${'2'.repeat(n)};\n`);
    git(root, 'add', '--', 'saves/format.mjs', 'rendering/palette.mjs');
    git(root, 'commit', '-q', '--no-verify', '-m', `Format and palette ${n}`);
  }
  const sha = git(root, 'rev-parse', 'HEAD');
  // A test's cleanup hook: when it throws, the later hooks do not run, and a server they close keeps the test file
  // alive. On Windows a git still running in `root` makes the removal fail.
  const cleanup = () => {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // The temp folder stays.
    }
  };
  return { root, sha, cleanup };
}
