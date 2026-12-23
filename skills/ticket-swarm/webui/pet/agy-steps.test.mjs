import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { agySteps, homeTool, plainLinks, toolOf } from './agy-steps.mjs';
import { emptyThread, reduce } from './pet-thread.mjs';

const ROOT = path.resolve('/repo');
const at = (name) => path.join(ROOT, name);

function stage(options = {}) {
  const box = { state: reduce(emptyThread(), { type: 'pet/start' }), clock: 1000, unasked: [] };
  box.steps = agySteps({
    root: ROOT,
    shell: 'PowerShell',
    now: () => box.clock,
    snapshot: () => null,
    emit: (event) => {
      box.state = reduce(box.state, event, { root: ROOT, now: box.clock });
    },
    onUnasked: (entry) => box.unasked.push(entry.file || entry.input.command),
    ...options,
  });
  box.call = (toolCallId, status, name, args, more = {}) =>
    box.steps.update({ sessionUpdate: 'tool_call_update', toolCallId, status, name, args, ...more });
  box.say = (text, sessionUpdate = 'agent_message_chunk') =>
    box.steps.update({ sessionUpdate, content: { type: 'text', text } });
  box.work = () => box.state.items.filter((item) => item.kind === 'work').flatMap((item) => item.steps);
  box.said = () => box.state.items.filter((item) => item.kind === 'say').map((item) => item.text);
  return box;
}

const output = (text) => ({ content: [{ type: 'content', content: { type: 'text', text } }] });

describe('the steps of an Antigravity chat', () => {
  it('reads thinking, a file, a command and an answer like a turn of Claude', () => {
    const s = stage();
    s.say('Let me look.', 'agent_thought_chunk');
    s.clock = 3000;
    s.call('c1', 'in_progress', 'read_file', { AbsolutePath: at('hello.js') });
    s.call('c1', 'completed', 'read_file', { AbsolutePath: at('hello.js') }, output('1: hi'));
    const command = { CommandLine: 'npm test', toolSummary: 'Run the tests' };
    s.call('c2', 'in_progress', 'run_command', command);
    const text = 'Duration: 1s\nCommand exited with code 2.\n\nCommand output:\nboom\r\n';
    s.call('c2', 'completed', 'run_command', command, { ...output(text), rawOutput: { exit_code: 2 } });
    s.say('It ');
    s.say('failed.');
    s.steps.update({ sessionUpdate: 'usage_update', used: 1200, size: 1_048_576 });
    s.steps.end();
    const [think, read, ran] = s.work();
    assert.deepEqual([think.kind, think.ms, think.result], ['think', 2000, 'Let me look.']);
    assert.deepEqual([read.title, read.state], ['Read hello.js', 'ok']);
    assert.deepEqual([ran.title, ran.cmd.text, ran.state], ['Run the tests', 'npm test', 'fail']);
    assert.deepEqual([ran.exit, ran.out.text], [2, 'boom']);
    assert.deepEqual(s.said(), ['It failed.']);
    assert.deepEqual(s.state.meta.context, { used: 1200, window: 1_048_576 });
  });

  it('shows what an edit changed from the file before and after it, and the diff of the agent without them', () => {
    const texts = ['a\nold\n', 'a\nnew\n'];
    const s = stage({ snapshot: () => texts.shift(), mode: () => 'auto' });
    s.call('c1', 'in_progress', 'edit_file', { Path: at('hello.js') });
    s.call('c1', 'completed', 'edit_file', { Path: at('hello.js') });
    assert.deepEqual(s.work()[0].edit, {
      mode: 'edit',
      added: 1,
      removed: 1,
      hunks: [{ old: 1, new: 1, lines: [' a', '-old', '+new'] }],
      cut: false,
    });
    const t = stage({ mode: () => 'auto' });
    const content = [{ type: 'diff', path: at('n.txt'), oldText: '', newText: 'x\n' }];
    t.call('c1', 'completed', 'write_file', { TargetFile: at('n.txt') }, { content });
    assert.deepEqual([t.work()[0].edit.mode, t.work()[0].edit.added], ['new', 1]);
    assert.deepEqual([s.unasked, t.unasked], [[], []]);
  });

  it('tells when an edit or a command ran without the question it needs', () => {
    const s = stage();
    const file = { Path: at('hello.js') };
    s.steps.allow('c1');
    s.call('c1', 'completed', 'edit_file', file);
    s.call('c2', 'failed', 'edit_file', file, output('no'));
    assert.deepEqual(s.unasked, []);
    s.call('c4', 'completed', 'edit_file', file);
    s.call('c5', 'completed', 'run_command', { CommandLine: 'git status' });
    assert.deepEqual(s.unasked, [at('hello.js'), 'git status']);
    const free = stage({ mode: () => 'acceptEdits' });
    free.call('c1', 'completed', 'edit_file', file);
    free.call('c2', 'completed', 'edit_file', { Path: at('.git/config') });
    assert.deepEqual(free.unasked, [at('.git/config')]);
    const plan = stage({ mode: () => 'plan' });
    plan.call('c1', 'completed', 'run_command', { CommandLine: 'node x' });
    assert.deepEqual(plan.unasked, ['node x']);
  });

  it('gives the reason of a refused command without the words of the hook', () => {
    const s = stage();
    const why = output('tool call denied by pre-tool hook: The owner said so.');
    s.call('c1', 'failed', 'run_command', { CommandLine: 'git push' }, why);
    assert.deepEqual([s.work()[0].state, s.work()[0].out.text], ['fail', 'The owner said so.']);
  });

  it('turns a command that outlives its wait into a background task, with its output and its end', () => {
    const s = stage({ outputOf: (task) => `/logs/${task}.log` });
    const args = { CommandLine: 'npm start', WaitMsBeforeAsync: 500 };
    s.steps.guard({ event: 'PreToolUse', chat: 'r', root: 'r', id: 'c1', step: 6 });
    s.call('c1', 'in_progress', 'run_command', args);
    s.clock = 2500;
    s.say('It runs.');
    const [task] = s.state.meta.tasks;
    assert.deepEqual([task.id, task.state, task.out], ['task-6', 'run', '/logs/task-6.log']);
    assert.equal(s.steps.working(), true);
    s.clock = 9000;
    s.call('c1', 'failed', 'run_command', args, output('terminated by signal or canceled'));
    assert.equal(s.state.meta.tasks[0].state, 'stopped');
    assert.equal(s.steps.working(), false);
  });

  it('shows a helper with its steps and its report', () => {
    const s = stage();
    s.call('c1', 'in_progress', 'invoke_subagent', { Role: 'Reader', Prompt: 'Read a.txt', TypeName: 'self' });
    s.call('c1', 'completed', 'invoke_subagent', { Role: 'Reader', Prompt: 'Read a.txt', TypeName: 'self' });
    assert.equal(s.steps.working(), true);
    const line = (event, more = {}) => s.steps.guard({ event, chat: 'h', root: 'r', ...more });
    line('PreToolUse', { id: 'x1', tool: 'read_file', args: { Path: at('a.txt') } });
    line('PostToolUse', { id: 'x1', tool: 'read_file' });
    line('PreToolUse', { id: 'x2', tool: 'send_message', args: { Message: 'It says one.' } });
    line('Stop');
    const [{ helper }] = s.work();
    assert.deepEqual(
      helper.steps.map((step) => [step.title, step.state]),
      [['Read a.txt', 'ok']],
    );
    assert.deepEqual([helper.report, helper.state, helper.tools], ['It says one.', 'ok', 1]);
    assert.equal(s.steps.chatOf('c1'), 'h');
    assert.equal(s.steps.working(), false);
  });

  it('shows a helper the owner stopped as stopped, unless it reported first', () => {
    const s = stage();
    for (const id of ['c1', 'c2']) {
      s.call(id, 'completed', 'invoke_subagent', { Role: id, Prompt: 'Wait', TypeName: 'self' });
      s.steps.stopping(id);
    }
    const line = (chat, event, more = {}) => s.steps.guard({ event, chat, root: 'r', ...more });
    line('h1', 'Stop');
    line('h2', 'PreToolUse', { id: 'x', tool: 'send_message', args: { Message: 'Done first.' } });
    line('h2', 'Stop');
    assert.deepEqual(
      s.state.meta.tasks.map((task) => task.state),
      ['stopped', 'ok'],
    );
  });

  it('shows the to-do list, and hides the tools the agent needs for itself', () => {
    const s = stage();
    const steps = [
      { title: 'One', status: 'done' },
      { title: 'Two', status: 'in_progress' },
      { title: 'Three', status: 'pending' },
    ];
    s.call('c1', 'completed', 'update_steps', { steps });
    s.call('c2', 'completed', 'manage_task', { Action: 'list' });
    assert.equal(s.work().length, 1);
    assert.deepEqual(
      s.work()[0].todos.map((todo) => todo.state),
      ['ok', 'run', 'todo'],
    );
  });
});

