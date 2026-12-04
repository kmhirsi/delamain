import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkGhAuth, runInit } from './init.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');

function makeTempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-init-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeDeps(overrides = {}) {
  const lines = [];
  const deps = {
    hasCli: () => true,
    findClaude: () => '/fake/bin/claude',
    checkGhAuth: () => ({ ok: true }),
    log: (line = '') => lines.push(String(line)),
    ...overrides,
  };
  return { deps, lines };
}

void test('runInit --link links skill directories and makes all swarm-*.md agents readable', (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps();

  runInit(['--link', '--root', root], deps);

  const expectedSkills = readdirSync(path.join(PKG_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(expectedSkills.length > 0, 'package should contain skill directories');

  for (const skill of expectedSkills) {
    const dest = path.join(root, '.claude', 'skills', skill);
    const stat = lstatSync(dest);
    assert.equal(stat.isSymbolicLink(), true, `skill ${skill} should be symlinked/junctioned`);
    assert.equal(existsSync(dest), true, `skill ${skill} link target should exist`);
  }

  const expectedAgents = readdirSync(path.join(PKG_ROOT, 'agents')).filter(
    (name) => name.startsWith('swarm-') && name.endsWith('.md'),
  );
  assert.ok(expectedAgents.length > 0, 'package should contain swarm-*.md agent files');

  for (const agent of expectedAgents) {
    const src = path.join(PKG_ROOT, 'agents', agent);
    const dest = path.join(root, '.claude', 'agents', agent);
    assert.equal(existsSync(dest), true, `agent ${agent} should exist`);
    assert.equal(readFileSync(dest, 'utf8'), readFileSync(src, 'utf8'), `agent ${agent} content should match source`);
  }
});

void test('runInit --link --force cleanly replaces existing and broken symlinks/junctions without throwing', (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps();

  // Initial --link install
  runInit(['--link', '--root', root], deps);

  // Replace one skill entry with a broken symlink/junction pointing to a deleted directory
  const skillsDir = path.join(root, '.claude', 'skills');
  const targetSkill = 'ticket-swarm';
  const brokenSkillLink = path.join(skillsDir, targetSkill);
  rmSync(brokenSkillLink, { recursive: true, force: true });

  const deadTargetDir = mkdtempSync(path.join(tmpdir(), 'delamain-dead-target-'));
  symlinkSync(deadTargetDir, brokenSkillLink, process.platform === 'win32' ? 'junction' : 'dir');
  rmSync(deadTargetDir, { recursive: true, force: true });
  assert.equal(existsSync(brokenSkillLink), false, 'precondition: skill link should be broken');

  // Replace one agent entry with stale content, and another with a broken file symlink when permitted
  const agentsDir = path.join(root, '.claude', 'agents');
  const staleAgent = path.join(agentsDir, 'swarm-coder.md');
  rmSync(staleAgent, { force: true });
  writeFileSync(staleAgent, 'stale content\n', 'utf8');

  const brokenAgent = path.join(agentsDir, 'swarm-tester.md');
  rmSync(brokenAgent, { force: true });
  const deadTargetFile = path.join(root, 'missing-agent.md');
  writeFileSync(deadTargetFile, 'temp', 'utf8');
  try {
    symlinkSync(deadTargetFile, brokenAgent, 'file');
    rmSync(deadTargetFile, { force: true });
    assert.equal(existsSync(brokenAgent), false, 'precondition: agent symlink should be broken');
  } catch (err) {
    rmSync(deadTargetFile, { force: true });
    if (err.code !== 'EPERM') {
      throw err;
    }
    // Windows without Developer Mode: leave a broken directory junction in its place to test force replacement
    const deadDir = mkdtempSync(path.join(tmpdir(), 'delamain-dead-agent-'));
    symlinkSync(deadDir, brokenAgent, 'junction');
    rmSync(deadDir, { recursive: true, force: true });
  }

  // Re-running with --link --force should succeed and restore valid entries
  assert.doesNotThrow(() => runInit(['--link', '--force', '--root', root], deps));

  assert.equal(lstatSync(brokenSkillLink).isSymbolicLink(), true, 'skill should be re-linked');
  assert.equal(existsSync(brokenSkillLink), true, 'skill link should resolve after --force');
  assert.equal(existsSync(path.join(brokenSkillLink, 'SKILL.md')), true, 'skill contents should be readable');

  const expectedCoder = readFileSync(path.join(PKG_ROOT, 'agents', 'swarm-coder.md'), 'utf8');
  assert.equal(readFileSync(staleAgent, 'utf8'), expectedCoder, 'stale agent should be replaced');

  const expectedTester = readFileSync(path.join(PKG_ROOT, 'agents', 'swarm-tester.md'), 'utf8');
  assert.equal(existsSync(brokenAgent), true, 'broken agent entry should exist after --force');
  assert.equal(readFileSync(brokenAgent, 'utf8'), expectedTester, 'broken agent entry should be replaced');
});

void test('prerequisite output reports claude: ok when findClaude resolves a binary even if not on PATH', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    hasCli: (cmd) => cmd !== 'claude',
    findClaude: () => 'C:\\Users\\test\\.local\\bin\\claude.exe',
  });

  runInit(['--link', '--root', root], deps);

  const output = lines.join('\n');
  assert.match(output, /claude:\s+ok\b/u);
  assert.doesNotMatch(output, /claude:\s+missing\b/u);
});

