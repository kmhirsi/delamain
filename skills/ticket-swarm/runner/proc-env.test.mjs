// A runner started by the Web UI's hidden host inherits its variables; the commands it runs must not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_PID_ENV, INBOX_ENV } from './hidden.mjs';
import { sh } from './proc.mjs';

const PRINT = `node -e "process.stdout.write(JSON.stringify([process.env.${INBOX_ENV} ?? null, process.env.${HOST_PID_ENV} ?? null, process.env.KEEP_ME ?? null]))"`;

test('a command the runner starts does not see the hidden host variables, and keeps the rest', async () => {
  const saved = { inbox: process.env[INBOX_ENV], pid: process.env[HOST_PID_ENV] };
  process.env[INBOX_ENV] = 'orchestrator.in.jsonl';
  process.env[HOST_PID_ENV] = '4242';
  process.env.KEEP_ME = 'yes';
  try {
    const r = await sh(PRINT, [], { shell: true });
    assert.deepEqual(JSON.parse(r.out), [null, null, 'yes']);
    const cut = await sh(PRINT, [], { shell: true, cuttable: true });
    assert.deepEqual(JSON.parse(cut.out), [null, null, 'yes']);
  } finally {
    for (const [k, v] of [
      [INBOX_ENV, saved.inbox],
      [HOST_PID_ENV, saved.pid],
    ]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    delete process.env.KEEP_ME;
  }
});

test('an env given to the command is passed as it is', async () => {
  const env = { ...process.env, [INBOX_ENV]: 'own.in.jsonl', KEEP_ME: 'given' };
  const r = await sh(PRINT, [], { shell: true, env });
  assert.deepEqual(
    JSON.parse(r.out).filter((x, i) => i !== 1),
    ['own.in.jsonl', 'given'],
  );
});
