// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
import { PROMPT_TOOL, SERVER } from '../mcp/ask-mcp.mjs';
import { antigravityProvider } from '../providers/antigravity.mjs';
import { claudeProvider } from '../providers/claude.mjs';
import { orchArgv, projectDir, resumeArgv } from './webui-orch.mjs';
import { agentBin } from './webui-procs.mjs';

registerStandInProvider();

const slashes = (file) => file.replaceAll('\\', '/').replace(/\/$/u, '');

void test('projectDir encodes a Windows repo path', () => {
  const dir = projectDir(String.raw`C:\Users\Ann`, String.raw`C:\Users\Ann\Documents\repos\pipeline-city`);
  assert.equal(slashes(dir), 'C:/Users/Ann/.claude/projects/C--Users-Ann-Documents-repos-pipeline-city');
});

void test('projectDir encodes a POSIX repo path', () => {
  const dir = projectDir('/home/ann', '/home/ann/repos/pipeline-city');
  assert.equal(slashes(dir), '/home/ann/.claude/projects/-home-ann-repos-pipeline-city');
});

void test('projectDir turns a dot of the path into a dash, as Claude Code does', () => {
  const dir = projectDir('/home/ann', '/home/ann/my.repo/.claude');
  assert.equal(slashes(dir), '/home/ann/.claude/projects/-home-ann-my-repo--claude');
});

/** The argument that follows `flag`. */
const after = (argv, flag) => {
  assert.ok(argv.includes(flag), `no ${flag} in ${argv.join(' ')}`);
  return argv[argv.indexOf(flag) + 1];
};

/** What every orchestrator command has: print mode, a readable stream, and the permission settings of the repo. */
function checkStreaming(argv) {
  assert.ok(argv.every((a) => typeof a === 'string'));
  assert.ok(argv.includes('-p'), 'no -p');
  assert.equal(after(argv, '--output-format'), 'stream-json');
  assert.ok(argv.includes('--verbose'), 'no --verbose');
  const loose = argv.filter((a) => /dangerously|bypassPermissions/u.test(a));
  assert.deepEqual(loose, [], 'the permission settings of the repo apply');
}

void test('orchArgv runs /orchestrate-parent with the model', () => {
  const argv = orchArgv(293, 'opus');
  checkStreaming(argv);
  assert.ok(argv.includes('/orchestrate-parent 293 --provider claude'), argv.join(' '));
  assert.equal(after(argv, '--model'), 'opus');
  assert.ok(!argv.includes('--resume'));
});

void test('resumeArgv resumes the session with the text as one argument', () => {
  const text = 'stop; rm -rf . && echo "$(whoami)"\nsecond line';
  const argv = resumeArgv('0a1b2c3d-1111-4222-8333-444455556666', text);
  checkStreaming(argv);
  assert.equal(after(argv, '--resume'), '0a1b2c3d-1111-4222-8333-444455556666');
  assert.equal(argv.filter((a) => a === text).length, 1);
});

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

function clearEnv(t, keys) {
  const saved = keys.map((key) => [key, process.env[key]]);
  for (const key of keys) {
    delete process.env[key];
  }
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });
}

