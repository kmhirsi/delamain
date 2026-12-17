import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { designSpec } from '../../../design-spec/spec.mjs';
import { SAVED_DIR, SAVED_REPORT, designSpecOf, designSpecRoutes, savedOf } from './webui-design-spec.mjs';
import { dropTrees } from './webui-tree.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-design-spec-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html><link rel="stylesheet" href="app.css"><main>Hi</main>');
  writeFileSync(path.join(root, 'app.css'), ':root { --ink: #111111; }\nmain { color: var(--ink); }');
  return root;
}

function counted(root) {
  const calls = [];
  const exec = async (_node, args) => {
    calls.push(args);
    return { stdout: JSON.stringify(designSpec(root)) };
  };
  return { calls, exec };
}

function response() {
  const res = { status: null, body: null };
  res.writeHead = (status) => {
    res.status = status;
  };
  res.end = (text) => {
    res.body = JSON.parse(text);
  };
  return res;
}

const dies = async () => {
  throw new Error('spec.mjs died');
};

const posted = (body, origin = 'http://127.0.0.1:4100') =>
  Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, 'content-type': 'application/json' },
    socket: { localPort: 4100 },
  });

test('designSpecOf runs the spec script on the repo and writes its report', async (t) => {
  const root = repo(t);
  const { calls, exec } = counted(root);
  const answer = await designSpecOf(root, { exec });
  assert.equal(calls.length, 1);
  assert.ok(calls[0][0].endsWith('spec.mjs'));
  assert.deepEqual(calls[0].slice(1), [root, '--json', '--progress']);
  assert.equal(answer.spec.kind, 'visual');
  assert.match(answer.report, /^# /u);
});

test('designSpecOf streams each step of the spec script as it reads', async (t) => {
  const root = repo(t);
  const steps = [];
  const answer = await designSpecOf(root, { told: (event) => steps.push(event.at) });
  assert.equal(answer.spec.kind, 'visual');
  assert.deepEqual(
    steps.filter((at) => at !== 'read'),
    ['list', 'stacks', 'values', 'census', 'infer', 'grade'],
  );
  assert.ok(steps.includes('read'));
});

test('the run route shows the read under way and keeps the finished ones', async (t) => {
  const root = repo(t);
  const routes = designSpecRoutes({ root, exec: counted(root).exec });
  const before = response();
  routes.status({ res: before });
  assert.deepEqual(before.body, { run: null, earlier: [] });
  await routes.read({ url: new URL('http://127.0.0.1/design-spec'), res: response() });
  const after = response();
  routes.status({ res: after });
  assert.equal(after.body.run.status, 'done');
  await routes.post(posted({}), response());
  const again = response();
  routes.status({ res: again });
  assert.equal(again.body.earlier.length, 1);
});

test('a read is kept, and Read again reads the code again', async (t) => {
  const root = repo(t);
  const { calls, exec } = counted(root);
  const routes = designSpecRoutes({ root, exec });
  const url = new URL('http://127.0.0.1/design-spec');
  const first = response();
  await routes.read({ url, res: first });
  const second = response();
  await routes.read({ url, res: second });
  assert.equal(first.status, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal(calls.length, 1);
  const again = response();
  await routes.post(posted({}), again);
  assert.equal(again.status, 200);
  assert.equal(calls.length, 2);
});

test('Read again is refused from another page, and a failed read is said', async (t) => {
  const root = repo(t);
  const routes = designSpecRoutes({ root, exec: dies });
  const refused = response();
  await routes.post(posted({}, 'http://evil.example'), refused);
  assert.equal(refused.status, 403);
  const failed = response();
  await routes.read({ url: new URL('http://127.0.0.1/design-spec'), res: failed });
  assert.equal(failed.status, 500);
  assert.match(failed.body.error, /spec\.mjs died/u);
});

test('savedOf says whether the repo keeps a spec, and whether it matches the code', async (t) => {
  const root = repo(t);
  const { report } = await designSpecOf(root, counted(root));
  assert.equal(savedOf(root, report), null);
  mkdirSync(path.join(root, SAVED_DIR), { recursive: true });
  writeFileSync(path.join(root, SAVED_DIR, 'design-spec.json'), JSON.stringify({ generatedAt: 'then', commit: 'abc' }));
  writeFileSync(
    path.join(root, SAVED_REPORT),
    report.replace(/^Generated .*$/mu, 'Generated long ago.').replaceAll('\n', '\r\n'),
  );
  assert.deepEqual(savedOf(root, report), { path: SAVED_REPORT, generatedAt: 'then', commit: 'abc', current: true });
  writeFileSync(path.join(root, SAVED_REPORT), `${report}\nAn old line.\n`);
  assert.equal(savedOf(root, report).current, false);
  writeFileSync(path.join(root, SAVED_DIR, 'design-spec.json'), '{ broken');
  assert.equal(savedOf(root, report).current, false);
});

test('Write the spec saves the report and the spec in docs/design, and then reads as up to date', async (t) => {
  const root = repo(t);
  const routes = designSpecRoutes({ root, exec: counted(root).exec });
  const before = response();
  await routes.read({ url: new URL('http://127.0.0.1/design-spec'), res: before });
  assert.equal(before.body.saved, null);
  assert.equal(before.body.checkedOut, true);
  const written = response();
  await routes.write(posted({}), written);
  assert.equal(written.status, 200, JSON.stringify(written.body));
  assert.ok(existsSync(path.join(root, SAVED_REPORT)));
  assert.equal(JSON.parse(readFileSync(path.join(root, SAVED_DIR, 'design-spec.json'), 'utf8')).kind, 'visual');
  assert.equal(written.body.saved.path, SAVED_REPORT);
  assert.equal(written.body.saved.current, true);
});

test('Write the spec is refused from another page, and for a branch that is not checked out', async (t) => {
  const root = repo(t);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('add', '.');
  git('commit', '-q', '--no-verify', '-m', 'One');
  git('branch', 'side');
  t.after(() => dropTrees(root));
  const routes = designSpecRoutes({ root, exec: counted(root).exec });
  const foreign = response();
  await routes.write(posted({}, 'http://evil.example'), foreign);
  assert.equal(foreign.status, 403);
  const elsewhere = response();
  await routes.write(posted({ branch: 'side' }), elsewhere);
  assert.equal(elsewhere.status, 409);
  assert.match(elsewhere.body.error, /Check out side/u);
  assert.equal(existsSync(path.join(root, SAVED_DIR)), false);
});
