import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixtureTask, lookChecks, lookTask, mockupLines, shotFor, uiCheck, withLook } from './ui-review.mjs';
import { judgeChecks } from './ui-checks.mjs';

const SHOT =
  'node shot.mjs --out {out} --view {view} --width {width} --theme {theme} --fixture {fixture} --probe {probe}';
const MOCKUP = 'docs/mockups/p1/home.html';

const BELL = { id: 'bell', kind: 'present', text: 'A bell button', a: { role: 'button', name: 'Inbox*' } };
const ROW = {
  id: 'row',
  kind: 'layout',
  relation: 'same-row',
  text: 'The answer buttons stay on one row',
  a: { role: 'button', within: { role: 'listitem' } },
};
const LOOK = { id: 'look', kind: 'look', text: 'Same tones as the mockup' };
const OLD = {
  id: 'old-look',
  kind: 'look',
  text: 'The old spacing',
  waived: { reason: 'Tones change later', at: '2026-12-10T09:00:00Z' },
};
const CHECKS = [BELL, ROW, LOOK, OLD];

function probeSelectors(checks) {
  const out = {};
  for (const check of checks) {
    if (check.kind === 'look') continue;
    for (const side of ['a', 'b']) if (check[side]) out[`${check.id}.${side}`] = check[side];
  }
  return out;
}

const box = (x, y, name) => ({ x, y, width: 40, height: 20, name });
const GOOD = {
  'bell.a': { boxes: [box(0, 0, 'Inbox 3')], overflow: [] },
  'row.a': { boxes: [box(0, 50, 'Rerun'), box(60, 50, 'Open the ticket again')], overflow: [] },
};
const WRAPPED = {
  'bell.a': GOOD['bell.a'],
  'row.a': { boxes: [box(0, 50, 'Rerun'), box(0, 90, 'Open the ticket again')], overflow: [] },
};

function makeRepo(
  t,
  { fixture = 'fixtures/home', makeFixture = true, checks = CHECKS, id = 'home', view = 'inbox' } = {},
) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ui-review-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo');
  const mockups = path.join(cwd, 'docs', 'mockups', 'p1');
  mkdirSync(mockups, { recursive: true });
  writeFileSync(path.join(mockups, 'home.html'), '<p>home</p>');
  writeFileSync(path.join(mockups, 'home.png'), 'png');
  const screen = {
    id,
    title: 'Home',
    view,
    width: 480,
    theme: 'dark',
    fixture,
    html: 'home.html',
    png: 'home.png',
    version: 1,
    outdated: false,
    checks,
  };
  writeFileSync(path.join(mockups, 'checks.json'), JSON.stringify({ parent: 1, screens: [screen] }, null, 2));
  if (makeFixture) {
    mkdirSync(path.join(cwd, fixture), { recursive: true });
    writeFileSync(path.join(cwd, fixture, 'data.json'), '{}');
  }
  const dir = path.join(root, 'shots', '1');
  mkdirSync(dir, { recursive: true });
  return { cwd, dir };
}

const arg = (cmd, name) => {
  const m = new RegExp(`--${name} (?:"([^"]*)"|(\\S+))`, 'u').exec(cmd);
  return m ? (m[1] ?? m[2]) : undefined;
};

const commandOf = (args) =>
  args
    .filter((a) => typeof a === 'string' || Array.isArray(a))
    .flat()
    .join(' ');

function fakeDeps(cwd, { probes = { dark: GOOD, light: GOOD }, code = 0, out = '', write = true } = {}) {
  const at = (p) => path.resolve(cwd, p);
  const calls = [];
  const deps = {
    readJson: (p) => JSON.parse(readFileSync(at(p), 'utf8')),
    writeJson: (p, value) => {
      mkdirSync(path.dirname(at(p)), { recursive: true });
      writeFileSync(at(p), JSON.stringify(value, null, 2));
    },
    exists: (p) => existsSync(at(p)),
    run: async (...args) => {
      const cmd = commandOf(args);
      const call = {
        cmd,
        out: arg(cmd, 'out'),
        view: arg(cmd, 'view'),
        width: arg(cmd, 'width'),
        theme: arg(cmd, 'theme'),
        fixture: arg(cmd, 'fixture'),
        probe: arg(cmd, 'probe'),
      };
      call.input = call.probe && existsSync(at(call.probe)) ? JSON.parse(readFileSync(at(call.probe), 'utf8')) : null;
      calls.push(call);
      if (write && code === 0 && call.out) {
        mkdirSync(at(call.out), { recursive: true });
        writeFileSync(path.join(at(call.out), 'shot.png'), 'png');
        writeFileSync(path.join(at(call.out), 'probe.json'), JSON.stringify(probes[call.theme] ?? {}));
      }
      return { code, status: code, out, err: '', stdout: out, stderr: '' };
    },
  };
  return { deps, calls };
}

