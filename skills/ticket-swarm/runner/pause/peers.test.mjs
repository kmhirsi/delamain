import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { liveBases, livePeers, overlap, peerLines } from './peers.mjs';
import { watch, WATCH_MATCH } from '../commands/watch.mjs';

const now = new Date('2026-05-01T12:00:00.000Z');
const LIVE_PID = 1001;
const STALE_PID = 1002;
const DEAD_PID = 1003;
const pidAlive = (pid) => pid !== DEAD_PID;

// A git hook exports GIT_* variables: they would point the fixture commands at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });

function commitFile(root, file) {
  writeFileSync(path.join(root, file), `${file}\n`);
  git(root, 'add', file);
  git(root, 'commit', '-q', '--no-verify', '-m', file);
}

/**
 * A repository with the default branch `main`, a base `parent/277` that adds base.txt, the running ticket
 * branch `ticket/5` that adds t5.txt, the finished ticket branch `ticket/6` and a later commit on `main`.
 */
function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'peers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'T');
  git(root, 'config', 'user.email', 't@example.com');
  // cspell:ignore gpgsign
  git(root, 'config', 'commit.gpgsign', 'false');
  commitFile(root, 'start.txt');
  git(root, 'checkout', '-q', '-b', 'parent/277');
  commitFile(root, 'base.txt');
  git(root, 'checkout', '-q', '-b', 'ticket/5');
  commitFile(root, 't5.txt');
  git(root, 'checkout', '-q', '-b', 'ticket/6', 'parent/277');
  commitFile(root, 't6.txt');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'main-only.txt');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  return { root, dir };
}

/** The state and heartbeat files of one run. */
function writeRun(dir, key, { pid, t, tickets }) {
  writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ key, base: 'parent/277', tickets }));
  writeFileSync(path.join(dir, `${key}.alive`), JSON.stringify({ pid, t: t.toISOString(), cmd: 'run 277' }));
}

const ticket = (phase) => ({ phase, failures: 0, rounds: 1, rows: [], findings: [] });

function threeRuns(t) {
  const fixture = repo(t);
  const tickets = { 5: ticket('running'), 6: ticket('done') };
  writeRun(fixture.dir, 'p277', { pid: LIVE_PID, t: now, tickets });
  writeRun(fixture.dir, 'p300', { pid: STALE_PID, t: new Date(now.getTime() - 3600e3), tickets });
  writeRun(fixture.dir, 'p400', { pid: DEAD_PID, t: now, tickets });
  return fixture;
}

void test('livePeers lists only the run with a fresh heartbeat and a live pid', (t) => {
  const { dir } = threeRuns(t);
  const peers = livePeers(dir, now, pidAlive);
  assert.deepEqual(
    peers.map((p) => p.key),
    ['p277'],
  );
});

void test('livePeers gives the base, pid, running tickets and changed files of a run', (t) => {
  const { dir } = threeRuns(t);
  const [peer] = livePeers(dir, now, pidAlive);
  assert.equal(peer.base, 'parent/277');
  assert.equal(peer.pid, LIVE_PID);
  assert.deepEqual(peer.running, [5]);
  // The base and the running branch only: not the finished ticket and not what main did later.
  assert.deepEqual(peer.files.toSorted(), ['base.txt', 't5.txt']);
});

void test('liveBases gives the base of each live run only', (t) => {
  const { dir } = threeRuns(t);
  assert.deepEqual(liveBases(dir, now, pidAlive), ['parent/277']);
});

void test('livePeers gives nothing for a folder with no heartbeat', (t) => {
  const { dir } = repo(t);
  assert.deepEqual(livePeers(dir, now, pidAlive), []);
});

void test('overlap gives the files that both lists hold', () => {
  assert.deepEqual(overlap(['a.ts', 'b.ts', 'c.ts'], ['c.ts', 'd.ts', 'a.ts']).toSorted(), ['a.ts', 'c.ts']);
  assert.deepEqual(overlap(['a.ts'], ['b.ts']), []);
  assert.deepEqual(overlap([], ['b.ts']), []);
});

const peer = (key, running, files) => ({ key, base: `parent/${key.slice(1)}`, pid: 1, running, files });
const overlaps = (lines) => lines.filter((l) => l.includes('PEER overlap'));

void test('peerLines names each peer in the own log and announces the run to each peer', () => {
  const self = peer('p10', [11, 12], ['x.ts']);
  const { own, others } = peerLines(self, [peer('p20', [21], ['y.ts']), peer('p30', [31], ['z.ts'])]);
  const start = own.find((l) => l.includes('PEERS:'));
  assert.ok(start, `no PEERS line in ${JSON.stringify(own)}`);
  assert.match(start, /p20 \(tickets [^)]*21[^)]*\)/u);
  assert.match(start, /p30 \(tickets [^)]*31[^)]*\)/u);
  assert.deepEqual(Object.keys(others).toSorted(), ['p20', 'p30']);
  for (const lines of Object.values(others)) {
    const live = lines.find((l) => l.includes('PEER live:'));
    assert.match(live ?? '', /PEER live: p10 base parent\/10 tickets .*11.*12/u);
  }
  const all = [...own, ...Object.values(others).flat()];
  assert.deepEqual(
    all.filter((l) => l.includes('PEER overlap')),
    [],
  );
});

