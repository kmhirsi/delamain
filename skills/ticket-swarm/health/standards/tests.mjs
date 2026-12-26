import path from 'node:path';
import {
  lockLines,
  plainCommand,
  readFlaky,
  readTries,
  suiteFit,
  testCommands,
} from '../../runner/interface-files.mjs';
import { configOf, delamain, result } from '../registry/shared.mjs';

const LAST = 20;
const SHORT_LINES = 20;
const QUICK_MS = 60e3;
const FLAKY_DAYS = 14;
const DAY_MS = 24 * 60 * 60e3;
const BOARD = 'docs/agents/board.json';

const swarmOf = (root) => configOf(root)?.swarm ?? null;

const tests = (sw, commands) => testCommands(sw, commands)[0] ?? null;

function middle(numbers) {
  const sorted = numbers.toSorted((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2);
}

function timeText(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return seconds % 60 === 0 ? `${minutes} min` : `${minutes} min ${seconds % 60} s`;
}

function timesOf(lines, isMine) {
  const held = lines.filter((l) => Number.isFinite(l.heldMs) && !l.code && isMine(String(l.cmd ?? ''))).slice(-LAST);
  const ms = held.length > 0 ? middle(held.map((l) => l.heldMs)) : null;
  return { ms, time: ms === null ? null : timeText(ms), runs: held.length };
}

const startOf = (cmd) => cmd.split('{')[0].trim();

function onOneFile(retest) {
  return (cmd) => {
    const files = cmd.startsWith(retest) ? cmd.slice(retest.length).trim() : '';
    return Boolean(files) && (files.match(/"[^"]+"|\S+/gu) ?? []).length === 1;
  };
}

function levelsOf(root, sw) {
  const lines = lockLines(root);
  const full = tests(sw, sw.checks);
  const ticket = tests(sw, sw.ticketChecks ?? sw.checks);
  const apart = ticket !== full;
  const isOne = sw.retest ? onOneFile(sw.retest) : () => false;
  const starts = [ticket, sw.affected?.[ticket]].filter(Boolean).map(startOf);
  const ofTicket = (cmd) => !isOne(cmd) && starts.some((start) => cmd.startsWith(start));
  const ofFull = (cmd) => cmd === full;
  const whole = timesOf(lines, ofFull);
  const round = apart ? timesOf(lines, ofTicket) : whole;
  const slow = !(whole.ms !== null && whole.ms < QUICK_MS);
  return [
    sw.retest
      ? { id: 'coding', cmd: sw.retest, about: 'One test file', ...timesOf(lines, isOne) }
      : {
          id: 'coding',
          cmd: plainCommand(ticket),
          about: 'No command for one file, so agents run all',
          bad: slow,
          ...round,
        },
    {
      id: 'ticket',
      cmd: plainCommand(ticket),
      about: apart ? 'Only the quick tests' : 'The same tests as a feature',
      bad: !apart && slow,
      ...round,
    },
    { id: 'feature', cmd: full, about: 'All tests', ...whole },
  ];
}

const NO_TESTS = 'swarm.checks has no test command';

const withTests = (run) => (root, tools) => {
  const sw = swarmOf(root);
  return sw && tests(sw, sw.checks) ? run(root, sw, tools) : result('skip', sw ? NO_TESTS : 'no board config');
};

function split(root, sw) {
  const levels = levelsOf(root, sw);
  const [, ticket, feature] = levels;
  if (ticket.cmd !== plainCommand(feature.cmd)) {
    return { ...result('pass', 'a ticket runs its own tests, a feature runs all'), levels };
  }
  if (!ticket.bad) {
    return { ...result('pass', `all tests take ${feature.time}, so a ticket can run them all`), levels };
  }
  const time = feature.ms === null ? 'all tests' : `all ${feature.time} of tests`;
  const prompt = `Split the tests of this repo in two levels, so that a ticket runs only quick ones. Measure the test files, decide which are quick unit tests and which are end-to-end, and make a command that runs the quick ones. Set swarm.ticketChecks in ${BOARD} to the gates of a ticket with that command, keep swarm.checks as the full gates, and set swarm.e2e to a pattern for the end-to-end files. Write the rule down in the coding standards. Delete, skip and loosen no test. Run both levels once and tell me their times.`;
  return { ...result('fail', `every ticket runs ${time}`, { prompt }), levels };
}

function oneFile(_root, sw) {
  return sw.retest
    ? result('pass', sw.retest)
    : result('fail', 'no command: swarm.retest is not set', {
        prompt: `Set swarm.retest in ${BOARD} to the command that runs only the test files whose paths follow it (for example "node --test", "npx vitest run" or "pytest"). Use the test runner this repo already has. Prove it on one test file, and tell me the command and how long it took.`,
      });
}

const tryIt = (what) => ({ command: delamain(`swarm try-tests ${what}`) });

const untried = (what, detail) => ({ ...result('warn', detail, tryIt(what)), optional: true });

const running = () => ({ ...result('skip', 'trying it now'), optional: true });

function shortOutput(root, sw) {
  if (!sw.retest) {
    return result('skip', 'needs a command for one test file');
  }
  const { one } = readTries(root);
  if (one?.pid) {
    return running();
  }
  if (!one || one.cmd !== sw.retest) {
    return untried('one', 'not tried yet: an agent reads each line a run prints');
  }
  if (!one.ok) {
    return result('warn', `${path.posix.basename(one.file)} failed when it was tried`, tryIt('one'));
  }
  const count = `${one.lines} ${one.lines === 1 ? 'line' : 'lines'}`;
  return one.lines <= SHORT_LINES
    ? result('pass', `one file that passes prints ${count}`)
    : result('warn', `one file that passes prints ${count}, and an agent reads each of them`, {
        prompt: `Make a passing test run of this repo short. \`${sw.retest} "${one.file}"\` prints ${count} when it passes. Change the test command or its reporter so that a pass prints a few lines (the counts and the time), and a failure still prints the name, the file, the line and the whole error of each failed test. Then run \`${delamain('swarm try-tests one')}\` and tell me the new count. It should be ${SHORT_LINES} or less.`,
      });
}

function noFlaky(root, _sw, { now = Date.now } = {}) {
  const recent = Object.entries(readFlaky(root))
    .map(([file, f]) => Object.assign({ file }, f))
    .filter((f) => (f.issue || f.hits > (f.seen ?? 0)) && now() - Date.parse(f.last) < FLAKY_DAYS * DAY_MS)
    .toSorted((a, b) => b.hits - a.hits);
  const [worst] = recent;
  if (!worst) {
    return result('pass', `none failed and then passed in the last ${FLAKY_DAYS} days`);
  }
  const times = worst.hits === 1 ? 'once' : `${worst.hits} times`;
  const others = recent.length > 1 ? ` · ${recent.length - 1} more` : '';
  const detail = `${path.posix.basename(worst.file)} failed ${times} and then passed${others}`;
  const repo = configOf(root)?.repo;
  if (worst.issue && repo) {
    const link = { text: `Open #${worst.issue}`, href: `https://github.com/${repo}/issues/${worst.issue}` };
    return { ...result('warn', detail), link };
  }
  return result('warn', detail, {
    prompt: `Find out why \`${worst.file}\` sometimes fails and then passes, and fix the cause: a race, a timeout that depends on the machine, or state shared between tests. .claude/swarm/flaky.json holds the output of the last failure. Do not raise a timeout, retry, skip or loosen the test to hide it. Prove the fix with 20 runs under load.`,
  });
}

function sideBySide(root) {
  const { two } = readTries(root);
  if (two?.pid) {
    return running();
  }
  if (!two) {
    return untried('two', 'not tried yet: two runs may share a port, a database or a folder');
  }
  if (two.ok) {
    return result('pass', `two at once passed in ${timeText(two.ms)}`);
  }
  if (!two.alone) {
    const which = two.failed?.length > 0 ? `: ${two.failed[0]}` : '';
    return result('warn', `not known: one run alone fails too${which}`, tryIt('two'));
  }
  const which = two.failed?.length > 0 ? ` What failed: ${two.failed.join('; ')}.` : '';
  return result('warn', 'two at once failed, and one alone passed', {
    prompt: `Two runs of \`${two.cmd}\` at once fail in this repo, each in its own worktree, and one run alone passes.${which} Find what the runs share (a fixed port, a database, a folder in the temp dir, a cache) and give each run its own. Loosen and skip no test. Then prove it with \`${delamain('swarm try-tests two')}\`.`,
  });
}

function fitMachines(root, sw, { home } = {}) {
  const machines = suiteFit(root, home);
  if (machines.length === 0) {
    return result('skip', 'no test machine takes this repo');
  }
  const bad = machines.find((m) => m.late) ?? machines.find((m) => m.grown);
  if (!bad) {
    const slowest = machines.reduce((a, b) => (b.ms > a.ms ? b : a));
    return result('pass', `all tests take ${timeText(slowest.ms)} on ${slowest.name}`);
  }
  const detail = bad.late
    ? `all tests are too much for ${bad.name}: they were stopped before the end`
    : `all tests take ${timeText(bad.ms)} on ${bad.name}, and took ${timeText(bad.joinedMs)} when it joined`;
  return result('warn', detail, {
    prompt: `The tests of this repo have become too large for the test machine ${bad.name}: ${detail}. Trim them. Run \`${tests(sw, sw.checks)}\` once and list the slowest test files with their times. Then propose what to do with each of them: make its setup cheaper, share an expensive start between its tests, split it, replace an end-to-end test by a unit test where that proves the same, or merge tests that prove the same thing twice. Show me the list with the time each step saves, and change nothing before I agree. Never skip or loosen a test, and never raise a time limit, to win time.`,
  });
}

function weakenedStop(_root, sw) {
  return sw.keepTests === false
    ? result('warn', 'swarm.keepTests is off: an agent can delete a test to pass', {
        prompt: `Remove "keepTests": false from the swarm block of ${BOARD}, so that a ticket whose tests are deleted, skipped or check less fails its gate.`,
      })
    : result('pass', 'a deleted test or a lost assertion fails the gate');
}

const check = (id, title, run) => ({ id, group: 'tests', title, blocking: false, run: withTests(run) });

export const testsChecks = [
  check('tests-split', 'Quick tests apart from the full ones', split),
  check('tests-one-file', 'One test file alone', oneFile),
  check('tests-output', 'Short output', shortOutput),
  check('tests-flaky', 'No test fails now and then', noFlaky),
  check('tests-parallel', 'Two runs side by side', sideBySide),
  check('tests-machines', 'The tests fit the machines', fitMachines),
  check('tests-weakened', 'Weakened tests stop a ticket', weakenedStop),
];
