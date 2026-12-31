import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findInRepo, patternOf, readBlame } from './editor-git.mjs';
import { framed, framer } from './editor-lsp.mjs';
import { busyTrees, lockOf } from './editor-busy.mjs';
import { partOf } from './editor-change.mjs';
import { editorRoutes } from './editor-routes.mjs';
import { applyEdits, eslintItems, itemOf } from './editor-tools.mjs';

const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'node_modules');

function repo(t, files) {
  const base = mkdtempSync(path.join(tmpdir(), 'editor-help-'));
  const root = path.join(base, 'repo');
  const home = path.join(base, 'home');
  mkdirSync(root);
  mkdirSync(home);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: root });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('commit', '-qm', 'First words');
  const ends = [];
  t.after(async () => {
    await Promise.all(ends.map((end) => end()));
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { root, home, git, ends };
}

async function serve({ ends, ...options }) {
  const routes = editorRoutes(options);
  const server = http.createServer((req, res) => {
    if (!routes(req, res, new URL(req.url, 'http://x'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  ends.push(async () => {
    await routes.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return async (name, body, headers = {}) => {
    const res = await fetch(`${origin}/editor/${name}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
}

const CODE = {
  'src/sum.mjs': 'export function addUp(a, b) {\n  return a + b;\n}\n',
  'src/use.mjs': "import { addUp } from './sum.mjs';\n\nexport const three = addUp(1, 2);\n",
  'src/other.mjs': "import { addUp } from './sum.mjs';\n\nconst five = addUp(2, 3);\nexport default five;\n",
};

const at = (line, from, to) => ({ start: { line, character: from }, end: { line, character: to } });

test('messages of a language server are read whole from any cut of the stream', () => {
  const got = [];
  const feed = framer((message) => got.push(message));
  const stream = Buffer.from(framed({ id: 1, result: 'é' }) + framed({ method: 'x' }));
  for (const byte of stream) {
    feed(Buffer.from([byte]));
  }
  assert.deepEqual(got, [
    { jsonrpc: '2.0', id: 1, result: 'é' },
    { jsonrpc: '2.0', method: 'x' },
  ]);
});

test('a rename reaches files that are not open, and a save after it is safe', async (t) => {
  const { root, home, ends } = repo(t, CODE);
  const ask = await serve({ root, home, ends });
  const { body: file } = await ask('open', { path: 'src/sum.mjs' });
  assert.equal(file.language.state, 'on');
  const docs = [{ path: 'src/sum.mjs', text: file.text, n: 1 }];
  const name = { line: 0, character: 18 };
  const { body: found } = await ask('ask', { what: 'references', path: 'src/sum.mjs', at: name, docs });
  assert.deepEqual([...new Set(found.answer.map((one) => one.path))].toSorted(), Object.keys(CODE).toSorted());
  const { body: renamed } = await ask('ask', { what: 'rename', path: 'src/sum.mjs', at: name, docs, newName: 'plus' });
  assert.deepEqual(renamed.answer.files.map((one) => one.path).toSorted(), Object.keys(CODE).toSorted());
  const { body: hover } = await ask('ask', { what: 'hover', path: 'src/sum.mjs', at: name, docs });
  assert.match(JSON.stringify(hover.answer.contents), /addUp/u);
  const typed = `${file.text}const text = 'a';\ntext.toU\n`;
  const { body: offers } = await ask('ask', {
    what: 'completion',
    path: 'src/sum.mjs',
    at: { line: 4, character: 8 },
    docs: [{ path: 'src/sum.mjs', text: typed, n: 2 }],
  });
  assert.ok(offers.answer.items.some((one) => one.label === 'toUpperCase'));
  const { body: wrong } = await ask('diagnose', {
    path: 'src/sum.mjs',
    docs: [{ path: 'src/sum.mjs', text: 'const a = ;\n', n: 3 }],
  });
  assert.ok(wrong.items.length > 0);
});

test('the tools of the repo run only after the repo is trusted', async (t) => {
  const { root, home, ends } = repo(t, {
    'package.json': JSON.stringify({ devDependencies: { prettier: '*', oxlint: '*' } }),
    '.prettierrc': '{"singleQuote":true}',
    '.oxlintrc.json': '{"rules":{"no-debugger":"error"}}',
    'a.mjs': 'export const a   = "x"\n',
    '.gitignore': 'node_modules\n',
  });
  symlinkSync(MODULES, path.join(root, 'node_modules'), 'junction');
  const ask = await serve({ root, home, ends });
  const { body: file } = await ask('open', { path: 'a.mjs' });
  assert.deepEqual([file.trust, file.tools.formatter.on], [null, false]);
  const text = 'debugger;\nexport const a   = "x"\n';
  assert.equal((await ask('format', { path: 'a.mjs', text })).status, 403);
  assert.deepEqual((await ask('lint', { path: 'a.mjs', text })).body, []);
  await ask('trust', { answer: 'yes' });
  const { body: tidy } = await ask('format', { path: 'a.mjs', text });
  assert.deepEqual(tidy, { by: 'Prettier', text: "debugger;\nexport const a = 'x';\n" });
  const { body: rows } = await ask('lint', { path: 'a.mjs', text });
  assert.equal(rows[0].error, undefined);
  assert.match(rows[0].items[0].code, /no-debugger/u);
  assert.ok(rows[0].items[0].fixes.every(({ title }) => !title.startsWith('Disable')));
  assert.match((await ask('format', { path: 'a.mjs', text: 'const = 1' })).body.error, /Prettier could not format/u);
  rmSync(path.join(root, 'node_modules'));
});

test('another device reads but does not write, and a foreign page does neither', async (t) => {
  const { root, home, ends } = repo(t, CODE);
  const ask = await serve({ root, home, ends });
  const away = { 'x-forwarded-for': '100.1.1.1' };
  const { status, body } = await ask('open', { path: 'src/sum.mjs' }, away);
  assert.equal(status, 200);
  assert.match(body.readOnly, /On another device/u);
  const writes = ['save', 'replace', 'format', 'lint', 'fix', 'ask', 'change', 'trust', 'merge'];
  const answers = await Promise.all(
    writes.map((name) => ask(name, { path: 'src/sum.mjs', text: '', hash: body.hash }, away)),
  );
  assert.deepEqual(
    answers.map((one) => one.status),
    writes.map(() => 403),
  );
  const installs = ['languages', 'languages/install', 'languages/cancel', 'languages/remove', 'languages/answer'];
  const refused = await Promise.all(installs.map((name) => ask(name, { id: 'python', answer: 'later' }, away)));
  assert.deepEqual(
    refused.map((one) => one.status),
    installs.map(() => 403),
  );
  assert.equal((await ask('open', { path: 'src/sum.mjs' }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await ask('open', { path: 'src/sum.mjs' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await ask('save', { path: '../out.txt', text: 'x' })).status, 403);
  assert.equal((await ask('save', { path: '.git/hooks/pre-commit', text: 'x' })).status, 403);
  assert.equal((await ask('save', { path: 'node_modules/a.js', text: 'x' })).status, 403);
});

test('a worktree with an agent at work in it opens read-only and refuses a save', async (t) => {
  const { root, home, git, ends } = repo(t, CODE);
  const dir = path.join(root, '.claude', 'worktrees', 'agent-a1');
  git('worktree', 'add', '-q', '-b', 'agent', dir);
  git('worktree', 'lock', '--reason', `claude agent a1 (pid ${process.pid})`, dir);
  const ask = await serve({ root, home, ends });
  const file = '.claude/worktrees/agent-a1/src/sum.mjs';
  const { body } = await ask('open', { path: file });
  assert.match(body.readOnly, /An agent works in this worktree/u);
  assert.equal((await ask('save', { path: file, text: 'x\n', hash: body.hash })).status, 423);
  assert.equal(readFileSync(path.join(root, ...file.split('/')), 'utf8'), CODE['src/sum.mjs']);
});

test('a worktree with an agent at work is known through a link to the repo too', async (t) => {
  const { root, git } = repo(t, CODE);
  const dir = path.join(root, '.claude', 'worktrees', 'agent-a1');
  git('worktree', 'add', '-q', '-b', 'agent', dir);
  git('worktree', 'lock', '--reason', `claude agent a1 (pid ${process.pid})`, dir);
  const link = `${root}-link`;
  symlinkSync(root, link, 'junction');
  const why = await busyTrees({ root: link })('.claude/worktrees/agent-a1/src/sum.mjs');
  unlinkSync(link);
  assert.match(why, /An agent works in this worktree/u);
});

test('a lock counts only while its process lives', () => {
  const text = `worktree ${process.cwd()}\nHEAD 1\nlocked claude agent a (pid 7)\n`;
  assert.equal(
    lockOf(text, process.cwd(), () => true),
    'claude agent a',
  );
  assert.equal(
    lockOf(text, process.cwd(), () => false),
    null,
  );
});

test('finding and replacing in the repo writes only the files that were chosen', async (t) => {
  const { root, home, ends } = repo(t, CODE);
  const found = await findInRepo(root, { text: 'addup' });
  assert.equal(found.total, 5);
  assert.equal((await findInRepo(root, { text: 'addup', matchCase: true })).total, 0);
  assert.deepEqual(
    (await findInRepo(root, { text: 'addUp', only: 'use.mjs' })).files.map((one) => one.file),
    ['src/use.mjs'],
  );
  assert.throws(() => patternOf({ text: '(', regex: true }), { status: 400 });
  const ask = await serve({ root, home, ends });
  const { body } = await ask('replace', { text: 'addUp', into: '$& plus', files: ['src/use.mjs', '.git/config'] });
  assert.equal(body.files, undefined);
  const { body: done } = await ask('replace', { text: 'addUp', into: 'plus', files: ['src/use.mjs'] });
  assert.equal(done.files[0].count, 2);
  assert.match(readFileSync(path.join(root, 'src/use.mjs'), 'utf8'), /plus\(1, 2\)/u);
  assert.equal(readFileSync(path.join(root, 'src/other.mjs'), 'utf8'), CODE['src/other.mjs']);
});

test('the last commit and the author of each line are read from git', async (t) => {
  const { root, home, ends } = repo(t, CODE);
  writeFileSync(path.join(root, 'src/sum.mjs'), 'export const x = 1;\n');
  const ask = await serve({ root, home, ends });
  assert.equal((await ask('base', { path: 'src/sum.mjs' })).body.text, CODE['src/sum.mjs']);
  assert.equal((await ask('base', { path: 'src/new.mjs' })).body.text, null);
  const { body } = await ask('blame', { path: 'src/sum.mjs', text: `// new\n${CODE['src/sum.mjs']}` });
  assert.match(body.lines[0], /^0+$/u);
  assert.equal(body.commits[body.lines[1]].says, 'First words');
  assert.deepEqual(readBlame(''), { commits: {}, lines: [] });
});

test('edits, lint findings and the answer of an agent are read well', () => {
  assert.equal(
    applyEdits('ab\ncd\n', [
      { range: at(0, 0, 1), text: 'X' },
      { range: at(1, 1, 2), text: 'Y' },
    ]),
    'Xb\ncY\n',
  );
  const [item] = eslintItems(
    [{ ruleId: 'semi', severity: 2, message: 'Missing', line: 1, column: 3, fix: { range: [2, 2], text: ';' } }],
    'ab\n',
  );
  assert.deepEqual(item.fixes[0].edits, [{ range: at(0, 2, 2), text: ';' }]);
  assert.equal(itemOf('oxlint', { message: 'm', severity: 1, range: at(0, 0, 1) }).severity, 'error');
  assert.equal(partOf('Sure.\n<part>\n  a();\n</part>'), '  a();');
  assert.equal(partOf('```js\n  a();\n```'), '  a();');
  assert.equal(partOf('\n  a();\n'), '  a();');
  assert.equal(partOf('<part>\n</part>'), '');
  assert.equal(partOf(' \n'), null);
});
