import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { planFor } from '../../webui/v2/views/codebase/codebase-layout.mjs';
import { encodeTape } from './pack.mjs';
import { startTape } from './play.mjs';
import { eventParser } from './record.mjs';

const type = 'application/json';

function tapeOf() {
  const bodies = {};
  const keep = (value) => {
    const hash = `h${Object.keys(bodies).length}`;
    bodies[hash] = { text: JSON.stringify(value) };
    return hash;
  };
  const answer = (value, t = 1, status = 200) => ({ t, status, type, body: keep(value) });
  const message = (value) => ({ message: { t: 1, body: keep(value) } });
  const thread = (seq) => answer({ id: 'c1', seq, total: seq, changed: [] });
  return {
    version: 1,
    scenes: [
      {
        name: 'one',
        t: 10,
        at: '2026-01-02T03:04:05.000Z',
        answers: {
          '/ticket?n=13': answer('thirteen', 1),
          '/ticket?n=14': answer('fourteen', 2),
          '/gone': answer({ error: 'no' }, 1, 409),
          '/pet/thread?id=c1&since=-1': thread(3),
        },
        streams: { '/events': message({ scene: 1 }), '/events?chat=p1': { chat: { t: 1, body: keep({ said: 1 }) } } },
      },
      {
        name: 'two',
        t: 20,
        at: '2026-01-02T05:04:05.000Z',
        answers: { '/ticket?n=14': answer('fourteen again', 11), '/pet/thread?id=c1&since=-1': thread(5) },
        streams: { '/events': message({ scene: 2 }) },
      },
    ],
    posts: [
      { t: 5, url: '/action', sent: keep({ action: 'stop' }), events: [], status: 200, type, body: keep('stopped') },
      {
        t: 6,
        url: '/action',
        sent: keep({ action: 'start', n: 1 }),
        events: [keep({ id: 'x', done: true })],
        status: 202,
        type,
        body: keep({ id: 'x' }),
      },
    ],
    bodies,
  };
}

async function played(t, tape = tapeOf(), options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'tape-play-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.tape');
  writeFileSync(file, encodeTape(tape));
  const player = await startTape(file, options);
  t.after(player.close);
  const get = async (url) => {
    const response = await fetch(new URL(url, player.url));
    return { status: response.status, how: response.headers.get('x-tape'), value: await response.json() };
  };
  const post = async (url, body) => {
    const response = await fetch(new URL(url, player.url), { method: 'POST', body: JSON.stringify(body) });
    return { status: response.status, value: await response.json() };
  };
  return { player, get, post };
}

function listen(t, url) {
  const got = [];
  let wake = null;
  const reading = request(url);
  reading.on('error', () => {});
  reading.on('response', (response) => {
    response.on('error', () => {});
    const parse = eventParser(({ event, data }) => {
      got.push([event, JSON.parse(data)]);
      wake?.();
    });
    response.on('data', parse);
  });
  reading.end();
  t.after(() => reading.destroy());
  const until = async (count) => {
    if (got.length < count) {
      await new Promise((resolve) => {
        wake = resolve;
      });
      await until(count);
    }
    return got;
  };
  return until;
}

test('a tape made before the row of chats has no other chats, and that is no missing answer', async (t) => {
  const { player, get } = await played(t);
  assert.deepEqual((await get('/pet/threads')).value, { threads: [] });
  assert.deepEqual(
    player.asked().map(({ how }) => how),
    ['empty'],
  );
});

test('a plan recorded before its agents had chats shows an empty chat, never the chat of another', async (t) => {
  const { player, get } = await played(t);
  const { value } = await get('/pet/thread?plan=p1&lens=ui&since=-1');
  assert.equal(value.id, 'p1-ui');
  assert.equal(value.seq, 0);
  assert.equal(value.meta.busy, false);
  assert.deepEqual(
    player.asked().map(({ how }) => how),
    ['empty'],
  );
});

