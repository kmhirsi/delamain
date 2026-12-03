// POST /pipeline of the Web UI server: the editor of the Agents view checks, shows the diff and saves.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './webui-server.mjs';
import { DEFAULT_PIPELINE, loadPipeline, resolvePipeline, validatePipeline } from '../runner/pipeline.mjs';

const FIXTURE = fileURLToPath(new URL('../fixtures/webui', import.meta.url));
const SWARM = fileURLToPath(new URL('../swarm.mjs', import.meta.url));
const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer', 'ui-reviewer'];

const git = (root, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: root,
    encoding: 'utf8',
  });

const fileOf = (root) => path.join(root, 'docs', 'agents', 'pipeline.json');
const textOf = (root) => (existsSync(fileOf(root)) ? readFileSync(fileOf(root), 'utf8') : null);
const stringify = (pipeline) => `${JSON.stringify(pipeline, null, 2)}\n`;

const remove = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** A copy of the fixture with the agent definitions; `file` is its pipeline file. */
function repo(file) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-save-'));
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm: {} }));
  for (const name of AGENTS) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `---\nname: ${name}\n---\n`);
  }
  if (file) {
    writeFileSync(fileOf(root), stringify(file));
  }
  return root;
}

/** The fake `exec`: each command ends well. */
const exec = async () => {
  await Promise.resolve();
  return { code: 0, out: '' };
};

/** The fake `spawn`: a save starts no process. */
function spawn() {
  throw new Error('the test starts no process');
}

/** A server on a repo, with a fake `exec` and `spawn`. It closes before its folders go away. */
async function serve(t, file) {
  const root = repo(file);
  const home = mkdtempSync(path.join(tmpdir(), 'webui-pipeline-home-'));
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => {
    server.close();
    remove(root);
    remove(home);
  });
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  return { root, url };
}

/** POST /pipeline as the Web UI page does. A string `body` goes as it is. */
async function post(url, body, headers = {}) {
  const response = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10e3),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // A refusal may have no JSON body.
  }
  return { status: response.status, json };
}

const stageOf = (p, kind) => p.stages.find((s) => s.kind === kind);

/** The default pipeline with a second reviewer. */
function withReviewer() {
  const p = structuredClone(DEFAULT_PIPELINE);
  stageOf(p, 'review').agents.push({ role: 'ui', agent: 'ui-reviewer' });
  return p;
}

/** The answer is 200 with no errors and a diff text. */
function assertClean({ status, json }) {
  assert.equal(status, 200, JSON.stringify(json));
  assert.deepEqual(json.errors, []);
  assert.equal(typeof json.diff, 'string');
}

void test('a dry run returns the diff and writes nothing', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t, DEFAULT_PIPELINE);
  const before = textOf(root);
  const answer = await post(url, { pipeline: withReviewer(), dryRun: true });
  assertClean(answer);
  assert.match(answer.json.diff, /^\+.*ui-reviewer/mu);
  assert.equal(textOf(root), before);
});

void test('a dry run in a repo with no file creates no file', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t);
  const answer = await post(url, { pipeline: withReviewer(), dryRun: true });
  assertClean(answer);
  assert.match(answer.json.diff, /^\+.*ui-reviewer/mu);
  assert.equal(textOf(root), null);
});

void test('the diff shows a removed agent', { timeout: 30e3 }, async (t) => {
  const { url } = await serve(t, withReviewer());
  const answer = await post(url, { pipeline: DEFAULT_PIPELINE, dryRun: true });
  assertClean(answer);
  assert.match(answer.json.diff, /^-.*ui-reviewer/mu);
});

void test('a save writes the file and does not commit it', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t, DEFAULT_PIPELINE);
  // The git repo comes after the start: the server then reads no remote.
  git(root, 'init', '-q');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'add', 'docs', '.claude/agents');
  git(root, 'commit', '-q', '-m', 'start');
  const head = git(root, 'rev-parse', 'HEAD');
  const pipeline = withReviewer();
  const answer = await post(url, { pipeline, dryRun: false });
  assertClean(answer);
  assert.match(answer.json.diff, /^\+.*ui-reviewer/mu);
  assert.deepEqual(JSON.parse(textOf(root)).stages, pipeline.stages);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');
  assert.equal(git(root, 'diff', '--name-only').trim(), 'docs/agents/pipeline.json');
});

