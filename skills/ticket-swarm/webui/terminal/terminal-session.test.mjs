import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHELL, standInPty } from '../../fixtures/terminal-stand-in.mjs';
import { terminalSession } from './terminal-session.mjs';

const BASH = { ...SHELL, id: 'bash', name: 'Bash', kind: 'bash', paths: 'msys', file: 'bash.exe' };

function start(profile = BASH, more = {}) {
  const pty = standInPty();
  const kept = [];
  const heard = [];
  const session = terminalSession({
    id: 'a1',
    group: 'a1',
    profile,
    cwd: process.cwd(),
    size: { cols: 80, rows: 24 },
    prompt: 'delamain',
    history: { folder: () => 'C:\\history', add: (one) => kept.push(one), recall: () => [] },
    pty,
    tell: () => null,
    version: '1',
    ...more,
  });
  const viewer = (message) => heard.push(message);
  session.show(viewer);
  return { session, child: pty.made[0], kept, heard, viewer };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

function prompt(child) {
  child.mark('P;/c/work');
  child.mark('A');
  child.say('~/work $ ');
  child.mark('B');
}

test('a command is read from the screen, with its exit code, folder and exact text', async (t) => {
  const { session, child, kept } = start();
  t.after(session.end);
  prompt(child);
  child.say('npm te\u0008\u0008test\r\n');
  child.mark('C');
  child.say('ok\r\n');
  child.mark('H; 41  npm test');
  child.mark('D;3');
  prompt(child);
  await settle();
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].text, kept[0].code, kept[0].cwd, kept[0].family], ['npm test', 3, '/c/work', 'posix']);
  const { commands } = session.snapshot();
  assert.deepEqual([commands[0].top, commands[0].up], [2, 1]);
});

test('a first line is typed once, at the first prompt and not before', async (t) => {
  const { session, child } = start(BASH, { first: 'claude', name: 'claude' });
  t.after(session.end);
  child.say('the profile of the owner speaks\r\n');
  await settle();
  assert.deepEqual(child.written, []);
  prompt(child);
  await settle();
  assert.deepEqual(child.written, ['claude\r']);
  prompt(child);
  await settle();
  assert.deepEqual(child.written, ['claude\r']);
  assert.equal(session.brief().name, 'claude');
});

test('a shell with no marks gets its first line when it first speaks', async (t) => {
  const { session, child } = start({ ...BASH, kind: 'plain' }, { first: 'agy' });
  t.after(session.end);
  await settle();
  assert.deepEqual(child.written, []);
  child.say('$ ');
  child.say(' ');
  await settle();
  assert.deepEqual(child.written, ['agy\r']);
});

test('a line stopped with Ctrl+C is no command, and the page is told to forget it', async (t) => {
  const { session, child, kept, heard } = start();
  t.after(session.end);
  prompt(child);
  child.say('npm run^C');
  child.mark('C');
  child.mark('D;');
  prompt(child);
  await settle();
  assert.deepEqual(
    heard.filter((one) => ['run', 'ran', 'cancelled'].includes(one.t)).map((one) => [one.t, one.command?.n ?? one.n]),
    [
      ['run', 1],
      ['cancelled', 1],
    ],
  );
  assert.deepEqual([kept.length, session.snapshot().commands.length, session.brief().running], [0, 0, null]);
});

test('a mark with a wrong secret changes nothing', async (t) => {
  const { session, child, kept } = start();
  t.after(session.end);
  prompt(child);
  child.say('\u001B]6973;000000000000000000000000;P;/c/evil\u0007\u001B]6973;0;C;cm0gLXJm\u0007');
  await settle();
  assert.equal(session.folder().shell, '/c/work');
  assert.equal(session.brief().phase, 'prompt');
  assert.equal(kept.length, 0);
});

test('Command Prompt has no mark for a run, so Enter starts it', async (t) => {
  const { session, child, kept } = start(SHELL);
  t.after(session.end);
  child.mark('A');
  child.say('C:\\work>');
  child.mark('B');
  child.say('dir');
  await settle();
  session.write('\r');
  assert.equal(session.brief().running, 'dir');
  child.say('\r\n');
  child.mark('D;?');
  child.mark('A');
  await settle();
  assert.deepEqual([kept[0].text, kept[0].code], ['dir', null]);
});

test('a page that falls behind gets the screen instead of the backlog', async (t) => {
  const { session, child, heard, viewer } = start();
  t.after(session.end);
  child.say('x'.repeat(1024 * 1024 + 10));
  await new Promise((resolve) => setTimeout(resolve, 300));
  child.say('unseen');
  await settle();
  const sent = heard.filter(({ t: kind }) => kind === 'out');
  assert.equal(sent.length, 1);
  session.ack(viewer, sent[0].d.length);
  assert.equal(heard.at(-1).t, 'snapshot');
  assert.match(heard.at(-1).d, /unseen/u);
});

test('the size has bounds, and only the other pages hear of it', (t) => {
  const { session, child, heard, viewer } = start();
  t.after(session.end);
  session.resize({ cols: 90_000, rows: 0 }, viewer);
  assert.deepEqual(child.sizes, [[500, 1]]);
  assert.equal(
    heard.some(({ t: kind }) => kind === 'size'),
    false,
  );
});

test('the terminal answers what programs ask of it', async (t) => {
  const { session, child } = start();
  t.after(session.end);
  child.say('\u001B[6n');
  await settle();
  assert.deepEqual(child.written, ['\u001B[1;1R']);
});
