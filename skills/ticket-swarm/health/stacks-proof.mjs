import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PACKS } from './stacks.mjs';

const STACKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/stacks');
const BIN = path.join(STACKS, 'tools/node_modules/.bin');
const PYTHON = process.env.STACKS_PYTHON ?? null;
const GATE_MS = 300e3;
const BECAUSE = {
  format: /sum\.[jt]s|calc\.py|calc\.go|lib\.rs|calc\.cpp|calc\.proto/u,
  lint: /debugger|F401|is unused|needless_return|misc-unused-parameters|lower_snake_case/u,
  types: /TS2322|Incompatible types|cannot use|E0308|Wliteral-conversion|changed type/u,
  tests: /wrongly/iu,
  coverage: /90/u,
  security: /lodash|django|GO-2021-0113|RUSTSEC-2021-0003|AddressSanitizer/iu,
};

const PATH_KEY = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
const PATHS = [BIN, PYTHON && path.dirname(PYTHON), process.env[PATH_KEY]].filter(Boolean).join(path.delimiter);
const ENV = { ...process.env, [PATH_KEY]: PATHS, NO_COLOR: '1', FORCE_COLOR: '0', CI: 'true' };
delete ENV.NODE_TEST_CONTEXT;

function run(command, cwd) {
  const result = spawnSync(command, { cwd, env: ENV, shell: true, encoding: 'utf8', timeout: GATE_MS });
  return { code: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-4000) };
}

function missingTools(pack) {
  const tools = new Set(
    Object.values(pack.checks).map((command) => {
      const [first, flag, mod] = command.split(' ');
      return first === 'python' && flag === '-m' ? `python -m ${mod}` : first;
    }),
  );
  return [...tools].filter((tool) =>
    ['--version', 'version'].every((flag) => run(`${tool} ${flag}`, STACKS).code !== 0),
  );
}

const LINT_FLAW = /^(\s*)\/\/ lint-flaw: .*$/gmu;

function copyOf(pack, kind, t) {
  const dir = mkdtempSync(path.join(tmpdir(), `stack-${pack.id}-${kind}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(path.join(STACKS, pack.id, kind), dir, { recursive: true });
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[jt]s$/u.test(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    const text = readFileSync(file, 'utf8');
    const flawed = text.replace(LINT_FLAW, '$1debugger;');
    if (flawed !== text) writeFileSync(file, flawed);
  }
  return dir;
}

for (const pack of PACKS.filter((p) => p.verified)) {
  void test(`the ${pack.name} pack passes its clean fixture and fails its broken one, gate by gate`, async (t) => {
    assert.ok(existsSync(path.join(STACKS, pack.id)), `${pack.id} has fixtures`);
    assert.deepEqual(missingTools(pack), [], `the tools of ${pack.id} are on the path`);
    const clean = copyOf(pack, 'clean', t);
    const broken = copyOf(pack, 'broken', t);
    await Object.entries(pack.checks).reduce(
      (before, [gate, command]) =>
        before.then(() =>
          t.test(gate, () => {
            const good = run(command, clean);
            assert.equal(good.code, 0, `${gate} passes the clean ${pack.id} fixture: ${command}\n${good.output}`);
            const bad = run(command, broken);
            assert.notEqual(bad.code, 0, `${gate} fails the broken ${pack.id} fixture: ${command}\n${bad.output}`);
            assert.notEqual(bad.code, null, `${gate} ends on the broken ${pack.id} fixture: ${command}`);
            assert.match(bad.output, BECAUSE[gate], `${gate} fails the broken ${pack.id} fixture for its own reason`);
          }),
        ),
      Promise.resolve(),
    );
  });
}
