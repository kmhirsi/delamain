// Layout tests for the Web UI moved into skills/ticket-swarm/webui/.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WEBUI_DIR = import.meta.dirname;
const SKILL_DIR = path.resolve(WEBUI_DIR, '..');
const REPO = path.resolve(SKILL_DIR, '..', '..');
const SELF = import.meta.filename;
const ENTRY = path.join(SKILL_DIR, 'webui.mjs');

/** All .mjs files below `dir`, except this test file. */
function sources(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (entry.name.endsWith('.mjs') && full !== SELF) out.push(full);
  }
  return out;
}

const help = (...args) =>
  execFileSync(process.execPath, [...args, '--help'], { cwd: REPO, encoding: 'utf8', timeout: 30_000 });

test('only the thin entrypoint stays at the skill root', () => {
  const left = readdirSync(SKILL_DIR).filter((name) => /^webui(-.*\.mjs|.*\.test\.mjs)$/u.test(name));
  assert.deepEqual(left, [], 'Web UI files still at the skill root');
  assert.ok(!existsSync(path.join(SKILL_DIR, 'v2')), 'v2/ still at the skill root');
  assert.ok(existsSync(ENTRY), 'webui.mjs entrypoint is gone');
});

test('the backend modules, v2 client and test suites live under webui/', () => {
  const moved = [
    'webui-server.mjs',
    'webui-shot.mjs',
    'webui-routes.mjs',
    'webui.test.mjs',
    'webui-v2.test.mjs',
    'webui-v2-page.test.mjs',
    'webui-model.test.mjs',
    'v2/index.html',
    'v2/router.mjs',
    'v2/views/map.mjs',
  ];
  const missing = moved.filter((name) => !existsSync(path.join(WEBUI_DIR, name)));
  assert.deepEqual(missing, [], 'missing from webui/');
});

test('relative imports of the entrypoint, webui/, the rest of the skill and bin/ resolve', () => {
  // v2/ is browser code: its imports resolve by URL on the server, not by file path.
  const v2 = path.join(WEBUI_DIR, 'v2') + path.sep;
  const files = [...sources(SKILL_DIR), ...sources(path.join(REPO, 'bin'))].filter((file) => !file.startsWith(v2));
  const broken = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    // Statements at the start of a line, so code quoted inside strings is not read as an import.
    const specs = source.matchAll(
      /^(?:(?:import|export)\b[^'";]*?\bfrom\s*|\}\s*from\s*|import\s*)['"](\.{1,2}\/[^'"]+)['"]/gmu,
    );
    for (const [, spec] of specs) {
      if (!existsSync(path.resolve(path.dirname(file), spec))) {
        broken.push(`${path.relative(REPO, file)}: ${spec}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('`delamain webui --help` and `webui.mjs --help` print the usage', () => {
  for (const args of [[path.join(REPO, 'bin', 'cli.mjs'), 'webui'], [ENTRY]]) {
    const out = help(...args);
    assert.match(out, /--port/u);
    assert.match(out, /--shot/u);
  }
});

test('importing the entrypoint exports parseWorktrees and does not run the CLI', async () => {
  const entry = await import(pathToFileURL(ENTRY).href);
  assert.equal(typeof entry.parseWorktrees, 'function');
});
