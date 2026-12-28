import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isProduct, packWaysOf, waysIn, waysOf } from './architecture-ways.mjs';
import { LEXES, maskOf } from './code-mask.mjs';
import { PACKS } from '../stacks.mjs';
import { PACK_WAYS, TEMPLATES, WAYS } from '../stacks-ways.mjs';

const FOLDER = new URL('../../fixtures/ways/', import.meta.url);
const FIXTURES = readdirSync(FOLDER).map((name) => {
  const [language, ...rest] = name.replace(/\.fixture$/u, '').split('.');
  return { language, file: rest.join('.'), text: readFileSync(new URL(name, FOLDER), 'utf8') };
});

const shape = (text) => text.split('\n').map((line) => line.length);
const marked = (text) =>
  text
    .split('\n')
    .flatMap((line, at) => [...line.matchAll(/way: (\w+)/gu)].map(([, way]) => `${at + 1} ${way}`))
    .toSorted();
const seen = ({ file, text }) =>
  waysIn(file, text)
    .flatMap(({ way, lines }) => lines.map((line) => `${line} ${way}`))
    .toSorted();

for (const fixture of FIXTURES) {
  test(`${fixture.language}: the ways in and the dangerous calls of ${fixture.file} are the marked lines alone`, () => {
    assert.deepEqual(seen(fixture), marked(fixture.text));
  });
}

test('each standards pack has its ways, a fixture that shows them and one that must stay quiet', () => {
  assert.deepEqual(Object.keys(PACK_WAYS).toSorted(), PACKS.map((pack) => pack.id).toSorted());
  for (const { languages } of PACKS) {
    for (const language of languages) {
      const id = { 'C++': 'cpp', 'Protocol Buffers': 'protobuf' }[language] ?? language.toLowerCase();
      const own = FIXTURES.filter((one) => one.language === id);
      assert.ok(
        own.some((one) => marked(one.text).length > 0),
        `${language} shows a way in`,
      );
      assert.ok(
        own.some((one) => marked(one.text).length === 0),
        `${language} stays quiet`,
      );
    }
  }
  const used = new Set([...Object.values(PACK_WAYS), TEMPLATES].flatMap((pack) => pack.rules.map((rule) => rule.way)));
  assert.deepEqual([...used].toSorted(), Object.keys(WAYS).toSorted());
});

test('the table of the docs says for each language what its rules look for', () => {
  const packs = ['javascript', 'python', 'go', 'rust', 'cpp', 'protobuf'];
  const doc = readFileSync(new URL('../../../../docs/STACKS.md', import.meta.url), 'utf8');
  const rows = [
    ...doc
      .slice(doc.indexOf('| What is found'))
      .split('\n\n')[0]
      .matchAll(/^\|(.+)\|$/gmu),
  ]
    .slice(2)
    .map(([, row]) => row.split('|').map((cell) => cell.trim()));
  const table = rows.map(([name, ...cells]) => [name, cells.map((cell) => cell === 'yes')]);
  const looked = Object.entries(WAYS).map(([way, { name }]) => [
    name,
    packs.map((pack) => PACK_WAYS[pack].rules.some((rule) => rule.way === way)),
  ]);
  assert.deepEqual(table, looked);
});

test('a mask keeps every line and column of the text', () => {
  for (const { file, text } of FIXTURES) {
    const { code, bare } = maskOf(text, packWaysOf(file).lex);
    assert.deepEqual(shape(code), shape(text), file);
    assert.deepEqual(shape(bare), shape(text), file);
  }
  assert.equal(maskOf("a('x y') // z", LEXES.script).code, "a('   ')     ");
  assert.equal(maskOf('"open', LEXES.script).code, '"    ');
});

test('tests, fixtures, copied code and generated code are no way into the product', () => {
  const left = [
    'src/server.test.mjs',
    'pkg/server_test.go',
    'tests/app.py',
    'test_app.py',
    'app/conftest.py',
    'src/calc_test.cpp',
    'fixtures/server.mjs',
    'node_modules/x/index.js',
    'third_party/zlib/inflate.c',
    'api/users.pb.go',
    'types/node.d.ts',
  ];
  assert.deepEqual(left.filter(isProduct), []);
  assert.ok(isProduct('src/server.mjs') && isProduct('src/testament.py'));
});

test('the ways of a repo name their part, mark the tools of the developers and say what was not read', () => {
  const texts = new Map([
    ['src/serve.mjs', 'createServer(run);\n\ncreateServer(run);\nprocess.argv;process.env.A;\nprocess.argv;\n'],
    ['src/serve.test.mjs', 'createServer(run);\n'],
    ['tools/make.py', 'import os\nos.system("make")\n'],
    ['loose.go', 'package main\nfunc f() { net.Listen("tcp", ":1") }\n'],
    ['src/Main.java', 'class Main {}'],
    ['examples/hello.py', 'open(name)\n'],
    ['scripts/make.py', 'open(name)\n'],
    ['src/lib.min.js', 'eval(text)\n'],
    ['src/page.css', 'a {}'],
    ['src/note.md', 'Note'],
  ]);
  const files = [
    { path: 'src/serve.mjs', part: 'Server' },
    { path: 'src/serve.test.mjs', part: 'Server' },
    { path: 'src/Main.java', part: 'Server' },
    { path: 'src/page.css', part: 'Server' },
    { path: 'src/note.md', part: 'Server' },
    { path: 'tools/make.py', part: 'Tools' },
    { path: 'scripts/make.py', part: 'Server' },
  ];
  const { found, unread } = waysOf({ tracked: [...texts.keys()], texts, files, support: ['Tools'], drawn: true });
  assert.deepEqual(
    found.map(({ way, side, file, lines, part, dev, quiet }) => [
      way,
      side,
      file,
      lines,
      part,
      dev ?? false,
      quiet ?? false,
    ]),
    [
      ['port', 'in', 'loose.go', [2], null, false, false],
      ['port', 'in', 'src/serve.mjs', [1, 3], 'Server', false, false],
      ['args', 'in', 'src/serve.mjs', [4], 'Server', false, false],
      ['file', 'in', 'examples/hello.py', [1], null, true, false],
      ['file', 'in', 'scripts/make.py', [1], 'Server', false, false],
      ['env', 'in', 'src/serve.mjs', [4], 'Server', false, true],
      ['shell', 'danger', 'tools/make.py', [2], 'Tools', true, false],
    ],
  );
  assert.deepEqual(unread, [{ ext: '.java', files: 1 }]);
});
