import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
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
    findGemini: () => '/fake/bin/gemini',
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

void test('runInit --target gemini installs bundled skills into .gemini/skills/, does not create .claude/, and reports gemini: ok', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    findGemini: () => '/fake/bin/gemini',
  });

  runInit(['--target', 'gemini', '--root', root], deps);

  const expectedSkills = readdirSync(path.join(PKG_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(expectedSkills.length > 0, 'package should contain skill directories');

  for (const skill of expectedSkills) {
    const dest = path.join(root, '.gemini', 'skills', skill);
    assert.equal(existsSync(dest), true, `skill ${skill} should exist in .gemini/skills`);
    assert.equal(existsSync(path.join(dest, 'SKILL.md')), true, `skill ${skill} should contain SKILL.md`);
  }

  assert.equal(existsSync(path.join(root, '.claude')), false, '.claude/ must not be created for --target gemini');

  const output = lines.join('\n');
  assert.match(output, /gemini:\s+ok\b/u);
  assert.doesNotMatch(output, /gemini:\s+missing\b/u);
});

void test('runInit --target gemini --link adds .gemini/skills/ to .gitignore and does not create .claude/', (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps({
    findGemini: () => '/fake/bin/gemini',
  });

  runInit(['--target', 'gemini', '--link', '--root', root], deps);

  const expectedSkills = readdirSync(path.join(PKG_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const skill of expectedSkills) {
    const dest = path.join(root, '.gemini', 'skills', skill);
    assert.equal(existsSync(dest), true, `skill ${skill} should exist in .gemini/skills`);
    assert.equal(existsSync(path.join(dest, 'SKILL.md')), true, `skill ${skill} should contain SKILL.md`);
  }

  assert.equal(existsSync(path.join(root, '.claude')), false, '.claude/ must not be created for --target gemini');

  const gitignorePath = path.join(root, '.gitignore');
  assert.equal(existsSync(gitignorePath), true, '.gitignore should be created');
  const gitignoreLines = new Set(
    readFileSync(gitignorePath, 'utf8')
      .split(/\r?\n/u)
      .map((line) => line.trim()),
  );
  assert.equal(gitignoreLines.has('.gemini/skills/'), true, '.gitignore should include .gemini/skills/');
  assert.equal(gitignoreLines.has('.claude/skills/'), false, '.gitignore should not include .claude/skills/');
});

void test('runInit --target gemini reports gemini: missing when findGemini throws', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    findGemini: () => {
      throw new Error('gemini CLI not found');
    },
  });

  runInit(['--target', 'gemini', '--root', root], deps);

  const output = lines.join('\n');
  assert.match(output, /gemini:\s+missing\b/u);
  assert.doesNotMatch(output, /gemini:\s+ok\b/u);
});

void test('runInit --target all installs into both .claude/ and .gemini/skills/ and reports both statuses', (t) => {
  const root = makeTempDir(t);
  const { deps, lines } = makeDeps({
    findClaude: () => '/fake/bin/claude',
    findGemini: () => '/fake/bin/gemini',
  });

  runInit(['--target', 'all', '--root', root], deps);

  const expectedSkills = readdirSync(path.join(PKG_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const skill of expectedSkills) {
    assert.equal(existsSync(path.join(root, '.claude', 'skills', skill)), true, `${skill} should be in .claude/skills`);
    assert.equal(existsSync(path.join(root, '.gemini', 'skills', skill)), true, `${skill} should be in .gemini/skills`);
  }

  const expectedAgents = readdirSync(path.join(PKG_ROOT, 'agents')).filter(
    (name) => name.startsWith('swarm-') && name.endsWith('.md'),
  );
  assert.ok(expectedAgents.length > 0, 'package should contain swarm-*.md agent files');
  for (const agent of expectedAgents) {
    assert.equal(existsSync(path.join(root, '.claude', 'agents', agent)), true, `${agent} should be in .claude/agents`);
  }

  const output = lines.join('\n');
  assert.match(output, /claude:\s+ok\b/u);
  assert.match(output, /gemini:\s+ok\b/u);

  const mixedRoot = makeTempDir(t);
  const mixed = makeDeps({
    findClaude: () => '/fake/bin/claude',
    findGemini: () => {
      throw new Error('gemini CLI not found');
    },
  });
  runInit(['--target', 'all', '--root', mixedRoot], mixed.deps);

  const mixedOutput = mixed.lines.join('\n');
  assert.match(mixedOutput, /claude:\s+ok\b/u);
  assert.match(mixedOutput, /gemini:\s+missing\b/u);
});

void test('runInit --target bogus throws an error naming the invalid target and valid options', (t) => {
  const root = makeTempDir(t);
  const { deps } = makeDeps();

  assert.throws(
    () => runInit(['--target', 'bogus', '--root', root], deps),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /bogus/u);
      assert.match(err.message, /claude/iu);
      assert.match(err.message, /gemini/iu);
      assert.match(err.message, /all/iu);
      return true;
    },
  );
});
