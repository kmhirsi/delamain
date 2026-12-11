// The `swarm-ui-reviewer` agent: a read-only reviewer whose verdict examples the runner can read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVerdict } from '../merge/verdict.mjs';

const read = () =>
  readFileSync(new URL('../../../../agents/swarm-ui-reviewer.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

const frontmatter = () => {
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(read());
  assert.ok(match, 'the file starts with a frontmatter block');
  return match[1];
};

const field = (name) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'mu').exec(frontmatter())?.[1].trim();

// `tools: A, B`, `tools: [A, B]` or a YAML list under `tools:`.
const tools = () => {
  const match = /^tools:[ \t]*(.*(?:\n[ \t]*-[ \t].*)*)/mu.exec(frontmatter());
  assert.ok(match, 'the frontmatter lists the tools');
  return match[1].match(/[A-Za-z_][\w*()-]*/gu) ?? [];
};

// The JSON objects in fenced blocks that carry a verdict.
const examples = () =>
  [...read().matchAll(/^[ \t]*```[a-z]*\n([\s\S]*?)^[ \t]*```/gmu)]
    .map((match) => match[1])
    .filter((block) => block.includes('"verdict"'));

void test('swarm-ui-reviewer is an agent named after its file', () => {
  assert.equal(field('name'), 'swarm-ui-reviewer');
});

void test('swarm-ui-reviewer judges only the look checks it is given and ignores the data text', () => {
  const text = read();
  assert.match(text, /only[^.\n]*`?look`? checks/iu);
  assert.match(text, /ignore[^.\n]*\b(text|data)\b/iu);
});

void test('swarm-ui-reviewer can run commands and read images but has no edit tool', () => {
  const list = tools();
  assert.ok(list.includes('Bash'), 'it runs the screenshot command');
  assert.ok(list.includes('Read'), 'it reads the images');
  for (const edit of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit', '*']) {
    assert.ok(!list.includes(edit), `no ${edit} tool`);
  }
});

void test('swarm-ui-reviewer verdict examples parse with parseVerdict', () => {
  const found = examples();
  assert.ok(found.length > 0, 'the file has a verdict example in a fenced block');
  for (const example of found) {
    const rv = parseVerdict(example);
    assert.ok(['PASS', 'FAIL'].includes(rv.verdict));
    for (const finding of rv.findings) {
      assert.ok(['coder', 'tester'].includes(finding.role), `finding role "${finding.role}"`);
      assert.equal(typeof finding.file, 'string');
      assert.ok(Number.isInteger(finding.line), 'a finding gives a line number');
    }
    if (rv.kind === 'blocked') {
      assert.equal(rv.verdict, 'FAIL');
      assert.ok(rv.reason);
    }
  }
});

void test('swarm-ui-reviewer says how to report a review it cannot do', () => {
  assert.match(read(), /\bblocked\b/u);
});
