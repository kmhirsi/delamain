import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Swarm } from '../loop/loop.mjs';

function runOf(t, { swarm = {}, phase = 'done' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-design-loop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', root, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'parent/7');
  const commit = () => git('commit', '-q', '--allow-empty', '-m', 'work');
  commit();
  const run = { cfg: { root, swarm }, state: { tickets: { 8: { phase } } }, save() {} };
  const asked = [];
  const job = () => Swarm.prototype.designJob.call(run, 7, (_cfg, parent) => asked.push(parent));
  return { asked, commit, job };
}

test('the design of a parent is reviewed once for each head', (t) => {
  const { asked, commit, job } = runOf(t);
  job();
  job();
  assert.deepEqual(asked, [7]);
  commit();
  job();
  assert.deepEqual(asked, [7, 7]);
});

test('a run that landed nothing, or whose switch is off, asks for no design review', (t) => {
  for (const given of [{ phase: 'stopped' }, { swarm: { designNotes: false } }]) {
    const { asked, job } = runOf(t, given);
    job();
    assert.deepEqual(asked, []);
  }
});

test('the design reviewer is a cheap agent that can write no file', () => {
  const text = readFileSync(new URL('../../../../agents/swarm-design-reviewer.md', import.meta.url), 'utf8');
  assert.match(text, /^name: swarm-design-reviewer\r?$/mu);
  assert.match(text, /^model: haiku\r?$/mu);
  assert.match(text, /^tools: Read, Grep, Glob, Bash\r?$/mu);
});
