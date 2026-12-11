import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { proofDir, writeProof } from '../../runner/demo/proof.mjs';
import { listProofs, proofFile, startDemo } from './webui-proofs.mjs';
import { startServer } from './webui-server.mjs';

const PARENT = 267;
const SECRET = 'TOP-SECRET-OUTSIDE-THE-PROOFS';

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });

/** A repo with branch `parent/267` and a secret file outside the proofs folder. */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'proofs-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  git(root, 'branch', `parent/${PARENT}`);
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'swarm', 'secret.txt'), SECRET);
  writeFileSync(path.join(root, 'secret.txt'), SECRET);
  return { root, head: git(root, 'rev-parse', `parent/${PARENT}`).trim() };
}

function addProof(root, { milestone = 'pr', attempt = 1, verdict = 'PASS', parent = PARENT, head = 'abc1234' } = {}) {
  const dir = proofDir(root, parent, milestone, attempt);
  writeProof(dir, {
    version: 1,
    parent,
    milestone,
    attempt,
    head,
    base: 'def5678',
    startedAt: `2026-12-0${attempt}T10:00:00.000Z`,
    endedAt: `2026-12-0${attempt}T10:05:00.000Z`,
    verdict,
    scenarios: [],
    gaps: [],
  });
  return dir;
}

/** The marker of a demo of milestone `pr`; it runs while it has no `endedAt` and its process lives. */
function marker(root, head, over = {}) {
  const dir = path.join(root, '.tmp-demo', `p${PARENT}-pr`);
  mkdirSync(dir, { recursive: true });
  const fields = { pid: process.pid, parent: PARENT, milestone: 'pr', attempt: 1, head, base: head };
  writeFileSync(
    path.join(dir, 'demo.json'),
    JSON.stringify({ ...fields, startedAt: new Date().toISOString(), ...over }),
  );
}

/** A `spawn` that starts nothing: its child has the pid of this process, so it counts as alive. */
function fakeSpawn() {
  const calls = [];
  const spawn = (command, args = [], options = {}) => {
    calls.push({ command, args: args.map(String), options });
    const child = { pid: process.pid, unref: () => null };
    child.on = (event, listener) => {
      if (event === 'spawn') {
        process.nextTick(listener);
      }
      return child;
    };
    child.once = child.on;
    return child;
  };
  const demos = () => calls.filter((c) => c.args.includes('demo'));
  return { spawn, demos };
}

/** Every object of `value` that has an `attempt`, in order, with the milestone it stands under. */
function attemptsIn(value, milestone = null, out = []) {
  if (value === null || typeof value !== 'object') {
    return out;
  }
  const own = typeof value.milestone === 'string' ? value.milestone : milestone;
  if (value.attempt !== undefined) {
    out.push({ ...value, milestone: own });
    return out;
  }
  for (const [key, child] of Object.entries(value)) {
    attemptsIn(child, /^(?:pr|human-\d+)$/u.test(key) ? key : own, out);
  }
  return out;
}

const marksRunning = (value) => /"running":true|:"running"/u.test(JSON.stringify(value));

const ofMilestone = (list, milestone) => list.filter((p) => p.milestone === milestone);

void test('listProofs gives the proofs of one parent by milestone, newest first', async (t) => {
  const { root } = repo(t);
  addProof(root, { attempt: 1, verdict: 'GAPS' });
  addProof(root, { attempt: 2, verdict: 'PASS' });
  addProof(root, { milestone: 'human-276' });
  addProof(root, { parent: 999, attempt: 7 });
  const found = attemptsIn(await listProofs(root, PARENT));
  assert.deepEqual(
    ofMilestone(found, 'pr').map((p) => [p.attempt, p.verdict]),
    [
      [2, 'PASS'],
      [1, 'GAPS'],
    ],
  );
  assert.deepEqual(
    ofMilestone(found, 'human-276').map((p) => p.attempt),
    [1],
  );
  assert.equal(found.length, 3, 'a proof of another parent is listed');
});

void test('listProofs of a parent with no proof lists none', async (t) => {
  const { root } = repo(t);
  assert.deepEqual(attemptsIn(await listProofs(root, PARENT)), []);
});

void test('listProofs marks a running demo, and not an ended one', async (t) => {
  const { root, head } = repo(t);
  addProof(root, { head });
  assert.equal(marksRunning(await listProofs(root, PARENT)), false);
  marker(root, head, { endedAt: new Date().toISOString(), verdict: 'PASS' });
  assert.equal(marksRunning(await listProofs(root, PARENT)), false);
  mkdirSync(proofDir(root, PARENT, 'pr', 2), { recursive: true });
  marker(root, head, { attempt: 2 });
  assert.equal(marksRunning(await listProofs(root, PARENT)), true);
});

const FILES = [
  ['shot.png', 'image/png'],
  ['clip.webm', 'video/webm'],
  ['out.txt', 'text/plain'],
  ['proof.json', 'application/json'],
];

function withMedia(t) {
  const made = repo(t);
  const dir = addProof(made.root);
  for (const [name] of FILES.filter(([n]) => n !== 'proof.json')) {
    writeFileSync(path.join(dir, name), `content of ${name}`);
  }
  return { ...made, dir };
}

void test('proofFile gives the path and content type of a file of a proof folder', async (t) => {
  const { root, dir } = withMedia(t);
  for await (const [name, type] of FILES) {
    const file = await proofFile(root, `p${PARENT}/pr-1/${name}`);
    assert.ok(file, `no file for ${name}`);
    assert.ok(file.type.startsWith(type), `${name}: type ${file.type}`);
    assert.equal(realpathSync(file.path), realpathSync(path.join(dir, name)));
  }
});

