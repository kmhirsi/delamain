import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LOCK_TAKEN, estimateMs, gateProgress, lineSplitter, parseProgress } from './gate-progress.mjs';

const PREFIX = '# swarm-progress ';
const doneLine = (done, file, ok = true) => `${PREFIX}${JSON.stringify({ done, doneMs: done * 100, file, ok })}`;
const totalLine = (total) => `${PREFIX}${JSON.stringify({ total, totalMs: total * 100 })}`;

function tmp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-gp-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

/** Every file under `dir`, relative to it. */
function walk(dir, sub = '') {
  return readdirSync(path.join(dir, sub), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(dir, path.join(sub, e.name)) : [path.join(sub, e.name)],
  );
}

const progressFile = (dir, label) => {
  const found = walk(dir).find((f) => f.endsWith(`-${label}.json`));
  return found && path.join(dir, found);
};
const readProgress = (dir, label) => JSON.parse(readFileSync(progressFile(dir, label), 'utf8'));
const timesFile = (dir) => path.join(dir, walk(dir).find((f) => f.endsWith('gate-times.jsonl')) ?? 'gate-times.jsonl');

void test('lineSplitter joins a line that spans chunks and emits whole lines only', () => {
  const got = [];
  const feed = lineSplitter((l) => got.push(l));
  feed('first\nsec');
  feed('ond li');
  feed('ne\nthird');
  assert.deepEqual(got, ['first', 'second line']);
  feed('\n');
  assert.deepEqual(got, ['first', 'second line', 'third']);
});

void test('lineSplitter handles several lines in one chunk and CRLF', () => {
  const got = [];
  const feed = lineSplitter((l) => got.push(l));
  feed('a\r\nb\nc\n');
  assert.deepEqual(got, ['a', 'b', 'c']);
});

void test('parseProgress reads a swarm-progress line and ignores every other line', () => {
  assert.deepEqual(parseProgress(totalLine(3)), { total: 3, totalMs: 300 });
  assert.deepEqual(parseProgress(doneLine(1, 'a.test.mjs', false)), {
    done: 1,
    doneMs: 100,
    file: 'a.test.mjs',
    ok: false,
  });
  assert.equal(parseProgress('ok 1 - something'), null);
  assert.equal(parseProgress(''), null);
});

void test('parseProgress returns null for bad JSON after the prefix', () => {
  assert.equal(parseProgress(`${PREFIX}{not json`), null);
  assert.equal(parseProgress(PREFIX), null);
});

void test('estimateMs is the median of the passing runs of the command', () => {
  const lines = [
    { cmd: 'a', ms: 100, ok: true, t: 1 },
    { cmd: 'a', ms: 300, ok: true, t: 2 },
    { cmd: 'a', ms: 200, ok: true, t: 3 },
    { cmd: 'a', ms: 9999, ok: false, t: 4 },
    { cmd: 'b', ms: 5, ok: true, t: 5 },
  ];
  assert.equal(estimateMs(lines, 'a'), 200);
  assert.equal(estimateMs(lines, 'c'), undefined);
  assert.equal(estimateMs([{ cmd: 'a', ms: 1, ok: false, t: 1 }], 'a'), undefined);
});

function makeClock() {
  const clock = { t: 1_000_000, now: () => clock.t };
  return clock;
}

function open(dir, clock, cmds = ['cmd one', 'cmd two']) {
  return gateProgress({ dir, key: 'k', label: 7, cmds, now: clock.now, writeEvery: 1000 });
}

void test('progress lines give mode count, a rising done and the last 6 files in recent', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0);
  gp.line(totalLine(10));
  for (let i = 1; i <= 8; i++) {
    clock.t += 1500;
    gp.line(doneLine(i, `f${i}.test.mjs`, i !== 2));
  }
  const p = readProgress(dir, 7);
  assert.equal(p.mode, 'count');
  assert.equal(p.done, 8);
  assert.equal(p.total, 10);
  assert.equal(p.i, 0);
  assert.deepEqual(
    p.recent.map((r) => r.file),
    ['f3.test.mjs', 'f4.test.mjs', 'f5.test.mjs', 'f6.test.mjs', 'f7.test.mjs', 'f8.test.mjs'],
  );
  assert.ok(p.recent.every((r) => r.ok === true));
  assert.deepEqual(
    p.cmds.map((c) => c.cmd),
    ['cmd one', 'cmd two'],
  );
  assert.equal(p.cmds[0].state, 'run');
  assert.equal(p.cmds[1].state, 'wait');
});

void test('a progress line with bad JSON is ignored and does not break the file', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0);
  gp.line(totalLine(4));
  clock.t += 1500;
  gp.line(`${PREFIX}{broken`);
  gp.line('some other output');
  gp.line(doneLine(1, 'a.test.mjs'));
  gp.end({ ok: true });
  const p = readProgress(dir, 7);
  assert.equal(p.done, 1);
  assert.equal(p.mode, 'count');
});

