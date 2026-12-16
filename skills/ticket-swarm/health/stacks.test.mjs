import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { EVERYWHERE, GATES, LEAST_SHARE, LEVELS, PACKS, packOf, supportOf } from './stacks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const share = (pairs) => pairs.map(([name, n]) => ({ name, share: n }));

void test('a pack names a tool for each of its gates, and only known gates', () => {
  for (const pack of PACKS) {
    assert.ok(pack.languages.length > 0, `${pack.id} covers a language`);
    for (const gate of Object.keys(pack.tools)) {
      assert.ok(GATES.includes(gate), `${pack.id} gate ${gate} is a known gate`);
      assert.ok(pack.tools[gate], `${pack.id} names a tool for ${gate}`);
    }
  }
});

void test('a language has one pack at most', () => {
  const seen = new Map();
  for (const pack of PACKS) {
    for (const language of pack.languages) {
      assert.ok(!seen.has(language), `${language} is in ${seen.get(language)} and ${pack.id}`);
      seen.set(language, pack.id);
    }
  }
});

void test('Python is checked with ruff, mypy, pytest, coverage.py and pip-audit', () => {
  assert.deepEqual(packOf('Python').tools, {
    format: 'ruff format',
    lint: 'ruff check',
    types: 'mypy',
    tests: 'pytest',
    coverage: 'coverage.py (pytest-cov)',
    security: 'pip-audit',
  });
});

void test('a repo whose every language over a tenth has a verified pack is supported', () => {
  const support = supportOf({
    languages: share([
      ['JavaScript', 0.85],
      ['CSS', 0.1],
      ['Shell', 0.05],
    ]),
  });
  assert.equal(support.level, 'supported');
  assert.equal(support.label, LEVELS.supported.label);
  // Shell is under a tenth of the files: it does not count, and it is not checked.
  const shell = support.languages.find((l) => l.name === 'Shell');
  assert.equal(shell.counted, false);
  assert.deepEqual(support.notRunning, [{ language: 'Shell', why: 'Delamain has no standards pack for Shell yet.' }]);
});

void test('a language over a tenth with an unverified pack makes the repo best effort, and says why', () => {
  assert.equal(packOf('Go').verified, false);
  const support = supportOf({
    languages: share([
      ['Go', 0.6],
      ['JavaScript', 0.4],
    ]),
  });
  assert.equal(support.level, 'best');
  assert.match(support.reason, /Go/u);
  const go = support.languages.find((l) => l.name === 'Go');
  assert.equal(go.level, 'best');
  assert.equal(go.pack.id, 'go');
  assert.deepEqual(
    support.notRunning.find((n) => n.language === 'Go'),
    { language: 'Go', why: 'The Go pack is not verified yet: its checks run as best effort.' },
  );
});

void test('a language over a tenth with no pack makes the repo best effort', () => {
  const support = supportOf({
    languages: share([
      ['Ruby', 0.7],
      ['JavaScript', 0.3],
    ]),
  });
  assert.equal(support.level, 'best');
  assert.equal(support.languages.find((l) => l.name === 'Ruby').pack, null);
});

void test('HTML and CSS ride on the JavaScript or TypeScript pack of the repo', () => {
  const support = supportOf({
    languages: share([
      ['TypeScript', 0.5],
      ['CSS', 0.3],
      ['HTML', 0.2],
    ]),
  });
  assert.equal(support.level, 'supported');
  assert.equal(support.languages.find((l) => l.name === 'CSS').pack.id, 'typescript');
  // With no script beside them, nothing checks them.
  assert.equal(
    supportOf({
      languages: share([
        ['HTML', 0.6],
        ['CSS', 0.4],
      ]),
    }).level,
    'best',
  );
});

void test('a repo that is no git repo is unsupported, whatever it is made of', () => {
  const support = supportOf({ languages: share([['JavaScript', 1]]), git: false });
  assert.equal(support.level, 'unsupported');
  assert.match(support.reason, /git/u);
});

void test('a repo built only in a GUI tool is unsupported', () => {
  const support = supportOf({
    languages: share([
      ['LabVIEW', 0.8],
      ['C', 0.2],
    ]),
  });
  assert.equal(support.level, 'unsupported');
  assert.match(support.reason, /LabVIEW/u);
});

void test('a repo with no code is best effort', () => {
  const support = supportOf({ languages: [] });
  assert.equal(support.level, 'best');
  assert.match(support.reason, /no code/u);
});

void test('the tenth is the line', () => {
  assert.equal(LEAST_SHARE, 0.1);
  assert.equal(
    supportOf({
      languages: share([
        ['JavaScript', 0.9],
        ['Ruby', 0.1],
      ]),
    }).level,
    'best',
  );
  assert.equal(
    supportOf({
      languages: share([
        ['JavaScript', 0.91],
        ['Ruby', 0.09],
      ]),
    }).level,
    'supported',
  );
});

void test('the checks of every repo are named with their tools', () => {
  for (const check of EVERYWHERE) {
    assert.ok(check.name && check.tool, `${check.id} has a name and a tool`);
  }
  assert.ok(EVERYWHERE.some((c) => c.tool === 'gitleaks'));
  assert.ok(EVERYWHERE.some((c) => c.tool === 'osv-scanner'));
});

void test('a verified pack has a fixture repo and runs in the stacks job of CI on every system', () => {
  const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const job = ci.slice(ci.indexOf('\n  stacks:'));
  assert.ok(ci.includes('\n  stacks:'), 'CI has a stacks job');
  for (const os of ['ubuntu-latest', 'windows-latest', 'macos-latest']) {
    assert.match(job, new RegExp(`\\b${os}\\b`, 'u'), `the stacks job runs on ${os}`);
  }
  assert.match(job, /node --test skills\/ticket-swarm\/health\/stacks-proof\.mjs/u, 'the stacks job runs the proof');
  for (const pack of PACKS.filter((p) => p.verified)) {
    const fixture = path.join(ROOT, 'skills/ticket-swarm/fixtures/stacks', pack.id);
    assert.ok(existsSync(path.join(fixture, 'clean')), `${pack.id} has a clean fixture`);
    assert.ok(existsSync(path.join(fixture, 'broken')), `${pack.id} has a broken fixture`);
    assert.deepEqual(Object.keys(pack.checks ?? {}), Object.keys(pack.tools), `${pack.id} runs each of its gates`);
  }
});
