#!/usr/bin/env node
import '../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, repoRoot } from '../update-gh-board/board.mjs';
import { coverageCommandLine } from './health/coverage-record.mjs';
import { allow, ask, showPeers } from './runner/interface-decisions.mjs';
import {
  automergeCommand,
  COMMANDS,
  humanCommand,
  lock,
  MANUAL_COMMANDS,
  opt,
  STARTS,
} from './runner/interface-commands.mjs';
import { git } from './runner/interface-processes.mjs';
import { ignoreOwnFiles } from './runner/interface-files.mjs';
import { publishCommand } from './private/publish.mjs';
import { guardEnv } from './private/guards.mjs';

export { requestDrain, requestProvider, requestSlots, requestTestJobs } from './runner/interface-commands.mjs';

const ALL_COMMANDS = {
  ...COMMANDS,
  ...MANUAL_COMMANDS,
  ask,
  allow,
  automerge: automergeCommand,
  coverage: coverageCommandLine,
  human: humanCommand,
  publish: publishCommand,
};

const HELP = `delamain swarm: ticket swarm runner (config docs/agents/board.json)
  run <parent> [--base <branch>] [--from <ref>] [--slots <k>] [--provider <id>] [--[no-]backup]   swarm every ready child until none is left
  ticket <n>[,<n>...] [--base <branch>] [--provider <id>] [--[no-]backup]   swarm the named tickets only
  catchup <parent> [--from <ref>] [--model <tier>] [--effort <e>] [--note <text>] [--land-failed]   merge <ref> (default: current branch) into parent/<parent>; a merger agent settles conflicts (--note: design guidance for it); then the gates (--land-failed: land even when a gate fails, for a ticket that fixes it)
  automerge <parent> [--on] [--detach] [--ci-timeout <min>] [--demo-timeout <min>]
                                                 bring the parent's PR to a complete review once every child is closed and
                                                 blocking parents landed: caught up, CI green, demo proved. With
                                                 swarm.autoMerge on, or --on (this call only, no setting changed), merge it too.
                                                 Failed CI and demo gaps become child tickets.
                                                 Prints READY, MERGED, FIX (tickets to run), WAIT, HELD (a decision in the
                                                 Web UI) or RUNS; --detach: start it on its own and print its pid
  publish <parent> [--title <t>] [--body-file <f>] [--name <branch>] [--no-co-author]
                                                 private mode: catch parent/<parent> up, rebuild it as a clean history and show
                                                 what would go to the shared repo. Nothing is written there.
  publish <parent> --approve <code>              push what that review showed and open the pull request; only from a terminal
                                                 you type in
  publish <parent> --status                      ask for the pull request; a merged one closes the parent
  status [<key>]                                 phase, rounds and tier of each ticket in a run
  retry <key> <n>                                [--model <tier>]  resume a stopped ticket from its kept branches (--model: restart the ladder at <tier>: tier1, tier2 or tier3; else exhausted: one more top-tier round)
  split <key> <n>                                run the optimizer on a stopped ticket (restarts a dead run)
  unit <n> <name|default>                        set the Unit: line of issue <n> (default: remove it)
  undo <key> <n> [<answer id>]                   take back the optimizer's split or replan while no sub-ticket has started
  slots <key> <k>                                run k agents at once in a run; a live run takes it within a few seconds
  slots --all <k>                                run at most k agents at once in all the runs together
  test-slots [--gates <k>] [--files <m|default>]  show or set gates at once and test files per gate
  test-slots --run <key> --gates <k|default>     set the gates at once of one run, inside the number for all runs
  flaky [--issues|--dismiss|--json]             tests that failed in a gate and then passed: list them, open a needs-triage
                                                 issue for each, or dismiss them until they are flaky again
  try-tests one|two                              for Health: one runs one test file and counts the lines it prints; two runs the
                                                 ticket tests twice at once, in two throwaway worktrees, under the gates lock
  peers [--json]                                live runs: key, base, pid, running tickets and the files they change
  drain <key>                                    the live run starts no new ticket, finishes the running ones and exits
  provider <key> [--priority <id>] [--backup|--no-backup]
                                                 change the priority Provider or the backup of a run, from the next ticket
                                                 attempt (no flag: print the choice)
  pause <key>|--all [--now] [--until <ISO time>] [--reason <text>]
                                                 hold the run in place (--now: cut its agents and keep their work)
  resume <key>|--all                             remove the pause
  restart <key>                                  start the runner of a dead run again, detached (output: <key>.out)
  ask --key <key> --question <text> [--option <label>]... [--default <label>] [--timeout <min>] [--ticket <n>]
                                                 ask the owner in the Web UI; print the answer, or the default after the timeout (30)
  allow <rule>                                   add a permission rule to swarm.allow
  debug <key> <n> --prompt <text> [--role coder|tester|merger] [--model <tier>] [--effort <e>]
                                                 one agent in the ticket's worktree with your guidance; no squash, no close
  usage                                          plan usage per window and its reset time (claude -p /usage: no model call, no cost)
  watch <key> [--match <regex>] [--min <m>]      print new event-log lines that match (default: stops, needs, failures); exit at FINISHED or after <m> min (29)
  watch p<parent> --landing [--min <m>]          wait for the end of the landing (automerge) and print it: LANDING READY, MERGED,
                                                 FIX, WAIT, HELD or DIED
  demo <parent> --at pr|human:<n>                prove the milestone in two throwaway clones (.tmp-demo/) with swarm-demonstrator;
                                                 writes proof.json, and at pr comments the proof on the parent's PR
  human <parent> <n> --approve|--back [--note <text>]
                                                 the owner's answer to a Human ticket: approve it (it closes), or send it back
                                                 (a new ticket with the note builds it, and blocks this one until it is done)
  design <parent>                                write the design notes of the parent for the Architecture view; a run starts it at
                                                 its end (swarm.designNotes: false stops that)
  gc [--dry] [--only <name>] [--json]            remove stale worktrees and ticket branches, ended demo clones and unused
                                                 shared installs (--dry: list only; --only: one worktree or branch;
                                                 --json: print the stale items)
  pipeline show|check                            print the pipeline in use (docs/agents/pipeline.json, else the default),
                                                 or name each wrong field of it
  coverage                                       measure the line coverage of main under the gates lock
  deps                                           in a swarm worktree: replace shared dependency links with a private install
  machines [list | setup [<file>] | add <name> <address> [--port <p>] | dry-run <id> | remove <id>]
                                                 the test machines: containers on your Tailscale network that run the gates
                                                 (lock gates) and the test files of agents (lock tests) in place of this PC
  lock [--name <name>] -- <command...>           run a command under a machine-wide mutex (default name: browser)
                                                 and record the wait (the runner adds --ticket <n> --by runner;
                                                 --announce prints "# swarm-lock taken" once it holds the lock)
run: base defaults to parent/<parent>, made when missing from --from (default: the default branch fetched from origin);
     one live runner per parent: a second run of it refuses and names the live one; gc runs at the end.
ticket: base defaults to the current branch.
<tier> (--model): tier1 (the cheapest), tier2 or tier3; Haiku, Sonnet and Opus, in any case, read as the same tiers.
--provider (claude, antigravity): the agent CLI of every agent of the run; default: the saved one, else swarm.provider. The run
     keeps it; another one is refused until every ticket is done or closed. catchup and automerge use that of run p<parent>.
--backup / --no-backup: when a Provider runs out of usage, restart each ticket on it on the other one (default: the
     saved choice, else swarm.backup, off). Crashes, sign-in errors and failed tickets never switch.
--no-install skips the install command in new worktrees. State and event log: .claude/swarm/<key>.{json,log}.`;