void test('prerequisite output reports claude: missing only when findClaude throws', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    hasCli: () => true,
    findClaude: () => {
      throw new Error('claude CLI not found');
    },
  });

  runInit(['--link', '--root', root], deps);

  const output = lines.join('\n');
  assert.match(output, /claude:\s+missing\b/u);
  assert.doesNotMatch(output, /claude:\s+ok\b/u);
});

void test('prerequisite output flags unauthenticated gh with exact fix command gh auth login', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    checkGhAuth: () => ({ ok: false, reason: 'unauthenticated', fix: 'gh auth login' }),
  });

  runInit(['--link', '--root', root], deps);

  const output = lines.join('\n');
  assert.doesNotMatch(output, /gh:\s+ok\b/u);
  assert.ok(output.includes('gh auth login'), `expected output to include 'gh auth login', got:\n${output}`);
});

void test('prerequisite output flags missing gh project scope with exact fix command gh auth refresh -s project', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    checkGhAuth: () => ({ ok: false, reason: 'missing-project-scope', fix: 'gh auth refresh -s project' }),
  });

  runInit(['--link', '--root', root], deps);

  const output = lines.join('\n');
  assert.doesNotMatch(output, /gh:\s+ok\b/u);
  assert.ok(
    output.includes('gh auth refresh -s project'),
    `expected output to include 'gh auth refresh -s project', got:\n${output}`,
  );
});

void test('prerequisite output reports gh: ok when checkGhAuth succeeds', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    checkGhAuth: () => ({ ok: true }),
  });

  runInit(['--link', '--root', root], deps);

  const output = lines.join('\n');
  assert.match(output, /gh:\s+ok\b/u);
  assert.ok(!output.includes('gh auth login'), 'should not suggest gh auth login when ok');
  assert.ok(!output.includes('gh auth refresh -s project'), 'should not suggest gh auth refresh when ok');
});

void test('checkGhAuth reports missing when gh binary is not found', () => {
  const enoent = Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' });
  const result = checkGhAuth(() => ({ status: null, stdout: '', stderr: '', error: enoent }));

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing');
});

