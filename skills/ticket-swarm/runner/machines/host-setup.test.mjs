import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { whyNot } from './host-login.mjs';
import { bootstrap, goodUser, hostSetups } from './host-setup.mjs';
import { addMachine, findMachine } from './store.mjs';

const DENIED = 'khalil@box: Permission denied (publickey,password).';
const OUT = [
  '==> Installing Docker',
  '==> The worker gets 14 of 16 CPU cores and 30720 of 32768 MB of memory',
  '#8 [4/8] RUN apt-get install',
  '==> Starting it',
  '==> READY',
  '',
].join('\n');

function fixture(t, answers) {
  const { home } = machinesFixture(t);
  addMachine({ name: 'box', host: '100.64.0.9', os: 'linux' }, home);
  const seen = { logins: [], runs: [], views: [], done: [] };
  const setups = hostSetups({
    home,
    onDone: (id) => seen.done.push(id),
    connect: (login) => {
      seen.logins.push(login);
      return {
        async run(command, { input = '', onOut = () => {} } = {}) {
          const { out = '', err = '', code = 0 } = answers.shift();
          seen.runs.push({ command, input });
          for (const line of out.split(/(?<=\n)/u)) {
            onOut(line);
            const { step, what, pct } = setups.of('box');
            seen.views.push([step, what, pct]);
          }
          return { out, err, code };
        },
        stop: () => seen.done.push('stopped'),
      };
    },
  });
  return { home, seen, setups };
}

test('a setup over SSH shows its steps, and remembers the user but never the password', async (t) => {
  const { home, seen, setups } = fixture(t, [
    { code: 255, err: DENIED },
    { code: 255, err: DENIED },
    { out: 'Linux\n' },
    { out: OUT },
  ]);
  await setups.start('box', { user: 'khalil' });
  assert.deepEqual([setups.of('box').state, setups.of('box').ask, setups.of('box').wrong], ['ask', 'login', false]);
  await setups.start('box', { user: 'khalil', password: 'nope' });
  assert.equal(setups.of('box').wrong, true);
  await setups.start('box', { user: 'khalil', password: "it's" });
  assert.equal(setups.of('box').state, 'done');
  assert.deepEqual(seen.done, ['box']);
  assert.deepEqual(seen.views.slice(-5), [
    [1, 'Installing Docker', 0],
    [2, 'Building the worker', 0],
    [2, 'Building the worker', 38],
    [3, 'Starting it', 0],
    [3, 'Starting it', 0],
  ]);
  assert.equal(seen.runs.at(-1).command, 'bash -s');
  assert.ok(seen.runs.at(-1).input.includes(String.raw`DELAMAIN_PASSWORD='it'\''s' bash`));
  assert.equal(findMachine('box', home).user, 'khalil');
  assert.doesNotMatch(JSON.stringify([findMachine('box', home), setups.of('box')]), /it's|nope/u);
});

test('sudo asks on its own, and the login keeps the password it had', async (t) => {
  const { seen, setups } = fixture(t, [
    { out: 'Linux\n' },
    { out: '==> NEEDS SUDO\n', code: 77 },
    { out: 'Linux\n' },
    { out: OUT },
  ]);
  await setups.start('box', { user: 'khalil', password: 'one' });
  assert.deepEqual([setups.of('box').ask, setups.of('box').wrong], ['sudo', true]);
  await setups.start('box', { user: 'khalil', password: 'two' });
  assert.deepEqual(
    seen.logins.map((l) => l.password),
    ['one', 'one'],
  );
  assert.match(seen.runs.at(-1).input, /DELAMAIN_PASSWORD='two'/u);
  assert.equal(setups.of('box').state, 'done');
});

test('Windows runs it in WSL, and the password of Windows never goes to Ubuntu', async (t) => {
  const { seen, setups } = fixture(t, [
    { out: 'Microsoft Windows [Version 10.0.26300]\n' },
    { out: '==> NEEDS SUDO\n', code: 77 },
    { out: 'Microsoft Windows\n' },
    { code: 1, err: "'wsl.exe' is not recognized as an internal or external command" },
  ]);
  await setups.start('box', { user: 'khalil', password: 'windows' });
  assert.equal(setups.of('box').ask, 'wsl');
  assert.equal(seen.runs[1].command, 'wsl.exe -e bash -s');
  assert.match(seen.runs[1].input, /DELAMAIN_PASSWORD='' bash/u);
  await setups.start('box', { user: 'khalil', password: 'ubuntu' });
  assert.match(setups.of('box').why, /wsl --install -d Ubuntu/u);
});

test('a setup that stops says why, and one that is removed is stopped', async (t) => {
  const { seen, setups } = fixture(t, [
    { out: 'Darwin\n' },
    { out: 'x\n\nSTOPPED: Docker Desktop is not running.\n', code: 1 },
  ]);
  await setups.start('box', { user: 'khalil' });
  const { state, step, why, lines } = setups.of('box');
  assert.deepEqual([state, step, why], ['fail', 1, 'Docker Desktop is not running.']);
  assert.deepEqual(lines, ['x', 'STOPPED: Docker Desktop is not running.']);
  setups.stop('box');
  assert.deepEqual([setups.of('box'), seen.done], [null, ['stopped']]);
});

const of = (text, password) => whyNot(text, { password });

test('what SSH says becomes what the page shows', () => {
  assert.deepEqual(of(DENIED), { state: 'ask', ask: 'login', wrong: false });
  assert.match(of('me@box: Permission denied (publickey).').why, /SSH keys only/u);
  for (const text of ['', 'connect to host box port 22: Connection refused', 'connect: Connection timed out']) {
    assert.equal(of(text).state, 'off');
  }
  assert.match(of('Host key verification failed.').why, /another SSH key than before/u);
  assert.equal(of('ssh: Could not resolve hostname box').why, 'This address was not found.');
});

test('a user name cannot be an option of ssh', () => {
  assert.deepEqual(['khalil', 'CORP\\khalil', 'Jane Doe'].map(goodUser), [true, true, true]);
  assert.deepEqual(['-oProxyCommand=x', '', ' a', 'a\nb', null].map(goodUser), [false, false, false, false, false]);
});

test('the setup file goes over as it is, and no process name shows the password', () => {
  const text = bootstrap('#!/bin/bash\necho "$HOME" \'x\'\n', 'secret');
  assert.ok(text.includes("<<'DELAMAIN_SETUP_EOF'\n#!/bin/bash\necho \"$HOME\" 'x'\nDELAMAIN_SETUP_EOF\n"));
  assert.match(text, /DELAMAIN_PASSWORD='secret' bash "\$D\/setup\.sh" always < \/dev\/null/u);
});
