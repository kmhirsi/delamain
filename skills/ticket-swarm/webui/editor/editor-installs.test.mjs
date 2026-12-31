import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { checked, each, fromTheNet } from './editor-download.mjs';
import { serverInstalls } from './editor-installs.mjs';
import { languageHub } from './editor-language.mjs';
import { LANGUAGES, languageIdOf, languageOf } from './editor-languages.mjs';
import { componentProps } from './editor-props.mjs';
import { typeOf, withTypes } from './editor-rows.mjs';
import { placeOf, tarRows, unpack } from './editor-unpack.mjs';

const LOCK = JSON.parse(readFileSync(new URL('servers.lock.json', import.meta.url), 'utf8'));
const LSP = pathToFileURL(path.join(import.meta.dirname, 'editor-lsp.mjs')).href;
const OFFICIAL = new Set([
  'registry.npmjs.org',
  'github.com',
  'raw.githubusercontent.com',
  'releases.hashicorp.com',
  'download.eclipse.org',
  'api.nuget.org',
]);
const SERVER = `
import(${JSON.stringify(LSP)}).then(({ framed, framer }) => {
  const say = (id, result) => process.stdout.write(framed({ id, result }));
  process.stdin.on('data', framer(({ id, method }) => {
    if (method === 'initialize') {
      say(id, { capabilities: { hoverProvider: true } });
    } else if (id !== undefined) {
      say(id, { contents: 'VERSION' });
    }
  }));
});
`;

function tarOf(files) {
  const rows = Object.entries(files).map(([name, text]) => {
    const body = Buffer.from(text);
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write('0000644', 100);
    head.write(body.length.toString(8).padStart(11, '0'), 124);
    head.write('0', 156);
    return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  });
  return gzipSync(Buffer.concat([...rows, Buffer.alloc(1024)]));
}

const sumOf = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

function release(version, text = SERVER) {
  const bytes = tarOf({ 'package/langserver.index.js': text.replace('VERSION', version) });
  const url = `https://registry.npmjs.org/pyright/-/pyright-${version}.tgz`;
  const file = { url, bytes: bytes.length, sum: sumOf(bytes), kind: 'tgz', into: 'node_modules/pyright', strip: 1 };
  return { lock: { ...LOCK, python: { version, files: [file] } }, bytes };
}

const given =
  (bytes) =>
  async (_url, { heard }) => {
    heard(bytes.length);
    return bytes;
  };