void test('writes are throttled to one per writeEvery, and the end write always lands', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0);
  gp.line(totalLine(10));
  clock.t += 1500;
  gp.line(doneLine(1, 'a.test.mjs'));
  assert.equal(readProgress(dir, 7).done, 1);
  clock.t += 100;
  gp.line(doneLine(2, 'b.test.mjs'));
  clock.t += 100;
  gp.line(doneLine(3, 'c.test.mjs'));
  assert.equal(readProgress(dir, 7).done, 1, 'no write within the same second');
  clock.t += 1000;
  gp.line(doneLine(4, 'd.test.mjs'));
  assert.equal(readProgress(dir, 7).done, 4);
  clock.t += 10;
  gp.line(doneLine(5, 'e.test.mjs'));
  gp.finish(0, { ok: true, ms: 50 });
  gp.end({ ok: true });
  const p = readProgress(dir, 7);
  assert.equal(p.end.ok, true);
  assert.equal(p.done, 5);
  assert.equal(p.cmds[0].state, 'ok');
});

void test('end with a failure names the failing command', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0);
  gp.finish(0, { ok: false, ms: 20 });
  gp.end({ ok: false, failed: 'cmd one' });
  const p = readProgress(dir, 7);
  assert.equal(p.end.ok, false);
  assert.equal(p.end.failed, 'cmd one');
  assert.equal(p.cmds[0].state, 'fail');
  assert.equal(p.cmds[0].ms, 20);
});

void test('a cached command shows as cached and the next one runs', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.cached(0);
  gp.start(1);
  gp.end({ ok: true });
  const p = readProgress(dir, 7);
  assert.equal(p.cmds[0].state, 'cached');
  assert.equal(p.cmds[1].state, 'ok');
});

void test('a command with no progress and 3 passing runs is an estimate with their median', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const history = [4000, 1000, 2000].map((ms, n) => JSON.stringify({ cmd: 'cmd one', ms, ok: true, t: n }));
  writeFileSync(path.join(dir, 'gate-times.jsonl'), `${history.join('\n')}\n`);
  const gp = open(dir, clock);
  gp.start(0);
  clock.t += 1500;
  gp.line('plain output');
  const p = readProgress(dir, 7);
  assert.equal(p.mode, 'estimate');
  assert.equal(p.expectMs, 2000);
  assert.equal(p.cmdStartedAt, 1_000_000);
});

void test('a command with no progress and no history is unknown', (t) => {
  const dir = tmp(t);
  const gp = open(dir, makeClock());
  gp.start(0);
  assert.equal(readProgress(dir, 7).mode, 'unknown');
});

void test('a command that waits for a lock stays waiting, with cmdStartedAt 0, until the lock line', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0, { locked: true });
  clock.t += 5000;
  gp.line('some other output');
  const waiting = readProgress(dir, 7);
  assert.equal(waiting.cmds[0].state, 'wait');
  assert.equal(waiting.cmdStartedAt, 0);
  clock.t += 5000;
  gp.line(LOCK_TAKEN);
  const running = readProgress(dir, 7);
  assert.equal(running.cmds[0].state, 'run');
  assert.equal(running.cmdStartedAt, 1_010_000, 'the time the lock was taken, not the time the gate began');
  clock.t += 3000;
  gp.line(LOCK_TAKEN);
  assert.equal(readProgress(dir, 7).cmdStartedAt, 1_010_000, 'a second lock line changes nothing');
});

void test('an unlocked command runs and starts its time at once, and ignores the lock line', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  const gp = open(dir, clock);
  gp.start(0);
  clock.t += 2000;
  gp.line(LOCK_TAKEN);
  const p = readProgress(dir, 7);
  assert.equal(p.cmds[0].state, 'run');
  assert.equal(p.cmdStartedAt, 1_000_000);
});

void test('gate-times.jsonl keeps the last 20 lines per command', (t) => {
  const dir = tmp(t);
  const clock = makeClock();
  for (let n = 0; n < 25; n++) {
    clock.t += 10;
    const gp = open(dir, clock, ['cmd one']);
    gp.start(0);
    gp.finish(0, { ok: true, ms: n });
    gp.end({ ok: true });
  }
  const other = open(dir, clock, ['cmd two']);
  other.start(0);
  other.finish(0, { ok: true, ms: 1 });
  other.end({ ok: true });
  assert.ok(existsSync(timesFile(dir)));
  const rows = readFileSync(timesFile(dir), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const one = rows.filter((r) => r.cmd === 'cmd one');
  assert.equal(one.length, 20);
  assert.deepEqual(
    one.map((r) => r.ms),
    Array.from({ length: 20 }, (_, i) => i + 5),
  );
  assert.equal(rows.filter((r) => r.cmd === 'cmd two').length, 1);
  assert.ok(one.every((r) => r.ok === true && typeof r.t === 'number'));
});