function collect(value, pred, found = []) {
  if (value && typeof value === 'object') {
    if (!Array.isArray(value) && pred(value)) {
      found.push(value);
    }
    for (const v of Object.values(value)) {
      collect(v, pred, found);
    }
  }
  return found;
}

const check = (cwd, dir, deps, swarm = { shot: SHOT }) => uiCheck({ n: 7, cwd, dir, screens: [MOCKUP], swarm }, deps);

void test('mockupLines gives the path of each Mockup: line', () => {
  const text = [
    'Build the tray.',
    '',
    `Mockup: ${MOCKUP}`,
    'Mockup: docs/mockups/p1/map.html\r',
    'The Mockup: line is named here in a sentence.',
  ].join('\n');
  assert.deepEqual(mockupLines(text), [MOCKUP, 'docs/mockups/p1/map.html']);
});

void test('mockupLines gives nothing for a ticket with no Mockup: line', () => {
  assert.deepEqual(mockupLines('Build the tray.\n\n## Acceptance criteria\n'), []);
  assert.deepEqual(mockupLines(''), []);
});

void test('shotFor fills all six placeholders', () => {
  const cmd = shotFor(
    { shot: `${SHOT} --log {out}log` },
    { out: 'shots/1/home-dark/', view: 'inbox', width: 480, theme: 'dark', fixture: 'fixtures/home', probe: 'p.json' },
  );
  assert.equal(
    cmd,
    'node shot.mjs --out shots/1/home-dark/ --view inbox --width 480 --theme dark --fixture fixtures/home --probe p.json --log shots/1/home-dark/log',
  );
});

void test('shotFor quotes a path with spaces', () => {
  const cmd = shotFor(
    { shot: SHOT },
    {
      out: 'C:/my shots/1/',
      view: 'inbox',
      width: 390,
      theme: 'light',
      fixture: 'my fixtures/home',
      probe: 'C:/a b/p.json',
    },
  );
  assert.ok(!/\{(out|view|width|theme|fixture|probe)\}/u.test(cmd), cmd);
  assert.equal(arg(cmd, 'out'), 'C:/my shots/1/');
  assert.ok(cmd.includes('"C:/my shots/1/"'), cmd);
  assert.ok(cmd.includes('"my fixtures/home"'), cmd);
  assert.ok(cmd.includes('"C:/a b/p.json"'), cmd);
  assert.equal(arg(cmd, 'theme'), 'light');
  assert.equal(arg(cmd, 'width'), '390');
});

void test('shotFor is null with no swarm.shot', () => {
  assert.equal(shotFor({}, { out: 'o/', view: 'v', width: 1, theme: 'dark', fixture: 'f', probe: 'p' }), null);
  assert.equal(shotFor(undefined, { out: 'o/', view: 'v', width: 1, theme: 'dark', fixture: 'f', probe: 'p' }), null);
});

void test('uiCheck shoots each screen once per theme with the screen of checks.json and the probe input', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  assert.equal(calls.length, 2, 'one shot per theme');
  assert.deepEqual(new Set(calls.map((c) => c.theme)), new Set(['dark', 'light']));
  assert.notEqual(calls[0].out, calls[1].out, 'one folder per screen and theme');
  for (const c of calls) {
    assert.equal(c.view, 'inbox');
    assert.equal(c.width, '480');
    assert.ok(c.fixture.replaceAll('\\', '/').endsWith('fixtures/home'), c.fixture);
    assert.deepEqual(c.input, probeSelectors(CHECKS), 'the probe input holds the selectors of the screen');
    const outDir = path.resolve(cwd, c.out).replaceAll('\\', '/');
    assert.ok(outDir.startsWith(dir.replaceAll('\\', '/')), `${outDir} is in the round's folder`);
  }
  assert.deepEqual(r.findings, [], 'every DOM check passes');
});

