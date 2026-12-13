// `findClaude` on a machine where PATH holds only the npm shim, which no process can start on Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findClaude } from './claude.mjs';

const WIN = process.platform === 'win32';

/** `vars` in the environment until the end of the test. */
function withEnv(t, vars) {
  const saved = Object.fromEntries(Object.keys(vars).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(vars)) {
    process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  });
}

void test('CLAUDE_BIN wins, and with no other place the error says how to set the path', (t) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'find-claude-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, WIN ? 'mine.exe' : 'mine');
  writeFileSync(bin, '');
  withEnv(t, { CLAUDE_BIN: bin });
  assert.equal(findClaude({}), bin);
  const empty = path.join(dir, 'empty');
  mkdirSync(empty);
  withEnv(t, { CLAUDE_BIN: '', PATH: empty, HOME: empty, USERPROFILE: empty });
  assert.throws(() => findClaude({}), /claude CLI not found\. Set CLAUDE_BIN/u);
});

void test('a shim on PATH is not the binary: the native one of the user folder is', (t) => {
  if (!WIN) return;
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'find-claude-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shims = path.join(dir, 'npm');
  const home = path.join(dir, 'home');
  mkdirSync(shims);
  mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  writeFileSync(path.join(shims, 'claude'), '');
  writeFileSync(path.join(shims, 'claude.cmd'), '');
  const native = path.join(home, '.local', 'bin', 'claude.exe');
  writeFileSync(native, '');
  withEnv(t, {
    CLAUDE_BIN: '',
    PATH: `${shims}${path.delimiter}${process.env.SystemRoot}\\System32`,
    USERPROFILE: home,
  });
  assert.equal(findClaude({}), native);
});
