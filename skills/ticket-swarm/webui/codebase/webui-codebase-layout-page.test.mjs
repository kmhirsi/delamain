// The page command of the Codebase layout (#230): the page it writes of this repo and of a grown fixture, read at the
// window of the ticket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { architectureOf } from '../../health/architecture/architecture.mjs';
import { execFile } from '../../health/index.mjs';
import { layoutPage } from './webui-codebase-layout-page.mjs';
import { layoutWorld } from '../v2/views/codebase/codebase-layout.mjs';
import { closeBrowser, launchBrowser } from '../../fixtures/browser.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..', '..');
const PAGE = path.join(HERE, 'webui-codebase-layout-page.mjs');

const filesOf = (world) =>
  world.parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((file) => ({ ...file, part, area }))));

const MAP_READ = (world) => world.parts.some((part) => part.name !== 'Not on the map');
const NO_MAP = 'this repo has no part but Not on the map: its docs/MAP.md is not read';

/** This repo at the checked-out commit, so its docs/MAP.md (after #253) is read and not the one of main. */
let repoSnapshot;
async function thisRepo() {
  if (!repoSnapshot) {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
    repoSnapshot = await architectureOf(REPO, { exec: execFile, sha });
  }
  return structuredClone(repoSnapshot);
}

test('the page command writes a page of this repo with an SVG in both themes', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'codebase-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'layout.html');
  execFileSync(process.execPath, [PAGE, '--out', out], { cwd: REPO, stdio: 'pipe', timeout: 50e3 });
  const html = readFileSync(out, 'utf8');
  assert.match(html, /<html/i);
  assert.match(html, /<svg/i);
  assert.match(html, /dark/i, 'the page has the dark theme');
  assert.match(html, /light/i, 'the page has the light theme');
  assert.ok(html.includes('skills/ticket-swarm/'), 'the page shows the files of this repo');
});

test('this repo fitted to 1440x900 shows each part name at 12 px or more, the world between 4:3 and 2:1', async () => {
  const snapshot = await thisRepo();
  const world = layoutWorld(snapshot);
  assert.ok(MAP_READ(world), NO_MAP);
  const css = layoutPage(world, snapshot).match(/\.part-name\s*\{[^}]*font-size:\s*([\d.]+)px/);
  const namePx = css ? Number(css[1]) : 15;
  const scale = Math.min(1440 / world.width, 900 / world.height);
  assert.ok(
    namePx * scale >= 12,
    `a part name is ${(namePx * scale).toFixed(1)} px on screen (world ${world.width}x${world.height})`,
  );
  const aspect = world.width / world.height;
  assert.ok(aspect >= 4 / 3 - 1e-9 && aspect <= 2 + 1e-9, `the world is ${aspect.toFixed(2)}:1`);
});

/** The window of the ticket. */
const WINDOW = { width: 1440, height: 900 };

/**
 * Run in the page: for each name its largest size on screen among the texts that read it and are wholly in the window
 * with nothing over them, and how many shapes of the map reach out of the window.
 */
function seenOnScreen(names) {
  const { innerWidth, innerHeight } = window;
  const within = (r) => r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  const sizeSeen = (el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (r.height === 0 || !within(r) || !hit?.closest('svg')) {
      return 0;
    }
    return (parseFloat(getComputedStyle(el).fontSize) * r.height) / el.getBBox().height;
  };
  const texts = [...document.querySelectorAll('svg text')];
  const shapes = [...document.querySelectorAll('svg rect')];
  return {
    sizes: names.map((name) => [name, Math.max(0, ...texts.filter((el) => el.textContent === name).map(sizeSeen))]),
    shapes: shapes.length,
    cut: shapes.filter((el) => !within(el.getBoundingClientRect())).length,
  };
}

