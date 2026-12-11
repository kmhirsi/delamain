// The UI check end to end (SPEC 5.13): a ticket with a `Mockup:` line, a fake shot command, stand-in agents and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { DEFAULT_PIPELINE, FIELDS, N, OPTIONS, PASS, git, work } from '../../fixtures/pipeline-stages-harness.mjs';
import { REAL, commitFile, fakeProcess, fakeTracker, flag, makeRepo } from '../../fixtures/ui-check-harness.mjs';
import { Swarm } from '../loop/loop.mjs';
import { judgeChecks } from './ui-checks.mjs';

const SHOT =
  'node shot.mjs --out {out} --view {view} --width {width} --theme {theme} --fixture {fixture} --probe {probe}';
const MOCKUP = 'docs/mockups/p1/home.html';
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
  text: 'The old spacing of the tray',
  waived: { reason: 'Tones change later', at: '2026-12-10T09:00:00Z' },
};
const CHECKS = [ROW, LOOK, OLD];

const box = (x, y, name) => ({ x, y, width: 40, height: 20, name });
const WRAPPED = { 'row.a': { boxes: [box(0, 50, 'Rerun'), box(0, 90, 'Open the ticket again')], overflow: [] } };

/** The fake shot: the row wraps until the coder's second round. It writes the image and probe.json in `--out`. */
const SHOT_SCRIPT = [
  "import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
  "import path from 'node:path';",
  'const arg = (n) => process.argv[process.argv.indexOf(`--${n}`) + 1];',
  "const out = arg('out');",
  "const keys = Object.keys(JSON.parse(readFileSync(arg('probe'), 'utf8')));",
  "const coder = existsSync('coder.txt') ? readFileSync('coder.txt', 'utf8') : '';",
  'const wrapped = !/round [2-9]/u.test(coder);',
  'const box = (x, y, name) => ({ x, y, width: 40, height: 20, name });',
  'const probe = {};',
  'for (const k of keys) {',
  "  const second = wrapped ? box(0, 90, 'Open the ticket again') : box(60, 50, 'Open the ticket again');",
  "  probe[k] = { boxes: [box(0, 50, 'Rerun'), second], overflow: [] };",
  '}',
  'mkdirSync(out, { recursive: true });',
  "writeFileSync(path.join(out, 'shot.png'), 'png');",
  "writeFileSync(path.join(out, 'probe.json'), JSON.stringify(probe));",
  '',
].join('\n');

const REVIEWERS = new Set(['reviewer', 'ui-reviewer']);

/** Stand-in agents: a worker commits its file, a reviewer passes. */
function standIns({ tracker, bin }) {
  const runs = [];
  let pid = 910_000_000;
  const start = (args, opts) => {
    const role = flag(args, '--agent').replace(/^swarm-/u, '');
    const index = runs.filter((r) => r.role === role).length + 1;
    const run = { role, cwd: opts.cwd, index };
    runs.push(run);
    const play = (prompt) => {
      run.prompt = prompt;
      if (REVIEWERS.has(role)) {
        return PASS;
      }
      commitFile(run.cwd, `${role}.txt`, `${role} round ${index}\n`);
      return work;
    };
    return fakeProcess(++pid, play, 0);
  };
  childProcess.spawn = (cmd, a, opts) => (cmd === bin ? start(a, opts) : REAL.spawn(cmd, a, opts));
  childProcess.execFileSync = (cmd, a, opts) => (cmd === 'gh' ? tracker.gh(a) : REAL.execFileSync(cmd, a, opts));
  syncBuiltinESMExports();
  return runs;
}

function pipeline() {
  const p = structuredClone(DEFAULT_PIPELINE);
  p.profiles = {
    ...p.profiles,
    ui: {
      about: 'The UI check.',
      when: 'Mockup:',
      add: [
        {
          after: 'review',
          stage: {
            id: 'ui-review',
            kind: 'review',
            agents: [{ role: 'ui-reviewer', agent: 'swarm-ui-reviewer' }],
            fail: 'hard',
            back: { who: ['coder', 'tester'], recheck: 'from-failed' },
          },
        },
      ],
    },
  };
  return p;
}

