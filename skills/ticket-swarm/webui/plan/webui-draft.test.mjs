// Publish a draft and make a quick ticket (SPEC 5.5), with a fake tracker behind `exec`: the functions, and the plan
// routes on their own server. The tests that start the whole Web UI are in webui-draft.e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { publishDraft, quickTicket } from './webui-draft.mjs';
import { publishable } from './webui-plan.mjs';
import { warnings } from './webui-draft-hints.mjs';
import { planRoutes } from './webui-plan-routes.mjs';
import {
  FIRST_NUMBER,
  QUICK,
  WARN,
  assertPublished,
  draft,
  failCreate,
  failLink,
  fakeSpawn,
  fakeTracker,
  gitInit,
  ok,
  poster,
  publishBody,
  refused,
  rootDir,
  sessionSaver,
  tempDir,
} from '../../fixtures/draft-harness.mjs';

// --- publishDraft ---

void test('publish makes the parent, the sub-issues, the blocked-by links and the planned models', async (t) => {
  const tracker = fakeTracker();
  const result = await publishDraft({ root: rootDir(t), draft: draft(), exec: tracker.exec });
  assertPublished(tracker, draft(), result);
});

void test('publish creates the tickets in blocker order', async (t) => {
  const tracker = fakeTracker();
  const result = await publishDraft({ root: rootDir(t), draft: draft(), exec: tracker.exec });
  const titles = [...tracker.issues.values()].map((i) => i.title);
  assert.deepEqual(titles, ['Layout per room', 'Store the layout', 'Load the layout', 'Show the layout']);
  assert.equal(result.parent, FIRST_NUMBER);
});

/** Publish with a failure, then retry with what the failure says was created. */
async function failThenRetry(t, fail) {
  const tracker = fakeTracker();
  const root = rootDir(t);
  tracker.fail = fail;
  let failure = null;
  await assert.rejects(publishDraft({ root, draft: draft(), exec: tracker.exec }), (error) => {
    failure = error;
    return true;
  });
  const made = [...tracker.issues.keys()];
  const done = failure.done ?? { parent: failure.parent, created: failure.created ?? [] };
  return { tracker, root, failure, made, done };
}

void test('a failure part way says what was created', async (t) => {
  const { failure, made } = await failThenRetry(t, failCreate('Load the layout'));
  assert.equal(made.length, 2, 'the parent and the first ticket exist');
  const said = `${failure.message} ${JSON.stringify({ ...failure })}`;
  for (const n of made) {
    assert.match(said, new RegExp(`\\b${n}\\b`, 'u'), `the failure names #${n}`);
  }
});

void test('a retry after a failed create makes no duplicates and finishes the draft', async (t) => {
  const { tracker, root, done } = await failThenRetry(t, failCreate('Load the layout'));
  const result = await publishDraft({ root, draft: draft(), exec: tracker.exec, done });
  assertPublished(tracker, draft(), result);
});

void test('a retry after a failed link makes no duplicates and finishes the links', async (t) => {
  const { tracker, root, done } = await failThenRetry(t, failLink());
  const result = await publishDraft({ root, draft: draft(), exec: tracker.exec, done });
  assertPublished(tracker, draft(), result);
});

// --- the health recheck after a tracker write ---

