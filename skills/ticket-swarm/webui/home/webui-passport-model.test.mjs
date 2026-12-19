import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { passportModelRoute, passportRoute } from './webui-passport.mjs';
import { fieldsOf, modelPassportRun, passportQuestion, readModelPassport, withModel } from './webui-passport-model.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-passport-model-'));
  t.after(() => removeLater(root));
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'tool', description: 'A tool.', bin: { tool: 'cli.mjs' } }),
  );
  writeFileSync(path.join(root, 'README.md'), '# Tool\n\nA tool that opens a web page to work in.\n');
  return root;
}

const ANSWER = {
  kind: 'Web app',
  devices: ['Browser', 'Terminal on a PC'],
  os: ['Linux', 'Windows', 'macOS'],
  ships: ['npm package', 'Command'],
  languages: ['JavaScript'],
  about: 'A web page for working on a repo, started by a command.',
  evidence: {
    kind: ['README.md'],
    devices: ['README.md', 'package.json'],
    os: ['.github/workflows/ci.yml'],
    ships: ['package.json'],
    languages: ['cli.mjs'],
    about: ['README.md'],
  },
};

function fakeRun(answer = ANSWER) {
  const calls = [];
  const run = async (options) => {
    calls.push(options);
    return { ...answer, status: 'pass', detail: '', findings: [], costUsd: 0.12, at: '2026-12-18T10:00:00.000Z' };
  };
  return { run, calls };
}

async function readUntil(url, tries) {
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  const shown = await (await fetch(url)).json();
  return shown.kind === 'Web app' || tries <= 1 ? shown : readUntil(url, tries - 1);
}

void test('the question carries every Passport field of the codebook and its rules', () => {
  const { prompt, schema, names } = passportQuestion();

  assert.deepEqual(names, ['kind', 'devices', 'os', 'ships', 'languages', 'about']);
  assert.match(prompt, /A command whose main job is to start a local web page/u);
  assert.match(prompt, /The project's own website or docs site/u);
  assert.equal(schema.properties.kind.type, 'string');
  assert.equal(schema.properties.devices.type, 'array');
  assert.deepEqual(schema.required, [...names, 'evidence']);
  assert.deepEqual(schema.properties.evidence.required, names);
});

void test('a field with no rule line is left out of the question', () => {
  const fields = fieldsOf('**kind** (one value). Kinds: A, B.\n\n- Rule: pick one.\n\n**note** (one sentence).\n');

  assert.deepEqual(
    fields.map((one) => one.name),
    ['kind'],
  );
});

void test('a model reading runs on tier2 and is kept with the commit it read', async (t) => {
  const root = repo(t);
  const { run, calls } = fakeRun();

  const { id, done } = modelPassportRun({ root, sha: 'abc', run });
  const reading = await done;

  assert.match(id, /\S/u);
  assert.equal(reading.runId, id);
  assert.equal(calls[0].model, 'tier2');
  assert.equal(typeof calls[0].schema, 'string');
  assert.equal(reading.sha, 'abc');
  assert.equal(reading.costUsd, 0.12);
  assert.equal(reading.answer.kind, 'Web app');
  assert.equal(Object.hasOwn(reading.answer, 'status'), false);
  assert.deepEqual(readModelPassport(root), reading);
});

void test('a reading with no kind is a failure and keeps nothing', async (t) => {
  const root = repo(t);
  const { run } = fakeRun({ kind: '', evidence: {} });

  await assert.rejects(modelPassportRun({ root, sha: 'abc', run }).done, /no passport/u);
  assert.equal(readModelPassport(root), null);
});

void test('a reading replaces the kind, the about, and the places, systems and packages, and keeps the rest', () => {
  const passport = {
    kind: 'Command-line tool',
    about: 'Old.',
    aboutSource: 'README.md',
    targets: [
      {
        id: 'devices',
        label: 'Used on',
        values: [{ value: 'Terminal on a PC', proof: 'declared', source: 'package.json' }],
      },
      { id: 'runtime', label: 'Runtime', values: [{ value: 'Node.js', proof: 'declared', source: 'package.json' }] },
    ],
  };
  const reading = { sha: 'abc', model: 'tier2', costUsd: 0.1, ranAt: 'x', answer: ANSWER, evidence: ANSWER.evidence };

  const shown = withModel(passport, reading, 'abc');

  assert.equal(shown.kind, 'Web app');
  assert.equal(shown.about, ANSWER.about);
  assert.deepEqual(
    shown.targets.map((row) => row.id),
    ['devices', 'os', 'runtime', 'ships'],
  );
  assert.deepEqual(shown.targets[0].values[0], {
    value: 'Browser',
    proof: 'model',
    source: 'README.md, package.json',
  });
  assert.equal(shown.targets[2].values[0].proof, 'declared');
  assert.equal(shown.model.fresh, true);
  assert.equal(shown.model.scriptKind, 'Command-line tool');
  assert.equal(withModel(passport, reading, 'def').model.fresh, false);
  assert.equal(withModel(passport, null, 'abc'), passport);
});

async function serve(t, route) {
  const server = createServer((req, res) => void route(req, res));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

void test('POST /passport/model reads the repo and GET /passport then shows the reading', async (t) => {
  const root = repo(t);
  const { run } = fakeRun();
  const read = passportRoute({ root, head: () => 'abc' });
  const base = await serve(t, (req, res) =>
    req.method === 'POST' ? passportModelRoute({ root, head: () => 'abc', run })(req, res) : read({ req, res }),
  );

  assert.equal((await (await fetch(`${base}/passport`)).json()).kind, 'Command-line tool');
  const posted = await fetch(`${base}/passport/model`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: '{}',
  });
  assert.equal(posted.status, 202);
  assert.match((await posted.json()).id, /\S/u);
  const shown = await readUntil(`${base}/passport`, 50);
  assert.equal(shown.kind, 'Web app');
  assert.equal(shown.model.fresh, true);
});

void test('POST /passport/model refuses a request from another page', async (t) => {
  const root = repo(t);
  const { run, calls } = fakeRun();
  const base = await serve(t, passportModelRoute({ root, head: () => 'abc', run }));

  const response = await fetch(`${base}/passport/model`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: '{}',
  });

  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});
