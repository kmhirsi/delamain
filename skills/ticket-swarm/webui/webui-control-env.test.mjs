// A shell command of the Web UI that runs `agy` gets the Antigravity Provider's env (#98). The spawn is faked.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { swarmExec } from './webui-control.mjs';

Reflect.deleteProperty(process.env, 'AGY_CLI_DISABLE_AUTO_UPDATE');

void test('only a shell command that runs `agy` gets the env of its Provider', async (t) => {
  const envs = [];
  const { spawn } = cp;
  cp.spawn = (cmd, args, options) => {
    envs.push(options.env);
    const child = new EventEmitter();
    setImmediate(() => child.emit('close', 0));
    return child;
  };
  syncBuiltinESMExports();
  t.after(() => {
    cp.spawn = spawn;
    syncBuiltinESMExports();
  });
  const exec = swarmExec(tmpdir());
  await exec(['shell', 'agy']);
  await exec(['shell', 'gh auth login']);
  assert.deepEqual(envs, [{ ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }, undefined]);
});
