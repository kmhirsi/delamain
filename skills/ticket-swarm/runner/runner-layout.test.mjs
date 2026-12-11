// Layout tests for the runner modules moved into skills/ticket-swarm/runner/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RUNNER_DIR = import.meta.dirname;
const SKILL_DIR = path.resolve(RUNNER_DIR, '..');
const REPO = path.resolve(SKILL_DIR, '..', '..');
const WEBUI_DIR = path.join(SKILL_DIR, 'webui');
const SWARM = path.join(SKILL_DIR, 'swarm.mjs');

// The Command line part (ADR 0009) sits at the root: its entrypoints and the tests that import them.
const TOP_FILES = [
  'SKILL.md',
  'codebase-layout.test.mjs',
  'drain.test.mjs',
  'swarm.mjs',
  'webui-slots.test.mjs',
  'webui.mjs',
  'webui.test.mjs',
];
const TOP_DIRS = ['agent-streams', 'fixtures', 'health', 'journeys', 'mcp', 'providers', 'runner', 'vendor', 'webui'];

const MOVED = [
  ...`agentrun agents ask backup base catchup commands debug decisions deps errors findings gates gc guard history ladder
  land lock loop manual merge optimizer optimizer-apply optimizer-gate optimizer-run options pause pause-gate
  peers pipeline pipeline-copy pipeline-profiles pipeline-schema pipeline-text proc restart review schemas
  sharedinstall signal stale start text ticket verdict watch worktrees`
    .split(/\s+/u)
    .map((name) => `${name}.mjs`),
  'pipeline.schema.json',
  ...`backup decisions deps gates guard.e2e history.e2e land merge optimizer-apply optimizer-loop.e2e optimizer
  pause peers pipeline-copy.e2e pipeline-ladder.e2e pipeline-profiles.e2e pipeline-stages.e2e pipeline-work.e2e pipeline
  review run-provider.e2e stale`
    .split(/\s+/u)
    .map((name) => `${name}.test.mjs`),
];

/** All .mjs files under `dir`, recursively, without vendored code and fixtures. */
function sources(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'vendor', 'fixtures'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

/** Resolved targets of the relative import/export statements and literal dynamic imports of `file`. */
function imports(file) {
  const source = readFileSync(file, 'utf8');
  const patterns = [
    /^(?:import|export)\s(?:[^'";]*?\sfrom\s)?\s*['"](\.{1,2}\/[^'"]+)['"]/gmu,
    /(?<![\w'"`.])await import\(\s*['"](\.{1,2}\/[^'"]+)['"]/gu,
  ];
  return patterns.flatMap((re) =>
    [...source.matchAll(re)].map((m) => ({ spec: m[1], target: path.resolve(path.dirname(file), m[1]) })),
  );
}

test('the skill root holds only the entrypoints, their tests and the domain folders', () => {
  const entries = readdirSync(SKILL_DIR, { withFileTypes: true }).filter((e) => e.name !== 'node_modules');
  const names = (isDir) =>
    entries
      .filter((e) => e.isDirectory() === isDir)
      .map((e) => e.name)
      .toSorted();
  assert.deepEqual(names(false), TOP_FILES.toSorted());
  assert.deepEqual(names(true), TOP_DIRS);
});

test('the runner modules and their tests live under runner/', () => {
  const missing = MOVED.filter((name) => !existsSync(path.join(RUNNER_DIR, name)));
  assert.deepEqual(missing, []);
});

test('nothing under runner/ imports from webui/', () => {
  const found = sources(RUNNER_DIR).flatMap((file) =>
    imports(file)
      .filter(({ target }) => target.startsWith(WEBUI_DIR + path.sep))
      .map(({ spec }) => `${path.basename(file)}: ${spec}`),
  );
  assert.deepEqual(found, []);
});

test('every relative import in the skill and bin/ resolves', () => {
  const broken = [...sources(SKILL_DIR), ...sources(path.join(REPO, 'bin'))].flatMap((file) =>
    imports(file)
      .filter(({ target }) => !existsSync(target))
      .map(({ spec }) => `${path.relative(REPO, file)}: ${spec}`),
  );
  assert.deepEqual(broken, []);
});

test('swarm.mjs stays a runnable entrypoint that prints its help', () => {
  const out = execFileSync(process.execPath, [SWARM, '--help'], { encoding: 'utf8', cwd: REPO });
  assert.match(out, /swarm\.mjs: ticket swarm runner/u);
});

test('importing swarm.mjs does not run the CLI', () => {
  const code = `await import(${JSON.stringify(pathToFileURL(SWARM).href)});`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd: REPO });
  assert.equal(out, '');
});