void test('a failing layout check fails with a coder finding whose text is the found text', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps } = fakeDeps(cwd, { probes: { dark: GOOD, light: WRAPPED } });
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  const [found] = judgeChecks([ROW], WRAPPED).map((x) => x.found);
  assert.ok(found, 'the probe makes the row check fail');
  assert.equal(r.findings.length, 1, JSON.stringify(r.findings));
  const [finding] = r.findings;
  assert.equal(finding.role, 'coder');
  assert.ok(finding.problem.includes(found), `the finding says what was found: ${finding.problem}`);
});

void test('a check that fails in the dark theme only fails too', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps } = fakeDeps(cwd, { probes: { dark: WRAPPED, light: GOOD } });
  const r = await check(cwd, dir, deps);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].role, 'coder');
});

void test('ui-check.json holds both themes and every check of the round', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps } = fakeDeps(cwd, { probes: { dark: GOOD, light: WRAPPED } });
  await check(cwd, dir, deps);
  const file = path.join(dir, 'ui-check.json');
  assert.ok(existsSync(file), 'ui-check.json is in the round folder');
  const text = readFileSync(file, 'utf8');
  const doc = JSON.parse(text);
  assert.ok(text.includes('dark') && text.includes('light'), 'both themes');
  assert.ok(text.includes('home'), 'the screen');
  assert.ok(/\.png"/.test(text), 'the shot files');
  for (const c of CHECKS) {
    const rows = collect(doc, (o) => o.id === c.id && 'state' in o);
    assert.ok(rows.length > 0, `check ${c.id} is in ui-check.json`);
    for (const row of rows) {
      assert.equal(row.kind, c.kind);
      assert.equal(row.text, c.text);
    }
  }
  const row = collect(doc, (o) => o.id === 'row' && 'state' in o);
  assert.ok(
    row.some((o) => o.state === 'fail' && o.judge === 'DOM boxes' && typeof o.found === 'string'),
    JSON.stringify(row),
  );
  const bell = collect(doc, (o) => o.id === 'bell' && 'state' in o);
  assert.ok(
    bell.every((o) => o.state === 'pass' && o.judge === 'DOM'),
    JSON.stringify(bell),
  );
  const old = collect(doc, (o) => o.id === 'old-look' && 'state' in o);
  assert.ok(
    old.every((o) => o.state === 'waived' && JSON.stringify(o).includes('Tones change later')),
    JSON.stringify(old),
  );
});

void test('a screen whose fixture folder does not exist gives a tester finding', async (t) => {
  const { cwd, dir } = makeRepo(t, { fixture: 'fixtures/nowhere', makeFixture: false });
  const { deps } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  assert.ok(
    r.findings.some((f) => f.role === 'tester'),
    JSON.stringify(r.findings),
  );
});

void test('a page screen with no fixture named asks the coder for one beside the mockup', async (t) => {
  const { cwd, dir } = makeRepo(t, { fixture: '', makeFixture: false });
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  assert.deepEqual(
    r.findings.map((f) => [f.role, f.file]),
    [['coder', 'docs/mockups/p1/fixtures/home']],
  );
  assert.equal(calls.length, 0);
});

void test('a page screen with no fixture named is shot on the folder beside the mockup', async (t) => {
  const { cwd, dir } = makeRepo(t, { fixture: '', makeFixture: false });
  mkdirSync(path.join(cwd, 'docs/mockups/p1/fixtures/home'), { recursive: true });
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.deepEqual(r.findings, []);
  assert.deepEqual(new Set(calls.map((c) => c.fixture)), new Set(['docs/mockups/p1/fixtures/home']));
});

void test('a component screen with no fixture is shot on the repo itself', async (t) => {
  const { cwd, dir } = makeRepo(t, { fixture: '', makeFixture: false, id: 'component-bell' });
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  assert.deepEqual(r.findings, []);
  assert.deepEqual(new Set(calls.map((c) => c.fixture)), new Set(['.']));
});

