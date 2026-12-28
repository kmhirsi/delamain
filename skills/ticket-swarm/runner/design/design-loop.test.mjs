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
  const said = [];
  const run = {
    cfg: { root, swarm },
    state: { tickets: { 8: { phase } } },
    save() {},
    emit: (line) => said.push(line),
  };
  const asked = [];
  const job = (answer = () => null) =>
    Swarm.prototype.designJob.call(run, 7, async (call) => {
      asked.push(call.parent);
      return answer();
    });
  return { asked, commit, job, said };
}

test('the design of a parent is reviewed once for each head', async (t) => {
  const { asked, commit, job } = runOf(t);
  await job();
  await job();
  assert.deepEqual(asked, [7]);
  commit();
  await job();
  assert.deepEqual(asked, [7, 7]);
});

test('a run that landed nothing, or whose switch is off, asks for no design review', async (t) => {
  const runs = [{ phase: 'stopped' }, { swarm: { designNotes: false } }].map((given) => runOf(t, given));
  await Promise.all(runs.map(({ job }) => job()));
  assert.deepEqual(
    runs.map(({ asked }) => asked),
    [[], []],
  );
});

test('a design review that fails is one line in the log and stops nothing', async (t) => {
  const { job, said } = runOf(t);
  await job(() => {
    throw new Error('no plan usage left');
  });
  assert.deepEqual(said, ['DESIGN not done for p7: no plan usage left']);
});

test('the design reviewer is a cheap agent that can write no file', () => {
  const text = readFileSync(new URL('../../../../agents/swarm-design-reviewer.md', import.meta.url), 'utf8');
  assert.match(text, /^name: swarm-design-reviewer\r?$/mu);
  assert.match(text, /^model: haiku\r?$/mu);
  assert.match(text, /^tools: Read, Grep, Glob, Bash\r?$/mu);
});
