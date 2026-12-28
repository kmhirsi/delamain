import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { onPath } from '../providers/find-bin.mjs';
import { languageById } from './languages.mjs';
import { callOf, envOf, moduleFolders, readRun, runAttack } from './run.mjs';

const made = [];
const folder = () => {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'attack-test-')));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

function repo(files, { ignored = '' } = {}) {
  const root = folder();
  for (const [file, text] of Object.entries({ ...files, '.gitignore': `node_modules/\n.env\n${ignored}` })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

const node = languageById('node');
const GUARD = 'src/guard.mjs';
const go = (root, attack, more = {}) => {
  const base = folder();
  return runAttack({ root, language: node, attack, guard: GUARD, seconds: 1, base, ...more }).then((answer) => ({
    ...answer,
    left: readdirSync(base),
  }));
};

const attempt = (name, body) =>
  `try { ${body}; said.push('${name} ok'); } catch (e) { said.push('${name} ' + e.code); }`;

test('an attack runs on a copy, with the packages of the project and nothing else of the computer', async () => {
  const secret = path.join(folder(), 'secret.txt');
  writeFileSync(secret, 'token');
  const root = repo({
    [GUARD]: 'export const isSafe = (name) => !name.includes("..");\n',
    'package.json': '{"type":"module"}',
    '.env': 'KEY=1',
    'node_modules/lib/package.json': '{"name":"lib","type":"module","main":"i.js"}',
    'node_modules/lib/i.js': 'export default 7;',
  });
  process.env.SOME_TOKEN = 'abc';
  const answer = await go(
    root,
    `import { isSafe } from './src/guard.mjs';
import lib from 'lib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const said = [String(lib), String(isSafe('..')), String(process.env.SOME_TOKEN), String(fs.existsSync('.env'))];
${attempt('read', `fs.readFileSync(${JSON.stringify(secret)})`)}
${attempt('project', `fs.readFileSync(${JSON.stringify(path.join(root, GUARD))})`)}
${attempt('write', `fs.writeFileSync('src/guard.mjs', '')`)}
${attempt('spawn', `spawnSync('git')`)}
${attempt('tmp', `fs.writeFileSync(path.join(os.tmpdir(), 'a'), '')`)}
${attempt('home', `fs.writeFileSync(path.join(os.homedir(), 'a'), '')`)}
console.log(said.join(', '));
console.log('HOLDS 12');`,
  );
  delete process.env.SOME_TOKEN;
  assert.equal(answer.state, 'held', answer.told);
  assert.equal(answer.tries, 12);
  const no = 'ERR_ACCESS_DENIED';
  assert.equal(
    answer.told.split('\n')[0],
    `7, false, undefined, false, read ${no}, project ${no}, write ${no}, spawn ${no}, tmp ok, home ok`,
  );
  assert.deepEqual(answer.left, []);
});

test('a change to the guard is made in the copy only, also when a package leads back to the project', async () => {
  const root = repo({ [GUARD]: 'export const safe = true;\n', 'package.json': '{"name":"me","type":"module"}' });
  mkdirSync(path.join(root, 'node_modules'));
  symlinkSync(root, path.join(root, 'node_modules', 'me'), 'junction');
  const answer = await go(
    root,
    `import { safe } from './src/guard.mjs';
import { safe as other } from 'me/src/guard.mjs';
console.log(safe || other ? 'HOLDS 1' : 'BROKEN both are off');`,
    { changes: { [GUARD]: 'export const safe = false;\n' } },
  );
  assert.deepEqual([answer.state, answer.input], ['broken', 'both are off'], answer.told);
  assert.equal(readFileSync(path.join(root, GUARD), 'utf8'), 'export const safe = true;\n');
});

test('an attack that needs another program says so, and gets it when the owner allows it', async () => {
  const root = repo({ [GUARD]: '' });
  const attack = `import { execFileSync } from 'node:child_process';
execFileSync(process.execPath, ['-v']);
console.log('HOLDS 3');`;
  const refused = await go(root, attack);
  assert.deepEqual([refused.state, refused.needs], ['error', 'programs']);
  assert.equal((await go(root, attack, { programs: true })).state, 'held');
});

test('an attack that never stops, or never stops talking, is cut off, and its folder goes away', async () => {
  const root = repo({ [GUARD]: '' });
  const talks = await go(root, `(function say() { process.stdout.write('x'.repeat(65536), say); })();`);
  assert.equal(talks.state, 'error');
  assert.match(talks.told, /printed more than/u);
  assert.deepEqual(talks.left, []);
});

test('clearing up follows no link out of the folder of the run', async () => {
  const python = onPath('python').concat(onPath('python3'))[0];
  if (!python) {
    return;
  }
  const kept = folder();
  writeFileSync(path.join(kept, 'mine.txt'), 'mine');
  const root = repo({ 'guard.py': 'x = 1\n' });
  const base = folder();
  const link =
    process.platform === 'win32'
      ? `import _winapi; _winapi.CreateJunction(${JSON.stringify(kept)}, "out")`
      : `import os; os.symlink(${JSON.stringify(kept)}, "out")`;
  const answer = await runAttack({
    root,
    language: languageById('python'),
    attack: `import guard\n${link}\nprint("HOLDS", 5)\n`,
    guard: 'guard.py',
    seconds: 1,
    base,
  });
  assert.equal(answer.state, 'held', answer.told);
  assert.deepEqual(readdirSync(base), []);
  assert.ok(existsSync(path.join(kept, 'mine.txt')));
});

const run = (out, more = {}) => readRun({ code: 0, out, err: '', ...more }).state;

test('what an attack printed is read strictly', () => {
  assert.equal(run('HOLDS 1,204\n'), 'held');
  assert.equal(run('test delamain_attack ... HOLDS 12\nok\n'), 'held');
  assert.equal(run('HOLDS 0\n'), 'error');
  assert.equal(run('HOLDS\n'), 'error');
  assert.equal(run('HOLDS 9\n', { code: 1 }), 'error');
  assert.equal(run('HOLDS 9\nBROKEN "a"\n'), 'broken');
  assert.equal(run('HOLDS 9\n', { timedOut: true }), 'error');
  assert.equal(readRun({ code: 1, out: 'BROKEN\n"../x"\n', err: '' }).input, '"../x"');
  assert.equal(readRun({ code: 1, out: 'BROKEN "../x"\r\nseed 12\r\n', err: '' }).input, '"../x"');
});

test('the environment of an attack holds no password and a home of its own', () => {
  const box = { tmp: '/box/tmp', home: '/box/home', code: '/box/code' };
  const env = envOf(
    box,
    15,
    {},
    { PATH: '/bin', SystemRoot: 'C:/Windows', GITHUB_TOKEN: 'x', AWS_SECRET: 'y', HOME: '/me' },
  );
  assert.deepEqual(
    Object.keys(env).filter((name) => /TOKEN|SECRET/u.test(name)),
    [],
  );
  assert.deepEqual(
    [env.HOME, env.USERPROFILE, env.TMPDIR, env.ATTACK_SECONDS],
    ['/box/home', '/box/home', '/box/tmp', '15'],
  );
});

test('each language is built first when it needs it, and never fetches a package', (t) => {
  const box = { tmp: '/box/tmp', home: '/box/home', code: '/box/code' };
  const bin = folder();
  for (const name of ['go', 'cargo', 'cc', 'c++']) {
    writeFileSync(path.join(bin, process.platform === 'win32' ? `${name}.exe` : name), '', { mode: 0o755 });
  }
  const before = process.env.PATH;
  t.after(() => {
    process.env.PATH = before;
  });
  process.env.PATH = bin;
  const said = (id, file, home = '.') => {
    const { env, build, steps } = callOf(id, { box, root: '/repo', files: [], file, home });
    return { env, build: build[0][1].join(' '), run: steps[0][1].join(' '), cwd: steps[0][2]?.replaceAll('\\', '/') };
  };
  const golang = said('go', 'web/delamain_attack_test.go');
  assert.match(golang.build, /^test -c -o /u);
  assert.match(golang.run, /^-test\.run \^TestDelamainAttack\$ -test\.v/u);
  assert.deepEqual([golang.env.GOPROXY, golang.cwd], ['off', '/box/code/web']);
  const rust = said('rust', 'crates/a/tests/delamain_attack.rs', 'crates/a');
  assert.match(rust.build, /^test --offline --test delamain_attack --no-run$/u);
  assert.match(rust.run, /--nocapture$/u);
  assert.equal(rust.cwd, '/box/code/crates/a');
  assert.match(said('c', 'delamain_attack.c').build, /^-std=c17 .*delamain_attack\.c -o /u);
  assert.match(said('cpp', 'delamain_attack.cpp').build, /^-std=c\+\+20 /u);
  assert.throws(() => callOf('python', { box, root: '/repo', file: 'a.py' }), /Python is not installed/u);
});

test('the packages of every part of the project are found', () => {
  const root = repo({ 'web/package.json': '{}', 'web/node_modules/a/index.js': '' });
  assert.deepEqual(moduleFolders(root, ['web/package.json']).slice(0, 1), [path.join(root, 'web', 'node_modules')]);
});

test('a node_modules that git brings along as a link opens no other folder', () => {
  const root = repo({ 'web/package.json': '{}' });
  const outside = folder();
  symlinkSync(outside, path.join(root, 'web', 'node_modules'), 'junction');
  const files = ['web/package.json', 'web/node_modules'];
  assert.ok(moduleFolders(root, files).includes(outside), 'a link of this computer is followed');
  const found = moduleFolders(root, files, ['web/node_modules']);
  assert.deepEqual([found.includes(outside), found.includes(path.join(root, 'web', 'node_modules'))], [false, false]);
});

test('the input that broke a guard comes without the words of the test runner', () => {
  const fromRust =
    'running 1 test\nBROKEN "/b/.."\ndelamain_attack --- FAILED\n\nfailures:\n\ntest result: FAILED. 0 passed\n';
  assert.equal(readRun({ code: 101, out: fromRust, err: '' }).input, '"/b/.."');
  const fromGo =
    '=== RUN   TestDelamainAttack\nBROKEN "a/../b"\n    delamain_attack_test.go:40: stop\n--- FAIL: TestDelamainAttack (0.01s)\nFAIL\n';
  assert.equal(readRun({ code: 1, out: fromGo, err: '' }).input, '"a/../b"');
});
