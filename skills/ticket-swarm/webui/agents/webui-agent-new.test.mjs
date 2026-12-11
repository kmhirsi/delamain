import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newAgent } from './webui-agent-new.mjs';
import { roster } from '../model/webui-roster.mjs';

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-new-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Every file under `dir`, as `/`-separated paths relative to it. */
const filesIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .toSorted();

const request = (root, over = {}) => ({
  root,
  name: 'swarm-ui-reviewer2',
  kind: 'reviewer',
  description: 'Checks the screens of the Web UI.',
  model: 'opus',
  prompt: 'Look at every screen at phone width.',
  ...over,
});

const agentFile = (root, name) => path.join(root, '.claude', 'agents', `${name}.md`);

/** The frontmatter and the body of an agent file. */
function parts(text) {
  const match = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(text);
  assert.ok(match, 'the file starts with a frontmatter block');
  return match.groups;
}

test('a reviewer with Opus writes one file with model: opus and the reviewer rules', async (t) => {
  const root = tempDir(t);

  const result = await newAgent(request(root));

  assert.equal(result.error, undefined);
  assert.equal(path.resolve(root, result.file), agentFile(root, 'swarm-ui-reviewer2'));
  assert.deepEqual(filesIn(root), ['.claude/agents/swarm-ui-reviewer2.md']);
  const { head, body } = parts(readFileSync(agentFile(root, 'swarm-ui-reviewer2'), 'utf8'));
  assert.match(head, /^name: swarm-ui-reviewer2\r?$/mu);
  assert.match(head, /^model: opus\r?$/mu);
  assert.match(head, /^description: .*Checks the screens of the Web UI\./mu);
  assert.match(body, /read-only/iu);
  assert.match(body, /commit nothing/iu);
  assert.match(body, /\bPASS\b/u);
  assert.match(body, /\bFAIL\b/u);
  assert.ok(body.includes('Look at every screen at phone width.'), 'the prompt is in the file');
});

test('a worker gets the coder rules and is not read-only', async (t) => {
  const root = tempDir(t);

  const result = await newAgent(
    request(root, { name: 'swarm-docs', kind: 'worker', model: 'sonnet', prompt: 'Write the docs of one ticket.' }),
  );

  assert.equal(result.error, undefined);
  const { head, body } = parts(readFileSync(agentFile(root, 'swarm-docs'), 'utf8'));
  assert.match(head, /^name: swarm-docs\r?$/mu);
  assert.match(head, /^model: sonnet\r?$/mu);
  assert.doesNotMatch(head, /read-only/iu);
  assert.match(body, /worktree/iu);
  assert.match(body, /commit/iu);
  assert.match(body, /blocker/iu);
  assert.doesNotMatch(body, /you are read-only/iu);
  assert.ok(body.includes('Write the docs of one ticket.'), 'the prompt is in the file');
});

test('a second create with the same name returns 409 and leaves the file unchanged', async (t) => {
  const root = tempDir(t);
  await newAgent(request(root));
  const before = readFileSync(agentFile(root, 'swarm-ui-reviewer2'), 'utf8');

  const result = await newAgent(
    request(root, { kind: 'worker', model: 'haiku', description: 'Other.', prompt: 'Other.' }),
  );

  assert.equal(result.status, 409);
  assert.ok(result.error);
  assert.equal(readFileSync(agentFile(root, 'swarm-ui-reviewer2'), 'utf8'), before);
});

test('a file written by hand is never overwritten', async (t) => {
  const root = tempDir(t);
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(agentFile(root, 'swarm-ui-reviewer2'), 'mine\n');

  const result = await newAgent(request(root));

  assert.equal(result.status, 409);
  assert.equal(readFileSync(agentFile(root, 'swarm-ui-reviewer2'), 'utf8'), 'mine\n');
});

test('a bad name returns 400 with the field and writes nothing', async (t) => {
  const root = tempDir(t);
  const bad = [
    '',
    'reviewer2',
    'swarm-',
    'swarm-2fast',
    'swarm--x',
    'Swarm-x',
    'swarm-X',
    'swarm-a_b',
    'swarm-a b',
    'swarm-a/b',
    'swarm-../../escape',
    'swarm-x.md',
    'swarm-x\nmodel',
  ];

  const results = await Promise.all(bad.map(async (name) => newAgent(request(root, { name }))));

  for (const [i, result] of results.entries()) {
    const name = JSON.stringify(bad[i]);
    assert.equal(result.status, 400, name);
    assert.equal(result.field, 'name', name);
    assert.ok(result.error, name);
  }
  assert.deepEqual(filesIn(root), []);
});

test('refuses when .claude/agents is a link outside the repo', async (t) => {
  const root = tempDir(t);
  const outside = tempDir(t);
  mkdirSync(path.join(root, '.claude'));
  symlinkSync(outside, path.join(root, '.claude', 'agents'), 'junction');

  const result = await newAgent(request(root));

  assert.ok(result.error);
  assert.equal(result.file, undefined);
  assert.equal(existsSync(path.join(outside, 'swarm-ui-reviewer2.md')), false);
});

test('writes the file and does not commit it', async (t) => {
  const root = tempDir(t);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
  git('init', '--quiet');

  await newAgent(request(root));

  assert.equal(git('rev-list', '--all', '--count').trim(), '0');
  assert.equal(git('diff', '--cached', '--name-only').trim(), '');
  assert.equal(existsSync(agentFile(root, 'swarm-ui-reviewer2')), true);
});

test('the new agent appears in the roster, a reviewer as read-only', async (t) => {
  const root = tempDir(t);
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(agentFile(root, 'swarm-coder'), '---\nname: swarm-coder\ndescription: Implements.\n---\n');

  await newAgent(request(root));
  await newAgent(request(root, { name: 'swarm-docs', kind: 'worker', description: 'Writes the docs.' }));

  const { roles } = roster({ root, usage: [], history: [], now: new Date() });
  const byRole = Object.fromEntries(roles.map((r) => [r.role, r]));
  assert.equal(byRole['ui-reviewer2']?.file, '.claude/agents/swarm-ui-reviewer2.md');
  assert.equal(byRole['ui-reviewer2'].access, 'read-only');
  assert.ok(byRole['ui-reviewer2'].description.includes('Checks the screens of the Web UI.'));
  assert.equal(byRole.docs?.access, 'own worktree');
  assert.ok(byRole.coder, 'the agents already there stay in the roster');
});

test('the roles of a repo with its agents in agents/ stay in the roster after a create', async (t) => {
  const root = tempDir(t);
  mkdirSync(path.join(root, 'agents'));
  writeFileSync(path.join(root, 'agents', 'swarm-coder.md'), '---\nname: swarm-coder\ndescription: Implements.\n---\n');

  await newAgent(request(root));

  const names = new Set(roster({ root, usage: [], history: [], now: new Date() }).roles.map((r) => r.role));
  assert.ok(names.has('ui-reviewer2'), 'the new agent is listed');
  assert.ok(names.has('coder'), 'the agent in agents/ is still listed');
});