test('the page of this repo in a 1440x900 window shows the whole map, each part name at 12 px or more', async (t) => {
  const snapshot = await thisRepo();
  const world = layoutWorld(snapshot);
  assert.ok(MAP_READ(world), NO_MAP);
  const browser = await launchBrowser();
  t.after(() => closeBrowser(browser));
  const page = await browser.newPage({ viewport: WINDOW });
  await page.setContent(layoutPage(world, snapshot));
  const seen = await page.evaluate(
    seenOnScreen,
    world.parts.map((part) => part.name),
  );
  assert.ok(seen.shapes >= world.parts.length, 'the map is drawn');
  assert.equal(seen.cut, 0, `${seen.cut} of ${seen.shapes} shapes of the map are cut off by the window`);
  const small = seen.sizes.filter(([, px]) => px < 12 - 0.05).map(([name, px]) => `${name}: ${px.toFixed(1)} px`);
  assert.deepEqual(small, [], 'each part name is in the window, uncovered, at 12 px or more (0 px: not seen)');
});

/** Files per area of the files a grown fixture gains. */
const AREA_FILES = 8;

/**
 * The snapshot of the fixture repo grown to `count` files or more of `lines` lines each, shared out over its parts in
 * new areas of the map.
 */
async function grownSnapshot(count, lines) {
  const repo = makeArchitectureRepo();
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', args, { cwd: repo.root, stdio: 'pipe', env });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
    writeFileSync(path.join(repo.root, file), text);
  };
  try {
    const [intro, ...sections] = MAP.split(/(?=^## )/m);
    const dirs = ['webui', 'cli', 'saves', 'rendering', 'physics', 'helpers'];
    assert.equal(sections.length, dirs.length, 'one folder for each part of the fixture map');
    const areas = sections.map(() => []);
    for (let i = 0; i < count; i++) {
      const p = i % dirs.length;
      const n = Math.floor(i / dirs.length / AREA_FILES);
      // The globs of the fixture map already hold these two folders, so their new files carry their own prefix.
      const file = `${dirs[p]}-more/${n}/file-${i}.mjs`;
      areas[p][n] = `- **Extra ${dirs[p]} ${n}**: More of the part. \`${dirs[p]}-more/${n}/\`\n`;
      write(file, Array.from({ length: lines }, (_, line) => `export const v${line} = ${line};\n`).join(''));
    }
    write('docs/MAP.md', intro + sections.map((text, p) => `${text.trimEnd()}\n${areas[p].join('')}\n`).join(''));
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'The game grows');
    return await architectureOf(repo.root, { exec: execFile });
  } finally {
    repo.cleanup();
  }
}

/** The page of the snapshot in the window of the ticket shows the whole map, each part name at 12 px or more. */
async function assertNamesReadable(t, snapshot) {
  const world = layoutWorld(structuredClone(snapshot));
  const browser = await launchBrowser();
  t.after(() => closeBrowser(browser));
  const page = await browser.newPage({ viewport: WINDOW });
  await page.setContent(layoutPage(world, snapshot));
  const seen = await page.evaluate(
    seenOnScreen,
    world.parts.map((part) => part.name),
  );
  assert.equal(seen.cut, 0, `${seen.cut} of ${seen.shapes} shapes of the map are cut off by the window`);
  const small = seen.sizes.filter(([, px]) => px < 12 - 0.05).map(([name, px]) => `${name}: ${px.toFixed(1)} px`);
  assert.deepEqual(small, [], 'each part name is in the window, uncovered, at 12 px or more (0 px: not seen)');
}

test('this repo with 25% more files shows each part name at 12 px or more at 1440x900', async (t) => {
  const snapshot = await thisRepo();
  assert.ok(MAP_READ(layoutWorld(structuredClone(snapshot))), NO_MAP);
  // Every fourth file once more, in the same part and area.
  const more = snapshot.files
    .filter((_, i) => i % 4 === 0)
    .map((file) => Object.assign(structuredClone(file), { path: file.path.replace(/(\.[^./]*)?$/, '-more$1') }));
  snapshot.files.push(...more);
  await assertNamesReadable(t, snapshot);
});

test('the fixture repo grown past this one by 25% shows each part name at 12 px or more at 1440x900', async (t) => {
  const own = filesOf(layoutWorld(await thisRepo()));
  const count = Math.ceil(own.length * 1.25);
  const lines = Math.ceil(own.reduce((sum, file) => sum + file.lines, 0) / own.length);
  const snapshot = await grownSnapshot(count, lines);
  assert.ok(filesOf(layoutWorld(structuredClone(snapshot))).length >= count, 'the extra files are laid out');
  await assertNamesReadable(t, snapshot);
});
