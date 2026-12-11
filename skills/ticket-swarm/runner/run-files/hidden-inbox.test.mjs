// The hidden host feeds the stdin of its program from an inbox file (`SWARM_INBOX`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { INBOX_ENV, hostedSpawn } from './hidden.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

// Echoes stdin to stdout and exits on EOF.
const ECHO = `process.stdin.setEncoding('utf8');process.stdin.on('data',(d)=>process.stdout.write(d));process.stdin.on('end',()=>process.stdout.write('EOF\\n'));`;

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hidden-inbox-'));
  const inbox = path.join(dir, 'inbox.jsonl');
  const children = [];
  t.after(() => {
    for (const child of children) {
      child.kill();
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const start = (withInbox = true) => {
    const child = hostedSpawn(process.execPath, ['-e', ECHO], {
      env: withInbox ? { ...process.env, [INBOX_ENV]: inbox } : { ...process.env, [INBOX_ENV]: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    const run = { out: '', exited: new Promise((resolve) => child.on('exit', resolve)) };
    child.stdout.on('data', (d) => (run.out += d));
    return run;
  };
  return { inbox, start };
}

async function until(check) {
  for await (const _ of loopWhile((i) => i < 100 && !check())) {
    await sleep(100);
  }
  assert.ok(check(), 'timed out');
}

void test('the host forwards inbox lines in order, including lines appended later, and CRLF', async (t) => {
  const { inbox, start } = setup(t);
  writeFileSync(inbox, '{"a":1}\r\n{"a":2}\n');
  const run = start();
  await until(() => run.out === '{"a":1}\n{"a":2}\n');
  appendFileSync(inbox, '{"a":3}\n');
  await until(() => run.out === '{"a":1}\n{"a":2}\n{"a":3}\n');
  appendFileSync(inbox, '{"swarm":"close"}\n');
  await run.exited;
  assert.equal(run.out, '{"a":1}\n{"a":2}\n{"a":3}\nEOF\n');
});

void test('a partial last line waits for its newline', async (t) => {
  const { inbox, start } = setup(t);
  writeFileSync(inbox, '{"a":1}\n{"b"');
  const run = start();
  await until(() => run.out === '{"a":1}\n');
  await sleep(400);
  assert.equal(run.out, '{"a":1}\n');
  appendFileSync(inbox, ':2}\n{"swarm":"close"}\n');
  await run.exited;
  assert.equal(run.out, '{"a":1}\n{"b":2}\nEOF\n');
});

void test('the close line ends stdin and is not forwarded; later lines are ignored', async (t) => {
  const { inbox, start } = setup(t);
  writeFileSync(inbox, '{"swarm":"close"}\n{"late":1}\n');
  const run = start();
  await run.exited;
  assert.equal(run.out, 'EOF\n');
});

void test('an inbox that does not exist yet is waited for', async (t) => {
  const { inbox, start } = setup(t);
  const run = start();
  await sleep(300);
  assert.equal(run.out, '');
  writeFileSync(inbox, '{"a":1}\n{"swarm":"close"}\n');
  await run.exited;
  assert.equal(run.out, '{"a":1}\nEOF\n');
});

void test('without an inbox the child gets no stdin', async (t) => {
  const { start } = setup(t);
  const run = start(false);
  await run.exited;
  assert.equal(run.out, 'EOF\n');
});
