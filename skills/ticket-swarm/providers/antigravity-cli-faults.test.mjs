// What only a real `agy` shows (#97): the tools of a role file, and where `-p` goes on a command line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { antigravityProvider } from './antigravity.mjs';
import { orchArgv, resumeArgv } from '../webui/orchestrators/webui-orch.mjs';

const WRITING_ROLES = ['swarm-coder', 'swarm-tester', 'swarm-merger'];
const READ_ONLY_ROLES = ['swarm-reviewer', 'swarm-optimizer'];

const BEFORE_WRITE = ['view_file', 'list_dir', 'grep_search', 'find_by_name'];
const WRITE_TOOLS = ['write_to_file', 'replace_file_content', 'multi_replace_file_content'];
const AFTER_WRITE = ['run_command', 'command_status', 'send_command_input', 'finish'];

/** The role file `prepareRun` writes for `role`, in a throwaway repo and worktree. */
function roleFile(t, role) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-faults-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const root = path.join(dir, 'root');
  const cwd = path.join(dir, 'worktree');
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  mkdirSync(cwd, { recursive: true });
  writeFileSync(
    path.join(root, '.claude', 'agents', `${role}.md`),
    `---\nname: ${role}\ndescription: The ${role} agent\n---\nDo the work of ${role}.\n`,
  );
  antigravityProvider.prepareRun({ root, cwd, role, model: 'sonnet', prompt: 'go', cfg: {} });
  return readFileSync(path.join(cwd, '.agents', 'agents', `${role}.md`), 'utf8');
}

/** The frontmatter lines of a role file. */
function frontmatter(text) {
  const m = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n/u.exec(text);
  assert.ok(m, `no frontmatter: ${text}`);
  return m.groups.head.split(/\r?\n/u);
}

/** The items of the `tools:` block list. */
function toolsOf(text) {
  const lines = frontmatter(text);
  const start = lines.indexOf('tools:');
  assert.notEqual(start, -1, `no tools: block list in ${lines.join('\n')}`);
  const tools = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {2}- (?<tool>\S+)$/u.exec(line);
    if (!item) {
      break;
    }
    tools.push(item.groups.tool);
  }
  return tools;
}

for (const role of WRITING_ROLES) {
  void test(`the role file of ${role} lists the eleven tools in order`, (t) => {
    assert.deepEqual(toolsOf(roleFile(t, role)), [...BEFORE_WRITE, ...WRITE_TOOLS, ...AFTER_WRITE]);
  });
}

for (const role of READ_ONLY_ROLES) {
  void test(`the role file of ${role} lists no tool that writes a file`, (t) => {
    assert.deepEqual(toolsOf(roleFile(t, role)), [...BEFORE_WRITE, ...AFTER_WRITE]);
  });
}

void test('the role file keeps its name, description and prompt', (t) => {
  const text = roleFile(t, 'swarm-coder');
  const head = frontmatter(text);
  assert.ok(head.includes('name: swarm-coder'), head.join('\n'));
  assert.ok(head.includes('description: "The swarm-coder agent"'), head.join('\n'));
  assert.match(text, /Do the work of swarm-coder\./u);
});

const CFG = { swarm: { provider: 'antigravity' } };
const SESSION = 'c0ffee00-1111-4222-8333-444455556666';
const TEXT = 'go on; echo "$(whoami)"\nsecond line';
const PROMPT = '/orchestrate-parent 7 --provider antigravity';

/** Every `-p` is followed by its prompt, never by a flag. */
function checkPrompt(argv, prompt) {
  const at = argv.indexOf('-p');
  assert.notEqual(at, -1, `no -p in ${argv.join(' ')}`);
  assert.equal(argv.lastIndexOf('-p'), at, `-p twice in ${argv.join(' ')}`);
  assert.equal(argv[at + 1], prompt, argv.join(' '));
}

void test('resumeArgs is --resume <id>, -p <text>, then the flags of the start command', () => {
  const args = antigravityProvider.resumeArgs({ sessionId: SESSION, text: TEXT, cfg: CFG });
  const start = antigravityProvider.orchArgs({ prompt: PROMPT, model: 'opus', cfg: CFG });
  // The start command is `-p <prompt> --model <model>` and then the flags.
  assert.deepEqual(args, ['--resume', SESSION, '-p', TEXT, ...start.slice(4)]);
});

void test('the Orchestrator start command lines give -p its prompt', () => {
  checkPrompt(antigravityProvider.orchArgs({ prompt: PROMPT, model: 'opus', cfg: CFG }), PROMPT);
  checkPrompt(orchArgv(7, 'opus', CFG, 'antigravity'), PROMPT);
});

void test('the Orchestrator resume command lines put --resume first and give -p the text', () => {
  const direct = antigravityProvider.resumeArgs({ sessionId: SESSION, text: TEXT, cfg: CFG });
  for (const argv of [direct, resumeArgv(SESSION, TEXT, CFG, 'antigravity')]) {
    assert.deepEqual(argv.slice(0, 4), ['--resume', SESSION, '-p', TEXT]);
    checkPrompt(argv, TEXT);
  }
});

void test('no worker or plan command line has -p followed by a flag', () => {
  const lines = [
    antigravityProvider.workerArgs({ role: 'swarm-coder', model: 'sonnet', effort: 'high', schema: {}, cfg: CFG }),
    antigravityProvider.planArgs({ sessionId: SESSION, model: 'gemini-4-neon', server: 'plan', root: tmpdir() }),
  ];
  for (const argv of lines) {
    for (const [i, arg] of argv.entries()) {
      assert.ok(arg !== '-p' || !String(argv[i + 1] ?? '-').startsWith('-'), argv.join(' '));
    }
  }
});