/** The plan routes on their own server; `saved` counts its calls and gives what `result` gives. */
async function routes(t, result = async () => null) {
  const tracker = fakeTracker();
  const root = gitInit(rootDir(t));
  const home = tempDir(t, 'webui-draft-home-');
  const calls = { saved: 0 };
  const saved = () => {
    calls.saved += 1;
    return result();
  };
  const handle = planRoutes({ root, home, exec: tracker.exec, spawn: fakeSpawn, saved });
  const server = createServer((req, res) => {
    if (!handle(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { tracker, calls, post: poster(url), session: sessionSaver({ root, home }) };
}

/** The calls of `saved` after the work that follows a reply had time to run. */
async function savedCalls(calls) {
  await sleep(100);
  return calls.saved;
}

void test('a publish that succeeds starts one recheck', async (t) => {
  const { calls, post, session } = await routes(t);
  ok(await post('/plan/publish', publishBody(session())));
  assert.equal(await savedCalls(calls), 1);
});

void test('a publish that fails part way starts one recheck', async (t) => {
  const { tracker, calls, post, session } = await routes(t);
  tracker.fail = failCreate('Load the layout');
  const got = await post('/plan/publish', publishBody(session()));
  assert.ok(got.status >= 400, `the failure is an error: ${got.status}`);
  assert.equal(await savedCalls(calls), 1);
});

void test('a quick ticket that succeeds starts one recheck', async (t) => {
  const { calls, post } = await routes(t);
  ok(await post('/ticket/quick', { ...QUICK, confirm: true }));
  assert.equal(await savedCalls(calls), 1);
});

void test('a quick ticket that the tracker refuses starts one recheck', async (t) => {
  const { tracker, calls, post } = await routes(t);
  tracker.fail = failCreate(QUICK.title);
  const got = await post('/ticket/quick', { ...QUICK, confirm: true });
  assert.ok(got.status >= 400, `the failure is an error: ${got.status}`);
  assert.equal(await savedCalls(calls), 1);
});

void test('a request that never reaches the tracker writes starts no recheck', async (t) => {
  const { calls, post, session } = await routes(t);
  refused(await post('/plan/publish', { id: session() }));
  refused(await post('/ticket/quick', QUICK));
  refused(await post('/ticket/quick', { ...QUICK, confirm: true }, { origin: 'http://evil.example' }));
  assert.equal(await savedCalls(calls), 0);
});

void test('a warnings request writes nothing, so it starts no recheck', async (t) => {
  const { calls, post } = await routes(t);
  ok(await post('/ticket/warnings', WARN));
  assert.equal(await savedCalls(calls), 0);
});

void test('the reply of a tracker write does not wait for the recheck', async (t) => {
  // A recheck that never ends.
  const { calls, post, session } = await routes(t, () => new Promise(() => null));
  ok(await post('/plan/publish', publishBody(session())));
  ok(await post('/ticket/quick', { ...QUICK, confirm: true }));
  assert.equal(await savedCalls(calls), 2);
});

// --- the unit of a ticket ---

const unitLines = (body) => body.split(/\r?\n/u).filter((l) => /^unit:/iu.test(l));

/** Publishes a draft of one ticket with these fields; gives the body of its issue. */
async function publishedBody(t, fields) {
  const tracker = fakeTracker();
  const ticket = { id: 'a', title: 'One ticket', body: 'body-a', model: 'Tier 2', blockedBy: [], ...fields };
  await publishDraft({ root: rootDir(t), draft: { ...draft(), tickets: [ticket] }, exec: tracker.exec });
  return tracker.byTitle('One ticket')[0].body;
}

/** Makes a quick ticket with these fields; gives the body of its issue. */
async function quickBody(t, fields) {
  const tracker = fakeTracker();
  const ticket = { title: 'One ticket', body: 'body-a', model: 'Tier 2', ...fields };
  await quickTicket({ root: rootDir(t), ticket, exec: tracker.exec });
  return tracker.byTitle('One ticket')[0].body;
}

for (const [name, make] of [
  ['publishDraft', publishedBody],
  ['quickTicket', quickBody],
]) {
  void test(`${name} writes the "Unit:" line of the unit and keeps the text`, async (t) => {
    const body = await make(t, { unit: 'ui' });
    assert.deepEqual(unitLines(body), ['Unit: ui']);
    assert.ok(body.includes('body-a'), body);
  });

  void test(`${name} replaces the "Unit:" line that the body has`, async (t) => {
    const body = await make(t, { body: 'body-a\n\nUnit: old\n\nbody-end', unit: 'ui' });
    assert.deepEqual(unitLines(body), ['Unit: ui']);
    assert.ok(body.includes('body-a') && body.includes('body-end'), body);
  });

  void test(`${name} with no unit leaves the body unchanged`, async (t) => {
    assert.equal(await make(t, {}), 'body-a');
    assert.equal(await make(t, { unit: '' }), 'body-a');
    assert.equal(await make(t, { body: 'body-a\n\nUnit: old' }), 'body-a\n\nUnit: old');
  });
}

const UNITS = [{ name: 'ui', about: 'Screens of the app', when: 'ui' }];
const unitTexts = (ticket) =>
  warnings({ ...WARN, ...ticket }, [], UNITS)
    .map((w) => w.text)
    .filter((text) => /\bunit\b/iu.test(text));

void test('a unit that is not in the pipeline is a warning', () => {
  assert.deepEqual(unitTexts({ unit: 'x' }), ['unit "x" is not in docs/agents/pipeline.json']);
});

void test('a unit of the pipeline, or no unit, gives no unit warning', () => {
  assert.deepEqual(unitTexts({ unit: 'ui' }), []);
  assert.deepEqual(unitTexts({}), []);
  assert.deepEqual(unitTexts({ unit: '' }), []);
});

// --- the mockup gate (SPEC 5.12) ---
const MOCK_SCREENS = JSON.stringify([
  { id: 'map', title: 'Map', view: 'map', width: 1440, fixture: 'f/map', exists: true },
]);
const mockDecisions = () => [{ id: 'screens', question: 'Screens', status: 'settled', answer: MOCK_SCREENS }];

void test('publishable refuses while a mockup is not approved, and passes with withoutMockups', async (t) => {
  const home = tempDir(t, 'webui-draft-home-');
  const session = sessionSaver({ root: rootDir(t), home });
  const id = session({ decisions: mockDecisions(), approved: {} });
  assert.throws(
    () => publishable({ home, id }),
    (e) => e.status === 409,
  );
  assert.ok(publishable({ home, id, withoutMockups: true }).draft);
  const ok2 = session({ decisions: mockDecisions(), approved: { map: 1 } });
  assert.ok(publishable({ home, id: ok2 }).draft);
});
