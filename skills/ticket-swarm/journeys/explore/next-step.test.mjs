import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { noAppStep, setupStep, startStep } from './next-step.mjs';

function repo(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'next-step-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

test('a repo with no web app gets a next step that fits its kind', async (t) => {
  const cli = repo({
    'Cargo.toml': '[package]\nname = "tool"\n\n[[bin]]\nname = "tool"\n',
    'src/main.rs': 'fn main() {}\n',
  });
  const lib = repo({ 'package.json': JSON.stringify({ name: 'lib', main: 'index.js' }), 'index.js': '' });
  const mobile = repo({
    'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n',
    'android/build.gradle': '',
    'ios/Runner/Info.plist': '',
  });
  t.after(() => [cli, lib, mobile].forEach((root) => rmSync(root, { recursive: true, force: true })));
  const step = await noAppStep(cli);
  assert.equal(step.kind, 'Command-line tool');
  assert.match(step.next, /terminal walk/u);
  const quiet = await noAppStep(lib);
  assert.equal(quiet.kind, 'Library');
  assert.equal(quiet.next, null);
  assert.match(quiet.reason, /nothing to walk/u);
  const phone = await noAppStep(mobile);
  assert.equal(phone.kind, 'Mobile app');
  assert.match(phone.next, /Android emulator/u);
});

test('a start that fails names its cause and the command that sets it up', (t) => {
  const uv = repo({ 'uv.lock': '', 'app/main.py': '' });
  const pip = repo({ 'requirements.txt': 'flask\n' });
  const pnpm = repo({ 'pnpm-lock.yaml': '' });
  t.after(() => [uv, pip, pnpm].forEach((root) => rmSync(root, { recursive: true, force: true })));
  const python = { kind: 'python', dir: 'app', framework: 'Flask' };
  assert.deepEqual(startStep(uv, python, "ModuleNotFoundError: No module named 'dotenv'"), {
    cause: 'Python cannot find the dotenv package.',
    next: "Next step: install the app's packages (uv sync), then walk again.",
  });
  assert.match(
    startStep(pip, { ...python, dir: '.' }, 'No module named flask').next,
    /pip install -r requirements\.txt/u,
  );
  assert.match(startStep(pip, python, 'sqlite3.OperationalError: no such table: user').next, /flask db upgrade/u);
  assert.match(startStep(pip, python, "KeyError: 'SECRET_KEY'").next, /set SECRET_KEY in a \.env file/u);
  assert.match(startStep(pnpm, { kind: 'node', dir: '.' }, "Error: Cannot find module 'vite'").next, /pnpm install/u);
  assert.match(setupStep(pnpm, { dir: '.' }), /pnpm install/u);
  assert.deepEqual(startStep(pip, python, 'Listening…'), { cause: null, next: null });
});
