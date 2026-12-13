// The live Orchestrator process: one long-lived Claude process that takes each message on an inbox file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { liveArgv, orchestrators } from './webui-orch.mjs';
import { IDLE_CLOSE_MS, NOTICE, orchPrompt } from './webui-procs.mjs';
import { closeLine, inputLine } from '../../providers/index.mjs';

const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const line = (value) => `${JSON.stringify(value)}\n`;
const RESULT = line({ type: 'result', subtype: 'success', result: 'done', session_id: SESSION });

/** A fake spawn that records its processes in `runs`; each lives until `end()`. */
const fakeSpawn = (runs) => (command, argv, options) => {
  const exits = [];
  const file = options.env.SWARM_INBOX;
  const run = {
    argv,
    options,
    inbox: () =>
      file && existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : [],
    end: () => exits.map((exit) => exit(0)),
  };
  runs.push(run);
  return { pid: process.pid, on: (event, handler) => event === 'exit' && exits.push(handler), unref: () => {} };
};

/** An orchestrator set over a temp repo with fake processes that stay alive until `end()`. */
function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-live-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const hostedRuns = [];
  const plainRuns = [];
  const orch = orchestrators({
    root,
    home: root,
    spawn: fakeSpawn(plainRuns),
    hosted: fakeSpawn(hostedRuns),
    kill: () => {},
    changed: () => {},
  });
  return { root, orch, runs: hostedRuns, plain: plainRuns };
}

/** Start the orchestrator of #42; the stream names its session, as Claude does. */
function started(t) {
  const s = setup(t);
  const { record } = s.orch.act({ action: 'start', parent: 42, model: 'opus' });
  const stream = path.resolve(s.root, record.stream);
  appendFileSync(stream, line({ type: 'system', subtype: 'init', session_id: SESSION }));
  return { ...s, record, stream };
}

const texts = (run) => run.inbox().map((m) => m.message?.content?.[0]?.text ?? m.request?.subtype ?? m);
const send = (s, body) => s.orch.act({ action: 'send', parent: 42, ...body });

void test('start launches the live process through the hosted spawn and puts the first prompt in its inbox', (t) => {
  const s = started(t);
  assert.equal(s.plain.length, 0);
  assert.equal(s.runs.length, 1);
  const [run] = s.runs;
  assert.deepEqual(run.argv, liveArgv({ model: 'opus', provider: 'claude' }));
  assert.equal(run.options.env.SWARM_INBOX, `${s.stream}.in.jsonl`);
  assert.deepEqual(run.inbox(), [JSON.parse(inputLine(orchPrompt(42, 'claude')))]);
});

void test('a message while the process works goes to its inbox, not to the queue', (t) => {
  const s = started(t);
  assert.equal(s.orch.list()[0].busy, true);
  assert.deepEqual(send(s, { text: 'wait for me' }), { queued: false });
  assert.equal(s.runs.length, 1);
  assert.deepEqual(texts(s.runs[0]), [orchPrompt(42, 'claude'), 'wait for me']);
  assert.equal(s.orch.list()[0].queued, 0);
  assert.match(readFileSync(s.stream, 'utf8'), /wait for me/u);
});

void test('a Swarm watch notice goes to the inbox of a live process too', (t) => {
  const s = started(t);
  send(s, { text: `${NOTICE} the runner restarted.` });
  assert.match(texts(s.runs[0]).at(-1), /^Swarm watch:/u);
});

void test('busy follows the turn while live stays true', (t) => {
  const s = started(t);
  const [working] = s.orch.list();
  assert.equal(working.live, true);
  assert.equal(working.busy, true);
  appendFileSync(s.stream, RESULT);
  const [waiting] = s.orch.list();
  assert.equal(waiting.live, true);
  assert.equal(waiting.busy, false);
  assert.equal(waiting.state, 'live');
  assert.equal(waiting.mode, 'auto');
  assert.equal(s.orch.feed(42).busy, false);
  assert.equal(s.orch.chat('p42').busy, false);
});

void test('an exit inside a turn is dead, an exit after a result is idle', (t) => {
  const s = started(t);
  s.runs[0].end();
  assert.equal(s.orch.list()[0].state, 'dead');
  appendFileSync(s.stream, RESULT);
  assert.equal(s.orch.list()[0].state, 'idle');
});

void test('interrupt writes the control line, and is a 409 when nothing lives', (t) => {
  const s = started(t);
  s.orch.act({ action: 'interrupt', parent: 42 });
  assert.equal(texts(s.runs[0]).at(-1), 'interrupt');
  s.runs[0].end();
  assert.throws(() => s.orch.act({ action: 'interrupt', parent: 42 }), { status: 409 });
});

