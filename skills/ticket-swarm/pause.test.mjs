// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoPauseFor, clearPause, readPause, writePause } from './pause.mjs';
import { toArgv } from './webui/webui-actions.mjs';
import { WATCH_MATCH } from './watch.mjs';

const SWARM = fileURLToPath(new URL('swarm.mjs', import.meta.url));
const SKILL = fileURLToPath(new URL('SKILL.md', import.meta.url));

const NOW = new Date('2026-11-29T12:00:00.000Z');
const PAST = '2026-11-29T11:00:00.000Z';
const LATER = '2026-11-29T15:00:00.000Z';
const LATEST = '2026-11-29T18:00:00.000Z';

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-pause-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A pause file as the `pause` command writes it. */
const fileOf = (fields) => ({ mode: 'soft', until: null, reason: 'lunch', by: 'user', t: PAST, ...fields });

const fixture = (dir, name, fields) =>
  writeFileSync(path.join(dir, `${name}.pause.json`), JSON.stringify(fileOf(fields)));

/** The four fields of a read pause; null stays null. */
const fields = (p) => p && { mode: p.mode, until: p.until, reason: p.reason, by: p.by };

const read = (dir, key = 'p200') => fields(readPause(dir, key, NOW));

// --- readPause, writePause, clearPause ---

void test('readPause is null with no pause file', (t) => {
  assert.equal(readPause(tempDir(t), 'p200', NOW), null);
});

void test('readPause reads the pause file of the run, not of another run', (t) => {
  const dir = tempDir(t);
  fixture(dir, 'p200', { mode: 'hard', reason: 'reboot' });
  assert.deepEqual(read(dir), { mode: 'hard', until: null, reason: 'reboot', by: 'user' });
  assert.equal(readPause(dir, 'p100', NOW), null);
});

void test('readPause applies _all.pause.json to every run', (t) => {
  const dir = tempDir(t);
  fixture(dir, '_all', { until: LATER, reason: 'usage 96% of five_hour', by: 'auto' });
  const want = { mode: 'soft', until: LATER, reason: 'usage 96% of five_hour', by: 'auto' };
  assert.deepEqual(read(dir, 'p200'), want);
  assert.deepEqual(read(dir, 'p100'), want);
});

void test('readPause merges the two files: hard wins, whichever file has it', (t) => {
  for (const [own, all] of [
    ['soft', 'hard'],
    ['hard', 'soft'],
  ]) {
    const dir = tempDir(t);
    fixture(dir, 'p200', { mode: own });
    fixture(dir, '_all', { mode: all });
    assert.equal(read(dir).mode, 'hard', `run ${own}, all ${all}`);
  }
});

void test('readPause keeps a manual pause with no end over an auto pause with a reset time', (t) => {
  const dir = tempDir(t);
  fixture(dir, 'p200', {});
  fixture(dir, '_all', { until: LATER, by: 'auto' });
  assert.equal(read(dir).until, null);
});

void test('readPause holds until the later of two end times', (t) => {
  const dir = tempDir(t);
  fixture(dir, 'p200', { until: LATEST });
  fixture(dir, '_all', { until: LATER, by: 'auto' });
  assert.equal(Date.parse(read(dir).until), Date.parse(LATEST));
});

void test('readPause drops an auto pause whose until has passed', (t) => {
  const dir = tempDir(t);
  fixture(dir, '_all', { until: PAST, by: 'auto' });
  assert.equal(readPause(dir, 'p200', NOW), null);
});

void test('an expired auto pause leaves the manual pause of the run', (t) => {
  const dir = tempDir(t);
  fixture(dir, '_all', { mode: 'hard', until: PAST, by: 'auto', reason: 'old' });
  fixture(dir, 'p200', { reason: 'mine' });
  assert.deepEqual(read(dir), { mode: 'soft', until: null, reason: 'mine', by: 'user' });
});

void test('an auto pause with no reset time stays', (t) => {
  const dir = tempDir(t);
  fixture(dir, '_all', { mode: 'hard', by: 'auto' });
  assert.equal(read(dir).by, 'auto');
});

void test('writePause writes <key>.pause.json and readPause reads it back', (t) => {
  const dir = tempDir(t);
  const p = { mode: 'hard', until: LATER, reason: 'reboot', by: 'user' };
  writePause(dir, 'p200', p);
  const onDisk = JSON.parse(readFileSync(path.join(dir, 'p200.pause.json'), 'utf8'));
  assert.deepEqual(fields(onDisk), p);
  assert.deepEqual(read(dir), p);
});

