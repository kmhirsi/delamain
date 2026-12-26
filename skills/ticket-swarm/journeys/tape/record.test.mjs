import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startTape } from './play.mjs';
import { eventParser, markAt, startRecorder } from './record.mjs';
import { readStore } from './store.mjs';

function appOn(port, answers) {
  const seen = [];
  const streams = new Set();
  const answer = async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url.startsWith('/events')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify(answers.model)}\n\n`);
      streams.add(res);
      res.on('close', () => streams.delete(res));
      return;
    }
    const found = answers[req.url];
    res.writeHead(found === undefined ? 404 : 200, { 'content-type': 'application/json', 'x-own': 'kept' });
    res.end(JSON.stringify(found ?? { error: 'none' }));
  };
  const server = createServer((req, res) => void answer(req, res));
  const close = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const at = server.address().port;
      resolve({ seen, streams, port: at, url: `http://127.0.0.1:${at}`, close });
    });
  });
}

async function recording(t, answers) {
  const dir = mkdtempSync(path.join(tmpdir(), 'tape-record-'));
  const app = await appOn(0, answers);
  const recorder = await startRecorder({ to: app.url, dir });
  t.after(async () => {
    await recorder.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, app, recorder };
}

const linesOf = async (dir, kind) => (await readStore(dir)).lines.filter((line) => line.kind === kind);

const textOf = async (url, options) => (await fetch(url, options)).text();

function listen(url) {
  const got = [];
  let wake = null;
  const reading = request(url);
  const ended = new Promise((resolve) => {
    reading.on('close', resolve);
  });
  reading.on('error', () => {});
  reading.on('response', (response) => {
    response.on('error', () => {});
    const parse = eventParser(({ data }) => {
      got.push(JSON.parse(data));
      wake?.();
    });
    response.on('data', parse);
  });
  reading.end();
  const until = async (count) => {
    if (got.length < count) {
      await new Promise((resolve) => {
        wake = resolve;
      });
      await until(count);
    }
    return got;
  };
  return { until, ended, stop: () => reading.destroy() };
}

test('the page gets the answer as it is, the app sees its own address, and the tape keeps a post whole', async (t) => {
  const { dir, app, recorder } = await recording(t, { '/action': { ok: true }, '/plan?id=a': [1] });
  const answer = await fetch(`${recorder.url}action`, {
    method: 'POST',
    headers: { origin: recorder.url.slice(0, -1), 'content-type': 'application/json' },
    body: '{"action":"start"}',
  });
  assert.deepEqual([answer.status, answer.headers.get('x-own'), await answer.json()], [200, 'kept', { ok: true }]);
  await textOf(`${recorder.url}plan?id=a`);
  assert.equal(app.seen[0].headers.host, `127.0.0.1:${app.port}`);
  assert.equal(app.seen[0].headers.origin, app.url);
  assert.equal(app.seen[0].body, '{"action":"start"}');
  await recorder.flush();
  const { lines, body } = await readStore(dir);
  const [post, get] = lines.filter((line) => line.kind === 'answer');
  assert.deepEqual([post.method, post.url, post.status, post.type], ['POST', '/action', 200, 'application/json']);
  assert.equal(body(post.sent).toString(), '{"action":"start"}');
  assert.equal(body(post.body).toString(), '{"ok":true}');
  assert.equal(get.url, '/plan?id=a');
  assert.ok(get.t >= post.t);
});

test('a strange host or origin is passed on as it came, so the checks of the app still refuse it', async (t) => {
  const { app, recorder } = await recording(t, { '/action': {} });
  const evil = { method: 'POST', headers: { origin: 'http://evil.test' }, body: '{"name":"x"}' };
  await textOf(`${recorder.url}action`, evil);
  assert.equal(app.seen[0].headers.origin, 'http://evil.test');
  await new Promise((resolve) => {
    request(`${recorder.url}plan`, { headers: { host: 'evil.test' } }, (response) => {
      response.resume();
      response.on('end', resolve);
    }).end();
  });
  assert.equal(app.seen[1].headers.host, 'evil.test');
  assert.equal((await fetch(`${recorder.url}__tape/mark`, evil)).status, 404);
});

test('the files of the page are passed on and not kept', async (t) => {
  const { dir, app, recorder } = await recording(t, {});
  const files = ['v2', 'v2/shell/shell.css', '@0123456789ab/v2/shell/shell.mjs', 'update-gh-board/tiers.mjs'];
  await Promise.all(files.map((url) => textOf(`${recorder.url}${url}`)));
  await recorder.flush();
  assert.equal(app.seen.length, 4);
  assert.deepEqual(await linesOf(dir, 'answer'), []);
});

test('a mark reads every known address again, so the scene has them as they are now', async (t) => {
  const answers = { model: { n: 1 }, '/plan?id=a': 'before', '/proofs?parent=12': 'also' };
  const { dir, recorder } = await recording(t, answers);
  await textOf(`${recorder.url}plan?id=a`);
  Object.assign(answers, { model: { n: 2 }, '/plan?id=a': 'now' });
  const done = await markAt(recorder.url, 'built', ['proofs?parent=12', '/lost']);
  assert.deepEqual([done.name, done.read, done.missed, done.lost], ['built', 4, [], 0]);
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
  Object.assign(answers, { '/plan?id=a': 'later' });
  await recorder.mark('later');
  const tape = await startTape(dir);
  t.after(tape.close);
  assert.deepEqual(tape.scenes, ['built', 'later']);
  assert.equal(await textOf(new URL('/plan?id=a', tape.url)), '"now"');
  assert.equal(await textOf(new URL('/proofs?parent=12', tape.url)), '"also"');
  const events = listen(`${tape.url}events`);
  assert.deepEqual(await events.until(1), [{ n: 2 }]);
  events.stop();
  await assert.rejects(markAt(recorder.url, 'no spaces'), /name of a scene/u);
  await assert.rejects(markAt(recorder.url, 'mangled', ['C:/Program Files/Git/plan']), /leave out the first slash/u);
});

test('events pass through as they come, and the tape goes on after a restart of the app', async (t) => {
  const { dir, app, recorder } = await recording(t, { model: { n: 1 }, '/jobs': [] });
  const events = listen(`${recorder.url}events`);
  await events.until(1);
  for (const stream of app.streams) {
    stream.write('event: action\ndata: {"id":"é"}\n\ndata: {"n":2}\n\n');
  }
  assert.deepEqual(await events.until(3), [{ n: 1 }, { id: 'é' }, { n: 2 }]);
  await app.close();
  await events.ended;
  await assert.rejects(textOf(`${recorder.url}jobs`), 'a page sees a lost connection, as without the recorder');
  const again = await appOn(app.port, { model: { n: 3 }, '/jobs': ['back'] });
  t.after(again.close);
  assert.equal(await textOf(`${recorder.url}jobs`), '["back"]');
  const more = listen(`${recorder.url}events`);
  assert.deepEqual(await more.until(1), [{ n: 3 }]);
  more.stop();
  await recorder.flush();
  assert.deepEqual(
    (await linesOf(dir, 'event')).map((line) => line.event),
    ['message', 'action', 'message', 'message'],
  );
});

test('a recorder that starts again on the same folder goes on with the same tape and its addresses', async (t) => {
  const { dir, app, recorder } = await recording(t, { model: {}, '/plan': 1 });
  await textOf(`${recorder.url}plan`);
  await recorder.mark('one');
  await recorder.close();
  const second = await startRecorder({ to: app.url, dir });
  t.after(second.close);
  assert.equal((await second.mark('two')).read, 2);
  assert.deepEqual(
    (await linesOf(dir, 'mark')).map((line) => line.name),
    ['one', 'two'],
  );
});

test('an event cut anywhere, also inside a letter, is one event', () => {
  const got = [];
  const parse = eventParser((event) => got.push(event));
  for (const byte of Buffer.from('event: chat\ndata: {"t":"é"}\n\ndata: 2\n\n')) {
    parse(Buffer.from([byte]));
  }
  assert.deepEqual(got, [
    { event: 'chat', data: '{"t":"é"}' },
    { event: 'message', data: '2' },
  ]);
});