describe('the tools and the words of Antigravity', () => {
  it('knows the tools of Delamain by both ways to call them', () => {
    const direct = { name: `mcp_${SERVER}_show`, args: { view: 'plan' } };
    const wrapped = {
      name: 'call_mcp_tool',
      args: { ServerName: SERVER, ToolName: 'show', Arguments: '{"view":"plan"}' },
    };
    assert.deepEqual([homeTool(direct), homeTool(wrapped)], ['show', 'show']);
    assert.deepEqual(toolOf(direct, 'Bash'), toolOf(wrapped, 'Bash'));
    assert.equal(homeTool({ name: 'mcp_other_show' }), null);
    assert.deepEqual(toolOf({ name: 'new_tool', args: { a: 1 } }, 'Bash'), ['new_tool', { a: 1 }]);
  });

  it('names a skill when the agent reads the file of one', () => {
    const file = at('.claude/skills/tdd/SKILL.md');
    assert.deepEqual(toolOf({ name: 'read_file', args: { Path: file } }, 'Bash'), ['Skill', { skill: 'tdd' }]);
  });

  it('writes a link to a file of this computer as a name the chat can open', () => {
    const url = pathToFileURL(at('src/a.mjs')).href;
    assert.equal(plainLinks(`See [a](${url}#L4-L9) and [b](${url}).`, ROOT), 'See `src/a.mjs:4` and `src/a.mjs`.');
    assert.equal(plainLinks('[x](https://x.dev)', ROOT), '[x](https://x.dev)');
  });
});
