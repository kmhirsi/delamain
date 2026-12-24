import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stepsOf, stepsRoute } from './webui-steps.mjs';

function swarm(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-steps-'));
  const dir = path.join(root, '.claude', 'swarm', 'p7');
  mkdirSync(dir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let age = 100;
  const write = (name, calls) => {
    const lines = calls.map(([tool, input], i) => ({
      type: 'assistant',
      message: { id: `m${i}`, role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: tool, input }] },
    }));
    const file = path.join(dir, name);
    writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'));
    age -= 1;
    const at = new Date(Date.now() - age * 1000);
    utimesSync(file, at, at);
  };
  return { root, write, at: { root, key: 'p7', n: 3, role: 'coder' } };
}

const titles = ({ steps }) => steps.map(({ title }) => title);

test('the steps are the calls of the newest stream of that agent, in order', (t) => {
  const { write, at } = swarm(t);
  write('3-coder.jsonl', [['Read', { file_path: 'src/old.mjs' }]]);
  write('3-coder-r2.jsonl', [
    ['Read', { file_path: 'src/list.mjs' }],
    ['TodoWrite', { todos: [] }],
    ['Bash', { command: 'cd "C:/my repo" && npm test' }],
  ]);
  write('3-tester.jsonl', [['Read', { file_path: 'src/other.mjs' }]]);
  write('33-coder.jsonl', [['Read', { file_path: 'src/other.mjs' }]]);
  const read = stepsOf(at);

  assert.equal(read.total, 2);
  assert.match(titles(read)[0], /list\.mjs$/u);
  assert.match(titles(read)[1], /npm test/u);
  assert.doesNotMatch(titles(read)[1], /my repo/u);
});

test('an edit says how many lines it adds and removes, unless its text was cut', (t) => {
  const { write, at } = swarm(t);
  write('3-coder.jsonl', [
    ['Edit', { file_path: 'src/list.mjs', old_string: 'a', new_string: 'a\nb\nc' }],
    ['Edit', { file_path: 'src/list.mjs', old_string: 'a…', new_string: 'b…' }],
  ]);
  const [whole, cut] = stepsOf(at).steps;

  assert.ok(whole.added > 0);
  assert.equal(cut.added, undefined);
  assert.doesNotMatch(whole.title, /\(/u);
});

test('the attempt of a demo has a stream of its own', (t) => {
  const { write, at } = swarm(t);
  write('3-demonstrator-demo-pr.jsonl', [['Read', { file_path: 'pr.md' }]]);
  write('3-demonstrator-demo-human-3.jsonl', [['Read', { file_path: 'human.md' }]]);

  assert.match(titles(stepsOf({ ...at, role: 'demonstrator', at: 'demo-pr' }))[0], /pr\.md$/u);
});

test('an agent without a stream has no steps', (t) => {
  assert.deepEqual(stepsOf(swarm(t).at), { busy: false, steps: [] });
});

function ask(root, query) {
  const got = {};
  const res = {
    writeHead: (status) => (got.status = status),
    end: (body) => (got.body = JSON.parse(body)),
  };
  stepsRoute({ root })({ res, url: new URL(`http://x/ticket/steps?${new URLSearchParams(query)}`) });
  return got;
}

test('the route refuses names that could leave the folder of the run', (t) => {
  const { root } = swarm(t);

  assert.equal(ask(root, { key: 'p7', n: '3', role: 'coder' }).status, 200);
  for (const query of [
    { key: '../p7', n: '3', role: 'coder' },
    { key: 'p7', n: '3/..', role: 'coder' },
    { key: 'p7', n: '3', role: '../x' },
    { key: 'p7', n: '3', role: 'coder', at: '../x' },
    { key: 'p7', role: 'coder' },
  ]) {
    assert.equal(ask(root, query).status, 400, JSON.stringify(query));
  }
});
