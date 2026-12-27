import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { killTree } from '../../runner/interface-processes.mjs';
import { rulesFound, rulesGiven, tryRule } from './setup-rules.mjs';

function repo(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'setup-rules-'));
  t.after(() => removeLater(root));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const commands = (root) => rulesFound(root).map((rule) => `${rule.name}: ${rule.command}`);

const scripts = (all) => JSON.stringify({ scripts: all });

void test('the rules are the checks a repo has already, in its own words, for each kind of repo', (t) => {
  const cases = [
    [{ 'package.json': scripts({ lint: 'eslint .', test: 'vitest' }) }, ['Lint: npm run lint', 'Tests: npm run test']],
    [
      { 'package.json': scripts({ 'test:unit': 'x', test: 'y', typecheck: 'tsc' }), 'yarn.lock': '' },
      ['Types: yarn typecheck', 'Tests: yarn test:unit'],
    ],
    [{ 'package.json': scripts({ test: 'echo "Error: no test specified" && exit 1' }) }, []],
    [{ 'package.json': '{ broken' }, []],
    [{ 'pyproject.toml': '[tool.ruff]\n[tool.pytest]' }, ['Lint: ruff check .', 'Tests: python -m pytest']],
    [{ 'go.mod': 'module x' }, ['Lint: go vet ./...', 'Tests: go test ./...']],
    [{ 'App.csproj': '' }, ['Tests: dotnet test']],
    [{ Makefile: 'test:\n\tcc x.c\n' }, ['Tests: make test']],
    [{ 'go.mod': 'module x', Makefile: 'test:\n' }, ['Lint: go vet ./...', 'Tests: go test ./...']],
    [{ 'README.md': '#' }, []],
  ];
  for (const [files, wanted] of cases) {
    assert.deepEqual(commands(repo(t, files)), wanted, JSON.stringify(files));
  }
});

void test('the rules a person gives are kept, and an empty or many-line command is refused', () => {
  assert.deepEqual(rulesGiven([{ name: ' Tests ', command: ' npm test ', on: false }, { command: 'x' }]), [
    { name: 'Tests', command: 'npm test', from: null, on: false },
    { name: 'Check', command: 'x', from: null, on: true },
  ]);
  for (const bad of [null, 'npm test', [{ command: '' }], [{ command: 'a\nb' }], [{ command: 'x'.repeat(301) }]]) {
    assert.equal(rulesGiven(bad), null);
  }
});

void test('a rule that is tried says if it passes, what it said when not, and when its tool is missing', async (t) => {
  const root = repo(t, { 'ok.js': '', 'bad.js': 'console.error("2 lint errors"); process.exit(1)' });
  const [good, bad, gone] = await Promise.all(
    ['node ok.js', 'node bad.js', 'no-such-tool-of-delamain --check'].map(async (command) =>
      tryRule(root, { command }),
    ),
  );
  assert.deepEqual([good.ok, good.tail], [true, '']);
  assert.deepEqual([bad.ok, bad.missing, bad.tail], [false, false, '2 lint errors']);
  assert.deepEqual([gone.ok, gone.missing], [false, true]);
});

void test('Stop does not wait for the command to end', async (t) => {
  const root = repo(t, { 'ever.js': 'setInterval(() => {}, 1000)' });
  const stop = new AbortController();
  const killed = [];
  const tried = tryRule(
    root,
    { command: 'node ever.js' },
    { signal: stop.signal, kill: (child) => killed.push(child) },
  );
  stop.abort();
  assert.equal(await tried, null);
  assert.deepEqual([killed.length, killed[0].exitCode], [1, null]);
  await killTree(killed[0]);
});

void test('a rule that runs can be stopped, and one that never ends is stopped by itself', async (t) => {
  const root = repo(t, { 'ever.js': 'setInterval(() => {}, 1000)' });
  const stop = new AbortController();
  const stopped = tryRule(root, { command: 'node ever.js' }, { signal: stop.signal });
  const late = tryRule(root, { command: 'node ever.js' }, { timeout: 300 });
  const lines = [];
  await tryRule(root, { command: 'node -p 40+2' }, { says: (line) => lines.push(line) });
  stop.abort();
  assert.deepEqual(lines, ['42']);
  assert.equal(await stopped, null);
  assert.match((await late).tail, /did not end in time/u);
});
