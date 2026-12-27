import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BIG, assertClean, bodyOf, decodeTape, pack, reportOf } from './pack.mjs';
import { SAMPLE } from './sample.mjs';
import { rulesFor, scrubBytes } from './scrub.mjs';
import { openStore } from './store.mjs';

const OWN = { home: String.raw`C:\Users\Marta`, users: ['Marta'], machines: ['WORKSHOP-7'] };
const JSON_TYPE = 'application/json';

const text = (value) => Buffer.from(JSON.stringify(value));
const scene = (more) => ({ name: 's', answers: {}, streams: {}, ...more });

async function rawTape(t, fill) {
  const home = mkdtempSync(path.join(tmpdir(), 'tape-pack-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const from = path.join(home, 'raw');
  const store = await openStore(from, { now: () => 0 });
  fill({
    get: (at, url, value, type = JSON_TYPE) =>
      store.add(
        { t: at, kind: 'answer', method: 'GET', url, status: 200, type },
        { body: Buffer.isBuffer(value) ? value : text(value) },
      ),
    event: (at, value, name = 'message') =>
      store.add({ t: at, kind: 'event', url: '/events', event: name }, { body: text(value) }),
    mark: (at, name) => store.add({ t: at, kind: 'mark', name }),
    post: (at, url, sent, value) =>
      store.add(
        { t: at, kind: 'answer', method: 'POST', url, status: 200, type: JSON_TYPE },
        { sent: text(sent), body: text(value) },
      ),
  });
  await store.flush();
  return { from, out: path.join(home, 'out', 'small.tape') };
}

const valueAt = (tape, name, url) => {
  const answer = tape.scenes.find((one) => one.name === name).answers[url];
  return answer && JSON.parse(bodyOf(tape.bodies[answer.body]));
};

test('a scene keeps the answers that were current at it, and first answers up to the next scene', async (t) => {
  const { from, out } = await rawTape(t, ({ get, event, mark }) => {
    event(1, { model: 1 });
    get(1, '/plan?id=a', 'old');
    get(2, '/plan?id=a', 'one');
    mark(3, 'first');
    get(4, '/plan?id=a', 'two');
    get(4, '/ticket?n=1', 'opened later');
    event(5, { model: 2 });
    mark(6, 'skipped');
    get(7, '/plan?id=a', 'three');
    get(7, '/journeys/x.png?at=1', 'x1');
    get(8, '/journeys/x.png?at=2', 'x2');
    mark(9, 'last');
  });
  const done = await pack({ from, out, scenes: ['last', 'first'], own: OWN });
  const tape = decodeTape(readFileSync(out));
  assert.deepEqual(
    tape.scenes.map((one) => one.name),
    ['last', 'first'],
  );
  assert.equal(valueAt(tape, 'first', '/plan?id=a'), 'one');
  assert.equal(valueAt(tape, 'first', '/ticket?n=1'), 'opened later');
  assert.equal(valueAt(tape, 'first', '/journeys/x.png?at=1'), undefined);
  assert.equal(valueAt(tape, 'last', '/plan?id=a'), 'three');
  assert.equal(valueAt(tape, 'last', '/journeys/x.png?at=1'), undefined);
  assert.equal(valueAt(tape, 'last', '/journeys/x.png?at=2'), 'x2');
  const model = (n) => JSON.parse(bodyOf(tape.bodies[tape.scenes[n].streams['/events'].message.body]));
  assert.deepEqual([model(0), model(1)], [{ model: 2 }, { model: 1 }]);
  assert.ok(!Object.values(tape.bodies).some((body) => ['"old"', '"two"', '"x1"'].includes(body.text)));
  assert.match(reportOf(done), /small\.tape: .* KB, scenes last, first/u);
  assert.match(reportOf(done), /\d KB +\d+ {2}\/plan/u);
  assert.match(reportOf({ ...done, size: BIG + 1, big: true }), /THE TAPE IS OVER 5\.0 MB/u);
});

test('the last mark of a name is the scene, so a scene can be marked again', async (t) => {
  const { from, out } = await rawTape(t, ({ get, mark }) => {
    get(1, '/plan', 'wrong');
    mark(2, 'one');
    get(3, '/plan', 'right');
    mark(4, 'one');
  });
  await pack({ from, out, own: OWN });
  const tape = decodeTape(readFileSync(out));
  assert.equal(tape.scenes.length, 1);
  assert.equal(valueAt(tape, 'one', '/plan'), 'right');
});

test('private things go from the bodies, the events, the posts and the addresses', async (t) => {
  const root = String.raw`C:\Users\Marta\notes`;
  const { from, out } = await rawTape(t, ({ get, event, mark, post }) => {
    event(1, { root, host: 'box.tail1a2b3c.ts.net' });
    get(1, `/pet/file?path=${encodeURIComponent(root)}`, { text: 'mail marta@corp.io, 100.99.1.2' });
    post(1, '/repos/open', { root }, { url: 'http://192.168.1.4:4471/', by: 'mvdberg' });
    mark(2, 'one');
  });
  const done = await pack({ from, out, own: OWN, hide: { accounts: ['mvdberg'] } });
  const packed = JSON.stringify(decodeTape(readFileSync(out)));
  assert.doesNotMatch(packed, /marta|tail1a2b3c|corp\.io|100\.99|192\.168|mvdberg/iu);
  assert.match(packed, /C%3A%5CUsers%5Cdemo%5Cnotes/u);
  assert.deepEqual(done.machines, ['box']);
  assert.match(reportOf(done), /MACHINES SEEN: box/u);
});

test('a private name left in a picture fails loudly, and nothing is written', async (t) => {
  const { from, out } = await rawTape(t, ({ get, mark }) => {
    get(1, '/proof/a.png', Buffer.from('\u0000PNG by Marta\u0000', 'latin1'), 'image/png');
    mark(2, 'one');
  });
  await assert.rejects(
    pack({ from, out, own: OWN }),
    /PRIVATE THINGS ARE STILL ON THE TAPE.*\n.*user name in \/proof\/a\.png/u,
  );
  assert.equal(existsSync(out), false);
  const done = await pack({ from, out, own: OWN, drop: ['/proof/'] });
  assert.deepEqual(done.pictures, []);
});

test('the check reads bodies, sent bodies, streams and addresses of a packed tape', () => {
  const rules = rulesFor(OWN);
  const clean = { a: { text: '{}' } };
  const bodies = { ...clean, b: { text: `"${'ghp'}_0123456789abcdef0123"` } };
  const post = { url: '/x', sent: 'a', body: 'a', events: [] };
  assert.doesNotThrow(() => assertClean({ scenes: [scene({})], posts: [post], bodies: clean }, rules));
  assert.throws(
    () => assertClean({ scenes: [scene({})], posts: [{ ...post, sent: 'b' }], bodies }, rules),
    /token in POST/u,
  );
  const streams = { '/events': { message: { t: 1, body: 'b' } } };
  assert.throws(() => assertClean({ scenes: [scene({ streams })], posts: [], bodies }, rules), /token in \/events/u);
  const answers = { '/x?u=marta%40corp.io': { body: 'a' } };
  assert.throws(() => assertClean({ scenes: [scene({ answers })], posts: [], bodies: clean }, rules), /in an address/u);
});

test('a scene that is not on the tape is an error that names the scenes', async (t) => {
  const { from, out } = await rawTape(t, ({ mark }) => mark(1, 'one'));
  await assert.rejects(pack({ from, out, scenes: ['two'], own: OWN }), /No scene "two".*It has: one/u);
  const empty = await rawTape(t, () => {});
  await assert.rejects(pack({ ...empty, own: OWN }), /The tape has no scene/u);
});

test('the sample tape has its three scenes, nothing private, and is small', () => {
  const bytes = readFileSync(SAMPLE);
  const tape = decodeTape(bytes);
  assert.deepEqual(
    tape.scenes.map((one) => one.name),
    ['asking', 'running', 'ready'],
  );
  assert.doesNotThrow(() => assertClean(tape, rulesFor()));
  assert.ok(bytes.length < 200 * 1024);
});

test('a picture that is named to be blanked is not on the tape, and its address still answers', async (t) => {
  const secret = Buffer.from('a picture with words drawn in it');
  const plain = Buffer.from('another picture');
  const { from, out } = await rawTape(t, ({ get, mark }) => {
    get(1, '/plan/mockup.png?id=a&screen=off&v=1', secret, 'image/png');
    get(1, '/plan/mockup.png?id=a&screen=off&v=2', plain, 'image/png');
    mark(2, 's');
  });
  await pack({ from, out, blank: ['screen=off&v=1'], own: OWN });
  const tape = decodeTape(readFileSync(out));
  const picture = (v) => bodyOf(tape.bodies[tape.scenes[0].answers[`/plan/mockup.png?id=a&screen=off&v=${v}`].body]);
  assert.equal(picture(1).subarray(1, 4).toString(), 'PNG');
  assert.deepEqual(picture(2), plain);
  assert.ok(!Object.values(tape.bodies).some((body) => bodyOf(body).equals(secret)));
});

test('a tape in the repo is small, and packing it again would find nothing to remove', () => {
  const samples = path.join(import.meta.dirname, 'samples');
  const names = readdirSync(samples).filter((name) => name.endsWith('.tape'));
  assert.ok(names.includes('remote-run.tape'));
  const rules = rulesFor();
  for (const name of names) {
    const bytes = readFileSync(path.join(samples, name));
    assert.ok(bytes.length < BIG, `${name} is over the size limit`);
    const tape = decodeTape(bytes);
    assertClean(tape, rules);
    if (tape.run) {
      const run = JSON.stringify(tape.run);
      const again = scrubBytes(Buffer.from(run), JSON_TYPE, rules).toString('utf8');
      assert.ok(again === run, `${name} holds something that packing removes, in the kept run`);
    }
    for (const [hash, body] of Object.entries(tape.bodies)) {
      if (body.text !== undefined) {
        const again = scrubBytes(bodyOf(body), JSON_TYPE, rules).toString('utf8');
        assert.ok(again === body.text, `${name} holds something that packing removes, in the body ${hash}`);
      }
    }
  }
});
