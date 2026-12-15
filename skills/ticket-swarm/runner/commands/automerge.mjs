// `swarm.mjs automerge <parent>`: merge a finished parent's PR into the default branch, with fixed checks.
// Opt-in through `swarm.autoMerge` in the board config, or `--on` for one call; else the PR stays for the owner.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configPath, done, getIssue } from '../../../update-gh-board/board.mjs';
import { createRequest } from '../pause/decisions.mjs';
import { acceptedHead, readState } from '../demo/demo-gaps.mjs';
import { demonstratorOn } from '../demo/demo-setting.mjs';
import { demoDir, demoRunning } from '../demo/demo.mjs';
import { readJson } from '../files.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { keepBeat, readLanding, writeLanding } from '../merge/landing.mjs';
import { recaptureAfterLanding } from '../merge/recapture.mjs';
import { opt } from './options.mjs';
import { latestProof } from '../demo/proof.mjs';
import { git, gitOk } from '../run-files/proc.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

/** A merge decision stays in the Web UI for a week. */
const DECISION_MIN = 7 * 24 * 60;
const POLL_MS = 30e3;

/** True when the board config turns auto merge on. Off by default. */
export const autoMergeOn = (cfg) => cfg?.swarm?.autoMerge === true;

/** The board config text with `swarm.autoMerge` set to `on`; the rest of the file stays as it is. */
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

/** Turn `swarm.autoMerge` of the board config of repo `root` on or off. */
export function setAutoMerge(root, on) {
  if (typeof on !== 'boolean') {
    throw new TypeError('The autoMerge setting must be true or false.');
  }
  const file = configPath(root);
  const next = withAutoMerge(readFileSync(file, 'utf8'), on);
  JSON.parse(next); // never write a config that cannot be read
  writeFileSync(file, next);
}

/** A `gh` call that never throws: its exit code and output. */
function ghCall(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 });
  return { code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: `${r.stderr ?? ''}${r.error ?? ''}`.trim() };
}

/** Run `swarm.mjs catchup <parent> --from <ref>` from the repo root. */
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

/** Raise a decision in the Web UI for run `p<parent>`. */
function raise(cfg, parent, text) {
  const dir = path.join(cfg.root, '.claude', 'swarm');
  return createRequest(dir, {
    source: 'ask',
    key: `p${parent}`,
    ticket: parent,
    text,
    options: ['OK'],
    timeoutMin: DECISION_MIN,
  });
}

/**
 * Start `swarm.mjs demo <parent> --at pr`, detached, unless a demo of the PR milestone runs now: a second call
 * while it runs starts none. True when this call started one.
 */
