import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readLanding, writeLanding } from '../../runner/interface-files.mjs';
import { sendBack, tellLandings } from './webui-orch-life.mjs';

const PARENT = 42;
const T0 = Date.parse('2026-01-01T00:00:00.000Z');

function setup(t, over = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const root = mkdtempSync(path.join(tmpdir(), 'orch-landing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sent = [];
  const record = { parent: PARENT, startedAt: new Date(T0).toISOString(), stopped: false, ...over };
  const procs = { busy: () => over.busy === true, send: (parent, text) => sent.push({ parent, text }) };
  const tell = () => tellLandings({ root, store: { all: () => [record] }, procs });
  const wait = (ms) => t.mock.timers.setTime(T0 + ms);
  return { root, sent, tell, wait };
}

const found = { step: 'ci', state: 'fixing', fixes: [61, 62] };

void test('an idle orchestrator is told once of the tickets that the landing opened', (t) => {
  const s = setup(t);
  writeLanding(s.root, PARENT, found);
  s.tell();
  assert.deepEqual(s.sent, [], 'its own watch has a minute to see them');
  s.wait(90e3);
  s.tell();
  s.tell();
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /^Swarm watch: .*#61, #62/u);
  writeLanding(s.root, PARENT, { state: 'run' });
  s.wait(180e3);
  writeLanding(s.root, PARENT, { state: 'fixing' });
  s.wait(300e3);
  s.tell();
  assert.equal(s.sent.length, 2, 'the next findings are told too');
});

for (const over of [{ busy: true }, { stopped: true }]) {
  void test(`an orchestrator that is ${Object.keys(over)[0]} is not told`, (t) => {
    const s = setup(t, over);
    writeLanding(s.root, PARENT, found);
    s.wait(90e3);
    s.tell();
    assert.deepEqual(s.sent, []);
  });
}

void test('a review sent back is no longer ready, and is told once', (t) => {
  const s = setup(t);
  writeLanding(s.root, PARENT, { step: 'ready', state: 'done', head: 'aaaa' });
  const parents = [];
  sendBack(s.root, PARENT, (n) => parents.push(n));
  assert.deepEqual(parents, [PARENT]);
  const { state, reason } = readLanding(s.root, PARENT);
  assert.deepEqual([state, reason], ['fixing', 'sent back']);
  s.wait(90e3);
  s.tell();
  assert.deepEqual(s.sent, []);
});

void test('a review that could not be sent back stays ready', (t) => {
  const s = setup(t);
  writeLanding(s.root, PARENT, { step: 'ready', state: 'done' });
  assert.throws(() =>
    sendBack(s.root, PARENT, () => {
      throw new Error('no session');
    }),
  );
  assert.equal(readLanding(s.root, PARENT).state, 'done');
});
