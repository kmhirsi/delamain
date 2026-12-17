import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { buildersOf, census, filesOf, literalsOf, rulesOf, WEIGHTS } from './census.mjs';
import { excludeOf } from './config.mjs';

const roots = [];

function repoOf(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'ui-census-'));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

after(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const kindsOf = (result, kind) => result.items.filter((item) => item.kind === kind);

describe('census of scripts', () => {
  test('finds a component, a function with markup', () => {
    const root = repoOf({
      'src/card.mjs': 'export function Card(title) {\n  return `<div class="card"><span>${title}</span></div>`;\n}\n',
    });
    const [component] = kindsOf(census(root), 'component');
    assert.equal(component.name, 'Card');
    assert.equal(component.file, 'src/card.mjs');
    assert.equal(component.line, 1);
    assert.equal(component.id, 'component:src/card.mjs:1:Card');
    assert.equal(component.weight, WEIGHTS.component);
  });

  test('finds a visual variant map', () => {
    const root = repoOf({
      'src/tones.mjs':
        "export const TONES = { ok: 'var(--green)', bad: 'var(--red)' };\nexport const paint = (el, tone) => (el.className = TONES[tone]);\n",
    });
    const [map] = kindsOf(census(root), 'variantMap');
    assert.equal(map.name, 'TONES');
    assert.equal(map.detail, '2 variants');
  });

  test('does not find a map that is not visual', () => {
    const root = repoOf({
      'src/dates.mjs': "export const MONTHS = ['jan', 'feb'];\nexport function Row() {\n  return '<div>x</div>';\n}\n",
    });
    assert.deepEqual(kindsOf(census(root), 'variantMap'), []);
  });

  test('does not take a tag in a doc comment as markup', () => {
    const root = repoOf({
      'src/doc.mjs':
        '/**\n * Wraps text in <p> and <span> for show.\n */\nexport function render(text) {\n  return text.trim();\n}\nconst el = { style: 1 };\n',
    });
    assert.deepEqual(kindsOf(census(root), 'component'), []);
  });

  test('does not take a regex named group as markup', () => {
    const root = repoOf({
      'src/date.mjs':
        'export function render(text) {\n  return /(?<mon>\\w+) (?<day>\\d+)/u.exec(text);\n}\nconst el = { style: 1 };\n',
    });
    assert.deepEqual(kindsOf(census(root), 'component'), []);
  });

  test('flags an inline style', () => {
    const root = repoOf({
      'src/inline.mjs':
        'export function Box() {\n  return `<div style="margin: 4px">x</div>`;\n}\nexport function setup(el) {\n  el.style.color = "red";\n}\n',
    });
    const names = kindsOf(census(root), 'inline').map((item) => item.name);
    assert.deepEqual(names, ['style="', '.style.color =']);
  });

  test('flags an arbitrary value in a utility class as a literal', () => {
    const root = repoOf({
      'src/tw.mjs': 'export function Chip() {\n  return \'<span class="p-[13px] text-[#fff]">x</span>\';\n}\n',
    });
    assert.deepEqual(
      kindsOf(census(root), 'literal').map((item) => item.detail),
      ['13px', '#fff'],
    );
  });

  test('finds a part built with a DOM builder helper, and the helper', () => {
    const text =
      "export const element = (tag) => document.createElement(tag);\nexport function badge(n) {\n  return element('span', n);\n}\n";
    assert.deepEqual([...buildersOf(text)], ['element']);
    const root = repoOf({ 'src/badge.mjs': text });
    assert.deepEqual(
      kindsOf(census(root), 'component').map((one) => one.name),
      ['badge'],
    );
  });

  test('does not take a named group in a replacement as markup', () => {
    const root = repoOf({
      'src/plain.mjs':
        "export const plain = (text) => text.replaceAll(/\\[(?<label>[^\\]]*)\\]/gu, '$<label> ');\nexport const Row = () => '<div></div>';\n",
    });
    assert.deepEqual(
      kindsOf(census(root), 'component').map((one) => one.name),
      ['Row'],
    );
  });

  test('finds a part made of another file part', () => {
    const root = repoOf({
      'src/dom.mjs': 'export const h = (tag) => document.createElement(tag);\n',
      'src/chip.mjs': "import { h } from './dom.mjs';\nexport function chip() {\n  return h('b');\n}\n",
      'src/list.mjs':
        "import { h } from './dom.mjs';\nimport { chip as pill } from './chip.mjs';\nexport const rule = () => h('hr');\nexport function list() {\n  return [pill(), pill()];\n}\n",
      'src/checks.mjs':
        "import { h } from './dom.mjs';\nexport const rule = () => h('hr');\nexport const checks = [chip('a')];\nfunction chip(n) {\n  return n;\n}\n",
    });
    const found = new Set(kindsOf(census(root), 'component').map((one) => `${one.file}#${one.name}`));
    assert.ok(found.has('src/list.mjs#list'));
    assert.ok(found.has('src/chip.mjs#chip'));
    assert.ok(!found.has('src/checks.mjs#checks'));
  });

  test('finds a visual map made as a Set, and counts its keys', () => {
    const root = repoOf({
      'src/dom.mjs': 'export const h = (tag) => document.createElement(tag);\n',
      'src/tones.mjs':
        "import { h } from './dom.mjs';\nexport const TONES = new Set(['ok', 'bad', 'idle']);\nexport const dot = (t) => h('i', TONES.has(t) ? t : 'idle');\n",
    });
    const [map] = kindsOf(census(root), 'variantMap');
    assert.equal(map.name, 'TONES');
    assert.equal(map.detail, '3 variants');
  });

  test('does not count a comma inside a string as a key', () => {
    const root = repoOf({
      'src/hints.mjs':
        "export const CAP_LABELS = { a: 'one, two', b: \"three, four\", c: `five, six` };\nexport const Row = () => '<div></div>';\n",
    });
    const [map] = kindsOf(census(root), 'variantMap');
    assert.equal(map.detail, '3 variants');
  });

  test('counts the keys a spread map brings', () => {
    const root = repoOf({
      'src/orbs.mjs':
        "const BASE_COLORS = { a: 1, b: 2, c: 3 };\nexport const ORB_COLORS = [...Object.values(BASE_COLORS), 'x'];\nexport const Row = () => '<div></div>';\n",
    });
    const map = kindsOf(census(root), 'variantMap').find((one) => one.name === 'ORB_COLORS');
    assert.equal(map.detail, '4 variants');
  });

  test('skips a script that has no UI signal', () => {
    const root = repoOf({ 'src/math.mjs': 'export const add = (a, b) => a + b;\n' });
    assert.deepEqual(census(root).files, []);
  });
});

describe('census of stylesheets', () => {
  test('lists the stylesheet and each rule', () => {
    const root = repoOf({ 'a.css': '.a { color: var(--ink); }\n.b { color: var(--ink); }\n' });
    const result = census(root);
    assert.equal(kindsOf(result, 'stylesheet').length, 1);
    assert.deepEqual(
      kindsOf(result, 'rule').map((item) => item.name),
      ['.a', '.b'],
    );
  });

  test('flags a hand-written length and colour as literals', () => {
    const root = repoOf({ 'a.css': '.a {\n  padding: 10px;\n  color: #fff;\n}\n' });
    const literals = kindsOf(census(root), 'literal');
    assert.deepEqual(
      literals.map((item) => [item.name, item.detail]),
      [
        ['.a length', 'padding: 10px'],
        ['.a colour', '#fff'],
      ],
    );
  });

  test('does not flag a value inside :root or a custom property', () => {
    const root = repoOf({
      'a.css':
        ':root {\n  --pad: 10px;\n  padding: 10px;\n  --ink: #fff;\n}\n.a {\n  --gap: 12px;\n  color: var(--ink, #fff);\n}\n',
    });
    assert.deepEqual(kindsOf(census(root), 'literal'), []);
  });

  test('lists each keyframes as a rule, and skips its steps', () => {
    const root = repoOf({
      'src/a.css': '@keyframes spin {\n  from { transform: rotate(0); }\n  to { transform: rotate(360deg); }\n}\n',
    });
    const rules = kindsOf(census(root), 'rule');
    assert.deepEqual(
      rules.map((one) => one.name),
      ['@keyframes spin'],
    );
    assert.equal(rules[0].line, 1);
  });

  test('reads the style block of an HTML file at its own line', () => {
    const root = repoOf({ 'page.html': '<html>\n<style>\n.a { padding: 10px; }\n</style>\n<div>x</div>\n</html>\n' });
    const [literal] = kindsOf(census(root), 'literal');
    assert.equal(literal.line, 3);
    assert.equal(literal.file, 'page.html');
  });
});

describe('census of assets and duplicates', () => {
  test('lists a picture as an asset with its size', () => {
    const root = repoOf({ 'img/logo.svg': '<svg></svg>' });
    const [asset] = kindsOf(census(root), 'asset');
    assert.equal(asset.name, 'logo.svg');
    assert.equal(asset.detail, '11 bytes');
  });

  test('marks the same rule in two files as duplicates', () => {
    const rule = '.x { display: flex; align-items: center; gap: var(--space-2); }\n';
    const root = repoOf({ 'a.css': rule, 'b.css': rule.replace('.x', '.y') });
    const duplicates = kindsOf(census(root), 'duplicate');
    assert.equal(duplicates.length, 2);
    assert.deepEqual(duplicates.map((item) => item.file).toSorted(), ['a.css', 'b.css']);
    assert.match(duplicates[0].detail, /^same rule as /u);
  });

  test('does not mark two different rules as duplicates', () => {
    const root = repoOf({
      'a.css': '.x { display: flex; align-items: center; gap: var(--a); }\n',
      'b.css': '.x { display: grid; align-items: center; gap: var(--a); }\n',
    });
    assert.deepEqual(kindsOf(census(root), 'duplicate'), []);
  });
});

describe('census of the whole repo', () => {
  test('honours exclude', () => {
    const root = repoOf({ 'keep/a.css': '.a { color: var(--ink); }\n', 'mocks/b.css': '.b { color: var(--ink); }\n' });
    const result = census(root, { exclude: excludeOf({ exclude: [{ match: 'mocks/**' }] }) });
    assert.deepEqual(
      result.files.map((file) => file.path),
      ['keep/a.css'],
    );
  });

  test('leaves out installs, tests and minified files', () => {
    const css = '.a { color: var(--ink); }\n';
    const root = repoOf({
      'node_modules/p/a.css': css,
      'a.min.css': css,
      'a.test.mjs': 'const x = "<div>";',
      'ok.css': css,
    });
    assert.deepEqual(
      census(root).files.map((file) => file.path),
      ['ok.css'],
    );
  });

  test('records what a file imports, and totals the weight', () => {
    const root = repoOf({
      'a.css': "@import './b.css';\n.a { color: var(--ink); }\n",
      'b.css': '.b { color: var(--ink); }\n',
    });
    const result = census(root);
    assert.deepEqual(result.files.find((file) => file.path === 'a.css').imports, ['b.css']);
    assert.equal(result.totals.files, 2);
    assert.equal(result.totals.stylesheet, 2);
    assert.equal(result.totals.rule, 2);
    assert.equal(result.totals.weight, 2);
  });

  test('gives each item a unique id', () => {
    const root = repoOf({ 'a.css': '.a { color: var(--ink); }\n.a { color: var(--ink); }\n' });
    const ids = census(root).items.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe('filesOf', () => {
  test('walks a folder that is not a git repo and skips ignored folders', () => {
    const root = repoOf({ 'a.txt': 'x', 'src/b.txt': 'x', 'node_modules/c.txt': 'x', '.git/d.txt': 'x' });
    assert.deepEqual(filesOf(root).toSorted(), ['a.txt', 'src/b.txt']);
  });
});

const plain = (rules) =>
  rules.map(({ selector, decls, line }) => ({
    selector,
    decls: decls.map(([property, value]) => [property, value]),
    line,
  }));

test('returns each rule with its declarations and line, and skips comments', () => {
  const rules = rulesOf('.a { color: red; margin: 0 }\n/* .c { color: blue; } */\n.b { top: 1px; }\n');
  assert.deepEqual(plain(rules), [
    {
      selector: '.a',
      decls: [
        ['color', 'red'],
        ['margin', '0'],
      ],
      line: 1,
    },
    { selector: '.b', decls: [['top', '1px']], line: 3 },
  ]);
});

describe('rulesOf', () => {
  test('returns only the innermost rules of an at-rule', () => {
    const rules = rulesOf('@media (x) {\n  .a { color: red; }\n}\n');
    assert.deepEqual(
      rules.map((rule) => rule.selector),
      ['.a'],
    );
  });
});

describe('literalsOf', () => {
  test('flags a colour and a length of a scaled property', () => {
    assert.deepEqual(literalsOf('color', '#fff'), [['colour', '#fff']]);
    assert.deepEqual(literalsOf('padding', '8px 0'), [['length', 'padding: 8px 0']]);
    assert.deepEqual(literalsOf('border-radius', '.5rem'), [['length', 'border-radius: .5rem']]);
  });

  test('lets 0 and 1px pass, and a length of an unscaled property', () => {
    assert.deepEqual(literalsOf('margin', '0'), []);
    assert.deepEqual(literalsOf('border', '1px solid var(--line)'), []);
    assert.deepEqual(literalsOf('width', '320px'), []);
  });

  test('lets a token pass, with a fallback inside it', () => {
    assert.deepEqual(literalsOf('padding', 'var(--space-2, 8px)'), []);
    assert.deepEqual(literalsOf('color', 'var(--ink, #fff)'), []);
  });

  test('never flags a custom property or a mask', () => {
    assert.deepEqual(literalsOf('--pad', '10px'), []);
    assert.deepEqual(literalsOf('mask-image', 'linear-gradient(#000, transparent)'), []);
  });
});