function startPrDemo(cfg, parent) {
  if (demoRunning(readJson(path.join(demoDir(cfg.root, parent, 'pr'), 'demo.json')))) {
    return false;
  }
  const swarm = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
  const child = hiddenSpawn(process.execPath, [swarm, 'demo', String(parent), '--at', 'pr'], {
    cwd: cfg.root,
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => {}); // a demo that does not start is seen on the next call: no proof yet
  child.unref();
  return true;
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
  startDemo: startPrDemo,
  recapture: recaptureAfterLanding,
  sleep: (ms) => sleep(ms),
  now: () => Date.now(),
  log: (line) => console.log(line),
};

/**
 * The proof gate of the PR at `head` (the head after catch-up), when `swarm.demonstrator` is on. `go`: the setting
 * is off, the owner accepted this head at the loop cap, or its newest proof is PASS. `wait`: no proof of this head
 * yet, so a demo of the PR starts (once). `held`: the newest proof reads GAPS or BLOCKED, and an Inbox decision
 * names that verdict; the landing record is held with it.
 */
export async function proofGate({ cfg, parent, head }, d) {
  if (!demonstratorOn(cfg)) {
    return 'go';
  }
  const root = cfg.root;
  if (acceptedHead(readState(root, parent), parent, 'pr') === head) {
    return 'go';
  }
  const proof = d.latestProof(root, parent, 'pr', { head });
  if (!proof) {
    d.log(`#${parent} automerge: no proof of ${head.slice(0, 8)} yet`);
    await d.startDemo(cfg, parent);
    return 'wait';
  }
  if (proof.verdict === 'PASS') {
    return 'go';
  }
  const reason = `the proof of ${head.slice(0, 8)} reads ${proof.verdict}, not PASS`;
  writeLanding(root, parent, { step: 'proof', state: 'held', reason, checks: [] });
  await d.raise(cfg, parent, `Auto merge of #${parent} stopped: ${reason}.`);
  return 'held';
}

/** The default branch of origin after a fetch: what origin/HEAD names, else origin's `main` or `master`. */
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

/** The open PR from `parent/<parent>`; null when none. */
function findPr(d, cfg, head) {
  const list = ghJson(d, ['pr', 'list', '--repo', cfg.repo, '--head', head, '--state', 'open', '--json', PR_FIELDS]);
  return list?.[0] ?? null;
}

const viewPr = (d, cfg, n) => ghJson(d, ['pr', 'view', String(n), '--repo', cfg.repo, '--json', PR_FIELDS]);

/** Whether the blocker's commits are on the default branch: its parent branch is merged, else it is closed. */
function blockerLanded(d, root, blocker, main) {
  const ref = `refs/remotes/origin/parent/${blocker.number}`;
  if (d.gitOk(root, 'rev-parse', '-q', '--verify', ref)) {
    return d.gitOk(root, 'merge-base', '--is-ancestor', ref, `refs/remotes/origin/${main}`);
  }
  return blocker.state === 'CLOSED';
}

/**
 * The CI state of PR `n`: `green`, `failed`, `missing` or `timeout`. Pending checks are polled; a PR with
 * no checks gets `graceMs` for them to show up. `seen` gets the checks of each poll.
 */
async function waitForChecks(d, cfg, n, { timeoutMs, graceMs, seen }) {
  const start = d.now();
  for await (const _ of loopWhile()) {
    const r = d.gh(['pr', 'checks', String(n), '--repo', cfg.repo, '--json', 'name,state,bucket']);
    let checks = [];
    try {
      checks = JSON.parse(r.out || '[]') ?? [];
    } catch {
      checks = [];
    }
    seen(checks.map(({ name, bucket }) => ({ name, bucket })));
    const elapsed = d.now() - start;
    if (checks.length > 0) {
      const failed = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
      if (failed.length > 0) {
        return { ci: 'failed', names: failed.map((c) => c.name) };
      }
      if (checks.every((c) => c.bucket === 'pass' || c.bucket === 'skipping')) {
        return { ci: 'green' };
      }
    } else if (elapsed >= graceMs) {
      return { ci: 'missing' };
    }
    if (elapsed >= timeoutMs) {
      return { ci: 'timeout' };
    }
    await d.sleep(POLL_MS);
  }
}

/**
 * Wait until PR `n` reads with head `sha`: right after a push GitHub can still report the old head and its
 * checks. Returns false when it does not within `timeoutMs`.
 */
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

/** The mergeable state of PR `n`; GitHub computes it lazily, so UNKNOWN is read again a few times. */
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

/** Bring the parent branch up to the default branch and push it. Returns the new head, or a hold reason. */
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

/**
 * The fixed checks and the merge; `on: true` stands in for the setting in this call only.
 * Returns `{ result, reason }`: `off` (setting off, nothing done), `wait`
 * (children or blocking parents not done yet), `held` (a decision is raised, the PR stays open) or `merged`.
 */
export async function autoMerge(cfg, parent, deps = {}, { ciTimeoutMin = 60, ciGraceMin = 5, on = false } = {}) {
  const d = { ...AUTO_MERGE_DEPS, ...deps };
  if (on !== true && !autoMergeOn(cfg)) {
    return { result: 'off', reason: 'swarm.autoMerge is off: the PR stays for the owner' };
  }
  const root = cfg.root;
  const head = `parent/${parent}`;
  // The step and checks of the landing record, as far as this call got.
  const at = { step: 'ci', checks: [] };
  const hold = (reason, pr) => {
    // A catch-up records how far it got itself: its gates may have been running.
    const step = at.step === 'catchup' && readLanding(root, parent)?.step === 'tests' ? 'tests' : at.step;
    writeLanding(root, parent, { step, state: 'held', reason, checks: at.checks });
    d.raise(
      cfg,
      parent,
      `Auto merge of #${parent} stopped: ${reason}.${pr?.url ? ` The PR stays open: ${pr.url}` : ''}`,
    );
    return { result: 'held', reason };
  };
  const wait = (reason) => {
    if (readLanding(root, parent)?.state === 'run') {
      writeLanding(root, parent, { state: 'held', reason });
    }
    return { result: 'wait', reason };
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
    return hold(`the PR targets ${pr.baseRefName}, not the default branch ${main}`, pr);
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
  const stop = keepBeat(root, parent);
  try {
    return await mergePr(d, { cfg, parent, head, main, pr, at, hold, wait }, { ciTimeoutMin, ciGraceMin });
  } catch (error) {
    writeLanding(root, parent, { state: 'failed', reason: String(error.message).slice(0, 300) });
    throw error;
  } finally {
    stop();
  }
}

/** Catch up when behind, wait for CI, then merge PR `pr` and close the parent. Records each step. */
async function mergePr(d, { cfg, parent, head, main, pr, at, hold, wait }, { ciTimeoutMin, ciGraceMin }) {
  const root = cfg.root;
  const step = (name) => {
    at.step = name;
    writeLanding(root, parent, { step: name, state: 'run', checks: [], reason: null });
  };
  let sha = pr.headRefOid;
  if (!d.gitOk(root, 'merge-base', '--is-ancestor', `refs/remotes/origin/${main}`, sha)) {
    step('catchup');
    const caught = catchUpParent(d, { cfg, parent, head, main, pr });
    if (caught.hold) {
      return hold(caught.hold, pr);
    }
    sha = caught.sha;
    step('ci');
    if (!(await waitForHead(d, cfg, pr.number, sha, { timeoutMs: ciGraceMin * 60e3 }))) {
      return hold(`the PR head did not move to the pushed ${sha.slice(0, 8)}`, pr);
    }
  }
  const gate = await proofGate({ cfg, parent, head: sha }, d);
  if (gate === 'wait') {
    return wait(`no proof of ${sha.slice(0, 8)} yet: a demo of the PR runs`);
  }
  if (gate === 'held') {
    return { result: 'held', reason: `the proof of ${sha.slice(0, 8)} is not PASS: see the Inbox` };
  }
  step('ci');
  d.log(`#${parent} automerge: wait for CI on ${sha.slice(0, 8)}`);
  const ci = await waitForChecks(d, cfg, pr.number, {
    timeoutMs: ciTimeoutMin * 60e3,
    graceMs: ciGraceMin * 60e3,
    seen: (checks) => {
      at.checks = checks;
      writeLanding(root, parent, { checks });
    },
  });
  if (ci.ci !== 'green') {
    const why = {
      failed: `CI failed (${ci.names?.join(', ')})`,
      missing: 'no CI checks',
      timeout: 'CI did not finish',
    };
    return hold(why[ci.ci], pr);
  }
  const now = await mergeableOf(d, cfg, pr.number);
  if (now.headRefOid !== sha) {
    return hold(`the PR head moved to ${String(now.headRefOid).slice(0, 8)} during the checks`, pr);
  }
  if (now.baseRefName !== main) {
    return hold(`the PR targets ${now.baseRefName}, not the default branch ${main}`, pr);
  }
  if (now.mergeable !== 'MERGEABLE') {
    return hold(`the PR is not mergeable (${now.mergeable}): settle its conflicts`, pr);
  }
  const merged = d.gh(['pr', 'merge', String(pr.number), '--repo', cfg.repo, '--merge', '--match-head-commit', sha]);
  if (merged.code !== 0) {
    return hold(`gh pr merge failed: ${(merged.err || merged.out).slice(0, 300)}`, pr);
  }
  if (
    !d.gitOk(root, 'fetch', '--quiet', 'origin') ||
    !d.gitOk(root, 'merge-base', '--is-ancestor', sha, `refs/remotes/origin/${main}`)
  ) {
    return hold(`the merge reported success but ${sha.slice(0, 8)} is not on ${main}`, pr);
  }
  writeLanding(root, parent, { step: 'merged', state: 'done', reason: null });
  d.closeParent(cfg, parent, `Merged into ${main} by auto merge: ${pr.url}`);
  // The journeys of the places the feature changed are captured again in the background; never a reason to hold.
  try {
    d.recapture({ cfg, parent, tip: `refs/remotes/origin/${main}` });
  } catch {
    // The Design view says its capture is stale until one runs.
  }
  return { result: 'merged', reason: `${head} merged into ${main} at ${sha.slice(0, 8)}` };
}

/** `automerge <parent> [--on] [--ci-timeout <min>]`: prints `OFF|WAIT|HELD|MERGED <reason>`. */
export async function automergeCommand(cfg, a) {
  const parent = Number(a[0]);
  if (!parent) {
    throw new Error('automerge needs a parent issue number');
  }
  const ciTimeoutMin = Number(opt(a, '--ci-timeout', '60'));
  const { result, reason } = await autoMerge(cfg, parent, {}, { ciTimeoutMin, on: a.includes('--on') });
  console.log(`${result.toUpperCase()} ${reason}`);
}
