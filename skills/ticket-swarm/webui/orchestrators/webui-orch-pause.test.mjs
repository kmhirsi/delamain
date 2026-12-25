import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ALL, clearPause, readPauseFile, writePause } from '../../runner/interface-decisions.mjs';
import { orchestrators } from './webui-orch.mjs';
import { orchestratorsModel } from './webui-orch-model.mjs';
import { resumedMessage } from './webui-orch-pause.mjs';

const PARENT = 42;
const KEY = `p${PARENT}`;
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const line = (value) => `${JSON.stringify(value)}\n`;
const RESULT = line({ type: 'result', subtype: 'success', result: 'done', session_id: SESSION });
const TOOL = line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } });

function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'orch-pause-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const runs = [];
  const spawn = (command, argv, { env }) => {
    const exits = [];
    runs.push({ argv, file: env.SWARM_INBOX, end: () => exits.map((exit) => exit(0)) });
    return { pid: process.pid, on: (event, handler) => event === 'exit' && exits.push(handler), unref: () => {} };
  };
  const orch = orchestrators({ root, home: root, spawn, hosted: spawn, kill: () => {}, changed: () => {} });
  const dir = path.join(root, '.claude', 'swarm');
  const { record } = orch.act({ action: 'start', parent: PARENT, model: 'opus' });
  const stream = path.resolve(root, record.stream);
  appendFileSync(stream, line({ type: 'system', subtype: 'init', session_id: SESSION }));
  const inbox = (run = runs.at(-1)) =>
    readFileSync(run.file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((text) => JSON.parse(text))
      .map((m) => m.message?.content?.[0]?.text ?? m.request?.subtype);
  const pause = (over = {}) =>
    writePause(dir, KEY, { mode: 'hard', until: null, reason: 'paused by the owner', by: 'user', ...over });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const after = (ms) => {
    t.mock.timers.tick(ms);
    orch.drain();
  };
  return { root, dir, orch, runs, stream, inbox, pause, after };
}

const told = (s) => s.inbox().filter((text) => text.startsWith('Swarm watch: the owner paused #42'));

void test('a working orchestrator is told once that the owner paused the run', (t) => {
  const s = setup(t);
  s.after(0);
  assert.equal(told(s).length, 0);
  s.pause();
  s.after(1000);
  s.after(1000);
  assert.equal(told(s).length, 1);
  assert.match(told(s)[0], /start nothing, do not resume the run, and end your turn/u);
});

void test('an orchestrator that still works half a minute later has only its turn interrupted', (t) => {
  const s = setup(t);
  s.pause();
  s.after(0);
  appendFileSync(s.stream, TOOL);
  s.after(25e3);
  assert.ok(!s.inbox().includes('interrupt'));
  s.after(6e3);
  s.after(60e3);
  assert.equal(s.inbox().filter((text) => text === 'interrupt').length, 1);
  assert.equal(s.orch.list()[0].live, true, 'its session stays');
});

void test('the page counts it as still stopping until its turn ends or is cut', (t) => {
  const s = setup(t);
  const ending = () => {
    const [cell] = orchestratorsModel({ root: s.root, features: [{ n: PARENT }], decisions: [], pidAlive: () => true });
    return cell.ending === true;
  };
  assert.equal(ending(), false);
  s.pause();
  s.after(0);
  assert.equal(ending(), true);
  s.after(31e3);
  assert.equal(ending(), false, 'its turn was cut');
  s.pause({ reason: 'again' });
  s.after(1000);
  assert.equal(ending(), true);
  appendFileSync(s.stream, RESULT);
  assert.equal(ending(), false, 'its turn ended');
});

