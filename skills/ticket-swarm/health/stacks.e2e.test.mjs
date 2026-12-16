// The proof of each verified standards pack (docs/STACKS.md): every gate of the pack passes on its clean fixture repo
// and fails on its broken one. A fixture runs in a copy outside the repo, so no setting of Delamain reaches it.
// The tools come from `fixtures/stacks/tools/`: `npm ci` there for the JavaScript and TypeScript packs, `pip install -r
// requirements.txt` for Python, and osv-scanner on the path. `STACKS_PYTHON` names the Python to use; with
// `STACKS_REQUIRED=1` (the stacks job of CI) a pack whose tools are missing fails instead of being skipped.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PACKS } from './stacks.mjs';

const STACKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/stacks');
const BIN = path.join(STACKS, 'tools/node_modules/.bin');
const PYTHON = process.env.STACKS_PYTHON ?? null;
const REQUIRED = process.env.STACKS_REQUIRED === '1';
const GATE_MS = 300e3;
/** What the output of each gate names on a broken fixture: the gate fails for its own reason, not by chance. */
const BECAUSE = {
  format: /sum\.[jt]s|calc\.py/u,
  lint: /debugger|F401/u,
  types: /TS2322|Incompatible types/u,
  tests: /wrongly/iu,
  coverage: /90/u,
  security: /lodash|django/iu,
};

const PATH_KEY = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
const PATHS = [BIN, PYTHON && path.dirname(PYTHON), process.env[PATH_KEY]].filter(Boolean).join(path.delimiter);
const ENV = { ...process.env, [PATH_KEY]: PATHS, NO_COLOR: '1', FORCE_COLOR: '0', CI: 'true' };
// Under `node --test` a child `node --test` sees this and runs no file: the gate would pass with no test run.
delete ENV.NODE_TEST_CONTEXT;

/** The exit code and the output of `command` in `cwd`, with the tools of the packs on the path. */
function run(command, cwd) {
  const result = spawnSync(command, { cwd, env: ENV, shell: true, encoding: 'utf8', timeout: GATE_MS });
  return { code: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-4000) };
}

/** The tools the checks of `pack` call that are not on the path. */
function missingTools(pack) {
  const tools = new Set(
    Object.values(pack.checks).map((command) => {
      const [first, flag, mod] = command.split(' ');
      return first === 'python' && flag === '-m' ? `python -m ${mod}` : first;
    }),
  );
  return [...tools].filter((tool) => run(`${tool} --version`, STACKS).code !== 0);
}

/** A copy of the fixture `kind` of `pack` in a new folder outside the repo. */
function copyOf(pack, kind, t) {
  const dir = mkdtempSync(path.join(tmpdir(), `stack-${pack.id}-${kind}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(path.join(STACKS, pack.id, kind), dir, { recursive: true });
  return dir;
}

for (const pack of PACKS.filter((p) => p.verified)) {
  void test(`the ${pack.name} pack passes its clean fixture and fails its broken one, gate by gate`, async (t) => {
    assert.ok(existsSync(path.join(STACKS, pack.id)), `${pack.id} has fixtures`);
    const missing = missingTools(pack);
    if (missing.length > 0) {
      assert.ok(!REQUIRED, `the tools of ${pack.id} are on the path: ${missing.join(', ')} is missing`);
      t.skip(`no ${missing.join(', ')} on the path`);
      return;
    }
    const clean = copyOf(pack, 'clean', t);
    const broken = copyOf(pack, 'broken', t);
    // One gate at a time: a gate may read what the last one wrote.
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
