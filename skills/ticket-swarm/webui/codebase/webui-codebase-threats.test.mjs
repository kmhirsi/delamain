import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { THREAT_DOC, readThreats } from '../../health/architecture-record.mjs';
import { confirmThreatsRoute } from './webui-codebase-threats.mjs';

const MODEL = {
  confirmed: null,
  actors: [{ id: 'guest', name: 'A guest' }],
  assets: [
    { id: 'safe', name: 'The safe' },
    { id: 'name', name: 'Your good name' },
  ],
  threats: [
    {
      id: 'a',
      title: 'Walks in',
      from: 'guest',
      to: 'safe',
      state: 'open',
      in: [{ file: 'door.py' }],
      why: 'No lock.',
    },
    { id: 'b', title: 'Talks', from: 'guest', to: 'name', state: 'open', in: [{ file: 'door.py' }], why: 'No rule.' },
  ],
};

function repoOf(t, text = JSON.stringify(MODEL)) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-threats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'door.py'), 'pass\n');
  if (text !== null) {
    writeFileSync(path.join(root, THREAT_DOC), text);
  }
  return root;
}

async function post(root, body, origin = 'http://127.0.0.1:4321') {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, host: '127.0.0.1:4321', 'content-type': 'application/json' },
    socket: { localPort: 4321 },
  });
  const answer = {};
  let changes = 0;
  const res = {
    writeHead: (status) => Object.assign(answer, { status }),
    end: (text) => Object.assign(answer, { body: JSON.parse(text) }),
  };
  await confirmThreatsRoute({ root, changed: () => (changes += 1) })(req, res);
  return { ...answer, changes };
}

const digest = readThreats(JSON.stringify(MODEL), { has: () => true, textOf: () => '' }).digest;
const textIn = (root) => readFileSync(path.join(root, THREAT_DOC), 'utf8');

test('Confirm writes the model without what was unticked and answers with it', async (t) => {
  const root = repoOf(t);
  const { status, body, changes } = await post(root, { digest, drop: ['name'] });
  assert.equal(status, 200);
  assert.equal(changes, 1);
  assert.equal(body.threatModel.state, 'confirmed');
  assert.deepEqual(
    body.threatModel.threats.map((one) => one.id),
    ['a'],
  );
  assert.deepEqual(
    JSON.parse(textIn(root)).assets.map((one) => one.id),
    ['safe'],
  );
});

test('a stale page, a broken file, a missing file and another site write nothing', async (t) => {
  const root = repoOf(t);
  const before = textIn(root);
  assert.equal((await post(root, { digest: 'old' })).status, 409);
  assert.equal((await post(root, {})).status, 400);
  assert.equal((await post(root, { digest }, 'http://evil.example')).status, 403);
  assert.equal(textIn(root), before);
  assert.equal((await post(repoOf(t, '{'), { digest })).status, 409);
  assert.equal((await post(repoOf(t, null), { digest })).status, 404);
});