void test('mode writes the control line and the next process starts in that mode', (t) => {
  const s = started(t);
  assert.throws(() => s.orch.act({ action: 'mode', parent: 42, mode: 'bypass' }), { status: 400 });
  s.orch.act({ action: 'mode', parent: 42, mode: 'acceptEdits' });
  const [, change] = s.runs[0].inbox();
  assert.deepEqual(change.request, { subtype: 'set_permission_mode', mode: 'acceptEdits' });
  assert.equal(s.orch.list()[0].mode, 'acceptEdits');
  s.runs[0].end();
  send(s, { text: 'again' });
  const argv = s.runs[1].argv;
  assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(argv.includes('--resume'));
});

void test('a message after the process ended resumes the session with it as the first inbox line', (t) => {
  const s = started(t);
  appendFileSync(s.stream, RESULT);
  s.runs[0].end();
  assert.deepEqual(send(s, { text: 'go on' }), { queued: false });
  assert.equal(s.runs.length, 2);
  assert.deepEqual(s.runs[1].argv, liveArgv({ sessionId: SESSION, provider: 'claude' }));
  assert.deepEqual(texts(s.runs[1]), ['go on']);
});

const PNG = Buffer.from('not really a png').toString('base64');

void test('images pass through to the inbox after the text', (t) => {
  const s = started(t);
  send(s, { text: 'look', images: [{ mediaType: 'image/png', data: PNG }] });
  const message = s.runs[0].inbox().at(-1).message;
  assert.deepEqual(message.content[1], {
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: PNG },
  });
  send(s, { images: [{ mediaType: 'image/webp', data: PNG }] });
  assert.ok(texts(s.runs[0]).at(-1).length > 0, 'an image alone still has a text block');
});

void test('images are validated', (t) => {
  const s = started(t);
  const bad = (body, what) => assert.throws(() => send(s, body), { status: 400 }, what);
  const png = { mediaType: 'image/png', data: PNG };
  bad({ text: 'x', images: Array.from({ length: 6 }, () => png) }, 'more than 5');
  bad({ text: 'x', images: [{ mediaType: 'image/bmp', data: PNG }] }, 'a type');
  bad({ text: 'x', images: [{ mediaType: 'image/png', data: 'not base64!' }] }, 'base64');
  bad({ text: 'x', images: [{ mediaType: 'image/png', data: 'A'.repeat(7_000_000) }] }, 'over 5 MB');
  bad({ text: 'x', images: 'png' }, 'not a list');
  bad({ text: '' }, 'no text and no image');
  assert.equal(s.runs[0].inbox().length, 1, 'a refused message reached the inbox');
  send(s, { text: 'x', images: Array.from({ length: 5 }, () => png) });
});

void test('a live process with no turn for 30 min is closed, and the next message resumes it', (t) => {
  const s = started(t);
  appendFileSync(s.stream, RESULT);
  s.orch.drain();
  assert.equal(s.runs[0].inbox().length, 1, 'a fresh one is closed');
  const old = new Date(Date.now() - IDLE_CLOSE_MS - 60_000);
  utimesSync(s.stream, old, old);
  s.orch.drain();
  assert.equal(readFileSync(`${s.stream}.in.jsonl`, 'utf8').endsWith(closeLine), true);
  s.orch.drain();
  assert.equal(s.runs[0].inbox().length, 2, 'closed once');
  // A message while it closes waits for its exit.
  assert.deepEqual(send(s, { text: 'one more' }), { queued: true });
  s.runs[0].end();
  s.orch.drain();
  assert.equal(s.runs.length, 2);
  assert.deepEqual(texts(s.runs[1]), ['one more']);
  assert.ok(s.runs[1].argv.includes('--resume'));
});

void test('a live process in a turn is never closed for idleness', (t) => {
  const s = started(t);
  const old = new Date(Date.now() - IDLE_CLOSE_MS - 60_000);
  utimesSync(s.stream, old, old);
  s.orch.drain();
  assert.equal(s.runs[0].inbox().length, 1);
});

void test('the idle close of a listed record never throws in the timer, whatever a read of its parent finds', (t) => {
  const s = started(t);
  appendFileSync(s.stream, RESULT);
  const old = new Date(Date.now() - IDLE_CLOSE_MS - 60_000);
  utimesSync(s.stream, old, old);
  // A record that the listing finds and that a read by its parent does not: the old close read it again and threw.
  const dir = path.dirname(path.resolve(s.root, s.record.stream));
  const stray = { ...s.record, parent: 55 };
  const found = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('p42.json'));
  assert.equal(found.length, 1, 'the record file of #42');
  writeFileSync(path.join(dir, path.dirname(found[0]), 'p77.json'), JSON.stringify(stray));
  assert.doesNotThrow(() => s.orch.drain());
  assert.equal(readFileSync(`${s.stream}.in.jsonl`, 'utf8').endsWith(closeLine), true);
});
