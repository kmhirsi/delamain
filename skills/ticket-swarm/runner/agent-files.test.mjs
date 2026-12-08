import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { agentFile, agentFiles } from './agent-files.mjs';

function repo(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-files-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test('an agent only in the tracked agents/ folder is found', (t) => {
  const root = repo({ '.claude/agents/swarm-coder.md': 'a', 'agents/swarm-ui-reviewer.md': 'b' });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(agentFile(root, 'swarm-ui-reviewer'), path.join(root, 'agents', 'swarm-ui-reviewer.md'));
  assert.deepEqual([...agentFiles(root).keys()].toSorted(), ['swarm-coder', 'swarm-ui-reviewer']);
});

test('.claude/agents wins over agents/ for the same name', (t) => {
  const root = repo({ '.claude/agents/swarm-coder.md': 'a', 'agents/swarm-coder.md': 'b' });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(agentFile(root, 'swarm-coder'), path.join(root, '.claude', 'agents', 'swarm-coder.md'));
});

test('a worktree with no .claude folder reads agents/', (t) => {
  const root = repo({ 'agents/swarm-reviewer.md': 'r' });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(agentFile(root, 'swarm-reviewer'), path.join(root, 'agents', 'swarm-reviewer.md'));
  assert.equal(agentFile(root, 'swarm-missing'), null);
});

test('no folder at all is an empty map', (t) => {
  const root = repo({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(agentFiles(root).size, 0);
});

test('a later root adds the agents the first lacks and replaces none', (t) => {
  const main = repo({ '.claude/agents/swarm-coder.md': 'a' });
  const base = repo({ 'agents/swarm-coder.md': 'b', 'agents/swarm-demo.md': 'd' });
  t.after(() => [main, base].forEach((d) => rmSync(d, { recursive: true, force: true })));
  assert.equal(agentFile([main, base], 'swarm-coder'), path.join(main, '.claude', 'agents', 'swarm-coder.md'));
  assert.equal(agentFile([main, base], 'swarm-demo'), path.join(base, 'agents', 'swarm-demo.md'));
  assert.equal(agentFile(main, 'swarm-demo'), null);
});