test('a route answers as at the scene: the same address, else the same path, else a 404 with the path', async (t) => {
  const { player, get } = await played(t);
  assert.deepEqual(await get('/ticket?n=13'), { status: 200, how: 'exact', value: 'thirteen' });
  assert.deepEqual(await get('/ticket?n=99'), { status: 200, how: 'path', value: 'fourteen' });
  assert.equal((await get('/gone')).status, 409);
  const none = await get('/nowhere?x=1');
  assert.equal(none.status, 404);
  assert.match(none.value.error, /GET \/nowhere at the scene "one"/u);
  assert.equal(player.seek('two'), '2026-01-02T05:04:05.000Z');
  assert.equal((await get('/ticket?n=14')).value, 'fourteen again');
  assert.deepEqual(
    player.asked().map(({ how, scene }) => [how, scene]),
    [
      ['exact', 'one'],
      ['path', 'one'],
      ['exact', 'one'],
      ['none', 'one'],
      ['exact', 'two'],
    ],
  );
  assert.throws(() => player.seek('three'), /No scene "three".*one, two/u);
});

test('a tape made before the Git view has no changes to commit', async (t) => {
  const { player, get } = await played(t);
  assert.deepEqual(await get('/git/mark?all=1'), { status: 200, how: null, value: { ok: true, n: 0, mb: 0 } });
  assert.deepEqual(
    player.asked().map(({ how }) => how),
    ['empty'],
  );
});

test('the map of the code comes with its places, which the tape does not hold', async (t) => {
  const tape = tapeOf();
  const parts = [{ name: 'Game', areas: [{ name: 'All', files: ['a.mjs'] }] }];
  tape.bodies.map = { text: JSON.stringify({ sha: 'abc', parts, files: [] }) };
  tape.scenes[0].answers['/codebase?now=1'] = { t: 1, status: 200, type, body: 'map' };
  const { get } = await played(t, tape);
  const { value } = await get('/codebase?now=1');
  assert.equal(value.sha, 'abc');
  assert.deepEqual(value.plan, planFor(value));
});

test('the events give the model at once and again on seek, and a chat stream gets the shared model', async (t) => {
  const { player } = await played(t);
  const all = listen(t, `${player.url}events`);
  const chat = listen(t, `${player.url}events?chat=p1`);
  assert.deepEqual(await all(1), [['message', { scene: 1 }]]);
  assert.deepEqual(await chat(2), [
    ['message', { scene: 1 }],
    ['chat', { said: 1 }],
  ]);
  player.seek('two');
  assert.deepEqual((await all(2))[1], ['message', { scene: 2 }]);
});

test('a tape made before the feed of plans gives the plans from the pages it holds, the newest of each', async (t) => {
  const tape = tapeOf();
  const plan = { id: 'p', idea: 'Dark mode', state: 'asking', decisions: [], updatedAt: '2026-01-02T03:00:00.000Z' };
  const later = { ...plan, state: 'done', updatedAt: '2026-01-02T03:01:00.000Z' };
  const made = { ...plan, id: 'made', published: { parent: 4, complete: true } };
  tape.bodies.list = { text: JSON.stringify({ sessions: [plan, made] }) };
  tape.bodies.one = { text: JSON.stringify(later) };
  const page = { t: 1, status: 200, type };
  Object.assign(tape.scenes[0].answers, {
    '/plan': { ...page, body: 'list' },
    '/plan?id=p': { ...page, body: 'one' },
  });
  const { player } = await played(t, tape);
  const [, [event, plans]] = await listen(t, `${player.url}events`)(2);
  assert.equal(event, 'plans');
  assert.deepEqual(
    plans.map(({ id, state }) => [id, state]),
    [['p', 'done']],
  );
});

test('a post gives the answer recorded for its action, sends its events again, and is kept', async (t) => {
  const { player, post } = await played(t);
  const events = listen(t, `${player.url}events`);
  await events(1);
  assert.deepEqual(await post('/action', { action: 'start', n: 2 }), { status: 202, value: { id: 'x' } });
  assert.deepEqual((await events(2))[1], ['action', { id: 'x', done: true }]);
  assert.deepEqual(await post('/action', { action: 'stop' }), { status: 200, value: 'stopped' });
  const none = await post('/plan/answer', { q: 1 });
  assert.equal(none.status, 404);
  assert.match(none.value.error, /POST \/plan\/answer/u);
  assert.deepEqual(
    player.posted().map(({ path: at, body, scene }) => [at, body, scene]),
    [
      ['/action', { action: 'start', n: 2 }, 'one'],
      ['/action', { action: 'stop' }, 'one'],
      ['/plan/answer', { q: 1 }, 'one'],
    ],
  );
});

