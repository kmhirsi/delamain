#!/usr/bin/env node
// Ticket swarm runner. Drives coder + tester -> round merge -> reviewer -> squash for tickets on a
// GitHub Projects board, escalating model and effort per reviewer FAIL. Prints one event line per stage.
// Config: <repo>/docs/agents/board.json (see update-gh-board). Run with no args for help.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, repoRoot } from '../update-gh-board/board.mjs';
import { coverageCommandLine } from './health/quality/coverage-run.mjs';
import { allow, ask } from './runner/commands/ask.mjs';
import { automergeCommand } from './runner/commands/automerge.mjs';
import { COMMANDS } from './runner/commands/commands.mjs';
import { lock, shellJoin } from './runner/commands/lock.mjs';
import { MANUAL_COMMANDS } from './runner/commands/manual.mjs';
import { opt } from './runner/commands/options.mjs';
import { showPeers } from './runner/pause/peers.mjs';
import { git } from './runner/run-files/proc.mjs';
import { STARTS } from './runner/commands/start.mjs';

export { requestDrain, requestProvider, requestSlots, requestTestJobs } from './runner/commands/manual.mjs';

const ALL_COMMANDS = {
  ...COMMANDS,
  ...MANUAL_COMMANDS,
  ask,
  allow,
  automerge: automergeCommand,
  coverage: coverageCommandLine,
};

const HELP = `swarm.mjs: ticket swarm runner (config docs/agents/board.json)
  run <parent> [--base <branch>] [--from <ref>] [--slots <k>] [--provider <id>] [--[no-]backup]   swarm every ready child until none is left
  ticket <n>[,<n>...] [--base <branch>] [--provider <id>] [--[no-]backup]   swarm the named tickets only
  catchup <parent> [--from <ref>] [--model <m>] [--effort <e>] [--note <text>] [--land-failed]   merge <ref> (default: current branch) into parent/<parent>; a merger agent settles conflicts (--note: design guidance for it); then the gates (--land-failed: land even when a gate fails, for a ticket that fixes it)
  automerge <parent> [--on] [--ci-timeout <min>]   with swarm.autoMerge on, or --on (this call only, no setting changed):
                                                 merge the parent's PR into the default branch once
                                                 every child is closed, blocking parents landed, CI green, no conflicts;
                                                 prints OFF, WAIT, HELD (a decision in the Web UI) or MERGED
  status [<key>]                                 phase, rounds and tier of each ticket in a run
  retry <key> <n>                                [--model <m>]  resume a stopped ticket from its kept branches (--model: restart the ladder at <m>; else exhausted: one more top-tier round)
  split <key> <n>                                run the optimizer on a stopped ticket (restarts a dead run)
  unit <n> <name|default>                        set the Unit: line of issue <n> (default: remove it)
  undo <key> <n> [<answer id>]                   take back the optimizer's split or replan while no sub-ticket has started
  slots <key> <k>                                run k tickets at once in a live run, within a few seconds
  test-slots [--gates <k>] [--files <m|default>]  show or set gates at once and test files per gate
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
  debug <key> <n> --prompt <text> [--role coder|tester|merger] [--model <m>] [--effort <e>]
                                                 one agent in the ticket's worktree with your guidance; no squash, no close
  usage                                          plan usage per window and its reset time (claude -p /usage: no model call, no cost)
  watch <key> [--match <regex>] [--min <m>]      print new event-log lines that match (default: stops, needs, failures); exit at FINISHED or after <m> min (29)
  demo <parent> --at pr|human:<n>                prove the milestone in two throwaway clones (.tmp-demo/) with swarm-demonstrator;
                                                 writes proof.json, and at pr comments the proof on the parent's PR
  gc [--dry] [--only <name>] [--json]            remove stale worktrees and ticket branches, ended demo clones and unused
                                                 shared installs (--dry: list only; --only: one worktree or branch;
                                                 --json: print the stale items)
  pipeline show|check                            print the pipeline in use (docs/agents/pipeline.json, else the default),
                                                 or name each wrong field of it
  coverage                                       measure the line coverage of main under the gates lock
  deps                                           in a swarm worktree: replace shared dependency links with a private install
  lock [--name <name>] -- <command...>           run a command under a machine-wide mutex (default name: browser)
                                                 and record the wait (the runner adds --ticket <n> --by runner;
                                                 --announce prints "# swarm-lock taken" once it holds the lock)
run: base defaults to parent/<parent>, made when missing from --from (default: the default branch fetched from origin);
     one live runner per parent: a second run of it refuses and names the live one; gc runs at the end.
ticket: base defaults to the current branch.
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
  await lock(opt(before, '--name', 'browser'), shellJoin(a.slice(i + 1)), {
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
  const cfg = loadConfig(root);
  const commands = { ...ALL_COMMANDS, peers: showPeers };
  if (Object.hasOwn(commands, cmd)) {
    await commands[cmd](cfg, a);
    return;
  }
  if (a.includes('--no-install')) {
    cfg.swarm = { ...cfg.swarm, install: '' };
  }
  /** @type {string} */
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
