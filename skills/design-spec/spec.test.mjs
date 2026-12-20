import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { distance, hexFrom } from './colour.mjs';
import { GATE, grade } from './grade.mjs';
import { literalsNearTokens } from './infer.mjs';
import { reportOf } from './report.mjs';
import { designSpec, NOT_PRODUCT, writeSpec } from './spec.mjs';
import { SECTIONS } from './sections.mjs';
import { readCli } from './values.mjs';

const roots = [];

function repoOf(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'design-spec-'));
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

const NOW = new Date('2026-01-01T00:00:00Z');
const specOf = (files) => designSpec(repoOf(files), { now: NOW });
const checkOf = (spec, id) => spec.grade.checks.find((c) => c.id === id);

const CLEAN_CSS = `:root {
  --canvas: #ffffff;
  --raised: #f4f4f5;
  --ink: #18181b;
  --muted: #52525b;
  --accent: #2563eb;
  --danger: #dc2626;
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 16px;
  --radius: 6px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --canvas: #09090b;
    --raised: #18181b;
    --ink: #fafafa;
    --muted: #a1a1aa;
  }
}
body { background: var(--canvas); color: var(--ink); padding: var(--space-3); }
.card { background: var(--raised); border-radius: var(--radius); padding: var(--space-2); }
.hint { color: var(--muted); margin: var(--space-1); }
.button { background: var(--accent); color: var(--canvas); border-radius: var(--radius); padding: var(--space-2); }
.error { color: var(--danger); }
`;

const CLEAN_HTML = `<!doctype html><html><head><link rel="stylesheet" href="app.css"></head>
<body><main class="card"><p class="hint">Hello</p><button class="button">Go</button></main></body></html>`;

const MESSY_CSS = Array.from(
  { length: 30 },
  (_, i) =>
    `.c${i} { color: #${(0x10_20_30 + i * 0x05_07_09).toString(16).padStart(6, '0')}; padding: ${3 + i}px; margin: ${i * 3 + 1}px; }`,
).join('\n');

describe('a web app with tokens', () => {
  test('reads the tokens, both themes and grades it clean', () => {
    const spec = specOf({ 'index.html': CLEAN_HTML, 'app.css': CLEAN_CSS, 'package.json': '{"name":"clean"}' });
    assert.equal(spec.kind, 'visual');
    const names = new Set(spec.tokens.map((t) => t.name));
    for (const name of ['--canvas', '--ink', '--accent', '--space-2', '--radius']) {
      assert.ok(names.has(name), name);
    }
    assert.deepEqual(spec.themes.modes, ['light', 'dark']);
    assert.equal(spec.share.colour.literals, 0);
    assert.equal(spec.grade.verdict, 'clean');
    assert.equal(spec.grade.gate, null);
  });

  test('does not call surface tokens near-duplicates', () => {
    const spec = specOf({
      'app.css': `:root { --canvas: #ffffff; --raised: #fbfbfb; --ink: #111111; }\nbody { background: var(--canvas); color: var(--ink); }\n.card { background: var(--raised); }`,
      'index.html': CLEAN_HTML,
    });
    assert.ok(!spec.nearDuplicates.some((pair) => pair.a === '--canvas' && pair.b === '--raised'));
  });
});

