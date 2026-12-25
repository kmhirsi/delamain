import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePause } from '../../runner/interface-decisions.mjs';
import { snapshot } from './webui-model.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const PID = 4242;

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-stopping-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(FIXTURE, root, { recursive: true });
  const dir = path.join(root, '.claude', 'swarm');
  const write = (name, value) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  write('p200.alive', { pid: PID, t: NOW.toISOString(), cmd: 'run 200' });
  const pauseNow = (alive = [PID]) =>
    snapshot(root, NOW, { pidAlive: (pid) => alive.includes(pid) }).runs.find((r) => r.key === 'p200').pause;
  return { dir, write, pauseNow };
}

const holdOf = (run, ticket) => ({ name: 'gates', ticket, by: 'runner', role: null, run, slot: 0, since: NOW });

void test('a run without a pause has nothing that stops', (t) => {
  assert.equal(fixture(t).pauseNow(), null);
});

void test('a paused run lists the agents and test runs of its own that still work', (t) => {
  const f = fixture(t);
  writePause(f.dir, 'p200', { mode: 'hard', until: null, reason: 'paused by the owner', by: 'user' });
  assert.deepEqual(f.pauseNow().stopping, { agents: [], tests: [], orchestrator: false });

  f.write('p200/201-coder-2.jsonl.open', '');
  f.write('p200/202-ui-reviewer.jsonl.open', '');
  f.write('p100/101-coder.jsonl.open', '');
  f.write('lock-held/77-1.json', holdOf('p200', 203));
  f.write('lock-held/78-1.json', holdOf('p100', 101));
  f.write('lock-held/79-1.json', holdOf('p200', 204));
  assert.deepEqual(f.pauseNow([PID, 77, 78]).stopping, {
    agents: [
      { ticket: 201, role: 'coder' },
      { ticket: 202, role: 'ui-reviewer' },
    ],
    tests: [203],
    orchestrator: false,
  });
});

void test('the mark of an agent that a dead runner left does not count', (t) => {
  const f = fixture(t);
  writePause(f.dir, 'p200', { mode: 'hard', until: null, reason: 'paused by the owner', by: 'user' });
  f.write('p200/201-coder.jsonl.open', '');
  assert.deepEqual(f.pauseNow([]).stopping.agents, []);
});