test('the poll of a chat waits while nothing is new, and wakes on seek', async (t) => {
  const { player, get } = await played(t);
  assert.equal((await get('/pet/thread?id=c1&since=-1')).value.seq, 3);
  let answered = false;
  const waiting = get('/pet/thread?id=c1&since=3').then((answer) => {
    answered = true;
    return answer;
  });
  await get('/ticket?n=13');
  assert.equal(answered, false);
  player.seek('two');
  assert.equal((await waiting).value.seq, 5);
});

test('the page comes from this repo, and no file outside it', async (t) => {
  const { player } = await played(t);
  const read = async (url) => {
    const response = await fetch(new URL(url, player.url));
    await response.arrayBuffer();
    return [response.status, response.headers.get('content-type')];
  };
  assert.deepEqual(await read('/v2'), [200, 'text/html; charset=utf-8']);
  assert.deepEqual(await read('/v2/shell/shell.mjs'), [200, 'text/javascript; charset=utf-8']);
  assert.deepEqual(await read('/update-gh-board/tiers.mjs'), [200, 'text/javascript; charset=utf-8']);
  assert.equal((await read('/v2/..%2fserver%2fwebui-server.mjs'))[0], 404);
  assert.deepEqual(player.asked(), []);
});

test('a tape of another version is refused', async (t) => {
  await assert.rejects(played(t, { ...tapeOf(), version: 9 }), /version 9/u);
});

const guided = () => ({
  ...tapeOf(),
  away: { 'webui.setup-later': 'yes' },
  chapters: [
    { name: 'Ask', scene: 'one', hash: 'plan/a', says: 'It asks.' },
    { name: 'Build', lapse: 'two', hash: 'map', says: 'It builds.' },
  ],
});

test('the demo opens on its own page, which knows the chapters and the moments of each', async (t) => {
  const tape = guided();
  tape.scenes[1].name = 'two-001';
  const { player } = await played(t, tape, { demo: true });
  const page = await fetch(player.url);
  assert.match(page.headers.get('content-type'), /text\/html/u);
  assert.match(await page.text(), /<iframe id="app"/u);
  const state = await (await fetch(new URL('/demo/state', player.url))).json();
  assert.deepEqual(state.away, { 'webui.setup-later': 'yes' });
  assert.deepEqual(state.chapters[0].scene, { name: 'one', t: tape.scenes[0].t });
  assert.deepEqual(state.chapters[1].moments, [{ name: 'two-001', t: 20 }]);
  const goTo = (name) => fetch(new URL('/demo/scene', player.url), { method: 'POST', body: JSON.stringify({ name }) });
  assert.deepEqual(await (await goTo('two-001')).json(), { at: '2026-01-02T05:04:05.000Z' });
  assert.equal(player.scene(), 'two-001');
  assert.equal((await goTo('nowhere')).status, 404);
  assert.equal(player.scene(), 'two-001');
  const app = await (await fetch(new URL('/v2', player.url))).text();
  assert.match(app, /src="\/demo\/inside\.js" data-at="2026-01-02T05:04:05\.000Z"/u);
});

const press = (player) =>
  fetch(new URL('/action', player.url), { method: 'POST', body: JSON.stringify({ action: 'stop' }) });

test('a button pressed in the demo starts nothing, also when the tape knows its answer', async (t) => {
  const { player } = await played(t, guided(), { demo: true });
  const refused = await press(player);
  assert.equal(refused.status, 404);
  assert.match((await refused.json()).error, /recorded run, so nothing starts/u);
});

test('a tape with no chapters is no demo', async (t) => {
  await assert.rejects(played(t, tapeOf(), { demo: true }), /has no chapters/u);
});
