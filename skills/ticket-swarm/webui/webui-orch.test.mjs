// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerStandInProvider } from '../fixtures/stand-in-provider.mjs';
import { orchArgv, orchestrators, projectDir, resumeArgv } from './webui-orch.mjs';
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

void test('orchArgv builds Gemini CLI arguments without Claude permission flags', () => {
  const argv = orchArgv(42, 'sonnet', { swarm: { provider: 'gemini' } });
  assert.ok(argv.every((a) => typeof a === 'string'));
  assert.ok(argv.includes('-p'), 'no -p');
  assert.ok(argv.includes('/orchestrate-parent 42 --provider gemini'), argv.join(' '));
  assert.equal(after(argv, '--output-format'), 'stream-json');
  assert.equal(after(argv, '--model'), 'gemini-2.5-flash');
  assert.ok(!argv.includes('--permission-prompt-tool'), 'must not include Claude permission-prompt-tool');
  assert.ok(!argv.includes('--resume'), 'start must not include --resume');
});

void test('resumeArgv builds Gemini CLI resume arguments with stream-json and text', () => {
  const argv = resumeArgv('gem-sess-1', 'continue', { swarm: { provider: 'gemini' } });
  assert.ok(argv.every((a) => typeof a === 'string'));
  assert.equal(after(argv, '--resume'), 'gem-sess-1');
  assert.equal(after(argv, '--output-format'), 'stream-json');
  assert.equal(argv.filter((a) => a === 'continue').length, 1);
  assert.ok(!argv.includes('--permission-prompt-tool'), 'must not include Claude permission-prompt-tool');
});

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

void test('orchestrators on a Gemini repo launches gemini, captures init sessionId, and resumes follow-up send', (t) => {
  clearEnv(t, ['GEMINI_BIN']);
  const root = tempDir(t, 'webui-gem-orch-');
  const home = tempDir(t, 'webui-gem-home-');
  const binDir = tempDir(t, 'webui-gem-bin-');
  const fakeGemini = path.join(binDir, 'gemini');
  writeFileSync(fakeGemini, '');
  writeBoard(root, { provider: 'gemini', geminiBin: fakeGemini });

  const sessionId = 'gem-sess-42';
  const turns = [];
  const spawn = (command, argv, options) => {
    const exits = [];
    const child = { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
    const [, out] = options.stdio;
    const now = new Date().toISOString();
    writeSync(
      out,
      `${JSON.stringify({ type: 'init', timestamp: now, session_id: sessionId, model: 'gemini-2.5-flash' })}\n`,
    );
    writeSync(
      out,
      `${JSON.stringify({ type: 'message', timestamp: now, role: 'assistant', content: `turn ${turns.length + 1}` })}\n`,
    );
    writeSync(out, `${JSON.stringify({ type: 'result', timestamp: now, status: 'success' })}\n`);
    turns.push({ command, argv, options, end: () => exits.map((run) => run(0)) });
    return child;
  };

  const orch = orchestrators({
    root,
    home,
    spawn,
    kill: () => {},
    changed: () => {},
  });

  orch.act({ action: 'start', parent: 42, model: 'sonnet' });
  assert.equal(turns.length, 1);
  assert.equal(turns[0].command, fakeGemini);
  assert.ok(turns[0].argv.includes('-p'));
  assert.ok(turns[0].argv.includes('/orchestrate-parent 42 --provider gemini'));
  assert.equal(after(turns[0].argv, '--output-format'), 'stream-json');
  assert.equal(after(turns[0].argv, '--model'), 'gemini-2.5-flash');
  assert.ok(!turns[0].argv.includes('--permission-prompt-tool'));

  turns[0].end();

  const sent = orch.act({ action: 'send', parent: 42, text: 'keep going' });
  assert.equal(sent.queued, false);
  assert.equal(turns.length, 2);
  assert.equal(turns[1].command, fakeGemini);
  assert.equal(after(turns[1].argv, '--resume'), sessionId);
  assert.equal(after(turns[1].argv, '--output-format'), 'stream-json');
  assert.ok(turns[1].argv.includes('keep going'));

  const record = JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'orch', 'p42.json'), 'utf8'));
  assert.equal(record.sessionId, sessionId);
});