void test('checkGhAuth reports unauthenticated with gh auth login fix when not logged in', () => {
  const result = checkGhAuth((_cmd, args = []) => {
    if (args.includes('--version')) {
      return { status: 0, stdout: 'gh version 2.65.0\n', stderr: '' };
    }
    return {
      status: 1,
      stdout: '',
      stderr: 'You are not logged into any GitHub hosts. To log in, run: gh auth login\n',
    };
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unauthenticated');
  assert.equal(result.fix, 'gh auth login');
});

void test('checkGhAuth reports missing-project-scope with gh auth refresh -s project fix', () => {
  const result = checkGhAuth((_cmd, args = []) => {
    if (args.includes('--version')) {
      return { status: 0, stdout: 'gh version 2.65.0\n', stderr: '' };
    }
    return {
      status: 0,
      stdout: [
        'github.com',
        '  ✓ Logged in to github.com account octocat (keyring)',
        '  - Active account: true',
        "  - Token scopes: 'gist', 'read:org', 'repo'",
      ].join('\n'),
      stderr: '',
    };
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing-project-scope');
  assert.equal(result.fix, 'gh auth refresh -s project');
});

void test('checkGhAuth reports ok when authenticated with project scope', () => {
  const result = checkGhAuth((_cmd, args = []) => {
    if (args.includes('--version')) {
      return { status: 0, stdout: 'gh version 2.65.0\n', stderr: '' };
    }
    return {
      status: 0,
      stdout: [
        'github.com',
        '  ✓ Logged in to github.com account octocat (keyring)',
        '  - Active account: true',
        "  - Token scopes: 'gist', 'project', 'read:org', 'repo'",
      ].join('\n'),
      stderr: '',
    };
  });

  assert.equal(result.ok, true);
  assert.equal(result.reason, undefined);
  assert.equal(result.fix, undefined);
});

const skillNames = () =>
  readdirSync(path.join(PKG_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

const MCP_SERVERS = { widget: { command: 'widget-mcp', args: ['serve'] } };

const writeMcp = (root) => writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: MCP_SERVERS }));

const readMcpConfig = (root) => JSON.parse(readFileSync(path.join(root, '.agents', 'mcp_config.json'), 'utf8'));

function assertAntigravityFiles(root) {
  for (const skill of skillNames()) {
    assert.equal(existsSync(path.join(root, '.agents', 'skills', skill)), true, `${skill} should be in .agents/skills`);
  }
  assert.ok(readFileSync(path.join(root, 'AGENTS.md'), 'utf8').trim().length > 0, 'AGENTS.md should hold rules');
  assert.deepEqual(readMcpConfig(root).mcpServers.widget, MCP_SERVERS.widget);
}

void test('runInit --target antigravity writes only the Antigravity files', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  writeFileSync(path.join(root, 'CLAUDE.md'), '# Mine\n');
  const { deps } = makeDeps();

  runInit(['--target', 'antigravity', '--root', root], deps);

  assertAntigravityFiles(root);
  assert.equal(existsSync(path.join(root, '.claude', 'skills')), false, 'skills belong to the claude target');
  assert.equal(readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'), '# Mine\n');
});

const SWARM_AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-reviewer', 'swarm-merger', 'swarm-optimizer'];
const agentDest = (root, name) => path.join(root, '.claude', 'agents', `${name}.md`);
const agentSource = (name) => readFileSync(path.join(PKG_ROOT, 'agents', `${name}.md`), 'utf8');

void test('runInit --target antigravity installs the five swarm agent definitions into .claude/agents', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();

  runInit(['--target', 'antigravity', '--root', root], deps);

  for (const name of SWARM_AGENTS) {
    assert.equal(existsSync(agentDest(root, name)), true, `${name} should be in .claude/agents`);
    assert.equal(readFileSync(agentDest(root, name), 'utf8'), agentSource(name), `${name} should match its source`);
  }
});

void test('runInit --target antigravity keeps an existing agent definition without --force', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(agentDest(root, 'swarm-reviewer'), 'my reviewer\n', 'utf8');

  runInit(['--target', 'antigravity', '--root', root], deps);

  assert.equal(readFileSync(agentDest(root, 'swarm-reviewer'), 'utf8'), 'my reviewer\n');
  assert.equal(readFileSync(agentDest(root, 'swarm-coder'), 'utf8'), agentSource('swarm-coder'));
});

void test('runInit --target antigravity --force replaces an existing agent definition', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(agentDest(root, 'swarm-reviewer'), 'my reviewer\n', 'utf8');

  runInit(['--target', 'antigravity', '--force', '--root', root], deps);

  assert.equal(readFileSync(agentDest(root, 'swarm-reviewer'), 'utf8'), agentSource('swarm-reviewer'));
});

