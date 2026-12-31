import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { PLAN_TOOL } from '../../mcp/plan-mcp.mjs';
import { impactText, impactTurn, signOff, withTicketFiles } from './webui-impact.mjs';
import { ticketsTurn } from './webui-plan-tickets.mjs';
import { answer, approveScope, createSession, loadSession, publishable, readingOf } from './webui-plan.mjs';
import { signedMap } from './webui-revisions.mjs';

const line = (value) => `${JSON.stringify(value)}\n`;
const init = line({ type: 'system', subtype: 'init', session_id: 'sess-1' });
const uses = (...content) => line({ type: 'assistant', message: { role: 'assistant', content } });
const asks = (input) => uses({ type: 'tool_use', name: PLAN_TOOL, input });
const reads = (file) => uses({ type: 'tool_use', name: 'Read', input: { file_path: file } });
const ends = (result = 'ok') => line({ type: 'result', result, session_id: 'sess-1', total_cost_usd: 0.1 });
const fenced = (value) => ends(`\`\`\`json\n${JSON.stringify(value)}\n\`\`\``);

function places(t) {
  const made = ['root', 'home'].map((name) => mkdtempSync(path.join(tmpdir(), `plan-steps-${name}-`)));
  t.after(async () => {
    await Promise.all(
      made.map((dir) => promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })),
    );
  });
  const [root, home] = made;
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src', 'a.mjs'), '');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return { root, home };
}

const readingIds = (home) =>
  readdirSync(path.join(home, '.claude', 'swarm-plan')).map((name) => name.replace(/\.json$/u, ''));

function planner(streams) {
  const queue = [...streams];
  const said = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    let text = '';
    child.stdin.on('data', (chunk) => {
      text += String(chunk);
    });
    const next = queue.shift() ?? ends();
    setImmediate(async () => {
      child.stdout.write(typeof next === 'string' ? next : next.first);
      if (typeof next !== 'string') {
        await next.during();
        child.stdout.write(next.rest);
      }
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => {
        said.push(text);
        child.emit('close', 0, null);
      });
    });
    return child;
  };
  return { spawn, said };
}

const QUESTION = { id: 'who', question: 'Who is it for?', recommended: 'The owner' };
const SCOPE = { title: 'Pin a ticket', body: '## Goal\n\nThe owner pins a ticket.' };
const DESIGN = {
  story: { text: 'As an owner, I pin a ticket.', stories: [] },
  files: [{ path: 'src/a.mjs', change: 'edit' }],
};
const CODE = {
  story: { text: 'Another story.' },
  files: [
    { path: 'src/a.mjs', change: 'edit', read: true },
    { path: 'src/pin.mjs', change: 'new' },
  ],
};
const TICKETS = [
  { id: 'one', title: 'Pin it', body: 'Pin.', model: 'Tier 2', blockedBy: [], files: ['src/pin.mjs', './src/a.mjs'] },
];

async function scoped(t, more = []) {
  const { root, home } = places(t);
  const { spawn, said } = planner([
    init + asks({ questions: [QUESTION] }) + ends(),
    init + asks({ questions: [], draft: SCOPE }) + ends(),
    ...more.map((one) => (typeof one === 'function' ? one(root) : one)),
  ]);
  const ctx = { home, root, spawn, cfg: {}, provider: 'claude' };
  const { id } = await createSession({ home, root, idea: 'pin a ticket', spawn });
  await answer({ home, id, answers: { who: 'The owner' }, spawn });
  return { ctx, home, id, said };
}

const read = (root) => init + reads(path.join(root, 'src', 'a.mjs')) + fenced(CODE);
const cutting = init + asks({ questions: [], draft: { title: 'Else', body: 'Else.', tickets: TICKETS } }) + ends();

