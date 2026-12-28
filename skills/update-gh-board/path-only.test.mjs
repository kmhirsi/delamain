import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sh } from '../ticket-swarm/runner/run-files/proc.mjs';
import { ownCommandEnv } from './path-only.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const NAME = 'NoDefaultCurrentDirectoryInExePath';
const WINDOWS = process.platform === 'win32';

function planted(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-planted-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  copyFileSync(process.execPath, path.join(dir, WINDOWS ? 'git.exe' : 'git'));
  copyFileSync(process.execPath, path.join(dir, WINDOWS ? 'planted-tool.exe' : 'planted-tool'));
  return dir;
}

test('a program that lies in the opened folder never runs in place of the real one', (t) => {
  const cwd = planted(t);
  const { [NAME]: _, ...env } = process.env;
  const code = `import ${JSON.stringify(new URL('path-only.mjs', import.meta.url).href)};
    import { spawnSync } from 'node:child_process';
    for (const shell of [false, true]) console.log(spawnSync('git --version'.split(' ')[0], ['--version'], { encoding: 'utf8', shell }).stdout);`;
  const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd, env, encoding: 'utf8' });
  assert.equal(stdout.match(/git version/gu)?.length, 2, stdout);
});

test('a command of the repo itself still finds a program in its folder', async (t) => {
  const cwd = planted(t);
  const { code } = await sh(WINDOWS ? 'planted-tool --version' : './planted-tool --version', [], { cwd, shell: true });
  assert.equal(code, 0);
  assert.deepEqual(ownCommandEnv({ [NAME.toUpperCase()]: '1', A: 'b' }), { A: 'b' });
});

test('every program of Delamain that is started on a repo looks for programs on the PATH only', () => {
  const files = spawnSync('git', ['ls-files', 'bin', 'skills/ticket-swarm', 'skills/update-gh-board'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).stdout.split('\n');
  const APART =
    /\.test\.mjs$|fixtures|journeys|benchmark|worker\/|hidden-host|agy-guard|tool-guard|recapture|loop\/base|bin\/packages|bin\/test-unit/u;
  const starts = files
    .filter((file) => file.endsWith('.mjs') && !APART.test(file))
    .filter((file) => {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      return text.startsWith('#!') || /realpathSync\(path\.resolve\(process\.argv\[1\]\)\)/u.test(text);
    });
  assert.ok(starts.length >= 10, String(starts.length));
  assert.deepEqual(
    starts.filter(
      (file) => !/^import '[./\w-]+\/path-only\.mjs';$/mu.test(readFileSync(path.join(ROOT, file), 'utf8')),
    ),
    [],
  );
});