void test('an orchestrator that ended its turn is not interrupted, nor one that the owner talks to', (t) => {
  const ended = setup(t);
  ended.pause();
  ended.after(0);
  appendFileSync(ended.stream, RESULT);
  ended.after(31e3);
  assert.ok(!ended.inbox().includes('interrupt'));
  t.mock.timers.reset();

  const talking = setup(t);
  talking.pause();
  talking.after(0);
  talking.orch.act({ action: 'send', parent: PARENT, text: 'what is left?' });
  talking.after(31e3);
  assert.ok(!talking.inbox().includes('interrupt'));
});

void test('a soft pause tells it and interrupts nothing', (t) => {
  const s = setup(t);
  s.pause({ mode: 'soft' });
  s.after(0);
  s.after(120e3);
  assert.match(told(s)[0], /Running agents finish their run/u);
  assert.ok(!s.inbox().includes('interrupt'));
});

void test('a pause of a usage limit or of the orchestrator itself sends nothing', (t) => {
  const s = setup(t);
  const before = s.inbox();
  for (const by of ['auto', 'orchestrator']) {
    s.pause({ by });
    s.after(0);
    s.after(31e3);
    clearPause(s.dir, KEY);
    s.after(0);
  }
  assert.deepEqual(s.inbox(), before);
});

void test('on resume it hears what the pause cut', (t) => {
  const s = setup(t);
  writeFileSync(
    path.join(s.dir, `${KEY}.log`),
    [
      '10:00 #7 check npm test cut by the pause; it starts again on resume',
      '12:00 PAUSED hard (paused by the owner) until manual',
      '12:00 #8 check npm test cut by the pause; it starts again on resume',
      '',
    ].join('\n'),
  );
  s.pause();
  s.after(0);
  appendFileSync(s.stream, RESULT);
  clearPause(s.dir, KEY);
  s.after(5000);
  s.after(5000);
  const resumed = s.inbox().filter((text) => /the owner resumed #42/u.test(text));
  assert.equal(resumed.length, 1);
  assert.match(resumed[0], /#8 check npm test cut/u);
  assert.doesNotMatch(resumed[0], /#7/u);
});

void test('an orchestrator that died during the pause starts again from its session on resume', (t) => {
  const s = setup(t);
  s.pause();
  s.after(0);
  s.runs[0].end();
  s.after(60e3);
  assert.equal(s.runs.length, 1, 'nothing starts during the pause');
  clearPause(s.dir, KEY);
  s.after(0);
  assert.equal(s.runs.length, 2);
  assert.ok(s.runs[1].argv.includes('--resume'));
  assert.deepEqual(s.inbox(), [resumedMessage(PARENT, [])]);
});

void test('one that was dead before the pause, or stopped by the owner, stays as it is', (t) => {
  const dead = setup(t);
  dead.runs[0].end();
  dead.pause();
  dead.after(0);
  clearPause(dead.dir, KEY);
  dead.after(0);
  assert.equal(dead.runs.length, 1);
  t.mock.timers.reset();

  const stopped = setup(t);
  stopped.orch.act({ action: 'stop', parent: PARENT });
  stopped.pause();
  stopped.after(0);
  clearPause(stopped.dir, KEY);
  stopped.after(0);
  assert.equal(stopped.runs.length, 1);
});

void test('a pause of every run reaches it too', (t) => {
  const s = setup(t);
  writePause(s.dir, ALL, { mode: 'hard', until: null, reason: 'reboot', by: 'user' });
  s.after(0);
  assert.equal(told(s).length, 1);
});

void test('bringing back an orchestrator that was stopped with its run lifts that pause, and no other', (t) => {
  const s = setup(t);
  s.orch.act({ action: 'stop', parent: PARENT, pause: true });
  assert.equal(readPauseFile(s.dir, KEY).mode, 'soft');
  s.orch.act({ action: 'bring-back', parent: PARENT });
  assert.equal(readPauseFile(s.dir, KEY), null);

  s.runs.at(-1).end();
  s.pause();
  s.orch.act({ action: 'bring-back', parent: PARENT });
  assert.equal(readPauseFile(s.dir, KEY).mode, 'hard');
});