void test('a save in a repo with no file creates it', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t);
  assertClean(await post(url, { pipeline: withReviewer(), dryRun: false }));
  assert.deepEqual(loadPipeline(root).stages, withReviewer().stages);
});

void test('a saved reviewer is used by the next run', { timeout: 60e3 }, async (t) => {
  const { root, url } = await serve(t);
  assertClean(await post(url, { pipeline: withReviewer(), dryRun: false }));
  const loaded = loadPipeline(root);
  assert.deepEqual(validatePipeline(loaded, root), []);
  const resolved = resolvePipeline(loaded, { body: 'A ticket.', labels: [] });
  assert.deepEqual(
    stageOf(resolved, 'review').agents.map((a) => a.agent),
    ['swarm-reviewer', 'ui-reviewer'],
  );
  git(root, 'init', '-q');
  const shown = spawnSync(process.execPath, [SWARM, 'pipeline', 'show'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30e3,
  });
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /ui-reviewer/u);
});

/** Each edit that makes the pipeline invalid, with the field that the page must mark. */
const INVALID = [
  [
    'an agent with no definition',
    (p) => {
      stageOf(p, 'review').agents.push({ role: 'ghost', agent: 'no-such-agent' });
    },
    /^stages\[3\]\.agents\[1\]\.agent$/u,
  ],
  [
    'a role used twice',
    (p) => {
      stageOf(p, 'review').agents.push({ role: 'coder', agent: 'ui-reviewer' });
    },
    /^stages\[3\]\.agents\[1\]\.role$/u,
  ],
  [
    'no review stage',
    (p) => {
      p.stages = p.stages.filter((s) => s.kind !== 'review');
    },
    /^stages/u,
  ],
  [
    'a review stage with no agent',
    (p) => {
      stageOf(p, 'review').agents = [];
    },
    /^stages\[3\]\.agents/u,
  ],
  [
    'a check stage after land',
    (p) => {
      p.stages.push(p.stages.splice(2, 1)[0]);
    },
    /^stages/u,
  ],
  [
    'an unknown field',
    (p) => {
      stageOf(p, 'gates').script = 'rm -rf .';
    },
    /^stages\[2\]\.script$/u,
  ],
];

for (const [name, edit, field] of INVALID) {
  void test(`the server refuses ${name} and names the field`, { timeout: 30e3 }, async (t) => {
    const { root, url } = await serve(t, DEFAULT_PIPELINE);
    const before = textOf(root);
    const pipeline = structuredClone(DEFAULT_PIPELINE);
    edit(pipeline);
    for (const dryRun of [true, false]) {
      const { json, status } = await post(url, { pipeline, dryRun });
      assert.ok(status < 500, `status ${status}`);
      assert.ok(
        json?.errors?.some((e) => field.test(e.field) && e.message),
        `no error on ${field}: ${status} ${JSON.stringify(json)}`,
      );
      assert.equal(textOf(root), before);
    }
  });
}

void test('the server refuses a body that holds no pipeline', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t, DEFAULT_PIPELINE);
  const before = textOf(root);
  const bad = [
    'not json',
    'null',
    '[]',
    { dryRun: false },
    { pipeline: null, dryRun: false },
    { pipeline: 'x', dryRun: false },
    { pipeline: [], dryRun: false },
    { pipeline: {}, dryRun: false },
  ];
  for (const body of bad) {
    const { status, json } = await post(url, body);
    const refused = (status >= 400 && status < 500) || (status === 200 && json?.errors?.length > 0);
    assert.ok(refused, `${JSON.stringify(body)}: ${status} ${JSON.stringify(json)}`);
    assert.equal(textOf(root), before, JSON.stringify(body));
  }
});

void test('a page of another origin cannot save', { timeout: 30e3 }, async (t) => {
  const { root, url } = await serve(t, DEFAULT_PIPELINE);
  const before = textOf(root);
  const body = { pipeline: withReviewer(), dryRun: false };
  const { status } = await post(url, body, { origin: 'http://evil.example' });
  assert.ok(status >= 400 && status < 500, `status ${status}`);
  assert.equal(textOf(root), before);
});
