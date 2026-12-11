// The `agent-definitions` check for Antigravity (#136): the definitions are generated into a temp folder,
// validated, and removed. The injected generator is `tools.generate(root, cwd, role)`, shaped like the
// generator of providers/antigravity.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from '../index.mjs';
import { runtimeChecks } from '../runtime/runtime.mjs';

const ROLES = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'].map((role) => `swarm-${role}`);
const FIX = 'delamain init --target antigravity';

function put(name, value) {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, name);
  } else {
    process.env[name] = value;
  }
}

function setEnv(t, values) {
  const before = Object.keys(values).map((name) => [name, process.env[name]]);
  for (const [name, value] of Object.entries(values)) {
    put(name, value);
  }
  t.after(() => {
    for (const [name, value] of before) {
      put(name, value);
    }
  });
}

/** Every file and folder under `dir`, with the text of each file. */
function snapshot(dir) {
  return readdirSync(dir, { recursive: true })
    .map(String)
    .toSorted()
    .map((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? name : `${name}\n${readFileSync(full, 'utf8')}`;
    });
}

/**
 * A repo with the source agent files of `roles` and a fake `agy`. From here on the temp folder of the process
 * is an empty one of its own, so a leftover of the check shows in it.
 */
function setup(t, roles = ROLES) {
  const base = mkdtempSync(path.join(tmpdir(), 'health-agydefs-'));
  const [root, home, temp] = ['repo', 'home', 'temp'].map((name) => path.join(base, name));
  const files = {
    'agy-fake': '',
    'docs/agents/board.json': JSON.stringify({ swarm: { agyBin: path.join(root, 'agy-fake') } }),
  };
  for (const role of roles) {
    files[`.claude/agents/${role}.md`] = `---\nname: ${role}\ndescription: The ${role}.\n---\nDo the work.\n`;
  }
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(home);
  mkdirSync(temp);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  setEnv(t, { HOME: home, USERPROFILE: home, AGY_BIN: undefined, TMPDIR: temp, TEMP: temp, TMP: temp });
  return { root, temp, before: snapshot(root) };
}

/** The role definition files under `target` (a file or a folder). */
function definitionsIn(target) {
  if (!path.isAbsolute(target) || !existsSync(target)) {
    return [];
  }
  const names = statSync(target).isDirectory()
    ? readdirSync(target, { recursive: true }).map((name) => path.join(target, String(name)))
    : [target];
  return names.filter((name) => /swarm-[a-z]+\.md$/u.test(name));
}

/**
 * A fake `agy`. Whether the check validates with a command or not, a definition with no `tools:` list that a
 * command is pointed at (by an argument or its cwd) is refused; a list command answers the roles it sees.
 */
function fakeExec(root) {
  const calls = [];
  const exec = (command, args = [], options = {}) => {
    calls.push([String(command), ...args].join(' '));
    const targets = [...args.map(String), options.cwd].filter((x) => x && path.resolve(x) !== root);
    const files = targets.flatMap(definitionsIn);
    for (const file of files) {
      if (!/^tools:/mu.test(readFileSync(file, 'utf8'))) {
        const message = `${path.basename(file)}: missing tools list`;
        throw Object.assign(new Error(message), { code: 1, status: 1, out: '', stderr: message });
      }
    }
    return args.includes('--json') ? '{"valid": true}' : files.map((f) => path.basename(f, '.md')).join('\n');
  };
  return { calls, exec };
}

/** A fake generator that records its calls; the definition of `broken` has no `tools:` list. */
function fakeGenerator(broken) {
  const made = [];
  const generate = (_root, cwd, role) => {
    made.push({ cwd, role });
    const dir = path.join(cwd, '.agents', 'agents');
    mkdirSync(dir, { recursive: true });
    const tools = role === broken ? '' : 'tools:\n  - view_file\n  - finish\n';
    const head = `---\nname: ${role}\ndescription: "The ${role}."\n${tools}---\n`;
    writeFileSync(path.join(dir, `${role}.md`), `${head}\nDo the work.\n`);
    return true;
  };
  return { made, generate };
}

/** The check with the real generator, as a health run calls it. */
function health({ root }, fake = fakeExec(root)) {
  const result = runChecks({ root, exec: fake.exec, provider: 'antigravity', only: 'agent-definitions' });
  const hit = result.checks.find((c) => c.id === 'agent-definitions');
  assert.ok(hit, JSON.stringify(result.checks));
  return hit;
}

/** The check function with an injected generator. */
function checkWith({ root }, generate) {
  const check = runtimeChecks.find((c) => c.id === 'agent-definitions');
  assert.ok(check, 'no agent-definitions check');
  return check.run(root, { exec: fakeExec(root).exec, provider: 'antigravity', generate });
}

function assertNothingLeft({ root, temp, before }) {
  assert.deepEqual(readdirSync(temp), [], 'files left in the temp folder');
  assert.deepEqual(snapshot(root), before, 'the check changed the repo');
}

void test('antigravity agent-definitions passes with a working generator and leaves no file', (t) => {
  const world = setup(t);
  const fake = fakeExec(world.root);
  const outcome = health(world, fake);

  assert.equal(outcome.status, 'pass', outcome.detail);
  assert.match(outcome.detail, /5 agent definitions/u);
  assert.ok(!fake.calls.some((line) => /(?:^| )(?:-p|--print|--prompt)(?: |$)/u.test(line)), fake.calls.join('; '));
  assertNothingLeft(world);
});

void test('antigravity agent-definitions runs the generator outside the repo for the 5 roles', (t) => {
  const world = setup(t);
  const fake = fakeGenerator();
  const outcome = checkWith(world, fake.generate);

  assert.equal(outcome.status, 'pass', outcome.detail);
  assert.match(outcome.detail, /5 agent definitions/u);
  assert.deepEqual(fake.made.map((m) => m.role).toSorted(), ROLES.toSorted());
  for (const { cwd } of fake.made) {
    assert.ok(path.relative(world.root, cwd).startsWith('..'), `generated inside the repo: ${cwd}`);
    assert.equal(existsSync(cwd), false, `temp folder not removed: ${cwd}`);
  }
  assertNothingLeft(world);
});

for (const missing of ['swarm-tester', 'swarm-optimizer']) {
  void test(`antigravity agent-definitions fails and names ${missing} when its source file is missing`, (t) => {
    const world = setup(
      t,
      ROLES.filter((role) => role !== missing),
    );
    const outcome = health(world);

    assert.equal(outcome.status, 'fail', outcome.detail);
    assert.ok(outcome.detail.includes(missing), outcome.detail);
    for (const role of ROLES.filter((r) => r !== missing)) {
      assert.ok(!outcome.detail.includes(role), `names a working role: ${outcome.detail}`);
    }
    assert.equal(outcome.fix?.command, FIX);
    assertNothingLeft(world);
  });
}

void test('antigravity agent-definitions fails with the role and reason of an invalid definition', (t) => {
  const world = setup(t);
  const outcome = checkWith(world, fakeGenerator('swarm-reviewer').generate);

  assert.equal(outcome.status, 'fail', outcome.detail);
  assert.match(outcome.detail, /swarm-reviewer/u);
  assert.match(outcome.detail, /tools/iu);
  assert.equal(outcome.fix?.command, FIX);
  assertNothingLeft(world);
});
