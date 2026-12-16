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

const DECISION_MIN = 7 * 24 * 60;
const POLL_MS = 30e3;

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
    options: ['OK'],
    timeoutMin: DECISION_MIN,
  });
}

function startPrDemo(cfg, parent) {
  if (demoRunning(readJson(path.join(demoDir(cfg.root, parent, 'pr'), 'demo.json')))) {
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
    if ((await d.startDemo(cfg, parent)) === 'failed') {
      d.log(`#${parent} automerge: the demo of ${head.slice(0, 8)} did not start`);
    }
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
  const list = ghJson(d, ['pr', 'list', '--repo', cfg.repo, '--head', head, '--state', 'open', '--json', PR_FIELDS]);
  return list?.[0] ?? null;
}

const viewPr = (d, cfg, n) => ghJson(d, ['pr', 'view', String(n), '--repo', cfg.repo, '--json', PR_FIELDS]);

function blockerLanded(d, root, blocker, main) {
  const ref = `refs/remotes/origin/parent/${blocker.number}`;
  if (d.gitOk(root, 'rev-parse', '-q', '--verify', ref)) {
    return d.gitOk(root, 'merge-base', '--is-ancestor', ref, `refs/remotes/origin/${main}`);
  }
  return blocker.state === 'CLOSED';
}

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

export async function autoMerge(cfg, parent, deps = {}, { ciTimeoutMin = 60, ciGraceMin = 5, on = false } = {}) {
  const d = { ...AUTO_MERGE_DEPS, ...deps };
  if (on !== true && !autoMergeOn(cfg)) {
    return { result: 'off', reason: 'swarm.autoMerge is off: the PR stays for the owner' };
  }
  const root = cfg.root;
  const head = `parent/${parent}`;
  const at = { step: 'ci', checks: [] };
  const hold = (reason, pr) => {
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
  const ciTimeoutMin = Number(opt(a, '--ci-timeout', '60'));
  const { result, reason } = await autoMerge(cfg, parent, {}, { ciTimeoutMin, on: a.includes('--on') });
  console.log(`${result.toUpperCase()} ${reason}`);
}
