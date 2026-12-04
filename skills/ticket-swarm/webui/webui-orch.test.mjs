// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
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
