import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agyArgs, agyTranslator } from './pet-agy.mjs';
import { emptyThread, reduce } from './pet-thread.mjs';

const ROOT = 'C:\\repo';
const step = (rest) => ({ event: 'step_update', step_update: { conversation_id: 'c1', ...rest } });
const tool = (index, state, name, parameters, more = {}) =>
  step({ step_index: index, state, step_type: 'tool', tool_name: name, tool_info: { name, parameters, ...more } });

function play(raws, options = {}) {
  const translate = agyTranslator({ root: ROOT, model: 'gemini-4-hydrogen', shell: 'PowerShell', ...options });
  return raws.flatMap(translate).reduce((state, event) => reduce(state, event, { root: ROOT, now: 1 }), emptyThread());
}

describe('the Antigravity stream', () => {
  it('reads a turn as steps and an answer, like a Claude turn', () => {
    const file = { Path: 'C:\\repo\\hello.js' };
    const s = play([
      {
        event: 'init',
        conversation_id: 'c1',
        init: { model: 'gemini-4-hydrogen', tools: ['read_file', 'run_command'] },
      },
      step({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
      step({
        step_index: 1,
        state: 'DONE',
        step_type: 'agent_response',
        duration_seconds: 1.45,
        usage: { input_tokens: 9 },
      }),
      tool(2, 'ACTIVE', 'read_file', file),
      tool(2, 'DONE', 'read_file', file, { output: '1 lines, 45 bytes' }),
      tool(4, 'ACTIVE', 'run_command', { CommandLine: 'echo hi' }),
      tool(
        4,
        'DONE',
        'run_command',
        { CommandLine: 'echo hi' },
        { output: 'Command exited with code 0.\n\nCommand output:\nhi\r\n' },
      ),
      step({ step_index: 7, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'done' }),
      step({ step_index: 7, state: 'DONE', step_type: 'agent_response', text_delta: '\n' }),
      {
        event: 'result',
        result: { conversation_id: 'c1', status: 'SUCCESS', response: 'done\n', usage: { input_tokens: 100 } },
      },
    ]);
    assert.deepEqual(
      s.items.map((item) => item.kind),
      ['work', 'say'],
    );
    const [think, read, ran] = s.items[0].steps;
    assert.deepEqual([think.kind, think.ms], ['think', 1450]);
    assert.deepEqual([read.title, read.state], ['Read hello.js', 'ok']);
    assert.deepEqual(ran.cmd, { shell: 'ps', text: 'echo hi', bg: false });
    assert.deepEqual([ran.exit, ran.out.text, ran.state], [0, 'hi', 'ok']);
    assert.equal(s.items[1].text, 'done');
    assert.deepEqual([s.meta.session, s.meta.model, s.meta.busy, s.meta.tools], ['c1', 'gemini-4-hydrogen', false, 2]);
    assert.ok(s.meta.cost > 0);
  });

  it('shows what an edit changed from the file before and after it', () => {
    const texts = ['const a = 1;\nlog("hi");\n', 'const a = 1;\nlog("yo");\n'];
    const file = { Path: 'C:\\repo\\hello.js' };
    const s = play([tool(6, 'ACTIVE', 'edit_file', file), tool(6, 'DONE', 'edit_file', file)], {
      snapshot: () => texts.shift(),
    });
    const [edit] = s.items[0].steps;
    assert.equal(edit.file, 'hello.js');
    assert.deepEqual(edit.edit, {
      mode: 'edit',
      added: 1,
      removed: 1,
      hunks: [{ old: 1, new: 1, lines: [' const a = 1;', '-log("hi");', '+log("yo");'] }],
      cut: false,
    });
  });

  it('marks a new file as new, a failed command as failed, and a refused tool as an error', () => {
    const snaps = [null, 'x\n'];
    const made = play(
      [
        tool(1, 'ACTIVE', 'write_file', { Path: 'C:\\repo\\n.txt' }),
        tool(1, 'DONE', 'write_file', { Path: 'C:\\repo\\n.txt' }),
      ],
      { snapshot: () => snaps.shift() },
    );
    assert.deepEqual([made.items[0].steps[0].edit.mode, made.items[0].steps[0].edit.added], ['new', 1]);
    const failed = play([
      tool(
        1,
        'DONE',
        'run_command',
        { CommandLine: 'npm test' },
        { output: 'Command exited with code 2.\n\nCommand output:\nboom\n' },
      ),
      tool(2, 'ERROR', 'run_command', { CommandLine: 'git push' }, { error: { message: 'Permission denied.' } }),
      { event: 'result', result: { status: 'ERROR', error: 'quota' } },
    ]);
    const [ran, refused] = failed.items[0].steps;
    assert.deepEqual([ran.state, ran.exit, ran.out.text], ['fail', 2, 'boom']);
    assert.deepEqual([refused.state, refused.out.text], ['fail', 'Permission denied.']);
    assert.equal(failed.meta.busy, false);
  });

  it('reads only, unless it may act alone', () => {
    const plan = agyArgs({ settings: { model: 'gemini-4-carbon', effort: 'max', mode: 'plan' }, conversation: 'c9' });
    assert.equal(plan.includes('--dangerously-skip-permissions'), false);
    assert.equal(plan[plan.indexOf('--conversation') + 1], 'c9');
    assert.equal(plan[plan.indexOf('--effort') + 1], 'high');
    assert.deepEqual(JSON.parse(plan[plan.indexOf('--settings') + 1]).permissions.deny.slice(0, 2), [
      'write_file(*)',
      'command(*)',
    ]);
    const acts = agyArgs({
      settings: { model: 'gemini-4-neon', effort: 'low', mode: 'auto' },
      allow: ['Bash(npm test)'],
    });
    assert.equal(acts.includes('--dangerously-skip-permissions'), true);
    assert.deepEqual(JSON.parse(acts[acts.indexOf('--settings') + 1]).permissions.allow, ['command(npm test)']);
  });
});
