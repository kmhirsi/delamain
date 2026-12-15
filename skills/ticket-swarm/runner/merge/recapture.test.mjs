import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  captureRunning,
  logEvent,
  markRunning,
  recaptureAfterLanding,
  recaptureOn,
  recapturePlan,
} from './recapture.mjs';

const V2 = 'skills/ticket-swarm/webui/v2/';
const stamp = {
  version: 1,
  commit: 'c1',
  at: '2026-12-01T10:00:00.000Z',
  places: { map: [`${V2}views/map/`], plan: [`${V2}views/plan/`], command: [`${V2}shell/`] },
  stories: {
    'plan-a-feature': { commit: 'c1', at: '2026-12-01T10:00:00.000Z', places: ['map', 'plan'] },
    'run-a-command': { commit: 'c1', at: '2026-12-01T10:00:00.000Z', places: ['command'] },
    'read-the-map': { commit: 'c1', at: '2026-12-01T10:00:00.000Z', places: ['map'] },
  },
};
const TIP = 'refs/remotes/origin/main';

/** A repo root with a capture in it (its map), or with none. */
function repo(t, { capture = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'recapture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (capture) {
    mkdirSync(path.join(root, '.claude', 'journeys'), { recursive: true });
    writeFileSync(path.join(root, '.claude', 'journeys', 'map.json'), '{}');
  }
  return root;
}

/** Fake deps: a git whose tip changed `files` since c1; a start that records its call and returns at once. */
function fakes(files, over = {}) {
  const calls = { start: [], events: [], git: [] };
  const deps = {
    git: (root, ...args) => {
      calls.git.push(args.join(' '));
      if (args[0] === 'rev-parse') return 'f00dfeed1234\n';
      if (args[0] === 'log') return `\u0001f00dfeed1234\n\n${files.join('\n')}\n`;
      throw new Error(`unexpected git ${args.join(' ')}`);
    },
    readStamp: () => stamp,
    captureRunning: () => null,
    start: (args) => {
      calls.start.push(args);
      return 4242;
    },
    logEvent: (root, parent, line) => calls.events.push({ parent, line }),
    log: () => {},
    ...over,
  };
  return { calls, deps };
}

test('swarm.recapture is on unless the config turns it off', () => {
  assert.equal(recaptureOn({}), true);
  assert.equal(recaptureOn({ swarm: {} }), true);
  assert.equal(recaptureOn({ swarm: { recapture: true } }), true);
  assert.equal(recaptureOn({ swarm: { recapture: false } }), false);
});

test('a landing that changed a view captures again only the stories through it, in the background', (t) => {
  const root = repo(t);
  const { calls, deps } = fakes([`${V2}views/plan/plan.mjs`, 'docs/SPEC.md']);
  const plan = recaptureAfterLanding({ cfg: { root }, parent: 12, tip: TIP }, deps);
  assert.deepEqual(plan.stories, ['plan-a-feature']);
  assert.equal(plan.reason, 'changed: plan');
  assert.deepEqual(calls.start, [{ root, parent: 12, sha: 'f00dfeed1234', stories: ['plan-a-feature'] }]);
  assert.deepEqual(calls.events, [
    { parent: 12, line: 'journeys.recapture {"stories":["plan-a-feature"],"reason":"changed: plan"}' },
  ]);
  assert.ok(
    calls.git.some((call) => call === `log --format=%x01%H%x02%s --name-only c1..f00dfeed1234`),
    calls.git.join(' | '),
  );
});

test('a landing that changed the shell captures again the stories through its places', (t) => {
  const root = repo(t);
  const { calls, deps } = fakes([`${V2}shell/shell.css`]);
  recaptureAfterLanding({ cfg: { root }, parent: 12, tip: TIP }, deps);
  assert.deepEqual(calls.start[0].stories, ['run-a-command']);
});

test('a landing that changed no place starts nothing and says so', (t) => {
  const root = repo(t);
  const { calls, deps } = fakes(['docs/SPEC.md']);
  const plan = recaptureAfterLanding({ cfg: { root }, parent: 12, tip: TIP }, deps);
  assert.deepEqual(plan.stories, []);
  assert.deepEqual(calls.start, []);
  assert.deepEqual(calls.events, [
    { parent: 12, line: 'journeys.recapture {"stories":[],"reason":"no place changed"}' },
  ]);
});

test('with the switch off, or no capture, nothing is read, started or logged', (t) => {
  for (const [cfg, root] of [
    [{ swarm: { recapture: false } }, repo(t)],
    [{}, repo(t, { capture: false })],
  ]) {
    const { calls, deps } = fakes([`${V2}views/plan/plan.mjs`]);
    const plan = recaptureAfterLanding({ cfg: { ...cfg, root }, parent: 12, tip: TIP }, deps);
    assert.deepEqual(plan.stories, []);
    assert.deepEqual(calls, { start: [], events: [], git: [] });
  }
});

