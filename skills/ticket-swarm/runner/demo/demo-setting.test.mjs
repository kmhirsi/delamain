// The demonstrator setting (#269): swarm.demonstrator in the board config, on when the key is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { demonstratorOn, setDemonstrator, withDemonstrator } from './demo-setting.mjs';

const BOARD = `{
  "repo": "o/r",
  "swarm": {
    "claudeBin": "claude",
    "demonstrator": true,
    "autoMerge": false
  }
}
`;

/** The part that differs between two texts: what was removed from `before` and what was added to `after`. */
function changed(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }
  let tail = 0;
  while (
    tail < before.length - start &&
    tail < after.length - start &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }
  return {
    removed: before.slice(start, before.length - tail),
    added: after.slice(start, after.length - tail),
  };
}

void test('a missing swarm.demonstrator key reads as on; false reads as off', () => {
  assert.equal(demonstratorOn({}), true);
  assert.equal(demonstratorOn({ swarm: {} }), true);
  assert.equal(demonstratorOn({ swarm: { demonstrator: true } }), true);
  assert.equal(demonstratorOn({ swarm: { demonstrator: false } }), false);
});

void test('withDemonstrator changes only the value when the key is there', () => {
  const off = withDemonstrator(BOARD, false);
  assert.equal(off, BOARD.replace('"demonstrator": true', '"demonstrator": false'));
  assert.equal(JSON.parse(off).swarm.demonstrator, false);
  assert.equal(withDemonstrator(BOARD, true), BOARD, 'the same value leaves the text as it was');
});

void test('withDemonstrator adds the key to a config that lacks it and keeps the rest of the file', () => {
  const text = `{\n  "repo": "o/r",\n  "swarm": {\n    "claudeBin": "claude"\n  }\n}\n`;
  const off = withDemonstrator(text, false);
  const parsed = JSON.parse(off);
  assert.equal(parsed.swarm.demonstrator, false);
  assert.equal(parsed.swarm.claudeBin, 'claude');
  assert.equal(parsed.repo, 'o/r');
  const { removed, added } = changed(text, off);
  assert.equal(removed, '', 'an insertion removes nothing');
  assert.match(added, /demonstrator/u);
});

void test('setDemonstrator writes docs/agents/board.json and keeps the rest of the file byte for byte', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'demo-setting-'));
  try {
    const file = path.join(root, 'docs', 'agents', 'board.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, BOARD);
    setDemonstrator(root, false);
    const after = readFileSync(file, 'utf8');
    assert.equal(after, BOARD.replace('"demonstrator": true', '"demonstrator": false'));
    assert.equal(demonstratorOn(JSON.parse(after)), false);
    setDemonstrator(root, true);
    assert.equal(readFileSync(file, 'utf8'), BOARD);
    assert.throws(() => setDemonstrator(root, 'on'), TypeError);
    assert.equal(readFileSync(file, 'utf8'), BOARD, 'a refused value writes nothing');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Run `body` with a temporary repo whose board config is `text`. */
function withBoard(text, body) {
  const root = mkdtempSync(path.join(tmpdir(), 'demo-setting-'));
  try {
    const file = path.join(root, 'docs', 'agents', 'board.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    body(root, file);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void test('the switch takes effect when swarm.demonstrator holds a non-boolean', () => {
  for (const old of ['"yes"', 'null', '0']) {
    const text = BOARD.replace('"demonstrator": true', `"demonstrator": ${old}`);
    withBoard(text, (root, file) => {
      setDemonstrator(root, false);
      const after = readFileSync(file, 'utf8');
      assert.equal(demonstratorOn(JSON.parse(after)), false, `old value ${old}`);
      assert.equal(after, BOARD.replace('"demonstrator": true', '"demonstrator": false'), `old value ${old}`);
    });
  }
});

void test('a non-object swarm is replaced in place or refused; the rest of the file keeps its bytes', () => {
  const head = '{\n\t"repo":   "o/r",\n\t"swarm": ';
  const tail = ',\n\t"columns": ["a",   "b"]\n}\n';
  for (const old of ['null', '[]', '"off"']) {
    const text = `${head}${old}${tail}`;
    withBoard(text, (root, file) => {
      let refused = false;
      try {
        setDemonstrator(root, false);
      } catch {
        refused = true;
      }
      const after = readFileSync(file, 'utf8');
      if (refused) {
        assert.equal(after, text, `a refused write of swarm ${old} leaves the file as it was`);
        return;
      }
      assert.ok(after.startsWith(head) && after.endsWith(tail), `swarm ${old}: ${after}`);
      assert.deepEqual(JSON.parse(after).swarm, { demonstrator: false });
    });
  }
});