void test('the scope opens the contract, and the contract the tickets', async (t) => {
  const { ctx, home, id, said } = await scoped(t, [init + fenced(DESIGN), read, cutting]);
  const plan = () => loadSession({ home, id });
  assert.deepEqual([plan().draft.title, plan().draft.tickets.length, plan().state], ['Pin a ticket', 0, 'done']);

  await assert.rejects(impactTurn(ctx, { id }), /Approve the scope first/u);
  await assert.rejects(ticketsTurn({ ...ctx, id }), /Approve the scope first/u);
  approveScope({ home, id });
  await assert.rejects(ticketsTurn({ ...ctx, id }), /Approve the contract first/u);

  await impactTurn(ctx, { id });
  assert.deepEqual([plan().impact.waits, plan().impact.files], [['code'], []], 'no file in the turn of the screens');
  assert.match(said.at(-1), /THE SCOPE THE OWNER APPROVED:\n## Goal/u);
  assert.doesNotMatch(said.at(-1), /- files: \[/u);
  assert.throws(() => signOff({ home, id, lens: 'code' }), /not written yet/u);
  await assert.rejects(impactTurn(ctx, { id, lens: 'x' }), /Name a lens/u);

  signOff({ home, id, lens: 'story' });
  await impactTurn(ctx, { id });
  const { impact } = plan();
  assert.equal(impact.waits, undefined);
  assert.equal(impact.story.text, 'As an owner, I pin a ticket.', 'the architecture never rewrites UX');
  assert.deepEqual(
    impact.files.map((f) => [f.path, f.ok]),
    [
      ['src/a.mjs', true],
      ['src/pin.mjs', true],
    ],
  );
  assert.equal(signedMap(plan()).story, true, 'UX stays signed');
  assert.match(said.at(-1), /THE UX AND UI THE OWNER SIGNED:/u);
  assert.deepEqual(plan().revisions.at(-1).parts, ['code']);

  signOff({ home, id, lens: 'code' });
  assert.throws(() => publishable({ home, id }), /not cut yet/u);
  await ticketsTurn({ ...ctx, id });
  const done = plan();
  assert.deepEqual([done.draft.title, done.draft.body], [SCOPE.title, SCOPE.body], 'the scope stays as approved');
  assert.deepEqual(
    done.draft.tickets.map((one) => one.id),
    ['one'],
  );
  assert.deepEqual(signedMap(done), { story: true, code: true, ui: false }, 'the tickets change no lens');
  assert.equal(done.cutting, undefined);
  assert.match(said.at(-1), /TICKETS:[\s\S]*CONTRACT:[\s\S]*src\/pin\.mjs/u);
  assert.equal(publishable({ home, id }).draft.tickets.length, 1);
  await assert.rejects(ticketsTurn({ ...ctx, id }), /cut already/u);
});

void test('the architecture can come first, and each view is written without touching the other', async (t) => {
  const { ctx, home, id, said } = await scoped(t, [read, init + fenced(DESIGN), init + fenced(DESIGN)]);
  const plan = () => loadSession({ home, id });
  approveScope({ home, id });
  await impactTurn(ctx, { id, lens: 'code' });
  assert.deepEqual(plan().impact.waits, ['story', 'ui']);
  assert.equal(plan().impact.files.length, 2);
  assert.doesNotMatch(said.at(-1), /THE UX AND UI/u);
  signOff({ home, id, lens: 'code' });
  await impactTurn(ctx, { id, lens: 'story' });
  assert.equal(plan().impact.waits, undefined);
  assert.equal(plan().impact.files.length, 2);
  assert.equal(signedMap(plan()).code, true, 'the architecture keeps its approval');
  await impactTurn(ctx, { id, lens: 'story', ask: 'Shorter' });
  assert.equal(plan().impact.files.length, 2);
  assert.equal(signedMap(plan()).code, true);
});

void test('a turn that cuts no ticket says so, and the scope stays', async (t) => {
  const { ctx, home, id } = await scoped(t, [init + fenced(DESIGN), read, init + ends('I am lost.')]);
  approveScope({ home, id });
  await impactTurn(ctx, { id });
  signOff({ home, id, lens: 'story' });
  await impactTurn(ctx, { id });
  signOff({ home, id, lens: 'code' });
  const after = await ticketsTurn({ ...ctx, id });
  assert.match(after.error, /cut no ticket/u);
  assert.equal(after.draft.title, SCOPE.title);
});

void test('while a turn runs, the session says which files the planner opened', async (t) => {
  const { root, home } = places(t);
  let seen = null;
  const files = ['a', 'b', 'c', 'd', 'e'].map((name) => path.join(root, 'src', `${name}.mjs`));
  const { spawn } = planner([
    {
      first: init + files.map(reads).join(''),
      during: () =>
        new Promise((done) => {
          setTimeout(() => {
            const [id] = readingIds(home);
            seen = readingOf(id);
            done();
          }, 30);
        }),
      rest: asks({ questions: [QUESTION] }) + ends(),
    },
  ]);
  const { id } = await createSession({ home, root, idea: 'pin a ticket', spawn });
  assert.equal(seen.count, 5);
  assert.deepEqual(seen.last, ['src/b.mjs', 'src/c.mjs', 'src/d.mjs', 'src/e.mjs']);
  assert.equal(readingOf(id), null, 'nothing is read once the turn ends');
});

test('a ticket names its files, and the contract and the ticket text say so', () => {
  const impact = {
    files: [
      { path: 'src/a.mjs', change: 'edit', tickets: ['old'] },
      { path: 'b.mjs', change: 'new', tickets: [] },
    ],
  };
  const linked = withTicketFiles(impact, TICKETS);
  assert.deepEqual(
    linked.files.map((f) => f.tickets),
    [['old', 'one'], []],
  );
  assert.deepEqual(impact.files[0].tickets, ['old'], 'the saved impact keeps its hash');
  assert.match(impactText({ id: 'one', body: 'Pin.' }, linked), /Touches: src\/a\.mjs \(edit\)/u);
});
