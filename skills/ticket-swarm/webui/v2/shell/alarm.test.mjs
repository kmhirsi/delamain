// The alarm of the page: it sounds once for each new "Runner crashed" item of the inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { snapshot } from '../../model/webui-model.mjs';
import { alarm } from './alarm.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const PID = 4242;

/**
 * Removes `root`. A git command of the server may still hold it on Windows: the async `rm` retries, `rmSync` does not.
 */
const remove = (root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

const pidAlive = (pid) => pid === PID;
const view = (root, opts = {}) => snapshot(root, NOW, { pidAlive, ...opts });

/** An empty swarm root. `t` removes it at the end of the test. */
function emptyRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'inbox-ask-'));
  t.after(() => remove(root));
  return { root };
}

const ORCH_PID = 5555;
const orchAlive = (pid) => pid === ORCH_PID;
const before = (sec) => new Date(NOW.getTime() - sec * 1000);
/** The local HH:MM stamp of a log line written `sec` seconds before NOW. */
const stampBefore = (sec) => before(sec).toTimeString().slice(0, 5);
const startLine = (sec) => `${stampBefore(sec)} START parent #200 base parent/200 slots 2`;

/**
 * A root whose run p200 has a stale heartbeat and no FINISHED line after its last START, `ago` seconds old.
 * `orch` is `live`, `dead` or null (no orchestrator record). `grace` sets `swarm.diedGraceSec`.
 */
function staleRoot(t, { ago, orch = null, grace, lines = [startLine(ago)] }) {
  const { root } = emptyRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'orch'), { recursive: true });
  const ticket = { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [] };
  const files = {
    'p200.json': JSON.stringify({ key: 'p200', base: 'parent/200', tickets: { 203: ticket } }),
    'p200.log': `${lines.join('\n')}\n`,
    'p200.alive': JSON.stringify({ pid: PID, t: before(Math.max(ago, 31)).toISOString() }),
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
    utimesSync(path.join(dir, name), before(ago), before(ago));
  }
  if (orch) {
    const stream = path.join(dir, 'orch', 'p200.jsonl');
    writeFileSync(stream, '');
    const pid = orch === 'live' ? ORCH_PID : 999;
    const record = { parent: 200, pid, sessionId: 's1', stream, startedAt: new Date().toISOString(), mode: 'orch' };
    writeFileSync(path.join(dir, 'orch', 'p200.json'), JSON.stringify(record));
  }
  if (grace !== undefined) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { diedGraceSec: grace } }));
  }
  return root;
}

const staleView = (root) => view(root, { pidAlive: orchAlive, key: 'p200' });

/** Gives the inbox of `root` to the alarm of the page. */
const sound = (root) => alarm({ inbox: staleView(root).inbox, webui: { ready: true } });

void test('runner crashed: the alarm sounds only for a new alert id', (t) => {
  let tones = 0;
  const param = { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
  const node = () => ({ frequency: param, gain: param, connect: (to) => to, start: () => {}, stop: () => {} });
  const storage = { getItem: () => null, setItem: () => {} };
  const stubs = {
    sessionStorage: storage,
    localStorage: storage,
    document: { visibilityState: 'visible' },
    AudioContext: class {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = async () => {};
      createGain = node;
      createOscillator = () => {
        tones += 1;
        return node();
      };
    },
  };
  const saved = Object.keys(stubs).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        delete globalThis[name];
      }
    }
  });
  for (const [name, value] of Object.entries(stubs)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  sound(emptyRoot(t).root);
  sound(staleRoot(t, { ago: 60, orch: 'live' }));
  assert.equal(tones, 0, 'a restart within the grace makes no sound');
  const dead = staleRoot(t, { ago: 600 });
  sound(dead);
  assert.equal(tones, 1, 'a new died item sounds once');
  sound(dead);
  assert.equal(tones, 1, 'the same alert id does not sound again');
});

void test('hidden tab desktop notifications use the Delamain brand title', (t) => {
  const notices = [];
  const storage = { getItem: () => null, setItem: () => {} };
  const stubs = {
    sessionStorage: storage,
    localStorage: storage,
    document: { visibilityState: 'hidden' },
    Notification: class {
      static permission = 'granted';
      constructor(title, opts) {
        notices.push({ title, ...opts });
      }
    },
  };
  const saved = Object.keys(stubs).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        delete globalThis[name];
      }
    }
  });
  for (const [name, value] of Object.entries(stubs)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  alarm({ inbox: [], webui: { ready: true } });
  alarm({ inbox: [{ id: 'n-brand-1', kind: 'needs', title: '#1', reason: 'question' }], webui: { ready: true } });
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, 'Delamain: Needs you');
});
