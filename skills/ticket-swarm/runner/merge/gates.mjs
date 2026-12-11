// The checks of a merged round: the repo gates the runner runs, and the reviewer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { affectedTests } from './affected.mjs';
import { retestAt } from '../files.mjs';
import { SELF } from '../loop/agents.mjs';
import { cacheKey, cached, rememberPass, treeOf } from './gate-cache.mjs';
import { gateProgress, lineSplitter } from './gate-progress.mjs';
import { softOrHardFail, tierName } from '../ladder/ladder.mjs';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { runnerWaitedMs, testSlots } from '../commands/lockrecord.mjs';
import { sh, git } from '../run-files/proc.mjs';
import { reviewParts, partTask, mergeReviews, shotCommand } from './review.mjs';
import { REVIEW_SCHEMA } from '../loop/schemas.mjs';
import { lookChecks, lookTask, mockupLines, uiCheck, withLook } from './ui-review.mjs';
import { SwarmWorktrees } from '../worktrees/worktrees.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

/** Write `data` as JSON to `file`, making its folder. */
function writeJson(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify(data, null, 2)}
`,
  );
}

/**
 * The environment of a gate command in the checkout `root`: the runner's own, with `SWARM_TEST_JOBS` set to the live
 * `testJobs` of the ticket `T`, else the live `files` of `.claude/swarm/test-slots.json` (read on each call), and
 * unset when neither is set.
 */
export function gateEnv(root, T) {
  const env = { ...hostFreeEnv(process.env) };
  const files = T?.testJobs ?? testSlots(root).files;
  if (files === undefined) {
    delete env.SWARM_TEST_JOBS;
  } else {
    env.SWARM_TEST_JOBS = String(files);
  }
  return env;
}

/**
 * The repo files, with `/` separators, that `text` names by a relative path and that exist under `dir`. An
 * assertion message quotes a Windows path with escaped separators (`a\\b.mjs`), so a run of separators is one.
 */
export function namedFiles(text, dir) {
  const named = (text.match(/[\w.-]+(?:[/\\]+[\w.-]+)+\.\w+/gu) ?? []).map((f) => f.replaceAll(/[/\\]+/gu, '/'));
  return [...new Set(named)].filter((f) => existsSync(path.join(dir, f)));
}

// `node --test` names the file of each failed test: `test at <file>:<line>:<col>` with the spec reporter, and
// `location: '<absolute file>:<line>:<col>'` under a `not ok` line with TAP, its reporter when not on a terminal.
const FAILED_AT = /^\s*test at (.+?):\d+:\d+\s*$/gmu;
const TAP_FAILED_AT = /^not ok\b[^\n]*\n(?:[ \t][^\n]*\n)*?[ \t]+location: '(.+?):\d+:\d+'/gmu;

/**
 * The test files, with `/` separators, that `node --test` output `out` names as failed and that exist under `dir`.
 * An absolute path counts when it is under `dir`; TAP escapes each backslash, so a run of separators is one.
 */
export function failedTestFiles(out, dir) {
  const named = [...out.matchAll(FAILED_AT), ...out.matchAll(TAP_FAILED_AT)].map((m) => m[1].replaceAll(/\\+/gu, '/'));
  const files = named.map((f) => (path.isAbsolute(f) ? path.relative(dir, f).replaceAll('\\', '/') : f));
  return [...new Set(files)].filter(
    (f) => f && !f.startsWith('../') && !path.isAbsolute(f) && existsSync(path.join(dir, f)),
  );
}

const FAILED_TEST = /^\s*(?:✖|×|not ok\b|FAIL\b)/u;
// The section where `node --test` prints each failed test with its error, after the summary.
const FAILING_SECTION = /^\s*✖ failing tests:\s*$/u;
const STACK_FRAME = /^\s+at /u;

/** The 12-line blocks that start at a failed test line, none starting inside the one before. */
function failedBlocks(lines) {
  const blocks = [];
  let end = 0;
  for (const [i, line] of lines.entries()) {
    if (i >= end && FAILED_TEST.test(line)) {
      end = i + 12;
      blocks.push(lines.slice(i, end).join('\n'));
    }
  }
  return blocks;
}

/**
 * The failed tests of a gate's output, then its end, without a test runner's progress-dot lines.
 * A long run prints its failures far above the summary, so the end alone does not name them. When the
 * output has a failing tests section, that section gives them, with their errors and no stack frames: the
 * names alone repeat in each summary and fill the space before any error.
 */
export function gateTail(out) {
  let lines = out.split('\n').filter((line) => !/^[·.x*-]{20,}\s*$/u.test(line));
  const hasSection = lines.some((line) => FAILING_SECTION.test(line));
  if (hasSection) {
    lines = lines.filter((line) => !STACK_FRAME.test(line));
  }
  const section = lines.findLastIndex((line) => FAILING_SECTION.test(line));
  const failed = (
    hasSection
      ? lines
          .slice(section + 1)
          .join('\n')
          .trim()
      : failedBlocks(lines).join('\n…\n')
  ).slice(0, 2000);
  const end = lines
    .join('\n')
    .trim()
    .slice(failed ? -800 : -2500);
  return failed ? `Failed tests:\n${failed}\n…\nEnd of the output:\n${end}` : end;
}

/** The names of the failed tests in the full output of a gate (`gateTail` cuts some off); at most 20. */
export function failedTestNames(out) {
  const names = String(out)
    .split(/\r?\n/u)
    .flatMap((line) => {
      const mark = FAILED_TEST.exec(line)?.[0];
      if (!mark) {
        return [];
      }
      const rest = line.slice(mark.length);
      // Only TAP numbers its tests; with another mark, a leading number is part of the name.
      const unnumbered = mark.endsWith('not ok') ? rest.replace(/^\s*(?:\d+\s*)?(?:-\s+)?/u, '') : rest;
      const name = unnumbered.replace(/\s*\([\d.]+\s*m?s\)\s*$/u, '').trim();
      return name && name !== 'failing tests:' ? [name] : [];
    });
  return [...new Set(names)].slice(0, 20);
}

// A longer command line runs the full command: Windows cuts a command line at 8191 characters.
const MAX_LINE = 6000;

/** Command line `cmd` with `{e2e}` replaced by `paths`. */
const withE2e = (cmd, paths) => (cmd.includes('{e2e}') ? cmd.replaceAll('{e2e}', () => paths).trimEnd() : cmd);

const inSeconds = (ms) => `${Math.round(ms / 1000)}s`;

/** The time of a gate for the log; split into tests and waiting when it waited at least 1 s for its lock. */
function gateTimes(ms, waitedMs) {
  return waitedMs >= 1000 ? `tests ${inSeconds(ms - waitedMs)}, waited ${inSeconds(waitedMs)}` : inSeconds(ms);
}

// The merged source is the contract: only the tester adapts to a name or shape. Else both rename to match each other, and swap places each round.
const GATE_SIDE = {
  tester:
    'Fix test files only. The exported names and shapes of the merged source are final: make the tests use them. Never ask for a rename.',
  coder:
    'Fix source and docs only. Keep every exported name and shape the merged source has; add, never rename or remove. A test that disagrees on a name is the tester to fix.',
};

export class SwarmGates extends SwarmWorktrees {
  /**
   * Run the commands of a `gates` stage in worktree `p`, in order. Returns the first failure, or null when all pass.
   * `affected`: a command in `swarm.affected` runs only the tests that the diff of ticket `n` affects. Else it
   * runs in full, and its log line says so with `why`. `level` (`full gate` or `ticket gate`) ends each log line.
   * `e2e` replaces `{e2e}` in a command line (see `ticketGates`).
   */
  async runChecks(
    n,
    p,
    stage = this.boardGates(),
    { affected = false, why = 'not a ticket gate', level = 'full gate', e2e = '', label = String(n) } = {},
  ) {
    const commands = stage.commands ?? [];
    const progress = gateProgress({ dir: this.dir, key: this.key, label, cmds: commands });
    const failed = await this.runEach(n, p, stage, { affected, why, level, e2e }, progress);
    progress.end({ ok: !failed, failed: failed?.cmd ?? null });
    return failed;
  }

  /** The commands of `runChecks`, in order; reports to `progress`. */
  async runEach(n, p, stage, { affected, why, level, e2e }, progress, i = 0) {
    const commands = stage.commands ?? [];
    if (i >= commands.length) {
      return null;
    }
    const cmd = commands[i];
    const full = { run: cmd, note: this.sw.affected?.[cmd] ? ` (full suite: ${why})` : '' };
    const picked = affected ? this.affectedRun(n, p, cmd) : full;
    const note = `${picked.note} (${level})`;
    if (picked.run) {
      const run = withE2e(picked.run, e2e);
      const failed = await this.runCheck(n, p, { cmd, rerun: stage.rerun, run, note, progress, i });
      if (failed) {
        return failed;
      }
    } else {
      this.emit(`#${n} check skipped${note}: ${cmd}`);
    }
    return this.runEach(n, p, stage, { affected, why, level, e2e }, progress, i + 1);
  }

  /** The `gates` stage of `board.json`: `swarm.checks` and `swarm.rerun`. */
  boardGates() {
    return { commands: this.sw.checks ?? [], rerun: this.sw.rerun ?? [], fail: 'soft' };
  }

  /**
   * What the `gates` stage `stage` of a ticket round runs in worktree `p`: `{ stage, level, e2e }`. `e2e` is the
   * value of `{e2e}`: the quoted paths of the files matching `swarm.e2e` that the diff of ticket `n` against its
   * base added or changed. When that diff cannot be read, or the paths make a command line too long, the stage
   * runs the full gates of `swarm.checks`.
   */
  ticketGates(n, p, stage) {
    const commands = (stage.commands ?? []).filter((c) => c.includes('{e2e}'));
    if (commands.length === 0) {
      return { stage, level: 'ticket gate', e2e: '' };
    }
    let why;
    try {
      const e2e = this.e2eFiles(n, p)
        .map((f) => `"${f}"`)
        .join(' ');
      if (commands.every((c) => withE2e(c, e2e).length <= MAX_LINE)) {
        return { stage, level: 'ticket gate', e2e };
      }
      why = 'the end-to-end files are too long for one command line';
    } catch (error) {
      why = `the diff could not be read: ${String(error.message).split(/\r?\n/u)[0]}`;
    }
    this.emit(`#${n} full gates instead of ticket gates: ${why}`);
    const { commands: full, rerun } = this.boardGates();
    return { stage: { ...stage, commands: full, rerun }, level: 'full gate', e2e: '' };
  }

  /** The files matching `swarm.e2e` that the diff of ticket `n` against its base added or changed. */
  e2eFiles(n, p) {
    if (!this.sw.e2e) {
      return [];
    }
    const range = `${this.baseOf(n)}...HEAD`;
    const diff = git(p, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', range);
    const pattern = new RegExp(this.sw.e2e, 'u');
    return diff.split('\0').filter((f) => f && pattern.test(f));
  }

  /**
   * The command line of gate `cmd` in worktree `p` for the diff of ticket `n` against its base, and its log note.
   * With a `swarm.affected` template for `cmd`, it runs the affected test files; an empty `run` runs no test.
   */
  affectedRun(n, p, cmd) {
    const template = this.sw.affected?.[cmd];
    if (!template) {
      return { run: cmd, note: '' };
    }
    let picked;
    try {
      const diff = git(p, 'diff', '--name-only', '--no-renames', `${this.baseOf(n)}...HEAD`);
      picked = affectedTests(p, diff.split(/\r?\n/u).filter(Boolean));
    } catch (error) {
      picked = { full: `the affected tests could not be worked out: ${String(error.message).split(/\r?\n/u)[0]}` };
    }
    if (picked.full) {
      return { run: cmd, note: ` (full suite: ${picked.full})` };
    }
    const count = picked.files.length;
    if (count === 0) {
      return { run: '', note: ' (no affected tests)' };
    }
    const run = template.replaceAll('{files}', picked.files.map((f) => `"${f}"`).join(' '));
    if (run.length > MAX_LINE) {
      return { run: cmd, note: ` (full suite: ${count} affected test files are too long for one command line)` };
    }
    return { run, note: ` (affected tests: ${count} file${count === 1 ? '' : 's'})` };
  }

  /**
   * Run one gate command; one in `rerun` runs again once after a failure. With `swarm.retest` set and failed test
   * files named in the output (`failedTestFiles`), only those files run again, with `swarm.retest`. Returns its
   * failure `{ cmd, tail, failedTests }` (the output of the first run when only the files ran again), or null when it
   * passes. `run`: the command line, `cmd` when none; `note` follows `cmd` in the log lines.
   */
  async runCheck(n, p, { cmd, rerun = this.sw.rerun, run = cmd, note = '', progress = null, i = 0 }) {
    const shared = this.sw.locked.some((l) => cmd.startsWith(l));
    // `swarm.rerun` gates time out when parallel tickets load the machine: one ticket at a time runs them.
    const heavy = !shared && (rerun ?? []).includes(cmd);
    let lockName = heavy ? 'gates' : '';
    if (shared) {
      lockName = 'browser';
    }
    // A hung check is killed at `checkTimeoutMin`; under a lock the limit starts when the lock is taken.
    const limit = this.sw.checkTimeoutMin;
    const ticket = Number(n) || null;
    const who = ticket ? `--ticket ${ticket} --by runner` : '--by runner';
    // With progress, the lock prints a line once it is held: the test time of the gate starts there.
    const announce = progress ? ' --announce' : '';
    const locked = (cmdLine) =>
      lockName ? `node "${SELF}" lock --name ${lockName} --timeout ${limit} ${who}${announce} -- ${cmdLine}` : cmdLine;
    const line = locked(run);
    // A command that passed on this tree already is not run again; failures and flaky passes are never kept.
    let key = null;
    let tree = '';
    if (!(this.sw.nocache ?? []).some((c) => cmd.startsWith(c))) {
      try {
        tree = treeOf(p);
        key = tree.endsWith('+dirty') ? null : cacheKey(tree, run);
        if (key && cached(this.root, key)) {
          this.emit(`#${n} check ok (same tree, cached): ${cmd}${note}`);
          this.history.recordGate(this.state.tickets[n], { cmd, ok: true, ms: 0, cached: true });
          this.save();
          progress?.cached(i);
          return null;
        }
      } catch {
        key = null;
      }
    }
    const t0 = Date.now();
    const opts = {
      cwd: p,
      shell: true,
      timeoutMs: (lockName ? this.sw.agentTimeoutMin : limit) * 60e3,
      env: gateEnv(this.root, this.state.tickets[n]),
    };
    progress?.start(i, { locked: Boolean(lockName) });
    const watch = () => (progress ? { onOut: lineSplitter((text) => progress.line(text)) } : {});
    let r = await sh(line, [], { ...opts, ...watch() });
    let flaky = '';
    if (r.code !== 0 && heavy) {
      const retest = retestAt(p, this.sw.retest);
      const files = retest ? failedTestFiles(`${r.out}${r.err}`, p) : [];
      if (files.length) {
        // Only the failed files run again: a test that fails alone is a real failure, one that passes alone is
        // flaky (often a test the ticket never touched). Either way no round waits on the full suite twice.
        // Under the same lock: outside it, the next holder's full suite loads every core and the files time out again.
        const again = await sh(locked(`${retest} ${files.map((f) => `"${f}"`).join(' ')}`), [], {
          ...opts,
          timeoutMs: opts.timeoutMs, // the lock's own --timeout limits the run once it is held
          ...watch(),
        });
        if (again.code === 0) {
          flaky = files.join(' ');
        }
        // A file that fails alone is the failure to report: its output, not that of the loaded full run.
        r = again;
      } else {
        // Agents still load the machine: rerun once before a round is spent.
        this.emit(`#${n} check failed, rerun: ${cmd}${note}`);
        progress?.start(i, { locked: Boolean(lockName) });
        r = await sh(line, [], { ...opts, ...watch() });
      }
    }
    const ms = Date.now() - t0;
    const waitedMs = lockName ? runnerWaitedMs(p, { ticket, since: t0 }) : 0;
    progress?.finish(i, { ok: r.code === 0, ms: Math.max(0, ms - waitedMs) });
    const times = gateTimes(ms, waitedMs);
    this.history.recordGate(this.state.tickets[n], { cmd, ok: r.code === 0, ms }); // a catch-up has no ticket
    this.save();
    if (r.code !== 0) {
      this.emit(`#${n} check failed (${times}): ${cmd}${note}`);
      const killed = r.timedOut ? `\nKilled: it ran over ${opts.timeoutMs / 60e3} min.` : '';
      const out = `${r.out}${r.err}${killed}`;
      return { cmd, tail: gateTail(out), failedTests: failedTestNames(out) };
    }
    if (flaky) {
      this.emit(`#${n} check flaky (${times}): ${cmd}${note}: failed, then passed alone: ${flaky}`);
      return null;
    }
    if (key) {
      rememberPass(this.root, { key, cmd, tree, ticket, now: Date.now() });
    }
    this.emit(`#${n} check ok (${times}): ${cmd}${note}`);
    return null;
  }

  /** One `gates` stage: its repo gates run here, by the runner. A failure goes back with no reviewer run. */
  async gateStage({ n, tier }, stage, merge) {
    const T = this.t(n);
    T.gateHead = git(merge, 'rev-parse', 'HEAD');
    this.setStep(n, 'gates'); // saves the state
    await this.pauseGate();
    // A ticket gate runs only what the ticket needs; only a split's final merge and the end of a run run all.
    const { stage: ran, level, e2e } = this.ticketGates(n, merge, stage);
    const failed = await this.runChecks(n, merge, ran, { affected: true, level, e2e });
    delete T.gateHead;
    if (failed) {
      this.gateFail(n, tier, { ...failed, stage });
      return false;
    }
    return true;
  }

  /**
   * A repo gate failed: count a FAIL round and send the output to the workers of `gateRoles`, each for its own files. The
   * `fail` of `failed.stage` says if it counts soft (the default) or hard.
   */
  gateFail(n, tier, failed) {
    const { stage = this.boardGates() } = failed;
    const T = this.t(n);
    T.rows.push(
      `| #${n} | ${T.rounds} | ${tierName(tier)} | FAIL | runner check failed: ${failed.cmd.replaceAll('|', '/')} |`,
    );
    const roles = this.gateRoles(n, failed);
    T.lastGate = { cmd: failed.cmd, roles };
    T.findings = roles.map((role) => ({
      role,
      file: '(repo gate)',
      problem: `"${failed.cmd}" failed after the round merge. ${GATE_SIDE[role] ?? ''} Output tail:\n${failed.tail}`,
    }));
    this.history.recordFindings(T, T.findings);
    // A gate failure is mostly a coder/tester mismatch, not a weak model.
    const soft = stage.fail !== 'hard';
    softOrHardFail(T, soft, this.ladderOf(n));
    this.history.closeRound(T, soft ? 'soft' : 'fail', stage.id);
    T.failRounds = (T.failRounds ?? 0) + 1;
    T.unfinished = false;
    this.save();
  }

  /**
   * The workers that rerun after a gate failure. Route by the files the output names: when one worker owns
   * every one (see `ownerOf`), only it reruns. Else the coder alone reruns first: two workers at once adapt to each
   * other, round after round. When the same gate failed again after only one worker reran, the cause is on the other
   * side too (a test can fail on a source bug): every worker reruns. With no `coder` worker, an unclear failure goes
   * to every worker.
   */
  gateRoles(n, failed) {
    const workers = this.roles(n).filter((r) => r !== 'merge');
    const last = this.t(n).lastGate;
    if (last?.cmd === failed.cmd && last.roles.length === 1) {
      return workers;
    }
    const paths = namedFiles(failed.tail, this.wt(n, this.intRole(n)));
    const owners = new Set(paths.map((f) => this.ownerOf(n, f)));
    const only = owners.size === 1 ? [...owners][0] : null;
    if (only && workers.includes(only)) {
      return [only];
    }
    return workers.includes('coder') ? ['coder'] : workers;
  }

  /**
   * Review the integration branch with the reviewers of `stage` (the first `review` stage when none), all at
   * the same time. A diff over its `splitAbove` gets one reviewer per part; 3 agents run at a time. `ran`: the
   * gate commands that passed on this HEAD.
   */
  async review({ n, issue, cwd, tier, stage = this.firstReview(n), ran }) {
    const mockups = this.isUiStage(stage) ? mockupLines(issue?.body) : [];
    if (mockups.length > 0) {
      return this.uiReview({ n, issue, cwd, tier, stage, mockups });
    }
    const parts = reviewParts(
      git(cwd, 'diff', '--numstat', '--no-renames', `${this.baseOf(n)}...HEAD`),
      stage.splitAbove ?? this.sw.reviewMaxLines,
    );
    const total = Math.max(parts.length, 1);
    if (total > 1) {
      this.emit(`#${n} review split into ${total} parts`);
    }
    const jobs = stage.agents.flatMap((a) => Array.from({ length: total }, (_, index) => ({ a, index })));
    const reviews = [];
    for await (const k of loopWhile((at) => at * 3 < jobs.length)) {
      const batch = jobs.slice(k * 3, k * 3 + 3).map(async ({ a, index }) => {
        const extra = this.reviewTask(n, ran) + this.shotLine(n) + partTask(parts, index);
        const prompt = this.facts({ n, issue, role: 'reviewer', tier, extra });
        // Parallel reviewers write one stream file each.
        const own = a.agent === `swarm-${a.role}` ? '' : a.role;
        const part = [own, total > 1 ? index + 1 : 0].filter(Boolean).join('-') || 0;
        return this.agent({ role: a.agent, as: a.role, n, cwd, tier, prompt, schema: REVIEW_SCHEMA, part });
      });
      // Every part ends before a failure stops the ticket: no reviewer outlives its worktree.
      const settled = await Promise.allSettled(batch);
      const bad = settled.find((r) => r.status === 'rejected');
      if (bad) {
        throw bad.reason;
      }
      reviews.push(...settled.map((r) => r.value));
    }
    return mergeReviews(reviews);
  }

  /** The screenshot line of a reviewer prompt: `swarm.shot` with the folder of this round, or that there is none. */
  shotLine(n) {
    const dir = this.shotDir(n);
    // Forward slashes: a POSIX shell reads a backslash as an escape.
    const out = `${dir.replaceAll('\\', '/')}/`;
    const command = shotCommand(this.sw, /\s/u.test(out) ? `"${out}"` : out);
    return command ? `Screenshot command: ${command}\n` : 'There is no screenshot command.\n';
  }

  /** The shot folder of the current round of ticket `n`. */
  shotDir(n) {
    return path.join(this.root, '.claude', 'swarm', 'shots', String(this.key), String(n), String(this.t(n).rounds));
  }

  /** True for the stage of the UI check: id `ui-review` or a `swarm-ui-reviewer` agent. */
  isUiStage(stage) {
    return stage?.id === 'ui-review' || (stage?.agents ?? []).some((a) => a.agent === 'swarm-ui-reviewer');
  }

  /**
   * The UI check of a ticket with `Mockup:` lines (SPEC 5.13): shots and DOM checks by the runner, then the
   * reviewers of `stage` on the `look` checks only. One verdict; `ui-check.json` holds the results.
   */
  async uiReview({ n, issue, cwd, tier, stage, mockups }) {
    const dir = this.shotDir(n);
    const ui = await uiCheck({ n, cwd, dir, screens: mockups, swarm: this.sw }, this.uiDeps(n));
    if (ui.blocked) {
      this.emit(`#${n} UI check blocked`);
      return mergeReviews([{ verdict: 'FAIL', kind: 'blocked', reason: ui.blocked, findings: [], commands: [] }]);
    }
    const dom = {
      verdict: ui.findings.length > 0 ? 'FAIL' : 'PASS',
      findings: ui.findings,
      commands: [`UI check (DOM): ${ui.findings.length} failed`],
    };
    const looks = lookChecks(ui.results);
    if (looks.length === 0) {
      return mergeReviews([dom]);
    }
    const prompt = this.facts({ n, issue, role: 'reviewer', tier, extra: lookTask(looks) });
    const reviews = await Promise.all(
      stage.agents.map((a) => {
        const part = a.agent === `swarm-${a.role}` ? 0 : a.role;
        return this.agent({ role: a.agent, as: a.role, n, cwd, tier, prompt, schema: REVIEW_SCHEMA, part });
      }),
    );
    const look = mergeReviews(reviews);
    const results = withLook(ui.results, look.kind === 'blocked' ? null : look);
    writeJson(path.join(dir, 'ui-check.json'), { n, screens: results });
    return mergeReviews([dom, ...reviews]);
  }

  /** The commands and files of the UI check: `swarm.shot` runs in a shell, under the browser lock when shared. */
  uiDeps(n) {
    return {
      run: (cmd, { cwd }) => {
        const shared = (this.sw.locked ?? []).some((l) => cmd.startsWith(l));
        const limit = this.sw.checkTimeoutMin;
        const line = shared
          ? `node "${SELF}" lock --name browser --timeout ${limit} --ticket ${n} --by runner -- ${cmd}`
          : cmd;
        return sh(line, [], { cwd, shell: true, timeoutMs: (shared ? this.sw.agentTimeoutMin : limit) * 60e3 });
      },
      readJson: (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined),
      writeJson,
      exists: existsSync,
    };
  }

  /** The first `review` stage of ticket `n`. */
  firstReview(n) {
    return this.pipelineOf(n).stages.find((s) => s.kind === 'review');
  }

  /**
   * The task of a reviewer. `ran`: the gate commands that passed on this HEAD; the ticket gates when none. The
   * full suite of `swarm.checks` is the runner's too, so it is listed with them.
   */
  reviewTask(n, ran) {
    const passed = ran ? ran.map((c) => `"${c}"`).join(', ') : this.gatesList();
    const full = (this.sw.checks ?? []).map((c) => `"${c}"`).filter((c) => !passed.includes(c));
    const listed = [passed, ...full].filter(Boolean).join(', ');
    const gates = listed
      ? `Already run, do not run: ${listed}. The runner runs these itself: its repo gates on this HEAD passed, and it runs the full suite.\n`
      : '';
    const done = `${gates}Skip any ticket check that equals a command already run or contains \`npm test\`, and do not report it in \`skipped\`. Run only the ticket's other checks.\n`;
    const tag = this.t(n).noTests
      ? 'The ticket says Tests: none. Tag every finding coder.'
      : 'Tag each finding with the role whose branch must fix it: tester for test files, coder for everything else.';
    return `Review: git diff ${this.baseOf(n)}...HEAD in your worktree. Do not edit, stage or commit.\n${done}${tag}\n`;
  }
}
