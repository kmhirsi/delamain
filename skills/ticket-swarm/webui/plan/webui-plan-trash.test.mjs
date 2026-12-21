import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listSessions, loadSession, trashSession, untrashSession } from './webui-plan.mjs';
import { planRoutes } from './webui-plan-routes.mjs';

function tmp(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-trash-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
const dirOf = (home) => path.join(home, '.claude', 'swarm-plan');

function sessionIn(home, session) {
  mkdirSync(dirOf(home), { recursive: true });
  writeFileSync(path.join(dirOf(home), `${session.id}.json`), JSON.stringify(session));
}

const ids = (home) => listSessions({ home }).map((s) => s.id);

test('a deleted session moves to the trash folder and leaves the list', (t) => {
  const home = tmp(t);
  sessionIn(home, { id: 's1', idea: 'One', updatedAt: '2026-12-01T00:00:00Z' });
  sessionIn(home, { id: 's2', idea: 'Two', updatedAt: '2026-12-02T00:00:00Z' });
  assert.deepEqual(trashSession({ home, id: 's1' }), { id: 's1', trashed: true });
  assert.equal(existsSync(path.join(dirOf(home), 's1.json')), false);
  assert.equal(existsSync(path.join(dirOf(home), 'trash', 's1.json')), true);
  assert.deepEqual(ids(home), ['s2']);
  assert.equal(loadSession({ home, id: 's1' }), null);
});

test('a published session can be removed from the list too', (t) => {
  const home = tmp(t);
  sessionIn(home, { id: 'pub', idea: 'Shipped', published: { parent: 12, created: [13, 14] } });
  trashSession({ home, id: 'pub' });
  assert.deepEqual(ids(home), []);
});

test('restore moves the session back from the trash, as it was', (t) => {
  const home = tmp(t);
  const session = { id: 's1', idea: 'One', state: 'done', published: { parent: 7 } };
  sessionIn(home, session);
  trashSession({ home, id: 's1' });
  assert.deepEqual(untrashSession({ home, id: 's1' }), { id: 's1', trashed: false });
  assert.deepEqual(ids(home), ['s1']);
  assert.deepEqual(loadSession({ home, id: 's1' }), session);
  assert.equal(existsSync(path.join(dirOf(home), 'trash', 's1.json')), false);
});

test('the list ignores the trash folder and what is in it', (t) => {
  const home = tmp(t);
  sessionIn(home, { id: 'kept', idea: 'Kept' });
  mkdirSync(path.join(dirOf(home), 'trash'), { recursive: true });
  writeFileSync(path.join(dirOf(home), 'trash', 'old.json'), JSON.stringify({ id: 'old', idea: 'Old' }));
  assert.deepEqual(ids(home), ['kept']);
});

test('delete and restore refuse a missing session with 404', (t) => {
  const home = tmp(t);
  assert.throws(() => trashSession({ home, id: 'nope' }), { status: 404 });
  sessionIn(home, { id: 's1', idea: 'One' });
  assert.throws(() => untrashSession({ home, id: 's1' }), { status: 404 });
});

test('restore refuses with 409 when a session of that name is back in the list', (t) => {
  const home = tmp(t);
  sessionIn(home, { id: 's1', idea: 'One' });
  trashSession({ home, id: 's1' });
  sessionIn(home, { id: 's1', idea: 'Another' });
  assert.throws(() => untrashSession({ home, id: 's1' }), { status: 409 });
  assert.equal(loadSession({ home, id: 's1' }).idea, 'Another');
});

test('delete and restore refuse an id that is not a session name', (t) => {
  const home = tmp(t);
  sessionIn(home, { id: 's1', idea: 'One' });
  for (const id of ['../s1', '..', 'trash/s1', '', null, 42, 'a'.repeat(65)]) {
    assert.throws(() => trashSession({ home, id }), { status: 400 }, String(id));
    assert.throws(() => untrashSession({ home, id }), { status: 400 }, String(id));
  }
  assert.deepEqual(ids(home), ['s1']);
});

const PORT = 4321;

function call(route, method, pathname, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = {
    method,
    headers: {
      host: `127.0.0.1:${PORT}`,
      origin: `http://127.0.0.1:${PORT}`,
      'content-type': 'application/json',
    },
    socket: { localPort: PORT },
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
  return new Promise((resolve) => {
    const res = {
      writeHead(status) {
        this.status = status;
      },
      end(text) {
        resolve({ status: this.status, body: JSON.parse(text) });
      },
    };
    assert.equal(route(req, res, new URL(`http://127.0.0.1:${PORT}${pathname}`)), true);
  });
}

test('POST /plan/delete and /plan/undelete move a session out of the list and back', async (t) => {
  const home = tmp(t);
  let changes = 0;
  const route = planRoutes({ root: home, home, changed: () => (changes += 1) });
  sessionIn(home, { id: 's1', idea: 'One', updatedAt: '2026-12-01T00:00:00Z' });
  sessionIn(home, { id: 's2', idea: 'Two', updatedAt: '2026-12-02T00:00:00Z' });
  assert.deepEqual(await call(route, 'POST', '/plan/delete', { id: 's1' }), {
    status: 200,
    body: { id: 's1', trashed: true },
  });
  const listed = await call(route, 'GET', '/plan');
  assert.deepEqual(
    listed.body.sessions.map((s) => s.id),
    ['s2'],
  );
  assert.deepEqual(await call(route, 'POST', '/plan/undelete', { id: 's1' }), {
    status: 200,
    body: { id: 's1', trashed: false },
  });
  assert.deepEqual(ids(home), ['s2', 's1']);
  assert.equal(changes, 2);
});

test('the delete routes answer an unknown or bad id with an error', async (t) => {
  const home = tmp(t);
  const route = planRoutes({ root: home, home });
  assert.deepEqual(await call(route, 'POST', '/plan/delete', { id: 'nope' }), {
    status: 404,
    body: { error: 'No such session.' },
  });
  assert.equal((await call(route, 'POST', '/plan/undelete', { id: '../x' })).status, 400);
  assert.equal((await call(route, 'POST', '/plan/delete', {})).status, 400);
});

test('the list gives a plan that may be ready its screens and mockups, for the strict gate', async (t) => {
  const home = tmp(t);
  const route = planRoutes({ root: home, home });
  const decisions = [{ id: 'one', status: 'settled', answer: 'yes' }];
  const draft = { title: 'D', tickets: [{ id: 'a', title: 'A' }] };
  const addedScreens = [{ id: 'home', title: 'Home' }];
  sessionIn(home, { id: 'ready', idea: 'R', state: 'done', decisions, draft, addedScreens });
  sessionIn(home, { id: 'asking', idea: 'A', state: 'asking', decisions, draft, addedScreens });
  const { body } = await call(route, 'GET', '/plan');
  const byId = Object.fromEntries(body.sessions.map((s) => [s.id, s]));
  assert.deepEqual(
    byId.ready.screens.map((s) => s.id),
    ['home'],
  );
  assert.deepEqual(byId.ready.mockups, [
    {
      screen: 'home',
      approved: null,
      takes: [],
      versions: [],
      checking: false,
      checksMissing: false,
      checksError: null,
    },
  ]);
  assert.equal(byId.asking.screens, undefined);
});