void test('writePause with _all writes _all.pause.json', (t) => {
  const dir = tempDir(t);
  writePause(dir, '_all', { mode: 'soft', until: null, reason: 'r', by: 'user' });
  assert.equal(existsSync(path.join(dir, '_all.pause.json')), true);
  assert.equal(read(dir, 'p999').mode, 'soft');
});

void test('clearPause removes only the named pause, and is safe with no file', (t) => {
  const dir = tempDir(t);
  fixture(dir, 'p200', {});
  fixture(dir, '_all', {});
  clearPause(dir, 'p200');
  assert.equal(existsSync(path.join(dir, 'p200.pause.json')), false);
  assert.equal(existsSync(path.join(dir, '_all.pause.json')), true);
  clearPause(dir, '_all');
  assert.equal(readPause(dir, 'p200', NOW), null);
  assert.doesNotThrow(() => clearPause(dir, 'p200'));
});

// --- autoPauseFor ---

const cfgOf = (autoPause) => ({ swarm: { autoPause } });
const CFG = cfgOf({ atPercent: 95, mode: 'soft' });

const limitOf = (percent, window = 'five_hour') => ({ percent, window, resetsAt: LATER });

void test('autoPauseFor is null under atPercent and with nothing to decide from', () => {
  assert.equal(autoPauseFor(limitOf(94), null, CFG), null);
  assert.equal(autoPauseFor(null, null, CFG), null);
});

void test('autoPauseFor pauses at atPercent until the reset of that limit', () => {
  for (const percent of [95, 99]) {
    const p = autoPauseFor(limitOf(percent), null, CFG);
    assert.equal(p.mode, 'soft');
    assert.equal(p.by, 'auto');
    assert.equal(p.reason, `usage ${percent}% of five_hour`);
    assert.equal(Date.parse(p.until), Date.parse(LATER));
  }
});

void test('autoPauseFor follows atPercent and mode of the config', () => {
  const cfg = cfgOf({ atPercent: 80, mode: 'hard' });
  assert.equal(autoPauseFor(limitOf(79), null, cfg), null);
  const p = autoPauseFor(limitOf(80, 'session'), null, cfg);
  assert.equal(p.mode, 'hard');
  assert.equal(p.reason, 'usage 80% of session');
});
void test('autoPauseFor pauses a weekly window at 100 only', () => {
  for (const window of ['seven_day', 'week (all models)']) {
    assert.equal(autoPauseFor(limitOf(99, window), null, CFG), null);
    assert.equal(autoPauseFor(limitOf(100, window), null, CFG).reason, `usage 100% of ${window}`);
  }
});

void test('autoPauseFor is off when swarm.autoPause is omitted', () => {
  assert.equal(autoPauseFor(limitOf(100), null, { swarm: {} }), null);
});

/** Recorded usage-limit error texts, with the local wall time they name. */
const CLOCK_ERRORS = [
  ["You've hit your session limit · resets 1:10am", 1, 10],
  ["You've hit your session limit · resets 11pm", 23, 0],
];

void test('a usage-limit error hard-pauses until the clock time it names', () => {
  for (const [text, hour, minute] of CLOCK_ERRORS) {
    const before = Date.now();
    const p = autoPauseFor(null, text, CFG);
    assert.equal(p.mode, 'hard', text);
    assert.equal(p.by, 'auto', text);
    const until = new Date(p.until);
    assert.deepEqual([until.getHours(), until.getMinutes()], [hour, minute], text);
    // The next such time, or one at most 5 minutes past, within a day (25 h covers a clock change).
    assert.ok(until.getTime() >= before - 5 * 60e3 && until.getTime() <= before + 25 * 3600e3, `${text}: ${p.until}`);
  }
});

void test('a usage-limit error with a date pauses until that date', () => {
  const at = new Date(Date.now() + 3 * 86_400e3);
  at.setHours(13, 0, 0, 0);
  const month = at.toLocaleString('en-US', { month: 'short' });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const text = `You've hit your weekly limit · resets ${month} ${at.getDate()}, 1pm (${zone})`;
  const p = autoPauseFor(null, text, CFG);
  assert.equal(p.mode, 'hard');
  assert.equal(Date.parse(p.until), at.getTime());
});