void test('a view written as a hash is shot without it, and its image has the name the command gives it', async (t) => {
  const { cwd, dir } = makeRepo(t, { view: '#plan/7' });
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps);
  assert.ok(!r.blocked, JSON.stringify(r.blocked));
  assert.equal(calls[0].view, 'plan/7');
  assert.ok(r.results[0].shots.dark.image.endsWith('/plan-7-480-dark.png'), r.results[0].shots.dark.image);
});

void test('the agents are told of each sample folder that is missing, and who writes it', (t) => {
  const task = (options) => {
    const { cwd } = makeRepo(t, options);
    return fixtureTask({ cwd, screens: [MOCKUP], swarm: { shot: SHOT } }, fakeDeps(cwd).deps);
  };
  const unnamed = task({ fixture: '', makeFixture: false });
  assert.match(unnamed, /home: view inbox, folder docs\/mockups\/p1\/fixtures\/home, written by the coder/u);
  assert.match(task({ makeFixture: false }), /folder fixtures\/home, written by the tester/u);
  assert.equal(task({}), '');
  assert.equal(task({ fixture: '', makeFixture: false, id: 'component-bell' }), '');
});

void test('a shot command that exits non-zero blocks with its output', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps } = fakeDeps(cwd, { code: 1, out: 'browser crashed' });
  const r = await check(cwd, dir, deps);
  assert.ok(r.blocked, 'blocked');
  assert.ok(JSON.stringify(r.blocked).includes('browser crashed'), JSON.stringify(r.blocked));
});

void test('a shot that writes no probe.json blocks', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps } = fakeDeps(cwd, { write: false });
  const r = await check(cwd, dir, deps);
  assert.ok(r.blocked, 'blocked');
});

void test('a Mockup: screen with no swarm.shot blocks', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const { deps, calls } = fakeDeps(cwd);
  const r = await check(cwd, dir, deps, {});
  assert.ok(r.blocked, 'blocked');
  assert.equal(calls.length, 0);
});

void test('the next UI check skips a waived check and gives the reviewer the accepted PNG', async (t) => {
  const { cwd, dir } = makeRepo(t);
  const file = path.join(cwd, 'docs', 'mockups', 'p1', 'checks.json');
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const [screen] = doc.screens;
  screen.version = 2;
  screen.outdated = true;
  screen.png = 'home-v2.png';
  screen.checks = [BELL, { ...LOOK, waived: { reason: 'Accepted', at: '2026-12-10T09:00:00Z' } }];
  writeFileSync(file, JSON.stringify(doc, null, 2));
  writeFileSync(path.join(cwd, 'docs', 'mockups', 'p1', 'home-v2.png'), 'new');
  const { deps, calls } = fakeDeps(cwd);
  const { results } = await check(cwd, dir, deps);
  assert.equal(results[0].png, 'docs/mockups/p1/home-v2.png');
  assert.equal(results[0].checks.find((c) => c.id === 'look').state, 'waived');
  assert.equal(lookChecks(results).length, 0);
  assert.deepEqual(Object.keys(calls[0].input), ['bell.a']);
});

const lookResult = (...texts) => [
  {
    id: 'inbox',
    checks: texts.map((text, i) => ({ id: `c${i}`, kind: 'look', text, state: 'look', judge: 'vision' })),
  },
];
const statesOf = (results) => results[0].checks.map((c) => c.state);

void test('a look check that the reviewer could not see is not counted as passed', () => {
  const results = lookResult('Same order as the mockup', 'The dialog keeps the tone');
  const skipped = ['The dialog keeps the tone: it needs a click'];
  const judged = withLook(results, { verdict: 'PASS', findings: [], skipped });

  assert.deepEqual(statesOf(judged), ['pass', 'look']);
  assert.equal(judged[0].checks[1].reason, skipped[0]);
  assert.deepEqual(statesOf(withLook(results, { verdict: 'PASS', findings: [] })), ['pass', 'pass']);
});

void test('the look task tells the reviewer to name what the image cannot show', () => {
  const looks = lookChecks(lookResult('Same order as the mockup'));
  assert.match(lookTask(looks), /cannot show .*`skipped`, with why; never pass it/u);
});