async function runTicket(t, body) {
  const root = makeRepo(t, ['ui-reviewer']);
  const mockups = path.join(root, 'docs', 'mockups', 'p1');
  mkdirSync(mockups, { recursive: true });
  mkdirSync(path.join(root, 'fixtures', 'home'), { recursive: true });
  const screen = {
    id: 'home',
    title: 'Home',
    view: 'inbox',
    width: 480,
    theme: 'dark',
    fixture: 'fixtures/home',
    html: 'home.html',
    png: 'home.png',
    version: 1,
    outdated: false,
    checks: CHECKS,
  };
  writeFileSync(path.join(mockups, 'checks.json'), `${JSON.stringify({ parent: 1, screens: [screen] }, null, 2)}\n`);
  writeFileSync(path.join(mockups, 'home.png'), 'png\n');
  commitFile(root, 'docs/mockups/p1/home.html', '<p>home</p>\n');
  commitFile(root, 'fixtures/home/data.json', '{}\n');
  commitFile(root, 'shot.mjs', SHOT_SCRIPT);
  git(root, 'add', '--', 'docs/mockups/p1/checks.json', 'docs/mockups/p1/home.png');
  git(root, 'commit', '-q', '-m', 'mockup');
  git(root, 'branch', '-f', 'base', 'main');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline(), null, 2));
  const bin = path.join(root, '.claude', 'claude-fake');
  const tracker = fakeTracker(body);
  t.after(() => {
    Object.assign(childProcess, { spawn: REAL.spawn, spawnSync: REAL.spawnSync, execFileSync: REAL.execFileSync });
    syncBuiltinESMExports();
  });
  const runs = standIns({ tracker, bin });
  t.mock.method(console, 'log', () => null);
  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10, slots: 2, checks: [], shot: SHOT };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${N}`, 'base');
  await swarm.loop({ only: [N] });
  const log = readFileSync(swarm.logPath, 'utf8');
  return { root, tracker, runs, log };
}

const shotsOf = (root) => path.join(root, '.claude', 'swarm', 'shots');
const uiChecksOf = (root) =>
  existsSync(shotsOf(root))
    ? readdirSync(shotsOf(root), { recursive: true }).filter((f) => path.basename(String(f)) === 'ui-check.json')
    : [];
const of = (run, role) => run.runs.filter((r) => r.role === role);

const BODY = (extra) =>
  ['## What to build', '', 'The tray.', '', extra, '', '## Acceptance criteria', '', '- [ ] the tray is built'].join(
    '\n',
  );

void test(
  'a Mockup: ticket fails its UI check, the coder works again, and the next check passes',
  OPTIONS,
  async (t) => {
    const run = await runTicket(t, BODY(`Mockup: ${MOCKUP}`));
    assert.equal(run.tracker.is.state, 'CLOSED', run.log);
    const coders = of(run, 'coder');
    assert.equal(coders.length, 2, `the failed UI check sends the ticket back to the coder: ${run.log}`);
    const [found] = judgeChecks([ROW], WRAPPED).map((r) => r.found);
    assert.ok(coders[1].prompt.includes(found), `the coder gets the found text "${found}":\n${coders[1].prompt}`);
    const files = uiChecksOf(run.root);
    assert.ok(files.length >= 2, `one ui-check.json per round: ${files.join(', ')}`);
    const ui = of(run, 'ui-reviewer');
    assert.ok(ui.length > 0, run.log);
    for (const r of ui) {
      assert.ok(r.prompt.includes(LOOK.text), 'the reviewer gets the look check');
      assert.ok(!r.prompt.includes(OLD.text), 'not a waived look check');
      assert.ok(!r.prompt.includes(ROW.text), 'not a DOM check');
      assert.ok(r.prompt.includes('home.png'), 'the reviewer gets the mockup PNG');
    }
  },
);

void test('a ticket with no Mockup: line runs the UI review as before', OPTIONS, async (t) => {
  const run = await runTicket(t, BODY('Unit: ui'));
  assert.equal(run.tracker.is.state, 'CLOSED', run.log);
  assert.equal(of(run, 'coder').length, 1, run.log);
  const [ui] = of(run, 'ui-reviewer');
  assert.ok(ui, `the ui review runs: ${run.log}`);
  assert.match(ui.prompt, /Screenshot command: node shot\.mjs --out \S/u);
  assert.ok(!ui.prompt.includes('{out}'), '{out} is filled in');
  assert.deepEqual(uiChecksOf(run.root), [], 'no UI check without a Mockup: line');
});
