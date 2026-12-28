import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { sshDial } from './ssh.mjs';
import { keyFile, machinesHome } from './store.mjs';

const MACHINE = { id: 'den', host: 'den.example', port: 2222, hostKey: 'AAAAC3NzaC1lZDI1NTE5AAAAIPinnedPinnedPinned' };

function homeOf(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'ssh dial '));
  t.after(() => rm(home, { recursive: true, force: true }));
  mkdirSync(machinesHome(home), { recursive: true });
  writeFileSync(keyFile(home), '');
  return home;
}

function recorded(t) {
  const real = childProcess.spawn;
  const calls = [];
  childProcess.spawn = (file, args) => {
    calls.push([file, ...args]);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    setImmediate(() => {
      child.stdout.end('ok');
      child.stderr.end();
      child.emit('close', 0, null);
    });
    return child;
  };
  syncBuiltinESMExports();
  const stop = () => {
    childProcess.spawn = real;
    syncBuiltinESMExports();
  };
  t.after(stop);
  return { calls, stop };
}

const wordsOf = (command) => [...command.matchAll(/'([^']*)'|(\S+)/gu)].map((m) => m[1] ?? m[2]);

function usedBy([program, ...args]) {
  assert.equal(program, 'ssh');
  const lines = execFileSync(program, ['-G', ...args], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/u);
  return new Map(lines.map((line) => [line.split(' ', 1)[0], line.slice(line.indexOf(' ') + 1)]));
}

function trustsOnlyThePinnedKey(command, home) {
  const used = usedBy(command);
  const known = path.join(machinesHome(home), 'known-den');
  assert.equal(used.get('stricthostkeychecking'), 'true');
  assert.equal(path.resolve(used.get('userknownhostsfile').replaceAll('"', '')), path.resolve(known));
  assert.equal(used.get('globalknownhostsfile'), 'none');
  assert.equal(used.get('hostkeyalgorithms'), 'ssh-ed25519');
  assert.equal(used.get('identitiesonly'), 'yes');
  assert.equal(used.get('batchmode'), 'yes');
}

test('the known hosts file of a machine holds its pinned key and no other', (t) => {
  const home = homeOf(t);
  sshDial(MACHINE, home);
  assert.equal(
    readFileSync(path.join(machinesHome(home), 'known-den'), 'utf8'),
    `[den.example]:2222 ssh-ed25519 ${MACHINE.hostKey}\n`,
  );
});

test('the push of the code makes ssh refuse a machine whose key is not the pinned one', (t) => {
  const home = homeOf(t);
  const { url, env } = sshDial(MACHINE, home).push('shop');
  assert.equal(url, 'ssh://worker@den.example:2222/work/repos/shop.git');
  assert.equal(env.GIT_SSH_VARIANT, 'ssh');
  trustsOnlyThePinnedKey([...wordsOf(env.GIT_SSH_COMMAND), 'worker@den.example'], home);
});

test('a command and a followed run make ssh refuse a machine whose key is not the pinned one', async (t) => {
  const home = homeOf(t);
  const spy = recorded(t);
  const dial = sshDial(MACHINE, home);
  assert.equal(await dial.call(['state']), 'ok');
  dial.follow(['run', '7']);
  spy.stop();
  assert.equal(spy.calls.length, 2);
  for (const command of spy.calls) {
    trustsOnlyThePinnedKey(command, home);
  }
});