function places(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'editor-installs-'));
  const root = path.join(base, 'repo');
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  for (const dir of [root, home, bin]) {
    mkdirSync(dir);
  }
  const before = process.env.PATH;
  process.env.PATH = bin;
  const ends = [];
  t.after(async () => {
    await Promise.all(ends.map((end) => end()));
    process.env.PATH = before;
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { root, home, bin, ends, dir: path.join(home, '.claude', 'swarm', 'language-servers', 'python') };
}

const python = LANGUAGES.find(({ id }) => id === 'python');

async function install(made, id = 'python') {
  await made.start(id);
  await made.settled(id);
  return made.briefOf(python);
}

test('an installed server is kept in the home folder, starts, and helps without the network', async (t) => {
  const { root, home, dir, ends } = places(t);
  const { lock, bytes } = release('1.0.0');
  const made = serverInstalls({ root, home, lock, source: given(bytes) });
  assert.equal(made.installed(python, root), null);
  const brief = await install(made);
  assert.equal(brief.job, null);
  assert.equal(brief.kept.version, '1.0.0');
  assert.equal(readdirSync(root).length, 0);
  assert.equal(readdirSync(dir).length, 1);

  const later = serverInstalls({ root, home, lock, source: () => assert.fail('It asked the network.') });
  const hub = languageHub({ root, home, trusted: () => true, installs: later });
  ends.push(() => hub.close());
  const full = path.join(root, 'a.py');
  writeFileSync(full, 'x = 1\n');
  const { answer } = await hub.ask({ what: 'hover', file: 'a.py', full, at: { line: 0, character: 0 } });
  assert.deepEqual(answer.contents, '1.0.0');
});

test('a download that differs from the pinned checksum leaves nothing behind', async (t) => {
  const { root, home, dir } = places(t);
  const { lock } = release('1.0.0');
  const made = serverInstalls({ root, home, lock, source: given(Buffer.from('other')) });
  const { job, kept } = await install(made);
  assert.match(job.error, /registry\.npmjs\.org .* checksum differs\. Nothing was installed\./u);
  assert.equal(kept, null);
  assert.deepEqual(readdirSync(dir), []);
});

test('a server that does not start is not kept, and says why', async (t) => {
  const { root, home, dir } = places(t);
  const { lock, bytes } = release('1.0.0', "console.error('No module found'); process.exit(1);");
  const made = serverInstalls({ root, home, lock, source: given(bytes) });
  const { job } = await install(made);
  assert.equal(job.error, 'It ended: No module found Nothing was installed.');
  assert.deepEqual(readdirSync(dir), []);
});

const endless = (_url, { signal }) =>
  new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

test('cancel stops a download and leaves nothing behind', async (t) => {
  const { root, home, dir } = places(t);
  const { lock } = release('1.0.0');
  const made = serverInstalls({ root, home, lock, source: endless });
  await made.start('python');
  assert.equal((await made.briefOf(python)).job.phase, 'downloading');
  await made.cancel('python');
  assert.equal((await made.briefOf(python)).job, null);
  assert.deepEqual(readdirSync(dir), []);
});

test('an update replaces the old version, and remove deletes the server', async (t) => {
  const { root, home, dir } = places(t);
  const old = release('1.0.0');
  await install(serverInstalls({ root, home, lock: old.lock, source: given(old.bytes) }));
  const next = release('2.0.0');
  const made = serverInstalls({ root, home, lock: next.lock, source: given(next.bytes) });
  assert.equal((await made.briefOf(python)).kept.old, true);
  const told = [];
  made.onChange((id) => told.push(id));
  const { kept } = await install(made);
  assert.deepEqual([kept.version, kept.old], ['2.0.0', false]);
  assert.equal(readdirSync(dir).length, 1);
  await made.remove('python');
  assert.deepEqual(readdirSync(dir), []);
  assert.deepEqual(told, ['python', 'python']);
});

test('what a stopped Delamain left half made is not used, and is cleared', async (t) => {
  const { root, home, dir } = places(t);
  const { lock } = release('1.0.0');
  const half = path.join(dir, '1.0.0-half');
  mkdirSync(half, { recursive: true });
  writeFileSync(path.join(half, 'delamain.json'), JSON.stringify({ state: 'making', pid: 2 ** 30 }));
  const made = serverInstalls({ root, home, lock });
  assert.equal(made.installed(python, root), null);
  for await (const ms of Array.from({ length: 50 }, () => 20)) {
    if (!existsSync(half)) {
      break;
    }
    await wait(ms);
  }
  assert.equal(existsSync(half), false);
});

const onPath = (bin, name, text) => {
  const script = path.join(bin, `${name}.js`);
  writeFileSync(script, text);
  if (process.platform === 'win32') {
    writeFileSync(path.join(bin, `${name}.cmd`), `@"%~dp0\\${name}.js" %*\r\n`);
  } else {
    writeFileSync(path.join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`, { mode: 0o755 });
  }
};

const rowOf = async (hub) => (await hub.list()).find(({ id }) => id === 'python');

test('a server on the PATH wins, and the one of Delamain helps when it does not start', async (t) => {
  const { root, home, bin, ends } = places(t);
  const { lock, bytes } = release('of Delamain');
  const made = serverInstalls({ root, home, lock, source: given(bytes) });
  await install(made);
  onPath(bin, 'pyright-langserver', SERVER.replace('VERSION', 'of the owner'));
  const full = path.join(root, 'a.py');
  writeFileSync(full, 'x = 1\n');
  const question = { what: 'hover', file: 'a.py', full, at: { line: 0, character: 0 } };

  const first = languageHub({ root, home, trusted: () => true, installs: made });
  assert.equal((await first.ask(question)).answer.contents, 'of the owner');
  assert.equal((await rowOf(first)).state, 'path');
  await first.close();

  onPath(bin, 'pyright-langserver', "console.error('It is broken'); process.exit(1);");
  const second = languageHub({ root, home, trusted: () => true, installs: made });
  ends.push(() => second.close());
  await second.ask(question);
  const row = await rowOf(second);
  assert.deepEqual([row.state, row.sick, row.why], ['installed', 'pyright-langserver', 'It ended: It is broken']);
  assert.equal((await second.ask(question)).answer.contents, 'of Delamain');
});

test('a second press starts no second install', async (t) => {
  const { root, home, dir } = places(t);
  const { lock, bytes } = release('1.0.0');
  let asked = 0;
  const source = (...all) => {
    asked += 1;
    return given(bytes)(...all);
  };
  const made = serverInstalls({ root, home, lock, source });
  await Promise.all([made.start('python'), made.start('python')]);
  await made.settled('python');
  assert.deepEqual([asked, readdirSync(dir).length], [1, 1]);
});

test('a file opened from another device starts no program', async (t) => {
  const { root, home, bin, ends } = places(t);
  const mark = path.join(home, 'started');
  onPath(bin, 'rust-analyzer', `require('node:fs').writeFileSync(${JSON.stringify(mark)}, 'x');`);
  const hub = languageHub({ root, home, trusted: () => true, installs: serverInstalls({ root, home }) });
  ends.push(() => hub.close());
  const { status } = await hub.describe('a.rs', { probing: false });
  assert.deepEqual([status.id, existsSync(mark)], ['rust', false]);
  await hub.describe('a.rs');
  assert.equal(existsSync(mark), true);
});

test('a missing toolchain is named and never installed', async (t) => {
  const { root, home } = places(t);
  const made = serverInstalls({ root, home, source: () => assert.fail('It asked the network.') });
  await assert.rejects(made.start('go'), /needs Go first\. Delamain does not install it\./u);
  await assert.rejects(made.start('ruby'), /nothing to install/u);
});

test('the answer for a language is kept for the next start', async (t) => {
  const { root, home } = places(t);
  serverInstalls({ root, home }).answer('python', 'never');
  const made = serverInstalls({ root, home });
  assert.equal((await made.briefOf(python)).answer, 'never');
  made.answer('python', 'ask');
  assert.equal((await made.briefOf(python)).answer, null);
  assert.throws(() => made.answer('python', 'always'), /no such answer/u);
});

test('each offer is pinned to files of an official source with a checksum', () => {
  for (const { id, offer } of LANGUAGES.filter((one) => one.offer)) {
    assert.ok(LOCK[id]?.version, id);
    assert.ok(offer.module || LOCK[id].files.length > 0, id);
    for (const { url, sum, bytes } of LOCK[id].files) {
      assert.ok(url.startsWith('https://') && OFFICIAL.has(new URL(url).host), url);
      assert.match(sum, /^sha(?:256|512)-[\w+/]+=*$/u, url);
      assert.ok(bytes > 0, url);
    }
  }
});

test('no file of an archive leaves its folder', async () => {
  for (const name of ['../a', 'x/../../a', '/etc/a', 'C:\\a', 'x\\..\\..\\a', 'a:b']) {
    assert.throws(() => placeOf('/base', name, 0), /leads out of its folder/u, name);
  }
  assert.equal(placeOf('base', 'package/lib/a.js', 1), path.join('base', 'lib', 'a.js'));
  assert.equal(placeOf('base', 'package', 1), null);
  await assert.rejects(
    unpack(tarOf({ '../../evil.js': 'x' }), { kind: 'tgz', dir: tmpdir() }),
    /leads out of its folder/u,
  );
  const cut = gunzipSync(tarOf({ a: 'word' })).subarray(0, 514);
  assert.throws(() => Array.from(tarRows(cut)), /ends too early/u);
});

test('a download says which host failed', async () => {
  const { signal } = new AbortController();
  await assert.rejects(
    fromTheNet('http://127.0.0.1:1/a', { signal, heard: () => {}, max: 1 }),
    /^Error: 127\.0\.0\.1:1 could not be reached\. Check the connection\.$/u,
  );
  assert.throws(() => checked(Buffer.from('a'), { url: 'https://github.com/a', sum: 'sha256-x' }), /github\.com/u);
  const seen = [];
  await each([1, 2, 3, 4, 5, 6, 7, 8], async (one) => seen.push(one));
  assert.equal(seen.length, 8);
});

test('a file finds its language by its ending or its name', () => {
  assert.equal(languageOf('api/Dockerfile').id, 'docker');
  assert.equal(languageOf('Dockerfile.dev').id, 'docker');
  assert.equal(languageIdOf('web/App.vue'), 'vue');
  assert.equal(languageIdOf('main.tfvars'), 'terraform-vars');
  assert.equal(languageOf('LICENSE'), null);
});

test('the props of a Vue and a Svelte component are read with their docs', () => {
  assert.equal(
    componentProps(
      '<script setup>\ndefineProps<{\n  /** The words. */\n  title: string;\n  on: () => void;\n}>();\n</script>',
    ),
    'defineProps<{\n  /** The words. */\n  title: string;\n  on: () => void;\n}>()',
  );
  assert.equal(
    componentProps('interface Props {\n  a: number;\n}\nconst p = defineProps<Props>();'),
    'interface Props {\n  a: number;\n}',
  );
  assert.equal(
    componentProps('  /** The words. */\n  export let text: string;\n  let other = 1;\n'),
    '/** The words. */\nexport let text: string;',
  );
  assert.equal(componentProps('<template><p /></template>'), null);
});

test('a row of the list has the type that the server gives late', async () => {
  assert.equal(typeOf('charAt', { detail: '(method) charAt(pos: number): string' }), '(pos: number): string');
  assert.equal(typeOf('cents', { documentation: { value: '```python\ncents: int\n```' } }), 'int');
  assert.equal(typeOf('sale?', { detail: '(property) sale?: boolean' }), 'boolean');
  assert.equal(typeOf('group', { documentation: { value: '```python\nundefined\n```' } }), '');
  assert.equal(typeOf('x', { detail: '(property) x: undefined' }), 'undefined');
  const rows = await withTypes([{ label: 'a' }, { label: 'b' }], async (one) =>
    one.label === 'a' ? { detail: 'a: number' } : new Promise(() => {}),
  );
  assert.deepEqual(rows, [{ label: 'a', type: 'number' }, { label: 'b' }]);
  const many = Array.from({ length: 300 }, (_, i) => ({ label: `n${i}`, sortText: String(999 - i) }));
  const typed = await withTypes(many, async () => ({ detail: 'int' }));
  assert.deepEqual([typed.filter((one) => one.type).length, typed[0].type, typed[299].type], [200, undefined, 'int']);
});