describe('a web app with no hygiene', () => {
  test('fails, is capped by the gate and names the failure points', () => {
    const spec = specOf({ 'index.html': CLEAN_HTML.replace('app.css', 'messy.css'), 'messy.css': MESSY_CSS });
    assert.equal(spec.grade.verdict, 'failing');
    assert.ok(spec.grade.score <= 49);
    assert.ok(spec.grade.gate, 'the gate is named');
    assert.ok(['colourUse', 'tokens'].includes(spec.grade.gate.check));
    assert.ok(spec.grade.next.length > 0);
    const report = reportOf(spec);
    assert.match(report, /\[!CAUTION\]/u);
    assert.match(report, /Failing: no working design system/u);
    assert.match(report, /\[!CAUTION\]\n> \*\*Failing: /u);
    assert.match(report, /messy\.css:\d+/u);
    assert.match(report, /\*\*Next step:\*\*/u);
    assert.match(report, /## Next steps/u);
  });

  test('every section is said, in the order of the UI view, with its gaps', () => {
    const spec = specOf({ 'index.html': CLEAN_HTML.replace('app.css', 'messy.css'), 'messy.css': MESSY_CSS });
    assert.deepEqual(
      spec.sections.map((s) => s.id),
      SECTIONS.map((s) => s.id),
    );
    const colour = spec.sections.find((s) => s.id === 'colour');
    assert.equal(colour.state, 'fail');
    assert.ok(colour.checks.length > 0);
    assert.ok(spec.sections.some((s) => s.gaps.length > 0));
    const report = reportOf(spec);
    const headings = [...report.matchAll(/^## (.+)$/gmu)].map((m) => m[1]);
    const titles = SECTIONS.map((s) => s.title);
    assert.deepEqual(
      headings.filter((h) => titles.includes(h)),
      titles,
    );
    assert.match(report, /> \[!NOTE\]\n> \*\*Not found: /u);
  });

  test('the gate caps a high raw score', () => {
    assert.ok(GATE > 0 && GATE < 1);
  });
});

describe('tailwind', () => {
  test('arbitrary colour classes count as hand-written colours in every file', () => {
    const spec = specOf({
      'package.json': '{"name":"tw","dependencies":{"tailwindcss":"^3.0.0","react":"^18.0.0"}}',
      'tailwind.config.js': 'export default { content: ["./src/**/*.jsx"] };',
      'src/index.css': '@tailwind base;\n@tailwind utilities;',
      'src/App.jsx':
        'export function App() { return <div className="bg-[#09090B] text-[#F4F4F5] p-4"><span className="text-[#a1a1aa]">x</span></div>; }',
    });
    assert.ok(spec.share.colour.literals >= 3, JSON.stringify(spec.share.colour));
    assert.ok(spec.literals.some((l) => l.value === '#09090b'));
  });
});

describe('token files', () => {
  test('reads a design token json', () => {
    const spec = specOf({
      'tokens.json': JSON.stringify({
        color: { brand: { $value: '#ff5500', $type: 'color' } },
        space: { s: { value: '8px' } },
      }),
      'index.html': CLEAN_HTML,
      'app.css': CLEAN_CSS,
    });
    assert.ok(spec.tokens.some((t) => t.name.includes('brand') && t.values.includes('#ff5500')));
  });
});

describe('unstyled and no ui', () => {
  test('a qt app with no styling is unstyled, not failing', () => {
    const spec = specOf({
      'app/main.py':
        'from PySide6.QtWidgets import QApplication, QPushButton\napp = QApplication([])\nb = QPushButton("Go")\nb.show()\napp.exec()\n',
      'pyproject.toml': '[project]\nname = "qt"\ndependencies = ["PySide6"]\n',
    });
    assert.equal(spec.grade.verdict, 'unstyled');
    assert.equal(spec.grade.score, null);
    assert.match(reportOf(spec), /\[!NOTE\]/u);
  });

  test('a library with no interface says so', () => {
    const spec = specOf({ 'src/sum.mjs': 'export const sum = (a, b) => a + b;\n', 'package.json': '{"name":"lib"}' });
    assert.equal(spec.grade.verdict, 'no-ui');
    assert.match(reportOf(spec), /No user interface found/u);
  });
});

describe('command line tools', () => {
  test('raw escape codes with no NO_COLOR check fail', () => {
    const spec = specOf({
      'package.json': '{"name":"messy","bin":{"messy":"src/cli.mjs"},"dependencies":{"chalk":"^5.0.0"}}',
      'src/cli.mjs': `import chalk from 'chalk';
const args = process.argv.slice(2);
console.log(chalk.green('✓ done'), chalk.red.bold('✗ failed'), '✔ ok', chalk.yellow('×'));
console.log('\\x1b[33mwarn\\x1b[0m', '\\x1b[35mx\\x1b[0m', chalk.bgRed('bad'), chalk.hex('#ff8800')('o'));
`,
    });
    assert.equal(spec.kind, 'cli');
    assert.equal(checkOf(spec, 'cliEnv').status, 'fail');
    assert.equal(checkOf(spec, 'cliGlyphs').status, 'fail');
    assert.ok(!spec.cli.hues.includes('bold'));
    assert.ok(!spec.cli.hues.includes('bgred'));
    assert.ok(!spec.cli.hues.includes('hex'), 'a hex colour is a custom colour, not a terminal colour');
    assert.ok(spec.cli.hues.includes('custom'));
    assert.equal(spec.grade.verdict, 'failing');
    for (const id of ['type', 'space']) {
      const section = spec.sections.find((s) => s.id === id);
      assert.equal(section.state, 'na', id);
      assert.match(section.note, /terminal/u);
      assert.deepEqual(section.gaps, []);
    }
    assert.match(reportOf(spec), /## Type\n\n\*\*➖ Does not apply\.\*\*/u);
  });

  test('a rich theme behind a NO_COLOR check is clean', () => {
    const spec = specOf({
      'pyproject.toml': '[project]\nname = "tidy"\ndependencies = ["rich"]\n',
      'tidy/__main__.py':
        'import argparse\nfrom tidy.style import ok\nargparse.ArgumentParser().parse_args()\nok("ready")\n',
      'tidy/style.py': `import os
from rich.console import Console
from rich.theme import Theme
console = Console(theme=Theme({"ok": "green", "bad": "red"}), no_color=bool(os.environ.get("NO_COLOR")))
def ok(text):
    console.print(f"[ok]✓[/ok] {text}")
`,
    });
    assert.equal(spec.kind, 'cli');
    assert.equal(checkOf(spec, 'cliEnv').status, 'pass');
    assert.deepEqual(spec.cli.hues.toSorted(), ['green', 'red']);
    assert.equal(spec.grade.verdict, 'clean');
  });

  test('escape codes in tests and comments are not the output of a tool', () => {
    const files = {
      'go.mod': 'module x\n',
      'main.go':
        '/*\n\tPrint("\\x1b[31mred")\n*/\npackage main\n\nimport "github.com/fatih/color"\n\n// "\\x1b[32m"\nfunc main() { color.Red("x") }\n',
      'main_test.go': 'package main\n\nvar want = "\\x1b[31mx\\x1b[0m"\n',
    };
    const clean = specOf(files);
    assert.equal(clean.cli.raw, 0);
    assert.equal(checkOf(clean, 'cliEnv').status, 'pass');
    const raw = specOf({ ...files, 'out.go': 'package main\n\nvar red = "\\x1b[31m"\n' });
    assert.equal(checkOf(raw, 'cliEnv').status, 'fail');
  });

  test('tput colour numbers read as colour names', () => {
    const stats = readCli('bin/run.sh', 'echo "$(tput setaf 1)error$(tput sgr0)"; tput setaf 2');
    assert.deepEqual([...stats.words.keys()].toSorted(), ['green', 'red']);
  });
});

describe('suggestions', () => {
  test('a translucent colour is not mapped to an opaque token', () => {
    const tokens = new Map([['--panel', { name: '--panel', kind: 'colour', values: ['#ffffff'] }]]);
    const records = [
      { kind: 'colour', role: 'literal', value: '#ffffff14', file: 'a.css', line: 1 },
      { kind: 'colour', role: 'literal', value: '#fefefe', file: 'a.css', line: 2 },
    ];
    const out = literalsNearTokens(records, tokens);
    assert.equal(out.find((l) => l.value === '#ffffff14').token, null);
    assert.equal(out.find((l) => l.value === '#fefefe').token, '--panel');
  });

  test('a list of colours is not offered as a token', () => {
    const tokens = new Map([['COLORS', { name: 'COLORS', kind: 'colour', values: ['#ff0000', '#00ff00', '#0000ff'] }]]);
    const out = literalsNearTokens(
      [{ kind: 'colour', role: 'literal', value: '#ff0101', file: 'a.js', line: 1 }],
      tokens,
    );
    assert.equal(out[0].token, null);
  });
});

describe('scope', () => {
  test('docs, tests and fixtures are left out', () => {
    for (const file of ['docs/mock.html', 'tests/a.css', 'src/a.test.tsx', 'fixtures/x.css', 'pkg/test_x.py']) {
      assert.ok(NOT_PRODUCT.test(file), file);
    }
    for (const file of ['src/App.tsx', 'app.css', 'lib/testing.mjs']) {
      assert.ok(!NOT_PRODUCT.test(file), file);
    }
  });

  test('the spec it wrote is not read as part of the repo', () => {
    const root = repoOf({ 'index.html': CLEAN_HTML, 'app.css': CLEAN_CSS });
    const first = designSpec(root, { now: NOW });
    writeSpec(first, path.join(root, 'docs/design'));
    const again = designSpec(root, { now: NOW });
    assert.equal(reportOf(again), reportOf(first));
  });

  test('a name is unresolved only when nothing declares it', () => {
    const spec = specOf({
      'index.html': CLEAN_HTML,
      'app.css': `${CLEAN_CSS}
:root { --f-mono: "JetBrains Mono", monospace; --reading-width: 760px; --ease-out: cubic-bezier(0, 0, 0.2, 1); }
@import "tailwindcss";
@theme { --text-xs: 0.75rem; }
pre { font-family: var(--f-mono); max-width: var(--reading-width); transition: opacity 1s var(--ease-out); color: var(--nowhere); }
`,
      'App.jsx': 'export const App = () => <p className="text-xs">{t("palette.stopped")}</p>;\n',
    });
    assert.deepEqual(
      spec.unresolved.map((u) => u.name),
      ['--nowhere'],
    );
    assert.ok(!spec.unused.some((u) => u.name === '--text-xs'), 'a Tailwind theme token is used by its class');
  });

  test('a style property or a colour passed to a call is not a token', () => {
    const spec = specOf({
      'index.html': CLEAN_HTML,
      'app.css': CLEAN_CSS,
      'Chart.jsx': [
        "const theme = { accent: '#ff8800' };",
        "const TYPES = [{ name: 'fire', color: '#e06558' }, { name: 'water', color: '#3fb6ff' }];",
        "const shell = '#141c30';",
        "const colours = { shell, hi: mix(shell, '#ffffff', 0.1) };",
        'export const Chart = ({ lit }) => (',
        '  <mesh>',
        '    <meshStandardMaterial',
        "      color={lit ? '#e6d3be' : '#4a2e1d'}",
        '    />',
        '    <stop offset="0%" stopColor="#10B981" style={{ color: theme.accent }} />',
        '  </mesh>',
        ');',
        '',
      ].join('\n'),
    });
    const names = new Set(spec.tokens.map((t) => t.name));
    for (const name of ['stopColor', 'color', 'TYPES.color', 'colours']) {
      assert.ok(!names.has(name), `${name} is not a token`);
    }
    assert.ok(names.has('theme.accent'), 'a key of a theme object is still a token');
  });

  test('a folder that is not there is refused', () => {
    const script = fileURLToPath(new URL('spec.mjs', import.meta.url));
    let failed = null;
    try {
      execFileSync(process.execPath, [script, path.join(tmpdir(), 'design-spec-nowhere-at-all')], { stdio: 'pipe' });
    } catch (error) {
      failed = error;
    }
    assert.equal(failed?.status, 2);
    assert.match(String(failed.stderr), /Not a folder/u);
  });

  test('writes the spec and the report', () => {
    const spec = specOf({ 'index.html': CLEAN_HTML, 'app.css': CLEAN_CSS });
    const out = repoOf({});
    writeSpec(spec, out);
    const json = JSON.parse(readFileSync(path.join(out, 'design-spec.json'), 'utf8'));
    assert.equal(json.grade.verdict, 'clean');
    assert.match(readFileSync(path.join(out, 'DESIGN-REPORT.md'), 'utf8'), /\[!TIP\]/u);
  });
});

describe('colour', () => {
  test('parses and compares colours', () => {
    assert.equal(hexFrom('rgb(255, 0, 0)'), '#ff0000');
    assert.equal(distance('#ffffff', '#ffffff'), 0);
    assert.ok(distance('#ffffff', '#000000') > 90);
  });

  test('grade is callable on its own', () => {
    assert.equal(typeof grade, 'function');
  });
});