async function lockCommand(a) {
  const i = a.indexOf('--');
  if (i === -1) {
    throw new Error('lock needs -- <command>');
  }
  const before = a.slice(0, i);
  await lock(opt(before, '--name', 'browser'), a.slice(i + 1), {
    timeoutMin: Number(opt(before, '--timeout', '0')),
    ticket: opt(before, '--ticket', ''),
    by: opt(before, '--by', 'agent'),
    announce: before.includes('--announce'),
  });
}

async function main(argv) {
  const [cmd, ...a] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(HELP);
    return;
  }
  if (cmd === 'lock') {
    await lockCommand(a);
    return;
  }
  const root = repoRoot();
  ignoreOwnFiles(root);
  guardEnv(root);
  const cfg = loadConfig(root);
  const commands = { ...ALL_COMMANDS, peers: showPeers };
  if (Object.hasOwn(commands, cmd)) {
    await commands[cmd](cfg, a);
    return;
  }
  if (a.includes('--no-install')) {
    cfg.swarm = { ...cfg.swarm, install: '' };
  }
  const current = git(root, 'branch', '--show-current');
  if (!Object.hasOwn(STARTS, cmd)) {
    throw new Error(`Unknown command "${cmd}".\n${HELP}`);
  }
  await STARTS[cmd]({ cfg, current }, a);
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.stderr || error.message || error).trim());
    process.exit(1);
  }
}
