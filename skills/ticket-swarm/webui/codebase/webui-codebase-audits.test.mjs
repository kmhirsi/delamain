import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { THREAT_DOC } from '../../health/architecture-record.mjs';
import { runReport } from '../../mcp/audit-tool.mjs';
import { recordFile } from './webui-codebase-records.mjs';
import { auditsOf, settleFindingRoute, takeAudit } from './webui-codebase-audits.mjs';
import { checklistFor, checklistRoute } from './webui-codebase-checklist.mjs';

const MODEL = {
  confirmed: null,
  actors: [{ id: 'guest', name: 'A guest' }],
  assets: [{ id: 'safe', name: 'The safe' }],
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
  ],
};
const HOLE = {
  title: 'No lock',
  attack: 'Walks in.',
  path: 'door.py',
  line: 1,
  quote: 'open_door()',
  guard: 'None.',
  severity: 'high',
  sure: 90,
};
const REPORT = { threat: 'a', findings: [HOLE], held: [], read: ['door.py'] };
const DAY = Date.parse('2026-12-28T10:00:00Z');

function folder(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-audits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function repoOf(t, model = JSON.stringify(MODEL)) {
  const root = folder(t);
  mkdirSync(path.join(root, '.git'));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'door.py'), 'open_door()\n');
  writeFileSync(path.join(root, THREAT_DOC), model);
  return root;
}

async function post(route, body, origin = 'http://127.0.0.1:4321') {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, host: '127.0.0.1:4321', 'content-type': 'application/json' },
    socket: { localPort: 4321 },
  });
  const answer = {};
  const res = {
    writeHead: (status) => Object.assign(answer, { status }),
    end: (text) => Object.assign(answer, { body: JSON.parse(text) }),
  };
  await route(req, res);
  return answer;
}

const kept = (root) => recordFile(root, 'audits.json');

test('an audit is kept on this computer, in a folder git never takes, and leaves the threat model as it was', (t) => {
  const root = repoOf(t);
  const before = readFileSync(path.join(root, THREAT_DOC), 'utf8');
  assert.equal(takeAudit(root, REPORT, { now: DAY }).ok, true);
  const { a } = auditsOf(root);
  assert.deepEqual([a.at, a.findings[0].title, a.findings[0].line], ['2026-12-28', 'No lock', 1]);
  assert.ok(kept(root).startsWith(path.join(root, '.git')));
  assert.equal(readFileSync(path.join(root, THREAT_DOC), 'utf8'), before);
});

test('a refused report, a broken model and a broken store keep nothing and break nothing', (t) => {
  const root = repoOf(t);
  assert.equal(takeAudit(root, { ...REPORT, threat: 'b' }).ok, false);
  assert.equal(existsSync(kept(root)), false);
  assert.match(takeAudit(repoOf(t, '{'), REPORT).error, /no docs\/agents\/threat-model\.json that can be read/u);
  takeAudit(root, REPORT);
  for (const text of ['{', '[]', 'null', '{"a": {"findings": 3}}']) {
    writeFileSync(kept(root), text);
    assert.deepEqual(auditsOf(root), {});
  }
});

test('the owner settles a finding, and another site, a wrong name or no reason changes nothing', async (t) => {
  const root = repoOf(t);
  takeAudit(root, REPORT);
  const [{ id }] = auditsOf(root).a.findings;
  let changes = 0;
  const route = settleFindingRoute({ root, changed: () => (changes += 1) });
  const act = { act: 'dismiss', threat: 'a', id };
  assert.equal((await post(route, act, 'http://evil.example')).status, 403);
  assert.equal((await post(route, { ...act, act: 'confirm' })).status, 400);
  assert.equal((await post(route, { ...act, act: 'accept' })).status, 400);
  assert.equal((await post(route, { ...act, threat: '__proto__' })).status, 404);
  assert.equal((await post(route, { ...act, id: 'no' })).status, 404);
  assert.deepEqual([changes, auditsOf(root).a.findings[0].state], [0, 'open']);
  const { status, body } = await post(route, act);
  assert.deepEqual([status, changes, body.audits.a.findings[0].state], [200, 1, 'dismissed']);
});

test('the tool tells the agent what was left out and why, and never says that a threat is safe', (t) => {
  const root = repoOf(t);
  const told = runReport({ ...REPORT, findings: [HOLE, { ...HOLE, quote: 'shut_door()' }] }, root);
  assert.equal(told.isError, false);
  assert.match(told.text, /sees 1 of them.*Left out.*"No lock" \(door\.py has no line with that quote\)/u);
  assert.match(runReport({ ...REPORT, findings: [] }, root).text, /nothing was found/u);
  assert.equal(runReport({ ...REPORT, read: [] }, root).isError, true);
  assert.equal(runReport(undefined, root).isError, true);
  assert.equal(existsSync(kept(root)), false, 'the tool itself writes nothing');
});

const LIST = Buffer.from(
  JSON.stringify({
    requirements: [
      { section_id: 'V1.2', req_id: 'V1.2.1', req_description: 'Invented:  a query\nis never joined.' },
      { section_id: 'V9.9', req_id: 'V9.9.1', req_description: 'Invented: other.' },
    ],
  }),
);
const source = {
  name: 'List',
  url: 'https://lists.example/one.json',
  sha256: createHash('sha256').update(LIST).digest('hex'),
};
const giving = (bytes, asked = []) =>
  Object.assign(
    async (url, options) => {
      asked.push([url, Object.keys(options)]);
      return { ok: true, arrayBuffer: async () => bytes };
    },
    { asked },
  );

test('the checklist is fetched once, checked, and holds only the points of the way in', async (t) => {
  const home = folder(t);
  const load = giving(LIST);
  const first = await checklistFor(['sql'], { home, load, source });
  assert.deepEqual(first, { name: 'List', points: ['V1.2.1 Invented: a query is never joined.'], missing: null });
  assert.deepEqual(await checklistFor(['sql'], { home, load, source }), first);
  assert.deepEqual(
    load.asked,
    [[source.url, ['redirect', 'signal']]],
    'nothing of the project is sent, and it is sent once',
  );
});

test('with no network or a changed file the audit has no checklist, and says why', async (t) => {
  const home = folder(t);
  const offline = await checklistFor(['sql'], { home, load: () => Promise.reject(new Error('x')), source });
  assert.deepEqual([offline.points, offline.missing], [[], 'it could not be fetched']);
  const changed = await checklistFor(['sql'], { home, load: giving(Buffer.from('{}')), source });
  assert.equal(changed.missing, 'the file that came is not the known one');
  const shut = await checklistFor(['sql'], { home, load: async () => ({ ok: false, status: 404 }), source });
  assert.equal(shut.missing, 'its server answered 404');
  assert.deepEqual(readdirSync(home), [], 'nothing of it is kept');
});

test('a cached checklist that was changed on disk is fetched again', async (t) => {
  const home = folder(t);
  await checklistFor(['sql'], { home, load: giving(LIST), source });
  const file = path.join(home, '.claude', 'swarm-cache', 'asvs-5.0.0.json');
  writeFileSync(file, '{"requirements": []}');
  assert.equal((await checklistFor(['sql'], { home, load: giving(LIST), source })).points.length, 1);
  assert.deepEqual(readFileSync(file), LIST);
});

test('another site cannot make the server fetch the checklist', async (t) => {
  const load = giving(LIST);
  const answer = await post(checklistRoute({ home: folder(t), load }), { ways: ['sql'] }, 'http://evil.example');
  assert.deepEqual([answer.status, load.asked.length], [403, 0]);
});
