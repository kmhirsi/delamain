import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { gatePanel, updateGatePanel } = await import('./gate-panel.mjs');

const file = (name, ok = true) => ({ file: name, ok });
const CMDS = [
  { cmd: 'npm run check', state: 'ok', ms: 21e3 },
  { cmd: 'npm run lint:md', state: 'cached', ms: 0 },
  { cmd: 'npm run test:unit', state: 'run', ms: 0 },
  { cmd: 'node health/suppressions.mjs', state: 'wait', ms: 0 },
];

const liveGate = (recent, done = 412) => ({
  mode: 'count',
  pct: done / 10,
  done,
  total: 1000,
  cmd: 'npm run test:unit',
  i: 3,
  of: 4,
  eta: 90e3,
  elapsedMs: 60e3,
  recent,
  end: null,
  cmds: CMDS,
});

const LOCK_WAIT = {
  name: 'gates',
  since: '2026-12-09T11:57:00.000Z',
  ahead: 1,
  queue: [316],
  holder: { ticket: 318, role: null, testing: true },
  waitedMs: 180e3,
};

const gateTicket = (n, more = {}) => ({ n, step: 'gates', run: 'p300', round: 1, ...more });

const flat = (el) => el.textContent.replaceAll(/\s+/gu, ' ');
const countOf = (text, part) => text.split(part).length - 1;

const holderOf = (el, text) => el.all().findLast((c) => c.textContent.includes(text));

void test('the panel shows one row per command in order, the running one with its count', () => {
  const panel = gatePanel(gateTicket(318, { gate: liveGate([file('a.test.mjs')]) }));
  const text = flat(panel);
  const at = CMDS.map(({ cmd }) => text.indexOf(cmd));
  assert.ok(
    at.every((i) => i !== -1),
    `each command has a row: ${text}`,
  );
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    'done and cached first, then the running one, then those to come',
  );
  for (const { cmd } of CMDS) {
    assert.equal(countOf(text, cmd), 1, `one row for ${cmd}`);
  }
  const running = holderOf(panel, 'npm run test:unit');
  const runRow = running.parentElement?.textContent.includes('1000') ? running.parentElement : running;
  assert.match(flat(runRow), /412/u, 'the running command shows its count');
  assert.match(flat(runRow), /1000|1,000/u, 'the running command shows its total');
  const cached = holderOf(panel, 'npm run lint:md');
  assert.match(flat(cached.parentElement ?? cached), /cached/iu, 'the cached command says so');
  assert.doesNotMatch(flat(holderOf(panel, 'node health/suppressions.mjs')), /412/u, 'a command to come has no count');
});

void test('the gate panel shows the time left', () => {
  const panel = gatePanel(gateTicket(318, { gate: liveGate([]) }));
  assert.ok(panel, 'a ticket with a gate has a panel');
  assert.match(flat(panel), /left/iu);
});

void test('the ticker shows the recent files in order', () => {
  const panel = gatePanel(gateTicket(318, { gate: liveGate([file('a.test.mjs'), file('b.test.mjs', false)]) }));
  const text = flat(panel);
  assert.ok(text.includes('a.test.mjs') && text.includes('b.test.mjs'), text);
  assert.ok(text.indexOf('a.test.mjs') < text.indexOf('b.test.mjs'), 'oldest first');
});

void test('a new snapshot adds only the new files to the ticker and updates the panel in place', () => {
  const first = [file('a.test.mjs'), file('b.test.mjs', false)];
  const panel = gatePanel(gateTicket(318, { gate: liveGate(first) }));
  const kept = holderOf(panel, 'a.test.mjs');
  updateGatePanel(panel, gateTicket(318, { gate: liveGate([...first, file('c.test.mjs')], 600) }));
  const text = flat(panel);
  for (const name of ['a.test.mjs', 'b.test.mjs', 'c.test.mjs']) {
    assert.equal(countOf(text, name), 1, `${name} is shown once: ${text}`);
  }
  assert.ok(text.indexOf('b.test.mjs') < text.indexOf('c.test.mjs'), 'the new file comes after the old ones');
  assert.equal(holderOf(panel, 'a.test.mjs'), kept, 'a file already shown stays as it was');
  assert.match(text, /600/u, 'the count is that of the new snapshot');
  updateGatePanel(panel, gateTicket(318, { gate: liveGate([...first, file('c.test.mjs')], 600) }));
  assert.equal(countOf(flat(panel), 'c.test.mjs'), 1, 'the same snapshot again adds nothing');
});

void test('with a lock wait and no gate, the panel shows the place in line, the holder and the wait', () => {
  const ticket = gateTicket(316, { lockWait: LOCK_WAIT });
  const panel = gatePanel(ticket);
  assert.ok(panel, 'a waiting ticket has a panel');
  const text = flat(panel);
  assert.match(text, /2nd in line/iu);
  assert.match(text, /#318/u, 'it names the holder');
  assert.match(text, /\b3\s*m/u, 'it shows how long it waited');
});

void test('without a gate or a lock wait there is no panel', () => {
  assert.equal(gatePanel(gateTicket(318)), null);
});
