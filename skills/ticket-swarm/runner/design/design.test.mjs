import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gcDemos } from '../demo/demo.mjs';
import { DESIGN_ROLE, codeRows, designOn, judged, notesFile, runDesign } from './design.mjs';

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', cwd, ...args], { encoding: 'utf8' });

function repoOf(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-design-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(root, 'a.py'), 'x = 1\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  git(root, 'checkout', '-q', '-b', 'parent/7');
  mkdirSync(path.join(root, 'tests'));
  writeFileSync(path.join(root, 'b.py'), 'y = 1\n');
  writeFileSync(path.join(root, 'README.md'), 'words\n');
  writeFileSync(path.join(root, 'tests', 'test_b.py'), 'assert True\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'feature');
  git(root, 'checkout', '-q', 'main');
  return root;
}

const NOTES = ['One', 'Two', 'Three'].map((title) => ({ title, cost: `${title} costs.`, fix: 'Mend it.', places: [] }));
const VERDICTS = [
  { n: 1, verdict: 'true', title: '', cost: '' },
  { n: 2, verdict: 'false', title: '', cost: '' },
  { n: 3, verdict: 'partly', title: 'Three, in two files', cost: '' },
];

function depsOf(answer) {
  const calls = [];
  const lines = [];
  return {
    calls,
    lines,
    git,
    now: () => new Date('2026-01-01T00:00:00Z'),
    log: (line) => lines.push(line),
    clone: (root, into, ref) => {
      execFileSync('git', ['clone', '-q', '--no-checkout', root, into]);
      git(into, 'checkout', '-q', '--detach', ref);
    },
    runAgent: async (call) => {
      calls.push({ ...call, hasCode: existsSync(path.join(call.cwd, 'b.py')) });
      return answer(call);
    },
  };
}

const answers = ({ milestone }) => (milestone.startsWith('write') ? { notes: NOTES } : { verdicts: VERDICTS });

test('a finished feature gets its notes, each checked by a second reviewer, and its copy goes away', async (t) => {
  const root = repoOf(t);
  const deps = depsOf(answers);
  const { notes } = await runDesign({ cfg: { root }, parent: 7 }, deps);
  assert.deepEqual(
    notes.map((one) => [one.title, one.cost]),
    [
      ['One', 'One costs.'],
      ['Three, in two files', 'Three costs.'],
    ],
  );
  assert.deepEqual(JSON.parse(readFileSync(notesFile(root, 7), 'utf8')).notes, notes);
  assert.deepEqual(
    deps.calls.map((call) => [call.role, call.milestone, call.hasCode]),
    [
      [DESIGN_ROLE, 'write-1', true],
      [DESIGN_ROLE, 'check-1', true],
    ],
  );
  const [write] = deps.calls;
  assert.match(write.prompt, /<files>\nb\.py\n<\/files>/u, 'the code alone, no test and no doc');
  assert.match(write.prompt, /Structure that is too much/u, 'the skill is in the prompt');
  assert.ok(!existsSync(write.cwd));
  assert.match(deps.lines[0], /^DESIGN p7 head \w{7}: 2 notes, 1 left out as false$/u);
});

test('notes that no second reviewer checked are not shown, and the log says that a part was not read', async (t) => {
  const root = repoOf(t);
  const deps = depsOf((call) => {
    if (call.milestone.startsWith('check')) {
      throw new Error('no answer');
    }
    return answers(call);
  });
  const { notes, failed } = await runDesign({ cfg: { root }, parent: 7 }, deps);
  assert.deepEqual([notes, failed, existsSync(notesFile(root, 7))], [[], 1, false]);
  assert.match(deps.lines[0], /1 of 1 parts not read: no answer$/u);
});

test('a second review of the same parent waits for nobody and touches nothing', async (t) => {
  const root = repoOf(t);
  const dir = path.join(root, '.tmp-demo', 'p7-design');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'demo.json'), JSON.stringify({ pid: process.pid }));
  const deps = depsOf(answers);
  assert.equal(await runDesign({ cfg: { root }, parent: 7 }, deps), null);
  assert.deepEqual([deps.calls.length, deps.lines], [0, ['DESIGN of p7 runs already']]);
  assert.match(gcDemos(root).join('\n'), /keep \.tmp-demo\/p7-design/u);
  writeFileSync(path.join(dir, 'demo.json'), JSON.stringify({ pid: 4_000_000 }));
  assert.match(gcDemos(root).join('\n'), /removed \.tmp-demo\/p7-design/u);
});

test('a note without a verdict is left out, and the switch is on until it is turned off', () => {
  assert.deepEqual(judged(NOTES, [VERDICTS[0]]), [NOTES[0]]);
  assert.deepEqual(judged(NOTES, undefined), []);
  assert.deepEqual([designOn({}), designOn({ swarm: { designNotes: false } })], [true, false]);
});

test('only code is reviewed, in every language', () => {
  const files = ['src/a.rs', 'web/b.tsx', 'pkg/c.go', 'docs/d.md', 'package-lock.json', 'pkg/c_test.go', 'e.test.mjs'];
  const kept = codeRows([...files.map((file) => `1\t0\t${file}`), '-\t-\tlogo.png'].join('\n'));
  assert.deepEqual(
    kept.split('\n').map((row) => row.split('\t')[2]),
    ['src/a.rs', 'web/b.tsx', 'pkg/c.go'],
  );
});
