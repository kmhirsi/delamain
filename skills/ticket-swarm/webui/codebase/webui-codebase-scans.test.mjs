import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { teamRepo, SHARED } from '../../fixtures/private-repos.mjs';
import { enterPrivate } from '../../private/state.mjs';
import { programAt, scan, scanRoute, scansOf } from './webui-codebase-scans.mjs';

const VALUE = ['not', 'a', 'real', 'value', '4711'].join('-');
const EMPTY = JSON.stringify({ results: [] });
const DAY = Date.parse('2026-12-28T10:00:00Z');
const find = (root, bin) => `/opt/${bin}`;

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    encoding: 'utf8',
  });

function repoOf(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-scans-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'yarn.lock'), 'a\n');
  writeFileSync(path.join(root, 'src', 'mail.py'), 'import os\nTOKEN = 1\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  return root;
}

function programs(answers) {
  const calls = [];
  const run = async (program, args) => {
    calls.push([path.basename(program), ...args]);
    const answer = Object.entries(answers).find(([words]) =>
      `${path.basename(program)} ${args.join(' ')}`.startsWith(words),
    );
    return { code: 0, timedOut: false, out: '', err: '', ...(await answer?.[1]) };
  };
  return { calls, run };
}

async function post(route, body, origin = 'http://127.0.0.1:4321') {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    headers: { origin, host: '127.0.0.1:4321', 'content-type': 'application/json' },
    socket: { localPort: 4321 },
  });
  const res = { writeHead: (status) => Object.assign(res, { status }), end: (text) => Object.assign(res, { text }) };
  await route(req, res);
  return { status: res.status, ...JSON.parse(res.text) };
}

test('a program that is missing or too old is not checked, with the line that installs it', async (t) => {
  const root = repoOf(t);
  await scan(root, 'packages', { find: () => null, now: DAY });
  const { packages } = scansOf(root);
  assert.match(packages.problem, /OSV-Scanner is not installed/u);
  assert.match(packages.install, /osv-scanner|OSVScanner/u);
  const old = programs({ 'gitleaks version': { out: '8.18.4\n' } });
  await scan(root, 'secrets', { find, run: old.run });
  assert.match(scansOf(root).secrets.problem, /gitleaks 8\.18\.4 is too old\. 8\.19\.0 or later/u);
  assert.equal(old.calls.length, 1);
});

test('a scanner that lies in the repo itself is never run', (t) => {
  const root = repoOf(t);
  const name = process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks';
  writeFileSync(path.join(root, name), 'x', { mode: 0o755 });
  const away = mkdtempSync(path.join(tmpdir(), 'delamain-bin-'));
  t.after(() => rmSync(away, { recursive: true, force: true }));
  assert.equal(programAt(root, 'gitleaks', { PATH: [root, '.', ''].join(path.delimiter) }), null);
  writeFileSync(path.join(away, name), 'x', { mode: 0o755 });
  assert.equal(programAt(root, 'gitleaks', { PATH: [root, away].join(path.delimiter) }), path.join(away, name));
});

test('nothing found is told apart from never checked, and goes stale when a lock file changes', async (t) => {
  const root = repoOf(t);
  assert.equal(scansOf(root).packages.at, null);
  const { run, calls } = programs({
    'osv-scanner --version': { out: 'osv-scanner version: 2.8.1' },
    'osv-scanner scan': { out: EMPTY },
  });
  await scan(root, 'packages', { find, run, now: DAY });
  const { packages } = scansOf(root);
  assert.deepEqual([packages.at, packages.problem, packages.packages, packages.changed], ['2026-12-28', null, [], []]);
  assert.deepEqual(calls[1].slice(-2), ['-L', ':yarn.lock']);
  writeFileSync(path.join(root, 'yarn.lock'), 'b\n');
  assert.deepEqual(scansOf(root).packages.changed, ['yarn.lock']);
});

test('in private mode the names of the packages stay on this PC', async (t) => {
  const { mine: root } = teamRepo(t);
  enterPrivate(root, { sharedRepo: SHARED });
  writeFileSync(path.join(root, 'yarn.lock'), 'a\n');
  git(root, 'add', 'yarn.lock');
  const { run, calls } = programs({ 'osv-scanner --version': { out: '2.8.1' }, 'osv-scanner scan': { out: EMPTY } });
  await scan(root, 'packages', { find, run });
  assert.ok(calls[1].includes('--offline'));
  assert.equal(scansOf(root).packages.isPrivate, true);
});

test('the value of a leaked password reaches neither the kept file nor the answer', async (t) => {
  const root = repoOf(t);
  const commit = git(root, 'rev-parse', 'HEAD').trim();
  const leak = {
    RuleID: 'some-token',
    StartLine: 2,
    File: 'src/mail.py',
    Commit: commit,
    Secret: VALUE,
    Match: VALUE,
    Message: VALUE,
  };
  writeFileSync(path.join(root, 'src', 'mail.py'), 'import os\nimport re\nTOKEN = 1\n');
  git(root, 'commit', '-qam', 'more');
  const blame = `${commit} 2 3 1\n`;
  const { run, calls } = programs({
    'gitleaks version': { out: '8.30.1' },
    'gitleaks git': { code: 77, out: JSON.stringify([leak]), err: `INF 2 commits scanned.\n${VALUE}` },
    'git blame': { out: blame },
  });
  const answer = await post(scanRoute({ root, find, run }), { kind: 'secrets' });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.scans.secrets.leaks, [
    { rule: 'some-token', file: 'src/mail.py', line: 3, commit, now: true },
  ]);
  assert.ok(calls[1].includes('--redact'));
  assert.ok(!JSON.stringify(answer).includes(VALUE));
  assert.ok(!readFileSync(path.join(root, '.claude', 'swarm', 'audits', 'scans.json'), 'utf8').includes(VALUE));
  assert.equal(git(root, 'status', '--porcelain').includes('scans.json'), false);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'later');
  assert.deepEqual(scansOf(root, { sha: git(root, 'rev-parse', 'HEAD').trim() }).secrets.changed, ['HEAD']);
});

test('two presses share one run, and a page that only joins starts none', async (t) => {
  const root = repoOf(t);
  const { run, calls } = programs({ 'osv-scanner --version': { out: '2.8.1' }, 'osv-scanner scan': { out: EMPTY } });
  const route = scanRoute({ root, find, run });
  assert.equal((await post(route, { kind: 'packages', join: true })).scans.packages.at, null);
  assert.equal(calls.length, 0);
  await Promise.all([post(route, { kind: 'packages' }), post(route, { kind: 'packages' })]);
  assert.equal(calls.length, 2);
});

test('another origin and an unknown check start nothing', async (t) => {
  const root = repoOf(t);
  const { run, calls } = programs({});
  const route = scanRoute({ root, find, run });
  assert.equal((await post(route, { kind: 'packages' }, 'https://evil.example')).status, 403);
  assert.equal((await post(route, { kind: 'constructor' })).status, 400);
  assert.equal((await post(route, { kind: ['packages'] })).status, 400);
  assert.equal(calls.length, 0);
});

test('a kept file that is broken reads as never checked', (t) => {
  const root = repoOf(t);
  mkdirSync(path.join(root, '.claude', 'swarm', 'audits'), { recursive: true });
  for (const text of ['{', '[]', 'null', '{"packages":{"packages":7}}']) {
    writeFileSync(path.join(root, '.claude', 'swarm', 'audits', 'scans.json'), text);
    assert.equal(scansOf(root).packages.at, null);
    assert.deepEqual(scansOf(root).packages.packages, []);
  }
});
