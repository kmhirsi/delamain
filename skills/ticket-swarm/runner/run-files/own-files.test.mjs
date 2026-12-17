import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ignoreOwnFiles, OWN_FILES } from './own-files.mjs';

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'own-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  return root;
}

const status = (root) => execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall'], { encoding: 'utf8' });

test('the files Delamain keeps for itself stay out of git, once, without a change to .gitignore', (t) => {
  const root = repo(t);
  for (const dir of ['.claude/swarm/p1', '.claude/journeys/explore']) {
    mkdirSync(path.join(root, dir), { recursive: true });
    writeFileSync(path.join(root, dir, 'a.json'), '{}');
  }
  writeFileSync(path.join(root, '.claude', 'journeys.out'), 'x');
  writeFileSync(path.join(root, '.claude', 'settings.json'), '{}');
  assert.deepEqual(
    ignoreOwnFiles(root),
    OWN_FILES.map((one) => `/${one}`),
  );
  assert.deepEqual(ignoreOwnFiles(root), []);
  assert.equal(status(root).trim(), '?? .claude/settings.json');
  const exclude = readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(exclude.split('\n').filter((line) => line === '/.claude/swarm/').length, 1);
});

test('a folder that is no git repo is left alone', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'own-files-none-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(ignoreOwnFiles(root), []);
});