void test('peerLines tells both runs about the files that overlap, and no other run', () => {
  const self = peer('p10', [11], ['shared.ts', 'two.ts', 'mine.ts']);
  const { own, others } = peerLines(self, [
    peer('p20', [21], ['two.ts', 'shared.ts', 'theirs.ts']),
    peer('p30', [31], ['z.ts']),
  ]);
  assert.equal(overlaps(own).length, 1);
  assert.match(overlaps(own)[0], /PEER overlap: p20 2 files: /u);
  assert.equal(overlaps(others.p20).length, 1);
  assert.match(overlaps(others.p20)[0], /PEER overlap: p10 2 files: /u);
  for (const line of [...overlaps(own), ...overlaps(others.p20)]) {
    assert.ok(line.includes('shared.ts') && line.includes('two.ts'), line);
    assert.ok(!line.includes('mine.ts') && !line.includes('theirs.ts'), line);
  }
  assert.deepEqual(overlaps(others.p30), []);
});

void test('peerLines writes nothing to other logs when no peer is live', () => {
  const { own, others } = peerLines(peer('p10', [11], ['x.ts']), []);
  assert.deepEqual(others, {});
  assert.deepEqual(
    own.filter((l) => l.includes('PEER overlap')),
    [],
  );
});

void test('watch prints the PEER lines', async (t) => {
  const { root, dir } = repo(t);
  const log = path.join(dir, 'p10.log');
  writeFileSync(log, '');
  const printed = [];
  t.mock.method(console, 'log', (line) => printed.push(String(line)));
  const lines = [
    '12:00 PEERS: p20 (tickets #21)',
    '12:00 PEER live: p20 base parent/20 tickets #21',
    '12:00 PEER overlap: p20 1 files: a.ts',
    '12:01 PEER done: p20',
  ];
  const done = watch({ root }, 'p10', { match: WATCH_MATCH, min: 0.2 });
  await sleep(100);
  appendFileSync(log, `${lines.join('\n')}\n12:02 #11 FINISHED\n`);
  await done;
  assert.deepEqual(printed.slice(0, lines.length), lines);
});

void test('watch says RUNNER DIED when the pid of the heartbeat is gone and the log has no end', async (t) => {
  const { root, dir } = repo(t);
  writeFileSync(path.join(dir, 'p10.log'), '12:00 START parent #10 base main slots 2\n');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(path.join(dir, 'p10.alive'), JSON.stringify({ pid: dead, t: new Date().toISOString() }));
  const printed = [];
  t.mock.method(console, 'log', (line) => printed.push(String(line)));
  await watch({ root }, 'p10', { match: WATCH_MATCH, min: 0.2 });
  assert.match(printed.join('\n'), /RUNNER DIED p10/u);
});

void test('watch keeps watching a runner whose process lives, however old its last beat', async (t) => {
  const { root, dir } = repo(t);
  writeFileSync(path.join(dir, 'p10.log'), '12:00 START parent #10 base main slots 2\n');
  writeFileSync(path.join(dir, 'p10.alive'), JSON.stringify({ pid: process.pid, t: '2026-01-01T00:00:00.000Z' }));
  const printed = [];
  t.mock.method(console, 'log', (line) => printed.push(String(line)));
  await watch({ root }, 'p10', { match: WATCH_MATCH, min: 0.03 });
  assert.ok(!printed.some((l) => /RUNNER DIED/u.test(l)), printed.join('\n'));
});

void test('swarm.mjs peers --json lists the live runs only', (t) => {
  const { root, dir } = repo(t);
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const tickets = { 5: ticket('running') };
  writeRun(dir, 'p277', { pid: process.pid, t: new Date(), tickets });
  writeRun(dir, 'p300', { pid: process.pid, t: new Date(Date.now() - 3600e3), tickets });
  writeRun(dir, 'p400', { pid: dead, t: new Date(), tickets });
  const script = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const out = execFileSync(process.execPath, [script, 'peers', '--json'], {
    cwd: root,
    env,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  assert.deepEqual(JSON.parse(out), [
    { key: 'p277', base: 'parent/277', pid: process.pid, running: [5], files: JSON.parse(out)[0]?.files },
  ]);
  assert.deepEqual(JSON.parse(out)[0].files.toSorted(), ['base.txt', 't5.txt']);
});