void test('runInit --target claude writes no Antigravity files', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();

  runInit(['--target', 'claude', '--root', root], deps);

  assert.equal(existsSync(path.join(root, '.agents')), false);
  assert.equal(existsSync(path.join(root, 'AGENTS.md')), false);
});

void test('runInit --target all installs the Claude and the Antigravity files', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();

  runInit(['--target', 'all', '--root', root], deps);

  assertAntigravityFiles(root);
  for (const skill of skillNames()) {
    assert.equal(existsSync(path.join(root, '.claude', 'skills', skill)), true, `${skill} should be in .claude/skills`);
  }
  assert.equal(existsSync(path.join(root, '.claude', 'agents', 'swarm-coder.md')), true);
});

void test('rerunning runInit --target antigravity keeps the edits of the user', (t) => {
  const root = makeTempDir(t);
  writeMcp(root);
  const { deps } = makeDeps();
  runInit(['--target', 'antigravity', '--root', root], deps);

  const rules = path.join(root, 'AGENTS.md');
  const skill = path.join(root, '.agents', 'skills', 'ticket-swarm', 'SKILL.md');
  writeFileSync(rules, 'my rules\n');
  writeFileSync(skill, 'my skill\n');
  const config = readMcpConfig(root);
  config.mcpServers.mine = { command: 'my-server' };
  writeFileSync(path.join(root, '.agents', 'mcp_config.json'), JSON.stringify(config));

  runInit(['--target', 'antigravity', '--root', root], deps);

  assert.equal(readFileSync(rules, 'utf8'), 'my rules\n');
  assert.equal(readFileSync(skill, 'utf8'), 'my skill\n');
  assert.deepEqual(readMcpConfig(root).mcpServers.mine, { command: 'my-server' });
  assert.deepEqual(readMcpConfig(root).mcpServers.widget, MCP_SERVERS.widget);
});

/** Run git in `root`, free of the variables a commit hook sets. */
function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', env });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

/** The paths `git status` shows; an edit of `.gitignore` is how files get ignored, so it does not count. */
const shown = (root) =>
  git(root, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3))
    .filter((name) => name !== '.gitignore');

for (const flags of [[], ['--link']]) {
  void test(`nothing generated for antigravity shows in git status ${flags.join(' ')}`, (t) => {
    const root = makeTempDir(t);
    git(root, 'init', '--quiet');
    writeMcp(root);
    git(root, 'add', '.mcp.json');
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--no-verify', '-m', 'base');
    const { deps } = makeDeps();

    runInit(['--target', 'antigravity', '--root', root, ...flags], deps);
    runInit(['--target', 'antigravity', '--root', root, ...flags], deps);

    assert.equal(existsSync(path.join(root, '.agents', 'mcp_config.json')), true);
    for (const name of SWARM_AGENTS) {
      assert.equal(existsSync(agentDest(root, name)), true, `${name} should be written`);
    }
    assert.deepEqual(shown(root), []);
  });
}

void test('runInit --target bogus throws an error naming the invalid target and valid options', (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps();

  assert.throws(
    () => runInit(['--target', 'bogus', '--root', root], deps),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /bogus/u);
      assert.match(err.message, /claude/iu);
      assert.match(err.message, /antigravity/iu);
      assert.match(err.message, /all/iu);
      return true;
    },
  );
});