void test('proofFile refuses every path outside the proofs folder', async (t) => {
  const { root } = withMedia(t);
  const outside = [
    '../secret.txt',
    '../../../secret.txt',
    `p${PARENT}/pr-1/../../../secret.txt`,
    `p${PARENT}/pr-1/../../../../../secret.txt`,
    String.raw`p267\pr-1\..\..\..\secret.txt`,
    path.join(root, 'secret.txt'),
    path.join(root, '.claude', 'swarm', 'secret.txt').replaceAll('\\', '/'),
    '%2e%2e/secret.txt',
    '..%2fsecret.txt',
    `p${PARENT}/pr-1/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.txt`,
    `p${PARENT}/pr-1/..%5c..%5c..%5csecret.txt`,
    `p${PARENT}/pr-1/missing.png`,
  ];
  for await (const rel of outside) {
    assert.equal(await proofFile(root, rel), null, `served ${rel}`);
  }
});

void test('startDemo starts `swarm.mjs demo` detached', async (t) => {
  const { root } = repo(t);
  const { spawn, demos } = fakeSpawn();
  await startDemo(root, PARENT, 'pr', spawn);
  assert.equal(demos().length, 1);
  const [{ args, options }] = demos();
  const at = args.findIndex((a) => a.endsWith('swarm.mjs'));
  assert.ok(at !== -1, `no swarm.mjs in ${args.join(' ')}`);
  assert.deepEqual(args.slice(at + 1, at + 3), ['demo', String(PARENT)]);
  assert.equal(args[args.indexOf('--at') + 1], 'pr');
  assert.equal(options.detached, true);
});

void test('startDemo starts nothing while a demo runs for that head', async (t) => {
  const { root, head } = repo(t);
  marker(root, head);
  const { spawn, demos } = fakeSpawn();
  try {
    await startDemo(root, PARENT, 'pr', spawn);
  } catch {
    // A refusal may throw.
  }
  assert.equal(demos().length, 0);
});

void test('startDemo starts a demo after the last one ended', async (t) => {
  const { root, head } = repo(t);
  marker(root, head, { endedAt: new Date().toISOString(), verdict: 'PASS' });
  const { spawn, demos } = fakeSpawn();
  await startDemo(root, PARENT, 'pr', spawn);
  assert.equal(demos().length, 1);
});

const exec = async () => ({ code: 0, out: '' });

async function server(t, root) {
  const fake = fakeSpawn();
  const started = await startServer({ root, port: 0, exec, spawn: fake.spawn, kill: () => null, home: root });
  t.after(() => started.close());
  const url = started.url.replace(/\/$/u, '');
  /** GET with the path as written: `fetch` would resolve its dots. */
  const raw = (route) =>
    new Promise((resolve, reject) => {
      const { hostname, port } = new URL(url);
      const req = request({ hostname, port, path: route, timeout: 10e3 }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] ?? '', body }));
      });
      req.on('timeout', () => req.destroy(new Error(`no answer: ${route}`)));
      req.on('error', reject);
      req.end();
    });
  const demo = async (body) => {
    const response = await fetch(`${url}/demo`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    await response.text();
    return response.status;
  };
  return { raw, demo, demos: fake.demos };
}

void test('GET /proof serves the files of a proof folder with their content type', { timeout: 30e3 }, async (t) => {
  const { root } = withMedia(t);
  const { raw } = await server(t, root);
  for await (const [name, type] of FILES) {
    const res = await raw(`/proof/p${PARENT}/pr-1/${name}`);
    assert.equal(res.status, 200, name);
    assert.ok(res.type.startsWith(type), `${name}: type ${res.type}`);
  }
  assert.equal((await raw(`/proof/p${PARENT}/pr-1/out.txt`)).body, 'content of out.txt');
});

void test('GET /proof answers 404 to a path outside the proofs folder', { timeout: 30e3 }, async (t) => {
  const { root } = withMedia(t);
  const { raw } = await server(t, root);
  const routes = [
    `/proof/p${PARENT}/pr-1/../../../secret.txt`,
    `/proof/p${PARENT}/pr-1/%2e%2e/%2e%2e/%2e%2e/secret.txt`,
    `/proof/p${PARENT}/pr-1/..%2f..%2f..%2fsecret.txt`,
    `/proof/p${PARENT}/pr-1/..%5c..%5c..%5csecret.txt`,
    '/proof/..%2fsecret.txt',
    `/proof/${encodeURIComponent(path.join(root, 'secret.txt'))}`,
    `/proof//${path.join(root, 'secret.txt').replaceAll('\\', '/')}`,
    `/proof/p${PARENT}/pr-1/missing.png`,
  ];
  for await (const route of routes) {
    const res = await raw(route);
    assert.equal(res.status, 404, route);
    assert.ok(!res.body.includes(SECRET), `${route} leaks the file`);
  }
});

void test('GET /proofs gives the proofs of the parent', { timeout: 30e3 }, async (t) => {
  const { root } = repo(t);
  addProof(root, { attempt: 1, verdict: 'GAPS' });
  addProof(root, { attempt: 2 });
  const { raw } = await server(t, root);
  const res = await raw(`/proofs?parent=${PARENT}`);
  assert.equal(res.status, 200);
  assert.deepEqual(
    attemptsIn(JSON.parse(res.body)).map((p) => p.attempt),
    [2, 1],
  );
});

void test('POST /demo twice: the second is 409', { timeout: 30e3 }, async (t) => {
  const { root } = repo(t);
  const { demo, demos } = await server(t, root);
  const first = await demo({ parent: PARENT, at: 'pr' });
  assert.ok(first >= 200 && first < 300, `first: status ${first}`);
  assert.equal(await demo({ parent: PARENT, at: 'pr' }), 409);
  assert.equal(demos().length, 1);
});
