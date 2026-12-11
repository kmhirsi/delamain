// The `swarm-demonstrator` agent: an Opus agent that proves a feature as its user sees it, and whose verdict
// examples are valid proof records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateProof } from '../demo/proof.mjs';

const read = () =>
  readFileSync(new URL('../../../../agents/swarm-demonstrator.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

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
  return match[1].match(/[A-Za-z_*][\w*()-]*/gu) ?? [];
};

// The JSON objects in fenced blocks that carry a verdict.
const examples = () =>
  [...read().matchAll(/^[ \t]*```[a-z]*\n([\s\S]*?)^[ \t]*```/gmu)]
    .map((match) => match[1])
    .filter((block) => block.includes('"verdict"'))
    .map((block) => JSON.parse(block));

void test('swarm-demonstrator is an Opus agent named after its file, with a description', () => {
  assert.equal(field('name'), 'swarm-demonstrator');
  assert.equal(field('model'), 'opus');
  assert.ok(field('description'));
});

void test('swarm-demonstrator has the tools Read, Grep, Glob, Bash and Write only', () => {
  assert.deepEqual(tools().toSorted(), ['Bash', 'Glob', 'Grep', 'Read', 'Write']);
});

void test('swarm-demonstrator verdict examples validate with validateProof', () => {
  const found = examples();
  assert.ok(found.length > 0, 'the file has a verdict example in a fenced block');
  for (const example of found) {
    assert.deepEqual(validateProof(example), [], `faults of the ${example.verdict} example`);
  }
});

void test('swarm-demonstrator has an example of PASS, of GAPS with a gap and of BLOCKED with a reason', () => {
  const found = examples();
  const of = (verdict) => found.filter((e) => e.verdict === verdict);
  assert.ok(of('PASS').length > 0, 'a PASS example');
  assert.ok(
    of('GAPS').some((e) => e.gaps.length > 0),
    'a GAPS example with a gap',
  );
  assert.ok(
    of('BLOCKED').some((e) => e.reason),
    'a BLOCKED example with a reason',
  );
});

void test('swarm-demonstrator says how to take its proof', () => {
  const body = read();
  for (const wanted of [
    /docs\/STORIES\.md/u,
    /playwright-core/u,
    /recordVideo/u,
    /proof\.json/u,
    /proof (?:folder|directory)/iu,
    /\bbase\b/u,
    /\bhead\b/u,
    /\blight\b/iu,
    /\bdark\b/iu,
    /\bphone\b/iu,
    /transcript/iu,
    /not[ -]present/iu,
  ]) {
    assert.match(body, wanted);
  }
});

void test('swarm-demonstrator says what it must not do', () => {
  const body = read();
  for (const wanted of [/\bpush/iu, /\bissues?\b/iu, /\bPRs?\b|pull requests?/u, /force[ -]?remov|--force/iu]) {
    assert.match(body, wanted);
  }
});
