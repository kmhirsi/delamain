import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SwarmGates } from './gates.mjs';
import { reviewParts, partTask, mergeReviews, shotCommand } from './review.mjs';

void test('partTask adds nothing for one part and gives the checks to part 1 only', () => {
  assert.equal(partTask([['a.ts']], 0), '');
  assert.equal(partTask([], 0), '');
  const parts = [['a.ts'], ['b.ts']];
  assert.match(partTask(parts, 0), /part 1: review only[^]*You also run[^]*\na\.ts\n/u);
  assert.match(partTask(parts, 1), /part 2: [^]*you do not\.[^]*\nb\.ts\n/u);
});

void test('reviewParts keeps a small diff whole', () => {
  assert.deepEqual(reviewParts('1\t2\ta.ts\n3\t4\tb.ts', 100), [['a.ts', 'b.ts']]);
  assert.deepEqual(reviewParts('', 100), []);
});

void test('reviewParts cuts at the line limit and gives a big file its own part', () => {
  const numstat = '60\t0\ta.ts\n30\t30\tb.ts\n500\t0\tc.ts\n-\t-\td.png\n1\t0\te.ts';
  assert.deepEqual(reviewParts(numstat, 100), [['a.ts'], ['b.ts'], ['c.ts'], ['d.png', 'e.ts']]);
});

void test('mergeReviews fails when one part fails and keeps every finding', () => {
  const pass = { verdict: 'PASS', findings: [], commands: ['x'] };
  const fail = { verdict: 'FAIL', findings: [{ file: 'a' }], commands: [] };
  assert.equal(mergeReviews([pass, pass]).verdict, 'PASS');
  assert.deepEqual(mergeReviews([pass, fail]), { verdict: 'FAIL', findings: [{ file: 'a' }], commands: ['x'] });
});

const UNIT = 'node tools/unit.mjs';
const LINT = 'node tools/lint.mjs';
const FULL = 'node tools/full-suite.mjs';

async function reviewerPrompt(t, { body = '', ran, shot, reviewed } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true });
  run('init', '-q');
  run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
  run('branch', 'base');
  const add = (file) => {
    writeFileSync(path.join(root, file), 'x\n');
    run('add', file);
    run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', file);
  };
  add('first.mjs');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  add('fix.mjs');
  const prompts = [];
  const last = reviewed?.(head);
  const T = { rounds: 1, rows: [], findings: [], ...(last && { reviewed: { review: last } }) };
  const sw = { locked: [], coAuthor: {}, ticketChecks: [UNIT], checks: [LINT, FULL], reviewMaxLines: 1000, shot };
  const self = Object.assign(Object.create(SwarmGates.prototype), {
    root,
    base: 'base',
    sw,
    cfg: { root, repo: 'o/r', swarm: sw },
    state: { tickets: { 1: T } },
    t: () => T,
    baseOf: () => 'base',
    wt: () => root,
    intRole: () => 'coder',
    coAuthor: () => 'Co-Authored-By: x <x@example.com>',
    emit() {},
    async agent({ prompt }) {
      prompts.push(prompt);
      return { verdict: 'PASS', findings: [], commands: [] };
    },
  });
  const issue = { title: 'x', body };
  const tier = { model: 'sonnet', effort: 'low' };
  const stage = { id: 'review', kind: 'review', agents: [{ agent: 'swarm-reviewer', role: 'reviewer' }] };
  await self.review({ n: 1, issue, cwd: root, tier, stage, ran });
  assert.equal(prompts.length, 1);
  return prompts[0].split('</ticket>').at(-1);
}