test('a capture with no stamp, or one that runs, is left alone, with the reason logged', (t) => {
  const root = repo(t);
  const unstamped = fakes([`${V2}views/plan/plan.mjs`], { readStamp: () => null });
  assert.match(recaptureAfterLanding({ cfg: { root }, parent: 3, tip: TIP }, unstamped.deps).reason, /no stamp/u);
  assert.deepEqual(unstamped.calls.start, []);
  assert.equal(unstamped.calls.events.length, 1);
  const running = fakes([`${V2}views/plan/plan.mjs`], { captureRunning: () => ({ pid: 1 }) });
  assert.equal(recaptureAfterLanding({ cfg: { root }, parent: 3, tip: TIP }, running.deps).reason, 'a capture runs');
  assert.deepEqual(running.calls.start, []);
});

test('a git that fails, or a capture that does not start, never throws', (t) => {
  const root = repo(t);
  const broken = fakes([], {
    git: () => {
      throw new Error('git is gone');
    },
  });
  const plan = recaptureAfterLanding({ cfg: { root }, parent: 3, tip: TIP }, broken.deps);
  assert.deepEqual(plan.stories, [], 'a commit git cannot read makes no story stale');
  const failing = fakes([`${V2}views/plan/plan.mjs`], {
    start: () => {
      throw new Error('spawn EPERM');
    },
  });
  assert.match(recaptureAfterLanding({ cfg: { root }, parent: 3, tip: TIP }, failing.deps).reason, /EPERM/u);
  const unstarted = fakes([`${V2}views/plan/plan.mjs`], { start: () => null });
  assert.equal(
    recaptureAfterLanding({ cfg: { root }, parent: 3, tip: TIP }, unstarted.deps).reason,
    'the capture did not start',
  );
});

test('the plan reads the stamp of the repo root and asks git at the tip', (t) => {
  const root = repo(t);
  const { calls, deps } = fakes([`${V2}views/map/map.mjs`]);
  const plan = recapturePlan({ cfg: { root }, root, tip: TIP }, deps);
  assert.deepEqual(plan.stories, ['plan-a-feature', 'read-the-map']);
  assert.deepEqual(plan.places, ['map']);
  assert.equal(calls.git[0], `rev-parse ${TIP}`);
});

test('the marker of a capture counts only while its process lives', (t) => {
  const root = repo(t);
  assert.equal(captureRunning(root), null);
  markRunning(root, process.pid, ['plan-a-feature']);
  assert.deepEqual(captureRunning(root).stories, ['plan-a-feature']);
  assert.equal(captureRunning(root).parent, undefined, 'a capture from the Web UI has no feature');
  markRunning(root, process.pid, ['plan-a-feature'], 400);
  assert.equal(captureRunning(root).parent, 400, 'the re-capture after a landing names the feature');
  markRunning(root, 2 ** 30, ['plan-a-feature']);
  assert.equal(captureRunning(root), null);
});

test('an event is appended to the log of the run, with its time', (t) => {
  const root = repo(t);
  logEvent(root, 12, 'journeys.recapture end {"code":0}');
  logEvent(root, 12, 'two');
  const lines = readFileSync(path.join(root, '.claude', 'swarm', 'p12.log'), 'utf8')
    .trim()
    .split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\d\d:\d\d journeys\.recapture end \{"code":0\}$/u);
});

test('the background capture runs the capture of the commit that landed, logs its end and cleans up', (t) => {
  const root = repo(t);
  const run = (cmd, args, cwd = root) => {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  // The capture of the landed commit only says what it was asked, so no browser runs.
  const script = path.join(root, 'skills', 'ticket-swarm', 'journeys', 'capture.mjs');
  mkdirSync(path.dirname(script), { recursive: true });
  writeFileSync(script, "console.log('captured', process.argv.slice(2).join(' '));\n");
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  run('git', ['init', '-q']);
  run('git', ['add', '.']);
  run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'app']);
  const sha = run('git', ['rev-parse', 'HEAD']);
  writeFileSync(path.join(root, '.claude', 'journeys', 'capture.json'), JSON.stringify(stamp));
  const self = path.join(import.meta.dirname, 'recapture.mjs');
  run(process.execPath, [self, '--root', root, '--at', sha, '--parent', '12', 'plan-a-feature']);
  const out = readFileSync(path.join(root, '.claude', 'journeys.out'), 'utf8');
  assert.match(out, /captured plan-a-feature --out .*journeys/u);
  const log = readFileSync(path.join(root, '.claude', 'swarm', 'p12.log'), 'utf8');
  assert.match(log, /journeys\.recapture end \{"stories":\["plan-a-feature"\],"code":0,"ms":\d+\}/u);
  assert.equal(existsSync(path.join(root, '.claude', 'worktrees', `journeys-${sha.slice(0, 8)}`)), false);
  assert.equal(existsSync(path.join(root, '.claude', 'journeys.running.json')), false);
  assert.equal(run('git', ['worktree', 'list']).split('\n').length, 1);
});
