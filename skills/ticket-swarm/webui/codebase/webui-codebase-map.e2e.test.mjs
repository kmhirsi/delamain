import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { MAP, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { skillText } from '../../health/index.mjs';
import { pageRoutes } from '../server/webui-routes.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const OLD_MAP = MAP.replace('`cli/export.mjs`', '`cli/export.mjs`, `cli/gone.mjs`');
const NEW_MAP = OLD_MAP.replace(', `cli/gone.mjs`', ', `tools/stray.mjs`');

const mapFile = (root) => path.join(root, 'docs', 'MAP.md');
const read = (root) => (existsSync(mapFile(root)) ? readFileSync(mapFile(root), 'utf8') : null);

function repoWith(t, map, files = {}) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  if (map === null) {
    rmSync(mapFile(repo.root));
  } else {
    writeFileSync(mapFile(repo.root), map);
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
    writeFileSync(path.join(repo.root, file), text);
  }
  git(repo.root, 'add', '-A');
  git(repo.root, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'The map of the test');
  return repo.root;
}

function fakeRun(root, next) {
  const calls = [];
  const run = async (options) => {
    calls.push(options);
    const at = options.root ?? options.cwd;
    if (at && path.resolve(at) !== path.resolve(root)) {
      mkdirSync(path.dirname(mapFile(at)), { recursive: true });
      writeFileSync(mapFile(at), next);
    }
    return {
      status: 'pass',
      detail: '',
      findings: [],
      map: next,
      content: next,
      text: next,
      costUsd: 0.42,
    };
  };
  return { run, calls };
}

const status = (root) => git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':!.claude');

async function mapRunOf(options) {
  const { mapRun } = await import('./webui-codebase-map.mjs');
  return mapRun(options);
}

void test('a dry run returns the diff of the map and the cost, and writes nothing', async (t) => {
  const root = repoWith(t, OLD_MAP);
  const { run, calls } = fakeRun(root, NEW_MAP);
  const answer = await mapRunOf({ root, mode: 'update', dryRun: true, run });
  assert.equal(calls.length, 1);
  assert.match(answer.diff, /^\+.*tools\/stray\.mjs/mu);
  assert.match(answer.diff, /^-.*cli\/gone\.mjs/mu);
  assert.equal(typeof answer.cost, 'number');
  assert.ok(answer.cost >= 0);
  assert.equal(answer.draft.changes.file, 'docs/MAP.md');
  assert.ok(answer.draft.parts.length > 0);
  assert.equal(read(root), OLD_MAP);
  assert.equal(status(root), '');
});

void test('accept writes docs/MAP.md; discard, which asks no more, leaves it untouched', async (t) => {
  const root = repoWith(t, OLD_MAP);
  const { run } = fakeRun(root, NEW_MAP);
  await mapRunOf({ root, mode: 'update', dryRun: true, run });
  assert.equal(read(root), OLD_MAP, 'a discarded proposal changes nothing');
  await mapRunOf({ root, mode: 'update', dryRun: false, run });
  assert.equal(read(root).trimEnd(), NEW_MAP.trimEnd());
});

void test('a first map is a dry run with no file, and accept makes docs/MAP.md', async (t) => {
  const root = repoWith(t, null);
  const { run } = fakeRun(root, MAP);
  const answer = await mapRunOf({ root, mode: 'first', dryRun: true, run });
  assert.match(answer.diff, /^\+## Web UI/mu);
  assert.equal(read(root), null);
  await mapRunOf({ root, mode: 'first', dryRun: false, run });
  assert.equal(read(root).trimEnd(), MAP.trimEnd());
});

void test('the first map runs the map-codebase skill on Tier 3', async (t) => {
  const root = repoWith(t, null);
  const { run, calls } = fakeRun(root, MAP);
  await mapRunOf({ root, mode: 'first', dryRun: true, run });
  const [asked] = calls;
  assert.match(String(asked.model), /^tier3$/u);
  const skill = skillText(root, 'map-codebase');
  assert.ok(asked.skill === 'map-codebase' || asked.prompt.includes(skill), 'the run gets the map-codebase skill');
});

void test('an update runs on tier3, as the first map does', async (t) => {
  const root = repoWith(t, OLD_MAP);
  const { run, calls } = fakeRun(root, NEW_MAP);
  await mapRunOf({ root, mode: 'update', dryRun: true, run });
  assert.equal(calls[0].model, 'tier3');
});

void test('an update sends the files to place and to remove and the map as it is, to change nothing else', async (t) => {
  const root = repoWith(t, OLD_MAP);
  const { run, calls } = fakeRun(root, NEW_MAP);
  await mapRunOf({ root, mode: 'update', dryRun: true, run });
  const { prompt } = calls[0];
  for (const line of OLD_MAP.split('\n').filter((one) => one.trim())) {
    assert.ok(prompt.includes(line), `the prompt holds the map line: ${line}`);
  }
  const besideMap = prompt.replace(OLD_MAP.trim(), '');
  assert.match(besideMap, /tools\/stray\.mjs/u);
  assert.match(besideMap, /cli\/gone\.mjs/u);
  assert.match(besideMap, /\bonly\b|other lines?|every other|do not (?:rewrite|change)/iu);
});

void test('health.reviewSkills.map replaces the skill', async (t) => {
  const root = repoWith(t, OLD_MAP, {
    'docs/agents/board.json': JSON.stringify({ health: { reviewSkills: { map: 'own-map' } } }),
    'skills/own-map/SKILL.md': '---\nname: own-map\n---\n\nOWN-MAP-SKILL\n',
  });
  const { run, calls } = fakeRun(root, NEW_MAP);
  await mapRunOf({ root, mode: 'update', dryRun: true, run });
  const [asked] = calls;
  assert.ok(asked.skill === 'own-map' || asked.prompt.includes('OWN-MAP-SKILL'), 'the run gets the own skill');
});

void test('POST /codebase/map is routed and refuses a mode it does not know', async (t) => {
  const root = repoWith(t, OLD_MAP);
  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(418).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = await fetch(`${origin}/codebase/map`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ mode: 'bogus', dryRun: true }),
  });
  assert.notEqual(answer.status, 418, 'the route takes the request');
  assert.ok(answer.status >= 400 && answer.status < 500, `status ${answer.status}`);
  assert.notEqual(answer.status, 404);
  assert.equal(read(root), OLD_MAP);
});

