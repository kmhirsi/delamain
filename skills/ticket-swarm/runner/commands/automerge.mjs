import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { codeRepo, configPath, done, getIssue, readMark } from '../../../update-gh-board/board.mjs';
import { createRequest } from '../pause/decisions.mjs';
import { applyAnswer, onProof, settle } from '../demo/demo-gaps.mjs';
import { demoDir, demoRunning } from '../demo/demo.mjs';
import { processAlive, readJson } from '../files.mjs';
import { fixCi } from '../merge/ci-fix.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { keepBeat, readLanding, writeLanding } from '../merge/landing.mjs';
import { captureBranch, dropShots } from '../merge/branch-shots.mjs';
import { recaptureAfterLanding } from '../merge/recapture.mjs';
import { POLL_MS, settleReview, waitForChecks, waitForProof } from '../merge/pr-review.mjs';
import { launch } from './restart.mjs';
import { opt } from './options.mjs';
import { latestProof } from '../demo/proof.mjs';
import { git, gitOk } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

const DECISION_MIN = 7 * 24 * 60;
const AGAIN = 'Try again';
const LEAVE = 'Leave it';

export const autoMergeOn = (cfg) => cfg?.swarm?.autoMerge === true;

export function withAutoMerge(text, on) {
  const cfg = JSON.parse(text);
  const value = on ? 'true' : 'false';
  const set = /("autoMerge"\s*:\s*)(?:true|false)/u;
  if (cfg.swarm && Object.hasOwn(cfg.swarm, 'autoMerge') && set.test(text)) {
    return text.replace(set, `$1${value}`);
  }
  const open = /"swarm"\s*:\s*\{/u.exec(text);
  if (cfg.swarm && open) {
    const at = open.index + open[0].length;
    const comma = Object.keys(cfg.swarm).length > 0 ? ',' : '';
    return `${text.slice(0, at)}\n    "autoMerge": ${value}${comma}${text.slice(at)}`;
  }
  cfg.swarm = { ...cfg.swarm, autoMerge: on };
  return `${JSON.stringify(cfg, null, 2)}\n`;
}

export function setAutoMerge(root, on) {
  if (typeof on !== 'boolean') {
    throw new TypeError('The autoMerge setting must be true or false.');
  }
  const file = configPath(root);
  const next = withAutoMerge(readFileSync(file, 'utf8'), on);
  JSON.parse(next);
  writeFileSync(file, next);
}

function ghCall(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
  return { code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: `${r.stderr ?? ''}${r.error ?? ''}`.trim() };
}

function runCatchUp(root, parent, ref) {
  const swarm = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const r = spawnSync(process.execPath, [swarm, 'catchup', String(parent), '--from', ref], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 << 20,
  });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function raise(cfg, parent, text) {
  const dir = path.join(cfg.root, '.claude', 'swarm');
  return createRequest(dir, {
    source: 'ask',
    key: `p${parent}`,
    ticket: parent,
    text,
    options: [AGAIN, LEAVE],
    landing: [AGAIN],
    timeoutMin: DECISION_MIN,
  });
}

function prDemo(cfg, parent) {
  const marker = readJson(path.join(demoDir(cfg.root, parent, 'pr'), 'demo.json'));
  return demoRunning(marker) ? marker : null;
}

function startPrDemo(cfg, parent) {
  if (prDemo(cfg, parent)) {
    return 'runs';
  }
  const swarm = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const child = hiddenSpawn(process.execPath, [swarm, 'demo', String(parent), '--at', 'pr'], {
    cwd: cfg.root,
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => {});
  child.unref();
  return child.pid ? 'started' : 'failed';
}

async function settleAnswer(cfg, parent, label) {
  let again = false;
  const startDemo = () => {
    again = true;
  };
  const at = { parent, milestone: 'pr' };
  const children = await (label
    ? applyAnswer(label, at, { cfg, startDemo })
    : settle(parent, 'pr', { cfg, startDemo }));
  return { children, again };
}

export const AUTO_MERGE_DEPS = {
  git,
  gitOk,
  gh: ghCall,
  getIssue,
  closeParent: (cfg, parent, body) => done(cfg, parent, { body }),
  catchUp: runCatchUp,
  raise,
  latestProof,
  demoRuns: prDemo,
  startDemo: startPrDemo,
  onProof: (proof, cfg) => onProof(proof, { cfg }),
  settle: settleAnswer,
  fixCi,
  recapture: recaptureAfterLanding,
  capture: captureBranch,
  dropShots,
  sleep: (ms) => sleep(ms),
  now: () => Date.now(),
  log: (line) => console.log(line),
};

function originDefault(d, root) {
  try {
    return d.git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//u, '');
  } catch {
    return (
      ['main', 'master'].find((b) => d.gitOk(root, 'rev-parse', '-q', '--verify', `refs/remotes/origin/${b}`)) ?? ''
    );
  }
}

const PR_FIELDS = 'number,url,baseRefName,headRefName,headRefOid,mergeable,state';

function ghJson(d, args) {
  const r = d.gh(args);
  if (r.code !== 0) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${(r.err || r.out).slice(0, 300)}`);
  }
  return JSON.parse(r.out || 'null');
}

function findPr(d, cfg, head) {
  const list = ghJson(d, [
    'pr',
    'list',
    '--repo',
    codeRepo(cfg),
    '--head',
    head,
    '--state',
    'open',
    '--json',
    PR_FIELDS,
  ]);
  return list?.[0] ?? null;
}

const viewPr = (d, cfg, n) => ghJson(d, ['pr', 'view', String(n), '--repo', codeRepo(cfg), '--json', PR_FIELDS]);

function blockerLanded(d, root, blocker, main) {
  const ref = `refs/remotes/origin/parent/${blocker.number}`;
  if (d.gitOk(root, 'rev-parse', '-q', '--verify', ref)) {
    return d.gitOk(root, 'merge-base', '--is-ancestor', ref, `refs/remotes/origin/${main}`);
  }
  return blocker.state === 'CLOSED';
}

async function waitForHead(d, cfg, n, sha, { timeoutMs }) {
  const start = d.now();
  for await (const _ of loopWhile()) {
    if (viewPr(d, cfg, n).headRefOid === sha) {
      return true;
    }
    if (d.now() - start >= timeoutMs) {
      return false;
    }
    await d.sleep(POLL_MS / 3);
  }
}

async function mergeableOf(d, cfg, n) {
  for await (const _ of loopWhile((i) => i < 10)) {
    const pr = viewPr(d, cfg, n);
    if (pr.mergeable !== 'UNKNOWN') {
      return pr;
    }
    await d.sleep(POLL_MS / 3);
  }
  return viewPr(d, cfg, n);
}

function catchUpParent(d, { cfg, parent, head, main, pr }) {
  const root = cfg.root;
  const local = `refs/heads/${head}`;
  if (
    !d.gitOk(root, 'rev-parse', '-q', '--verify', local) ||
    !d.gitOk(root, 'merge-base', '--is-ancestor', pr.headRefOid, local)
  ) {
    return { hold: `${head} here does not hold the PR head ${pr.headRefOid.slice(0, 8)}` };
  }
  d.log(`#${parent} automerge: catch up ${head} with ${main}`);
  const r = d.catchUp(root, parent, `refs/remotes/origin/${main}`);
  if (r.code !== 0) {
    return { hold: `catch-up of ${head} with ${main} failed: ${r.out.slice(-300)}` };
  }
  if (!d.gitOk(root, 'push', 'origin', `${local}:${local}`)) {
    return { hold: `push of ${head} failed` };
  }
  return { sha: d.git(root, 'rev-parse', local) };
}

const FRESH_MS = 60e3;

function landsElsewhere(root, parent) {
  const landing = readLanding(root, parent);
  return (
    landing?.state === 'run' &&
    Boolean(landing.pid) &&
    landing.pid !== process.pid &&
    Date.now() - Date.parse(landing.beat) < FRESH_MS &&
    processAlive(landing.pid)
  );
}

function refusePrivate(root) {
  if (readMark(root)) {
    throw new Error('Private mode never pushes a parent branch or merges: use delamain swarm publish, and approve it.');
  }
}

export async function autoMerge(cfg, parent, deps = {}, options = {}) {
  refusePrivate(cfg.root);
  const { ciTimeoutMin = 60, ciGraceMin = 5, demoTimeoutMin = 150, on = false, answer = null } = options;
  const d = { ...AUTO_MERGE_DEPS, ...deps };
  const root = cfg.root;
  if (landsElsewhere(root, parent)) {
    return { result: 'runs', reason: `a landing of #${parent} runs already` };
  }
  writeLanding(root, parent, { waiting: null });
  const head = `parent/${parent}`;
  const at = { step: 'ci', checks: [] };
  const hold = async (reason, { pr, asked = false } = {}) => {
    const step = at.step === 'catchup' && readLanding(root, parent)?.step === 'tests' ? 'tests' : at.step;
    writeLanding(root, parent, { step, state: 'held', reason, checks: at.checks });
    if (!asked) {
      const link = pr?.url ? ` The PR stays open: ${pr.url}` : '';
      await d.raise(cfg, parent, `The landing of #${parent} stopped: ${reason}.${link}`);
    }
    return { result: 'held', reason };
  };
  const wait = (reason) => {
    writeLanding(root, parent, { waiting: reason });
    return { result: 'wait', reason };
  };
  const fix = (tickets) => {
    const list = tickets.map((n) => `#${n}`).join(', ');
    writeLanding(root, parent, { step: at.step, state: 'fixing', reason: null, fixes: tickets, checks: at.checks });
    return { result: 'fix', reason: `${list}: run #${parent} again, then land it again` };
  };
  if (!d.gitOk(root, 'fetch', '--quiet', 'origin')) {
    return hold('could not fetch origin');
  }
  const main = originDefault(d, root);
  if (!main) {
    return hold('no default branch on origin');
  }
  const pr = findPr(d, cfg, head);
  if (!pr) {
    return hold(`no open PR from ${head}`);
  }
  if (pr.baseRefName !== main) {
    return hold(`the PR targets ${pr.baseRefName}, not the default branch ${main}`, { pr });
  }
  const { children: asked, again } = await d.settle(cfg, parent, answer);
  if (asked.length > 0) {
    return fix(asked);
  }
  const issue = d.getIssue(cfg, parent);
  const open = issue.children.filter((c) => c.state !== 'CLOSED').map((c) => `#${c.number}`);
  if (open.length > 0) {
    return wait(`children still open: ${open.join(', ')}`);
  }
  const waiting = issue.blockers.filter((b) => !blockerLanded(d, root, b, main)).map((b) => `#${b.number}`);
  if (waiting.length > 0) {
    return wait(`blocked by parents not on ${main} yet: ${waiting.join(', ')}`);
  }
  const land = on === true || autoMergeOn(cfg);
  const approved = land && !again && reviewed(root, parent, pr);
  writeLanding(root, parent, { pid: process.pid, pr: { n: pr.number, url: pr.url }, fixes: [] });
  const stop = keepBeat(root, parent);
  const run = { cfg, parent, head, main, pr, at, hold, fix, again, land };
  try {
    const sha = approved ? pr.headRefOid : await review(d, run, { ciTimeoutMin, ciGraceMin, demoTimeoutMin });
    return typeof sha === 'string' ? await finish(d, run, sha) : sha;
  } catch (error) {
    writeLanding(root, parent, { state: 'failed', reason: String(error.message).slice(0, 300) });
    throw error;
  } finally {
    stop();
  }
}

function reviewed(root, parent, pr) {
  const landing = readLanding(root, parent);
  return (
    landing?.step === 'ready' &&
    landing.state === 'done' &&
    landing.head === pr.headRefOid &&
    pr.mergeable === 'MERGEABLE'
  );
}

async function review(d, run, { ciTimeoutMin, ciGraceMin, demoTimeoutMin }) {
  const { cfg, parent, head, main, pr, at, hold, fix, again } = run;
  const root = cfg.root;
  const step = (name, more = {}) => {
    at.step = name;
    writeLanding(root, parent, { step: name, state: 'run', checks: [], reason: null, ...more });
  };
  let sha = pr.headRefOid;
  if (!d.gitOk(root, 'merge-base', '--is-ancestor', `refs/remotes/origin/${main}`, sha)) {
    step('catchup', { demo: null });
    const caught = catchUpParent(d, { cfg, parent, head, main, pr });
    if (caught.hold) {
      return hold(caught.hold, { pr });
    }
    sha = caught.sha;
  }
  step('ci', { head: sha, demo: null, shots: null });
  if (sha !== pr.headRefOid && !(await waitForHead(d, cfg, pr.number, sha, { timeoutMs: ciGraceMin * 60e3 }))) {
    return hold(`the PR head did not move to the pushed ${sha.slice(0, 8)}`, { pr });
  }
  d.log(`#${parent} automerge: wait for CI, the demo and the screens of ${sha.slice(0, 8)}`);
  const [ci, demo] = await Promise.all([
    waitForChecks(d, cfg, pr.number, {
      timeoutMs: ciTimeoutMin * 60e3,
      graceMs: ciGraceMin * 60e3,
      seen: (checks) => {
        at.checks = checks;
        writeLanding(root, parent, { checks });
      },
    }),
    waitForProof(
      d,
      { cfg, parent, head: sha, again },
      {
        timeoutMs: demoTimeoutMin * 60e3,
        seen: (state) => writeLanding(root, parent, { demo: state }),
      },
    ),
    d.capture({ cfg, parent, head: sha }, { seen: (shots) => writeLanding(root, parent, { shots }) }),
  ]);
  const settled = await settleReview(d, { cfg, parent, head: sha, ci, demo });
  if (settled.tickets) {
    return fix(settled.tickets);
  }
  return settled.hold ? hold(settled.hold, { pr, asked: settled.asked }) : sha;
}

async function finish(d, { cfg, parent, head, main, pr, hold, land }, sha) {
  const root = cfg.root;
  const now = await mergeableOf(d, cfg, pr.number);
  if (now.headRefOid !== sha) {
    return hold(`the PR head moved to ${String(now.headRefOid).slice(0, 8)} during the checks`, { pr });
  }
  if (now.baseRefName !== main) {
    return hold(`the PR targets ${now.baseRefName}, not the default branch ${main}`, { pr });
  }
  if (now.mergeable !== 'MERGEABLE') {
    return hold(`the PR is not mergeable (${now.mergeable}): settle its conflicts`, { pr });
  }
  if (!land) {
    writeLanding(root, parent, { step: 'ready', state: 'done', reason: null, head: sha, ciLoops: [] });
    return { result: 'ready', reason: `the review of #${parent} is complete at ${sha.slice(0, 8)}: ${pr.url}` };
  }
  const merged = d.gh([
    'pr',
    'merge',
    String(pr.number),
    '--repo',
    codeRepo(cfg),
    '--merge',
    '--match-head-commit',
    sha,
  ]);
  if (merged.code !== 0) {
    return hold(`gh pr merge failed: ${(merged.err || merged.out).slice(0, 300)}`, { pr });
  }
  if (
    !d.gitOk(root, 'fetch', '--quiet', 'origin') ||
    !d.gitOk(root, 'merge-base', '--is-ancestor', sha, `refs/remotes/origin/${main}`)
  ) {
    return hold(`the merge reported success but ${sha.slice(0, 8)} is not on ${main}`, { pr });
  }
  writeLanding(root, parent, { step: 'merged', state: 'done', reason: null, ciLoops: [] });
  d.closeParent(cfg, parent, `Merged into ${main} by auto merge: ${pr.url}`);
  d.dropShots(root, parent);
  try {
    d.recapture({ cfg, parent, tip: `refs/remotes/origin/${main}` });
  } catch {}
  return { result: 'merged', reason: `${head} merged into ${main} at ${sha.slice(0, 8)}` };
}

export async function automergeCommand(cfg, a) {
  const parent = Number(a[0]);
  if (!parent) {
    throw new Error('automerge needs a parent issue number');
  }
  refusePrivate(cfg.root);
  if (a.includes('--detach')) {
    const argv = ['automerge', ...a.filter((word) => word !== '--detach')];
    const pid = launch(cfg.root, argv, path.join(cfg.root, '.claude', 'swarm', `p${parent}.landing.out`));
    console.log(`STARTED the landing of #${parent} (pid ${pid})`);
    return;
  }
  const { result, reason } = await autoMerge(
    cfg,
    parent,
    {},
    {
      ciTimeoutMin: Number(opt(a, '--ci-timeout', '60')),
      demoTimeoutMin: Number(opt(a, '--demo-timeout', '150')),
      on: a.includes('--on'),
      answer: opt(a, '--answer', null),
    },
  );
  console.log(`${result.toUpperCase()} ${reason}`);
}
