import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedFiles, finishStep, outputOf, stepOf, thinkStep, workSummary } from './pet-steps.mjs';

const ROOT = 'C:\\repo';
const use = (name, input, id = 't1') => stepOf({ id, name, input }, { root: ROOT, now: 1000 });
const done = (step, content, extra = null, isError = false) =>
  finishStep(step, { content, is_error: isError }, { extra, now: 1500 });

describe('a step', () => {
  it('keeps the whole command, its shell and its output', () => {
    const step = use('Bash', { command: 'npm test\n  --silent', description: 'Run the tests' });
    assert.equal(step.kind, 'run');
    assert.deepEqual(step.cmd, { shell: 'sh', text: 'npm test\n  --silent', bg: false });
    done(step, 'ok 12', { stdout: 'ok 12\r\n', stderr: '' });
    assert.equal(step.state, 'ok');
    assert.equal(step.exit, 0);
    assert.equal(step.ms, 500);
    assert.deepEqual(step.out, { text: 'ok 12', lines: 1, cut: false });
    assert.equal(use('PowerShell', { command: 'Get-ChildItem' }).cmd.shell, 'ps');
  });

  it('reads the exit code of a failed command', () => {
    const step = done(use('Bash', { command: 'false' }), 'Exit code 2\nboom', null, true);
    assert.equal(step.state, 'fail');
    assert.equal(step.exit, 2);
    assert.equal(step.out.text, 'boom');
  });

  it('marks a command that went to the background, with its task', () => {
    const step = done(use('Bash', { command: 'npm run dev' }), 'Command running in background with ID: b1', {
      stdout: '',
      stderr: '',
      backgroundTaskId: 'b1',
    });
    assert.equal(step.cmd.bg, true);
    assert.equal(step.task, 'b1');
    assert.equal(step.exit, null);
  });

  it('keeps where a background command writes its output, and only the file of that task', () => {
    const extra = { stdout: '', stderr: '', backgroundTaskId: 'b7' };
    const told =
      'Command running in background with ID: b7. Output is being written to: C:\\tmp\\tasks\\b7.output. Wait.';
    assert.equal(done(use('Bash', { command: 'npm run dev' }), told, extra).outFile, 'C:\\tmp\\tasks\\b7.output');
    const other = 'Output is being written to: /etc/passwd.output';
    assert.equal(done(use('Bash', { command: 'npm run dev' }), other, extra).outFile, null);
    assert.equal(done(use('Bash', { command: 'echo' }), told, { stdout: told, stderr: '' }).outFile, undefined);
  });

  it('cuts a long output in the middle and says how much', () => {
    const text = Array.from({ length: 4000 }, (_, i) => `line ${i}`).join('\n');
    const out = outputOf(text);
    assert.equal(out.cut, true);
    assert.equal(out.lines, 4000);
    assert.match(out.text, /^line 0\n/u);
    assert.match(out.text, /… \d+ lines not shown …/u);
    assert.match(out.text, /line 3999$/u);
  });

  it('knows the file and the size of a read', () => {
    const step = done(use('Read', { file_path: 'C:\\repo\\docs\\SPEC.md' }), 'text', { file: { numLines: 42 } });
    assert.equal(step.file, 'docs/SPEC.md');
    assert.equal(step.lines, 42);
    assert.equal(step.result, '');
  });

  it('shows a new file as added lines', () => {
    const step = use('Write', { file_path: 'C:/repo/a.py', content: 'import os\nprint(1)\n' });
    assert.equal(step.file, 'a.py');
    assert.deepEqual(step.edit, {
      mode: 'new',
      added: 2,
      removed: 0,
      hunks: [{ old: null, new: 1, lines: ['+import os', '+print(1)'] }],
      cut: false,
    });
  });

  it('shows an edit first from its strings, then from the real patch with line numbers', () => {
    const step = use('Edit', { file_path: 'C:/repo/a.mjs', old_string: 'a\nb', new_string: 'a\nc' });
    assert.deepEqual(step.edit.hunks, [{ old: null, new: null, lines: [' a', '-b', '+c'] }]);
    done(step, 'The file has been updated.', {
      structuredPatch: [{ oldStart: 10, oldLines: 2, newStart: 10, newLines: 2, lines: [' a', '-b', '+c'] }],
    });
    assert.deepEqual(step.edit, {
      mode: 'edit',
      added: 1,
      removed: 1,
      hunks: [{ old: 10, new: 10, lines: [' a', '-b', '+c'] }],
      cut: false,
    });
  });

  it('adds up the edits of a multi edit', () => {
    const step = use('MultiEdit', {
      file_path: 'C:/repo/a.mjs',
      edits: [
        { old_string: 'x', new_string: 'y' },
        { old_string: 'p', new_string: 'p\nq' },
      ],
    });
    assert.equal(step.edit.added, 2);
    assert.equal(step.edit.removed, 1);
    assert.equal(step.edit.hunks.length, 2);
  });

  it('keeps a helper running when it was launched in the background', () => {
    const step = use('Agent', { description: 'Count files', prompt: 'Count the files.', subagent_type: 'Explore' });
    assert.equal(step.helper.type, 'Explore');
    assert.equal(step.helper.task, 'Count the files.');
    done(step, 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'a9' });
    assert.equal(step.state, 'run');
    assert.equal(step.helper.bg, true);
    assert.equal(step.helper.id, 'a9');
  });

  it('keeps the report of a helper that answered at once', () => {
    const step = use('Task', { description: 'Count files', prompt: 'Count.' });
    done(step, [{ type: 'text', text: 'There are 3.' }], {
      totalToolUseCount: 4,
      totalTokens: 1200,
      totalDurationMs: 900,
    });
    assert.equal(step.state, 'ok');
    assert.deepEqual(
      [step.helper.state, step.helper.report, step.helper.tools, step.helper.tokens, step.helper.ms],
      ['ok', 'There are 3.', 4, 1200, 900],
    );
  });

  it('says which server a connector tool came from, and what a skill or a search was', () => {
    assert.equal(use('mcp__github__list_issues', {}).via, 'github');
    assert.equal(use('Skill', { skill: 'tdd' }).skill, 'tdd');
    assert.equal(use('Grep', { pattern: 'foo' }).query, 'foo');
    assert.equal(use('WebFetch', { url: 'https://example.com/a' }).query, 'https://example.com/a');
  });

  it('keeps a thought, with its time', () => {
    const step = thinkStep({ id: 'k1', text: ' Hmm. ', ms: 2400, now: 5 });
    assert.deepEqual([step.kind, step.state, step.result, step.ms, step.at], ['think', 'ok', 'Hmm.', 2400, 5]);
    assert.equal(workSummary([step, use('Read', { file_path: 'a' })]), 'Thought, read 1 file');
  });
});

describe('the files a chat changed', () => {
  it('adds up the edits per file, those of helpers too, and leaves failed ones out', () => {
    const first = use('Write', { file_path: 'C:/repo/a.py', content: 'x\ny' }, 'w1');
    const second = use('Edit', { file_path: 'C:/repo/a.py', old_string: 'x', new_string: 'z' }, 'e1');
    const failed = done(
      use('Edit', { file_path: 'C:/repo/b.py', old_string: 'x', new_string: 'z' }, 'e2'),
      'no',
      null,
      true,
    );
    const helper = use('Agent', { description: 'Fix', prompt: 'Fix.' }, 'h1');
    helper.helper.steps = [use('Write', { file_path: 'C:/repo/c.py', content: 'q' }, 'w2')];
    const files = changedFiles([
      { kind: 'you', text: 'go' },
      { kind: 'work', steps: [first, second, failed, helper] },
    ]);
    assert.deepEqual(files, [
      { file: 'a.py', added: 3, removed: 1, made: true },
      { file: 'c.py', added: 1, removed: 0, made: true },
    ]);
  });
});