function shardRun(repaired, drop = null) {
  const calls = [];
  const run = async (options) => {
    calls.push(options);
    const { SHARD_SCHEMA, TOP_SCHEMA } = await import('./webui-codebase-shards.mjs');
    if (options.schema === SHARD_SCHEMA) {
      const mine = options.prompt.split(/\n(?:Your files|The files):\n/u)[1] ?? '';
      const files = [...mine.matchAll(/^- (\S+)$/gmu)].map((m) => m[1]).filter((file) => file !== drop);
      const areas = [
        {
          part: 'Core',
          name: 'Core code',
          purpose: 'Does the work.',
          files: files.map((p) => ({ path: p })),
        },
      ];
      return { areas, outside: [], costUsd: 0.01 };
    }
    if (options.schema === TOP_SCHEMA) {
      const areas = [...options.prompt.matchAll(/^- (\S+) \| part:/gmu)].map((m) => m[1]);
      const parts = [{ name: 'Core', purpose: 'The whole tool.', tier: 'back', areas }];
      return { title: 'Map of the test', intro: 'A test repo.', parts, outside: [], costUsd: 0.02 };
    }
    return { status: 'pass', map: repaired, costUsd: 0.03 };
  };
  return { run, calls };
}

void test('a first map in shards runs Tier 1 shards and a Tier 2 top run, and writes nothing', async (t) => {
  const root = repoWith(t, null);
  const { run, calls } = shardRun(MAP);
  const answer = await mapRunOf({ root, mode: 'first', way: 'shards', dryRun: true, run });
  const models = new Set(calls.map((call) => call.model));
  assert.ok(models.has('tier1') && models.has('tier2'), [...models].join(' '));
  assert.ok(!models.has('tier3'), 'no Tier 3 run');
  assert.match(answer.diff, /^\+# Map of the test/mu);
  assert.ok(answer.cost > 0);
  assert.equal(read(root), null);
  assert.equal(status(root), '');
});

void test('a file no shard placed goes to a Tier 1 Update run, and accept writes its map', async (t) => {
  const root = repoWith(t, null);
  const { run, calls } = shardRun(MAP, 'cli/export.mjs');
  await mapRunOf({ root, mode: 'first', way: 'shards', dryRun: true, run });
  const repair = calls.find((call) => call.skill === 'map-codebase');
  assert.ok(repair, 'an Update run follows the shards');
  assert.equal(repair.model, 'tier1');
  assert.match(repair.prompt, /Mode: Update[\s\S]*cli\/export\.mjs/u);
  await mapRunOf({ root, mode: 'first', dryRun: false, run });
  assert.equal(read(root).trimEnd(), MAP.trimEnd());
});

async function failingRun() {
  throw new Error('usage limit');
}

void test('a first map in shards fails when every shard run fails', async (t) => {
  const root = repoWith(t, null);
  await assert.rejects(
    mapRunOf({ root, mode: 'first', way: 'shards', dryRun: true, run: failingRun }),
    /No shard run gave an answer/u,
  );
  assert.equal(read(root), null);
});

void test('POST /codebase/map refuses a way it does not know', async (t) => {
  const root = repoWith(t, null);
  const routes = pageRoutes({ root, orch: {}, changed() {}, saved: async () => {} });
  const server = createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(418).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = await fetch(`${origin}/codebase/map`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ mode: 'first', dryRun: true, way: 'swarm' }),
  });
  assert.equal(answer.status, 400);
  assert.match((await answer.json()).error, /single or shards/u);
});

void test('an ask drafts the change the owner named, even when no file is out of place', async (t) => {
  const root = repoWith(t, MAP);
  const { run, calls } = fakeRun(root, NEW_MAP);
  const answer = await mapRunOf({ root, mode: 'update', dryRun: true, want: 'Split the CLI into two parts.', run });
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /Mode: Change/u);
  assert.match(calls[0].prompt, /<ask>\nSplit the CLI into two parts\.\n<\/ask>/u);
  assert.match(answer.diff, /tools\/stray\.mjs/u);
  assert.equal(read(root), MAP, 'the draft writes nothing');
});

void test('an ask with no map refuses and says to write the map first', async (t) => {
  const root = repoWith(t, null);
  const { run } = fakeRun(root, MAP);
  await assert.rejects(
    mapRunOf({ root, mode: 'update', dryRun: true, want: 'Add a part.', run }),
    /write the map first/u,
  );
});
