import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { affectedTests } from './affected.mjs';
import { retestAt, TEST_FILE } from '../files.mjs';
import { SELF } from '../loop/agents.mjs';
import { cacheKey, cached, rememberPass, treeOf } from './gate-cache.mjs';
import { failedTestFiles } from './failed-files.mjs';
import { recordFlaky } from './flaky.mjs';
import { gateProgress, lineSplitter } from './gate-progress.mjs';
import { softOrHardFail, tierName } from '../ladder/ladder.mjs';
import { hostFreeEnv } from '../run-files/hidden.mjs';
import { RUN_ENV, runnerWaits, testSlots } from '../commands/lockrecord.mjs';
import { sh, git, gitOk } from '../run-files/proc.mjs';
import { reviewParts, partTask, earlierTask, mergeReviews, shotCommand } from './review.mjs';
import { REVIEW_SCHEMA } from '../loop/schemas.mjs';
import { fixtureTask, lookChecks, lookTask, mockupLines, uiCheck, withLook } from './ui-review.mjs';
import { mayWeaken, WEAKENED, weakenedIn, weakenedTail } from './weakened.mjs';
import { SwarmWorktrees } from '../worktrees/worktrees.mjs';
import { loopWhile } from '../loop/loop-while.mjs';

function writeJson(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify(data, null, 2)}
`,
  );
}

export function gateEnv(root, T) {
  const env = { ...hostFreeEnv(process.env), DELAMAIN_REMOTE: 'off' };
  const files = T?.testJobs ?? testSlots(root).files;
  if (files === undefined) {
    delete env.SWARM_TEST_JOBS;
  } else {
    env.SWARM_TEST_JOBS = String(files);
  }
  return env;
}

export function namedFiles(text, dir) {
  const named = (text.match(/[\w.-]+(?:[/\\]+[\w.-]+)+\.\w+/gu) ?? []).map((f) => f.replaceAll(/[/\\]+/gu, '/'));
  return [...new Set(named)].filter((f) => existsSync(path.join(dir, f)));
}

const FAILED_TEST = /^\s*(?:✖|×|not ok\b|FAIL\b)/u;
const FAILING_SECTION = /^\s*✖ failing tests:\s*$/u;
const STACK_FRAME = /^\s+at /u;
const FAILURE_AT = /^\s*test at (.+?):\d+:\d+\s*$/u;
const FAILURE_END = /^(?:# |✔|ℹ|\[lock )/u;
const FAILURE_ROOM = 4000;
const FAILURE_LEAST = 300;

function failuresOf(lines) {
  const failures = new Map();
  let open = null;
  for (const line of lines) {
    if (FAILURE_AT.test(line)) {
      open = [];
      failures.set(line.trim(), open);
    } else if (FAILURE_END.test(line) || FAILING_SECTION.test(line)) {
      open = null;
    }
    open?.push(line);
  }
  return [...failures.values()].map((block) => block.join('\n').trim());
}

function failureText(failures) {
  const files = new Set(failures.map((block) => FAILURE_AT.exec(block.split('\n', 1)[0])[1]));
  const share = Math.max(FAILURE_LEAST, Math.floor(FAILURE_ROOM / failures.length));
  const blocks = failures.map((block) => (block.length > share ? `${block.slice(0, share)}…` : block));
  return `${[...files].join('\n')}\n\n${blocks.join('\n\n').slice(0, FAILURE_ROOM)}`;
}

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

export function gateTail(out) {
  let lines = out.split('\n').filter((line) => !/^[·.x*-]{20,}\s*$/u.test(line));
  const hasSection = lines.some((line) => FAILING_SECTION.test(line));
  if (hasSection) {
    lines = lines.filter((line) => !STACK_FRAME.test(line));
  }
  const failures = hasSection ? failuresOf(lines) : [];
  const failed = failures.length > 0 ? failureText(failures) : failedBlocks(lines).join('\n…\n').slice(0, 2000);
  const end = lines
    .join('\n')
    .trim()
    .slice(failed ? -800 : -2500);
  return failed ? `Failed tests:\n${failed}\n…\nEnd of the output:\n${end}` : end;
}

export function failedTestNames(out) {
  const names = String(out)
    .split(/\r?\n/u)
    .flatMap((line) => {
      const mark = FAILED_TEST.exec(line)?.[0];
      if (!mark) {
        return [];
      }
      const rest = line.slice(mark.length);
      const unnumbered = mark.endsWith('not ok') ? rest.replace(/^\s*(?:\d+\s*)?(?:-\s+)?/u, '') : rest;
      const name = unnumbered.replace(/\s*\([\d.]+\s*m?s\)\s*$/u, '').trim();
      return name && name !== 'failing tests:' ? [name] : [];
    });
  return [...new Set(names)].slice(0, 20);
}

const MAX_LINE = 6000;

const withE2e = (cmd, paths) => (cmd.includes('{e2e}') ? cmd.replaceAll('{e2e}', () => paths).trimEnd() : cmd);

function placeNote(machine) {
  if (machine === undefined) {
    return '';
  }
  return machine ? ` on ${machine}` : ' on this PC (NO TEST MACHINE ANSWERED)';
}

const inSeconds = (ms) => `${Math.round(ms / 1000)}s`;

function gateTimes(ms, waitedMs) {
  return waitedMs >= 1000 ? `tests ${inSeconds(ms - waitedMs)}, waited ${inSeconds(waitedMs)}` : inSeconds(ms);
}

const GATE_SIDE = {
  tester:
    'Fix test files only. The exported names and shapes of the merged source are final: make the tests use them. Never ask for a rename.',
  coder:
    'Fix source and docs only. Keep every exported name and shape the merged source has; add, never rename or remove. A test that disagrees on a name is the tester to fix.',
};

export class SwarmGates extends SwarmWorktrees {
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

  boardGates() {
    return { commands: this.sw.checks ?? [], rerun: this.sw.rerun ?? [], fail: 'soft' };
  }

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

  e2eFiles(n, p) {
    if (!this.sw.e2e) {
      return [];
    }
    const range = `${this.baseOf(n)}...HEAD`;
    const diff = git(p, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', range);
    const pattern = new RegExp(this.sw.e2e, 'u');
    return diff.split('\0').filter((f) => f && pattern.test(f));
  }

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

  async runCheck(n, p, { cmd, rerun = this.sw.rerun, run = cmd, note = '', progress = null, i = 0 }) {
    const shared = this.sw.locked.some((l) => cmd.startsWith(l));
    const heavy = !shared && (rerun ?? []).includes(cmd);
    let lockName = heavy ? 'gates' : '';
    if (shared) {
      lockName = 'browser';
    }
    const limit = this.sw.checkTimeoutMin;
    const ticket = Number(n) || null;
    const who = ticket ? `--ticket ${ticket} --by runner` : '--by runner';
    const announce = progress ? ' --announce' : '';
    const locked = (cmdLine) =>
      lockName ? `node "${SELF}" lock --name ${lockName} --timeout ${limit} ${who}${announce} -- ${cmdLine}` : cmdLine;
    const line = locked(run);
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
    const t0 = performance.now();
    const waitedBefore = lockName ? runnerWaits(p, ticket) : 0;
    const opts = {
      cwd: p,
      shell: true,
      timeoutMs: (lockName ? this.sw.agentTimeoutMin : limit) * 60e3,
      env: { ...gateEnv(this.root, this.state.tickets[n]), [RUN_ENV]: this.key },
    };
    const watch = () => (progress ? { onOut: lineSplitter((text) => progress.line(text)) } : {});
    const attempt = (command) =>
      this.uncut(n, `check ${cmd}`, () => {
        progress?.start(i, { locked: Boolean(lockName) });
        return sh(command, [], { ...opts, ...watch(), cuttable: true });
      });
    let r = await attempt(line);
    this.machineNews(n, r.err);
    let flaky = [];
    let how = 'alone';
    if (r.code !== 0 && heavy && this.sw.retryFailed !== false) {
      let failed = `${r.out}${r.err}`;
      const retest = retestAt(p, this.sw.retest);
      let named = failedTestFiles(failed, p);
      if (!retest || named.length === 0) {
        this.emit(`#${n} check failed, rerun: ${cmd}${note}`);
        r = await attempt(line);
        if (r.code === 0) {
          flaky = named.length > 0 ? named : [cmd];
          how = 'on a rerun';
        } else {
          failed = `${r.out}${r.err}`;
          named = failedTestFiles(failed, p);
        }
      }
      if (r.code !== 0 && retest && named.length > 0) {
        r = await attempt(locked(`${retest} ${named.map((f) => `"${f}"`).join(' ')}`));
        if (r.code === 0) {
          flaky = named;
        }
      }
      if (flaky.length > 0) {
        this.recordFlaky({ files: flaky, n, cmd, output: gateTail(failed) });
      }
    }
    const ms = Math.round(performance.now() - t0);
    const waitedMs = lockName ? runnerWaits(p, ticket) - waitedBefore : 0;
    progress?.finish(i, { ok: r.code === 0, ms: Math.max(0, ms - waitedMs) });
    const times = `${gateTimes(ms, waitedMs)}${placeNote(progress?.where())}`;
    this.history.recordGate(this.state.tickets[n], { cmd, ok: r.code === 0, ms });
    this.save();
    if (r.code !== 0) {
      this.emit(`#${n} check failed (${times}): ${cmd}${note}`);
      const killed = r.timedOut ? `\nKilled: it ran over ${opts.timeoutMs / 60e3} min.` : '';
      const out = `${r.out}${r.err}${killed}`;
      return { cmd, tail: gateTail(out), failedTests: failedTestNames(out) };
    }
    if (flaky.length > 0) {
      this.emit(`#${n} check flaky (${times}): ${cmd}${note}: failed, then passed ${how}: ${flaky.join(' ')}`);
      return null;
    }
    if (key) {
      rememberPass(this.root, { key, cmd, tree, ticket, now: Date.now() });
    }
    this.emit(`#${n} check ok (${times}): ${cmd}${note}`);
    return null;
  }

  machineNews(n, text) {
    for (const [, news] of String(text ?? '').matchAll(/^\[(?:machines|tests)\] !!! (.+) !!!\s*$/gmu)) {
      this.emit(`#${n} ${news}`);
    }
  }

  recordFlaky({ files, n, cmd, output }) {
    try {
      recordFlaky(this.root, { files, ticket: Number(n) || null, key: this.key, cmd, output });
    } catch (error) {
      this.emit(`#${n} the flaky record could not be written: ${error.message}`);
    }
  }

  weakenedCheck(n, issue, merge) {
    if (this.sw.keepTests === false || mayWeaken(issue?.body)) {
      return null;
    }
    const isTest = new RegExp(this.sw.testFile ?? TEST_FILE, 'u');
    let lines;
    try {
      lines = weakenedIn(merge, this.baseOf(n), (f) => isTest.test(f));
    } catch (error) {
      this.emit(`#${n} weakened tests not checked: ${String(error.message).split(/\r?\n/u)[0]}`);
      return null;
    }
    if (lines.length === 0) {
      return null;
    }
    this.emit(`#${n} check failed: ${WEAKENED}: ${lines.join('; ').slice(0, 300)}`);
    this.history.recordGate(this.state.tickets[n], { cmd: WEAKENED, ok: false, ms: 0 });
    return { cmd: WEAKENED, tail: weakenedTail(lines), side: 'tester' };
  }

  async gateStage({ n, tier, issue }, stage, merge) {
    const T = this.t(n);
    T.gateHead = git(merge, 'rev-parse', 'HEAD');
    this.setStep(n, 'gates');
    await this.pauseGate();
    const weakened = this.weakenedCheck(n, issue, merge);
    if (weakened) {
      delete T.gateHead;
      this.gateFail(n, tier, { ...weakened, stage });
      return false;
    }
    const { stage: ran, level, e2e } = this.ticketGates(n, merge, stage);
    const failed = await this.runChecks(n, merge, ran, { affected: true, level, e2e });
    delete T.gateHead;
    if (failed) {
      this.gateFail(n, tier, { ...failed, stage });
      return false;
    }
    return true;
  }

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
      problem: `"${failed.cmd}" failed after the round merge. ${failed.side ? '' : (GATE_SIDE[role] ?? '')} Output tail:\n${failed.tail}`,
    }));
    this.history.recordFindings(T, T.findings);
    const soft = stage.fail !== 'hard';
    softOrHardFail(T, soft, this.ladderOf(n));
    this.history.closeRound(T, soft ? 'soft' : 'fail', stage.id);
    T.failRounds = (T.failRounds ?? 0) + 1;
    T.unfinished = false;
    this.save();
  }

  gateRoles(n, failed) {
    const workers = this.roles(n).filter((r) => r !== 'merge');
    const last = this.t(n).lastGate;
    if (last?.cmd === failed.cmd && last.roles.length === 1) {
      return workers;
    }
    if (workers.includes(failed.side)) {
      return [failed.side];
    }
    const paths = namedFiles(failed.tail, this.wt(n, this.intRole(n)));
    const owners = new Set(paths.map((f) => this.ownerOf(n, f)));
    const only = owners.size === 1 ? [...owners][0] : null;
    if (only && workers.includes(only)) {
      return this.brokeOldTest(n, paths) ? workers : [only];
    }
    return workers.includes('coder') ? ['coder'] : workers;
  }

  brokeOldTest(n, paths) {
    const tests = paths.filter((f) => this.testRe.test(f));
    if (tests.length === 0) {
      return false;
    }
    const merge = this.wt(n, this.intRole(n));
    const changed = new Set(
      git(merge, 'diff', '--name-only', '--no-renames', '-z', `${this.baseOf(n)}...HEAD`).split('\0'),
    );
    return tests.some((f) => !changed.has(f));
  }

  async review({ n, issue, cwd, tier, stage = this.firstReview(n), ran }) {
    const mockups = this.isUiStage(stage) ? mockupLines(issue?.body) : [];
    if (mockups.length > 0) {
      return this.uiReview({ n, issue, cwd, tier, stage, mockups });
    }
    const since = this.sinceReview(n, stage, cwd);
    const parts = reviewParts(
      since?.numstat ?? git(cwd, 'diff', '--numstat', '--no-renames', `${this.baseOf(n)}...HEAD`),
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
        const earlier = since ? earlierTask(since.findings, parts, index) : '';
        const extra = this.reviewTask(n, ran, since?.head) + earlier + this.shotLine(n) + partTask(parts, index);
        const prompt = this.facts({ n, issue, role: 'reviewer', tier, extra });
        const own = a.agent === `swarm-${a.role}` ? '' : a.role;
        const part = [own, total > 1 ? index + 1 : 0].filter(Boolean).join('-') || 0;
        return this.agent({ role: a.agent, as: a.role, n, cwd, tier, prompt, schema: REVIEW_SCHEMA, part });
      });
      const settled = await Promise.allSettled(batch);
      const bad = settled.find((r) => r.status === 'rejected');
      if (bad) {
        throw bad.reason;
      }
      reviews.push(...settled.map((r) => r.value));
    }
    return mergeReviews(reviews);
  }

  sinceReview(n, stage, cwd) {
    const last = this.t(n).reviewed?.[stage.id];
    if (!last || !gitOk(cwd, 'merge-base', '--is-ancestor', last.head, 'HEAD')) {
      return null;
    }
    const names = (range) => git(cwd, 'diff', '--name-only', '--no-renames', range).split('\n').filter(Boolean);
    const base = this.baseOf(n);
    const files = [...new Set([...names(`${base}...HEAD`), ...names(`${base}...${last.head}`)])];
    const numstat = git(cwd, 'diff', '--numstat', '--no-renames', last.head, 'HEAD', '--', ...files);
    return numstat && files.length > 0 ? { ...last, numstat } : null;
  }

  shotLine(n) {
    const dir = this.shotDir(n);
    const out = `${dir.replaceAll('\\', '/')}/`;
    const command = shotCommand(this.sw, /\s/u.test(out) ? `"${out}"` : out);
    return command ? `Screenshot command: ${command}\n` : 'There is no screenshot command.\n';
  }

  shotDir(n) {
    return path.join(this.root, '.claude', 'swarm', 'shots', String(this.key), String(n), String(this.t(n).rounds));
  }

  isUiStage(stage) {
    return stage?.id === 'ui-review' || (stage?.agents ?? []).some((a) => a.agent === 'swarm-ui-reviewer');
  }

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

  sampleData(n, issue, cwd) {
    const checks = this.pipelineOf(n).stages.some((s) => this.isUiStage(s));
    const screens = checks ? mockupLines(issue?.body) : [];
    return fixtureTask({ cwd, screens, swarm: this.sw }, this.uiDeps(n));
  }

  uiDeps(n) {
    return {
      run: (cmd, { cwd }) => {
        const shared = (this.sw.locked ?? []).some((l) => cmd.startsWith(l));
        const limit = this.sw.checkTimeoutMin;
        const line = shared
          ? `node "${SELF}" lock --name browser --timeout ${limit} --ticket ${n} --by runner -- ${cmd}`
          : cmd;
        const timeoutMs = (shared ? this.sw.agentTimeoutMin : limit) * 60e3;
        return this.uncut(n, 'screenshot', () => sh(line, [], { cwd, shell: true, timeoutMs, cuttable: true }));
      },
      readJson: (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined),
      writeJson,
      exists: existsSync,
    };
  }

  firstReview(n) {
    return this.pipelineOf(n).stages.find((s) => s.kind === 'review');
  }

  reviewTask(n, ran, since) {
    const passed = ran ? ran.map((c) => `"${c}"`).join(', ') : this.gatesList();
    const rest = [...(this.sw.ticketChecks ?? []), ...(this.sw.checks ?? [])]
      .map((c) => `"${c}"`)
      .filter((c) => !passed.includes(c));
    const already = passed ? `Already run on this HEAD, do not run: ${passed}. These repo gates passed.\n` : '';
    const later = rest.length
      ? `Also do not run: ${[...new Set(rest)].join(', ')}. The runner runs these itself, after your review or at the end of the feature.\n`
      : '';
    const gates = `${already}${later}`;
    const done = `${gates}Skip any ticket check that equals a command already run or contains \`npm test\`, and do not report it in \`skipped\`. Run only the ticket's other checks.\n`;
    const tag = this.t(n).noTests
      ? 'The ticket says Tests: none. Tag every finding coder.'
      : 'Tag each finding with the role whose branch must fix it: tester for test files, coder for everything else.';
    const what = since
      ? `Re-review: you already reviewed this branch at ${since}. Review only what changed since, with git diff ${since} HEAD on the changed files named below. Check that your earlier findings are fixed, and that the new changes are sound and break no acceptance item. Do not review the rest of the ticket again.`
      : `Review: git diff ${this.baseOf(n)}...HEAD`;
    return `${what}${since ? '' : ' in your worktree.'} Do not edit, stage or commit.\n${done}${tag}\n`;
  }
}