void test('the reviewer prompt names the ticket gates and the full suite as already run', async (t) => {
  const prompt = await reviewerPrompt(t, { ran: [UNIT] });
  for (const cmd of [UNIT, LINT, FULL]) {
    assert.ok(prompt.includes(cmd), `the prompt should name "${cmd}":\n${prompt}`);
  }
  assert.match(prompt, /already (been )?r[au]n/iu);
  assert.match(prompt, /(do not|don't|never) (re)?run/iu);
});

void test('the reviewer prompt names the gate commands also when no gate stage passed them in', async (t) => {
  const prompt = await reviewerPrompt(t);
  for (const cmd of [UNIT, LINT, FULL]) {
    assert.ok(prompt.includes(cmd), `the prompt should name "${cmd}":\n${prompt}`);
  }
});

void test('a gate that runs after the review is not named as passed', async (t) => {
  const prompt = await reviewerPrompt(t, { ran: [LINT] });
  const passed = prompt.split('\n').find((line) => line.startsWith('Already run on this HEAD'));
  assert.ok(passed.includes(LINT), passed);
  assert.ok(!passed.includes(UNIT) && !passed.includes(FULL), passed);
  assert.match(prompt, /Also do not run: [^\n]*unit\.mjs[^\n]*after your review/u);
});

void test('a later round gives the reviewer its findings and only the changes since its last review', async (t) => {
  const findings = [{ file: 'first.mjs', line: 1, problem: 'the limit is off by one' }];
  const prompt = await reviewerPrompt(t, { reviewed: (head) => ({ head, findings }) });
  assert.match(prompt, /^Re-review: [^\n]* git diff [0-9a-f]{40} HEAD /mu);
  assert.match(prompt, /first\.mjs:1 the limit is off by one/u);
  assert.match(prompt, /<files>\nfix\.mjs\n<\/files>/u);
  assert.ok(!prompt.includes('base...HEAD'), prompt);
});

void test('a last review of a commit that is no longer in the branch gives a full review', async (t) => {
  const prompt = await reviewerPrompt(t, { reviewed: () => ({ head: '0'.repeat(40), findings: [] }) });
  assert.match(prompt, /Review: git diff base\.\.\.HEAD/u);
  assert.doesNotMatch(prompt, /Re-review/u);
});

void test('with npm test in the ticket Checks, the reviewer is told to skip it', async (t) => {
  const body = '## Checks\n\n- `npm test`\n- `node --test a.test.mjs`';
  const prompt = await reviewerPrompt(t, { body, ran: [UNIT] });
  assert.match(prompt, /skip/iu);
  assert.ok(prompt.includes('npm test'), `the prompt should say to skip "npm test":\n${prompt}`);
});

void test('to-tickets says a ticket Checks never list the full suite or npm test', () => {
  const skill = readFileSync(new URL('../../../to-tickets/SKILL.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const checks = skill.split('\n## Checks\n')[1]?.split('</issue-template>')[0] ?? '';
  assert.match(checks, /\b(never|not|no)\b[^\n]*(full (test )?suite|npm test)/iu);
});

void test('shotCommand fills every {out} of swarm.shot with the folder', () => {
  assert.equal(shotCommand({ shot: 'node shot.mjs {out}' }, 'shots/a/'), 'node shot.mjs shots/a/');
  assert.equal(shotCommand({ shot: 'x --out {out} --log {out}log' }, 'd/'), 'x --out d/ --log d/log');
});

void test('shotCommand is null with no swarm.shot', () => {
  assert.equal(shotCommand({}, 'shots/a/'), null);
});

void test('the reviewer prompt holds the screenshot command with the folder of this ticket and round', async (t) => {
  const prompt = await reviewerPrompt(t, { shot: 'node tools/shot.mjs {out}' });
  const flat = prompt.replaceAll('\\', '/');
  assert.match(flat, /node tools\/shot\.mjs [^\n]*\.claude\/swarm\/shots\/[^/\s]+\/1\/1(?!\d)/u);
  assert.ok(!prompt.includes('{out}'), `{out} should be filled in:\n${prompt}`);
});

void test('with no swarm.shot, the reviewer prompt says there is no screenshot command', async (t) => {
  const prompt = await reviewerPrompt(t);
  assert.match(prompt, /no screenshot command/iu);
});

void test("delamain's swarm.shot shoots the Web UI with the placeholders of the UI check", () => {
  const board = JSON.parse(readFileSync(new URL('../../../../docs/agents/board.json', import.meta.url), 'utf8'));
  assert.equal(
    board.swarm.shot,
    'node skills/ticket-swarm/webui.mjs --root {fixture} --view {view} --width {width} --theme {theme} --probe {probe} --shot {out}',
  );
  assert.match(shotCommand(board.swarm, 'shots/a/'), / --shot shots\/a\/$/u);
});

void test('mergeReviews keeps a blocked part blocked, with its reason', () => {
  const pass = { verdict: 'PASS', findings: [], commands: [] };
  const blocked = { verdict: 'FAIL', kind: 'blocked', reason: 'no browser', findings: [], commands: [] };
  const merged = mergeReviews([pass, blocked]);
  assert.equal(merged.verdict, 'FAIL');
  assert.equal(merged.kind, 'blocked');
  assert.match(merged.reason, /no browser/u);
});
