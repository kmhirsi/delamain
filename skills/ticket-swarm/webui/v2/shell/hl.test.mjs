import assert from 'node:assert/strict';
import { test } from 'node:test';
import { langName, langOf, langOfFile, lines, tokens } from './hl.mjs';

const typed = (code, lang) =>
  tokens(code, lang)
    .filter((t) => t.type)
    .map((t) => `${t.type}:${t.text}`);

test('a language name or a file name gives the grammar that colours it', () => {
  assert.equal(langOf('JavaScript'), 'js');
  assert.equal(langOf('ts'), 'js');
  assert.equal(langOf('bash'), 'sh');
  assert.equal(langOf('powershell'), 'ps');
  assert.equal(langOf('rust'), 'clike');
  assert.equal(langOf('klingon'), 'text');
  assert.equal(langOf(''), 'text');
  assert.equal(langOfFile('skills/a/view.py'), 'py');
  assert.equal(langOfFile('C:\\repo\\shell\\talk.mjs'), 'js');
  assert.equal(langOfFile('Dockerfile'), 'sh');
  assert.equal(langOfFile('LICENSE'), 'text');
  assert.equal(langName('ps1'), 'PowerShell');
  assert.equal(langName('ts'), 'TypeScript');
  assert.equal(langName('zig'), 'ZIG');
  assert.equal(langName(''), 'Text');
});

test('JavaScript marks comments, strings, keywords, numbers, calls and properties', () => {
  const got = typed("const a = fold(x.rows, 6); // 'no'\nreturn `t ${a}`;", 'js');
  assert.deepEqual(got, ['k:const', 'f:fold', 'p:rows', 'n:6', "c:// 'no'", 'k:return', 's:`t ${a}`']);
});

test('a Bash line marks the command, its flags, variables and strings', () => {
  const got = typed('npm run test:unit -- --only "a b" | grep -c $HOME # done', 'sh');
  assert.deepEqual(got, ['f:npm', 'o:--', 'o:--only', 's:"a b"', 'f:grep', 'o:-c', 'v:$HOME', 'c:# done']);
});

test('a PowerShell line marks cmdlets, parameters, variables and strings', () => {
  const got = typed("Get-ChildItem -Recurse $env:TEMP | Select-Object -First 3 'x'", 'ps');
  assert.deepEqual(got, [
    'f:Get-ChildItem',
    'o:-Recurse',
    'v:$env:TEMP',
    'f:Select-Object',
    'o:-First',
    'n:3',
    "s:'x'",
  ]);
});

test('JSON tells a key from a string value', () => {
  assert.deepEqual(typed('{"name": "delamain", "n": 2, "ok": true}', 'json'), [
    'p:"name"',
    's:"delamain"',
    'p:"n"',
    'n:2',
    'p:"ok"',
    'n:true',
  ]);
});

test('the text of the tokens is the code, whole and in order', () => {
  const code = 'def f(a):\n    """doc"""\n    return a + 1  # one\n';
  for (const lang of ['py', 'js', 'sh', 'ps', 'css', 'html', 'yaml', 'md', 'diff', 'clike', 'text']) {
    assert.equal(
      tokens(code, lang)
        .map((t) => t.text)
        .join(''),
      code,
      lang,
    );
  }
  assert.deepEqual(tokens('', 'js'), []);
});

test('lines keep a token that spans lines on each line it covers', () => {
  const rows = lines('a /* one\ntwo */ b\r\n', 'js');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], [
    { type: null, text: 'a ' },
    { type: 'c', text: '/* one' },
  ]);
  assert.deepEqual(rows[1], [
    { type: 'c', text: 'two */' },
    { type: null, text: ' b' },
  ]);
  assert.deepEqual(rows[2], []);
});

test('a text too long to colour comes back plain', () => {
  const long = 'const a = 1;\n'.repeat(20_000);
  assert.deepEqual(tokens(long, 'js'), [{ type: null, text: long }]);
});