function writeBoard(root, swarm) {
  const dir = path.join(root, 'docs', 'agents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ repo: 'acme/demo', swarm }, null, 2));
}

void test('agentBin resolves configured stand-in binary on a stand-in repo and Claude binary on Claude repo', (t) => {
  clearEnv(t, ['CLAUDE_BIN']);
  const bins = tempDir(t, 'webui-bins-');
  const fakeStandIn = path.join(bins, 'standin');
  const fakeClaude = path.join(bins, 'claude');
  writeFileSync(fakeStandIn, '');
  writeFileSync(fakeClaude, '');

  const standInRoot = tempDir(t, 'webui-standin-repo-');
  writeBoard(standInRoot, { provider: 'standin', standinBin: fakeStandIn });
  assert.equal(agentBin(standInRoot), fakeStandIn);

  const claudeRoot = tempDir(t, 'webui-claude-repo-');
  writeBoard(claudeRoot, { provider: 'claude', claudeBin: fakeClaude });
  assert.equal(agentBin(claudeRoot), fakeClaude);
});

// --- #79: the Orchestrator command line lives in the Provider adapter ---

const ORCH_PROMPT = (parent, provider) => `/orchestrate-parent ${parent} --provider ${provider}`;
const ASK_MCP = path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs');

/** The Claude Code orchestrator command as it was before the adapter took it over. */
function claudeOrchExpected({ head, model, cfg }) {
  const allow = cfg?.swarm?.allow ?? [];
  const settings = allow.length > 0 ? ['--settings', JSON.stringify({ permissions: { allow } })] : [];
  const mode = cfg?.swarm?.permissionMode ?? 'auto';
  const mcp = JSON.stringify({ mcpServers: { [SERVER]: { command: process.execPath, args: [ASK_MCP] } } });
  return [
    ...head,
    '--output-format',
    'stream-json',
    '--verbose',
    ...(model ? ['--model', model] : []),
    '--permission-mode',
    mode,
    ...settings,
    '--permission-prompt-tool',
    PROMPT_TOOL,
    '--mcp-config',
    mcp,
  ];
}

const CLAUDE_CFGS = [
  { swarm: { provider: 'claude' } },
  { swarm: { provider: 'claude', permissionMode: 'acceptEdits', allow: ['Bash(npm test:*)'] } },
];

for (const [i, cfg] of CLAUDE_CFGS.entries()) {
  void test(`claude orchestrator start command is unchanged (cfg ${i})`, () => {
    const prompt = ORCH_PROMPT(7, 'claude');
    const expected = claudeOrchExpected({ head: ['-p', prompt], model: 'opus', cfg });
    assert.deepEqual(claudeProvider.orchArgs({ prompt, model: 'opus', cfg }), expected);
    assert.deepEqual(orchArgv(7, 'opus', cfg, 'claude'), expected);
  });

  void test(`claude orchestrator resume command is unchanged (cfg ${i})`, () => {
    const sessionId = '0a1b2c3d-1111-4222-8333-444455556666';
    const expected = claudeOrchExpected({ head: ['-p', '--resume', sessionId, 'go on'], cfg });
    assert.deepEqual(claudeProvider.resumeArgs({ sessionId, text: 'go on', model: 'opus', cfg }), expected);
    assert.deepEqual(resumeArgv(sessionId, 'go on', cfg, 'claude'), expected);
  });
}

const AGY_CFG = { swarm: { provider: 'antigravity' } };
const AGY_SESSION = 'c0ffee00-1111-4222-8333-444455556666';

/** The `agy` start and resume commands of an orchestrator, from the adapter and from the Web UI helpers. */
function agyCommands() {
  const prompt = ORCH_PROMPT(7, 'antigravity');
  return {
    orchArgs: antigravityProvider.orchArgs({ prompt, model: 'opus', cfg: AGY_CFG }),
    resumeArgs: antigravityProvider.resumeArgs({
      sessionId: AGY_SESSION,
      text: 'go on',
      model: undefined,
      cfg: AGY_CFG,
    }),
    orchArgv: orchArgv(7, 'opus', AGY_CFG, 'antigravity'),
    resumeArgv: resumeArgv(AGY_SESSION, 'go on', AGY_CFG, 'antigravity'),
  };
}

/** The `--settings` JSON of an `agy` command. */
function agySettings(argv) {
  return JSON.parse(after(argv, '--settings'));
}

void test('antigravity orchestrator starts with the prompt and the Gemini model', () => {
  const { orchArgs, orchArgv: viaWebui } = agyCommands();
  for (const argv of [orchArgs, viaWebui]) {
    assert.ok(argv.every((a) => typeof a === 'string'));
    assert.ok(argv.includes(ORCH_PROMPT(7, 'antigravity')), argv.join(' '));
    assert.equal(after(argv, '--model'), 'gemini-4-carbon');
    assert.ok(!argv.includes(AGY_SESSION));
    assert.ok(!argv.includes('--permission-prompt-tool'), 'agy has no permission prompt tool');
    assert.ok(!argv.includes('--permission-mode'), 'agy has no Claude permission mode');
  }
  assert.deepEqual(viaWebui, orchArgs);
});

void test('antigravity orchestrator resumes the session with the text as one argument', () => {
  const { resumeArgs, resumeArgv: viaWebui } = agyCommands();
  for (const argv of [resumeArgs, viaWebui]) {
    assert.ok(argv.every((a) => typeof a === 'string'));
    assert.ok(argv.includes(AGY_SESSION), argv.join(' '));
    assert.equal(argv.filter((a) => a === 'go on').length, 1, argv.join(' '));
    assert.ok(!argv.includes(ORCH_PROMPT(7, 'antigravity')));
  }
  assert.deepEqual(viaWebui, resumeArgs);
});

void test('antigravity orchestrator runs in turbo on both turns', () => {
  for (const [name, argv] of Object.entries(agyCommands())) {
    assert.equal(agySettings(argv).toolPermission, 'always-proceed', name);
  }
});

/** True when an `agy` permission rule refuses the shell command `line`. */
function refuses(rule, line) {
  const regex = /^command\(regex:(?<re>.*)\)$/su.exec(rule)?.groups.re;
  if (regex !== undefined) {
    return new RegExp(`^(?:${regex})$`, 'su').test(line);
  }
  const plain = /^command\((?<cmd>.*)\)$/su.exec(rule)?.groups.cmd;
  if (plain === undefined) {
    return false;
  }
  const re = plain
    .split('*')
    .map((x) => x.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.*');
  return new RegExp(`^${re}(?:\\s.*)?$`, 'su').test(line);
}

/** One command of each `ORCH_DENY` entry of `042bafc`. */
const DENIED = [
  ['Bash(git push:*)', 'git push origin main'],
  ['Bash(git rebase:*)', 'git rebase parent/63'],
  ['Bash(git branch -D:*)', 'git branch -D ticket/79'],
  ['Bash(git worktree:*)', 'git worktree add ../x'],
  ['Bash(gh issue close:*)', 'gh issue close 79'],
  ['Bash(gh issue edit:*)', 'gh issue edit 79 --add-label x'],
  ['Bash(gh issue comment:*)', 'gh issue comment 79 --body hi'],
  ['Bash(gh project:*)', 'gh project item-list 5'],
  ['Bash(gh pr:*)', 'gh pr merge 12'],
  ['Bash(git reset --hard:*)', 'git reset --hard HEAD~1'],
  ['Bash(git clean:*)', 'git clean -fdx'],
  ['Bash(gh issue delete:*)', 'gh issue delete 79 --yes'],
  ['Bash(gh repo delete:*)', 'gh repo delete acme/demo --yes'],
];

for (const [entry, line] of DENIED) {
  void test(`antigravity orchestrator refuses ${entry}`, () => {
    for (const [name, argv] of Object.entries(agyCommands())) {
      const { deny = [] } = agySettings(argv).permissions ?? {};
      assert.ok(
        deny.some((rule) => refuses(rule, line)),
        `${name}: no deny rule refuses ${line}: ${deny.join(' | ')}`,
      );
    }
  });
}

void test('antigravity orchestrator deny list leaves plain git and gh reads alone', () => {
  for (const [name, argv] of Object.entries(agyCommands())) {
    const { deny = [] } = agySettings(argv).permissions ?? {};
    for (const line of [
      'git status',
      'git log --oneline -5',
      'gh issue view 79',
      'node .claude/skills/ticket-swarm/swarm.mjs automerge 63',
    ]) {
      assert.ok(!deny.some((rule) => refuses(rule, line)), `${name} refuses ${line}`);
    }
  }
});