void test('a usage-limit error with no reset time pauses with no end', () => {
  const p = autoPauseFor(null, "You've hit your session limit", CFG);
  assert.equal(p.mode, 'hard');
  assert.equal(p.by, 'auto');
  assert.equal(p.until, null);
});

void test('other errors do not pause', () => {
  for (const text of ['timed out', 'API Error: 500 Internal server error', 'Error: ENOENT: no such file', '']) {
    assert.equal(autoPauseFor(null, text, CFG), null, text);
  }
});

// --- the pause and resume commands ---

function tempRepo(t) {
  const root = tempDir(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'p200.alive'), JSON.stringify({ pid: process.pid, t: new Date().toISOString() }));
  const swarm = (...args) => execFileSync(process.execPath, [SWARM, ...args], { cwd: root, stdio: 'pipe' });
  const file = (name) => path.join(dir, `${name}.pause.json`);
  const json = (name) => JSON.parse(readFileSync(file(name), 'utf8'));
  return { dir, swarm, file, json };
}

void test('swarm.mjs pause <key> writes a soft manual pause, and resume removes it', (t) => {
  const repo = tempRepo(t);
  repo.swarm('pause', 'p200');
  const p = repo.json('p200');
  assert.equal(p.mode, 'soft');
  assert.equal(p.by, 'user');
  assert.equal(p.until, null);
  assert.equal(typeof p.reason, 'string');
  assert.ok(!Number.isNaN(Date.parse(p.t)), 't is a time');
  assert.equal(existsSync(repo.file('_all')), false);
  repo.swarm('resume', 'p200');
  assert.equal(existsSync(repo.file('p200')), false);
});

void test('swarm.mjs pause takes --now, --until and --reason', (t) => {
  const repo = tempRepo(t);
  const until = '2099-01-01T00:00:00.000Z';
  repo.swarm('pause', 'p200', '--now', '--until', until, '--reason', 'reboot the box');
  const p = repo.json('p200');
  assert.equal(p.mode, 'hard');
  assert.equal(p.reason, 'reboot the box');
  assert.equal(Date.parse(p.until), Date.parse(until));
});

void test('swarm.mjs pause --all and resume --all use _all.pause.json', (t) => {
  const repo = tempRepo(t);
  repo.swarm('pause', '--all');
  assert.equal(repo.json('_all').mode, 'soft');
  assert.equal(readPause(repo.dir, 'p300', new Date()).by, 'user');
  repo.swarm('resume', '--all');
  assert.equal(existsSync(repo.file('_all')), false);
});

void test('the help lists the pause and resume commands', () => {
  const help = execFileSync(process.execPath, [SWARM, 'help'], { encoding: 'utf8' });
  assert.match(help, /^\s*pause <key>\|--all/mu);
  assert.match(help, /^\s*resume <key>\|--all/mu);
});

// --- Web UI actions, watch, docs ---

const RUN = { tickets: [201], live: true };
const argv = (action, args) => toArgv({ key: 'p200', action, args }, RUN, { swarm: {} });

void test('the Web UI pause action is a soft pause, with --now for "Pause now"', () => {
  assert.deepEqual(argv('pause'), ['pause', 'p200']);
  assert.deepEqual(argv('pause', { now: false }), ['pause', 'p200']);
  assert.deepEqual(argv('pause', { now: true }), ['pause', 'p200', '--now']);
});

void test('the Web UI pause action refuses a bad now flag', () => {
  assert.throws(() => argv('pause', { now: 'yes' }), { name: 'ActionError' });
});

void test('the Web UI resume action maps to the resume command', () => {
  assert.deepEqual(argv('resume'), ['resume', 'p200']);
});

void test('watch prints the PAUSED and RESUMED lines', () => {
  const re = new RegExp(WATCH_MATCH, 'u');
  assert.match('12:00:00 PAUSED soft (lunch) until manual', re);
  assert.match('12:00:00 RESUMED (limit reset)', re);
});

void test('SKILL.md documents pause, resume, autoPause and the events', () => {
  const doc = readFileSync(SKILL, 'utf8');
  for (const word of 'pause resume --now --until autoPause atPercent PAUSED RESUMED'.split(' ')) {
    assert.ok(doc.includes(word), word);
  }
});
