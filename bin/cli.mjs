#!/usr/bin/env node
import '../skills/update-gh-board/path-only.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runChecks } from '../skills/ticket-swarm/health/index.mjs';
import { captureIn, ownRepo } from '../skills/ticket-swarm/journeys/own-repo.mjs';
import { runCopies } from './copies.mjs';
import { runInit } from './init.mjs';
import { withCommand } from './on-path.mjs';
import { runSetup } from './setup.mjs';
import { refreshUserInstall } from './user-install.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const PKG = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));

const SCRIPTS = {
  demo: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'journeys', 'tape', 'demo.mjs'),
  webui: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'webui.mjs'),
  ui: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'webui.mjs'),
  swarm: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'swarm.mjs'),
  board: path.join(PKG_ROOT, 'skills', 'update-gh-board', 'board.mjs'),
  check: path.join(PKG_ROOT, 'skills', 'setup-coding-standards', 'check.mjs'),
  journeys: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'journeys', 'capture.mjs'),
  findings: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'health', 'findings.mjs'),
  design: path.join(PKG_ROOT, 'skills', 'design-spec', 'spec.mjs'),
  retro: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'webui', 'insights', 'retro-cli.mjs'),
};

const EXPLORE = path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'journeys', 'explore', 'explore.mjs');
const WALKS = /^--(?:repo|url)(?:=|$)/u;

function journeysScript(args) {
  if (args.some((arg) => WALKS.test(arg))) {
    return EXPLORE;
  }
  return ownRepo(process.cwd()) ? captureIn(process.cwd()) : SCRIPTS.journeys;
}

const ICONS = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' };

function printHelp() {
  console.log(`delamain v${PKG.version} — Delamain Web UI, autonomous agent swarms, health monitor & workflow toolkit

Usage:
  delamain                     Open the Web UI here, or a page to pick or start a project
  delamain demo [options]      Play a recorded run in the browser: no login, no agents, no cost
  delamain webui [options]     Launch the Delamain Web UI (alias: ui); outside a repo, pick a project
  delamain health [options]    Check repo readiness for autonomous agents
  delamain swarm <args...>     Run or manage a ticket swarm
  delamain board <args...>     Read or update the GitHub Projects board
  delamain check [args...]     Run repo coding-standards gates
  delamain journeys [story...] Build the journeys of the Web UI: shots and clips on a demo repo
  delamain journeys --repo <dir>  Walk another repo's web app and map its screens into <dir>/.claude/journeys
  delamain journeys --url <url>  Walk an app that already runs on this computer
  delamain findings [accept|reopen] List the architecture findings, or record one as an accepted exception
  delamain design [repo]       Read a repo's design spec from its code, grade it, write docs/design
  delamain retro [range]       Run the Insights retro of 24h, 7d, 30d or all, and list its new lessons
  delamain init [options]      Install agent skills (Claude Code, Antigravity) into a repo
  delamain copies out          Take the copies of Delamain out of the git of a repo
  delamain setup [options]     Bootstrap Delamain in a repo (init, labels, board, docs, search)

Health options:
  --json                       Print raw JSON output
  --only <id|group>            Filter checks by id or group
  --root <dir>                 Target repo root (default: current directory)
  --strict                     Exit 1 if any blocking check fails

Design options:
  --out <dir>                  Where to write DESIGN-REPORT.md and design-spec.json (default: <repo>/docs/design)
  --json                       Print the spec as JSON and write nothing
  --strict                     Exit 1 if the repo has no working design system

Init options:
  --target <name>              claude, antigravity or all (default: claude)
  --global                     Install once for all your repos, into ~/.claude or ~/.agents
  --link                       Use symlinks/junctions instead of copying
  --force                      Overwrite existing skills/agents
  --root <dir>                 Target repo root (default: current directory)

Setup options:
  --target <name>              claude, antigravity or all (default: claude)
  --root <dir>                 Target repo root (default: current directory)
  --link                       Use symlinks/junctions instead of copying skills/agents
  --project <number>           Link an existing GitHub Project board number
  --skip-board                 Skip GitHub Project board creation/linking
  --private                    You alone use Delamain in a shared repo (--repo, --fork, --dry-run, --json)`);
}

const GROUPS = {
  tests: 'Tests',
  gates: 'Gates',
  swarm: 'Swarm',
  tracker: 'Tracker and board',
  context: 'Agent context',
  views: 'Files of the views',
  custom: 'Custom checks',
};

const counted = (checks) => {
  const shown = checks.filter((c) => !c.optional && ['pass', 'warn', 'fail'].includes(c.status));
  return `${shown.filter((c) => c.status === 'pass').length} of ${shown.length}`;
};

function printFix(fix) {
  if (fix?.command) {
    console.log(`       fix: ${fix.command}`);
  } else if (fix?.prompt) {
    console.log(`       ask an agent: ${fix.prompt}`);
  } else if (fix?.open) {
    console.log(`       open: ${fix.open}`);
  }
}

function printRows(checks) {
  for (const c of checks) {
    const tag = ICONS[c.status] ?? c.status.toUpperCase();
    const block = c.blocking && c.status === 'fail' ? ' (BLOCKING)' : '';
    const optional = c.optional ? ' (optional)' : '';
    console.log(`  ${tag.padEnd(4)} ${c.title}${optional}${block}: ${c.detail}`);
    printFix(c.fix);
  }
}

function printHealth(report) {
  for (const harness of report.harnesses ?? []) {
    const rows = report.checks.filter((c) => c.group === 'harness' && c.provider === harness.id);
    const state = harness.required ? 'required' : 'optional';
    const count = harness.checked ? counted(rows) : 'not on this machine';
    console.log(`\n[${harness.name}] ${count} · ${state}`);
    printRows(rows);
  }
  for (const [id, name] of Object.entries(GROUPS)) {
    const rows = report.checks.filter((c) => c.group === id);
    if (rows.length > 0) {
      console.log(`\n[${name}] ${counted(rows)}`);
      printRows(rows);
    }
  }
  if (report.warnings.length > 0) {
    console.log('\n[warnings]');
    for (const w of report.warnings) {
      console.log(`  WARN ${w.text}${w.blocking ? ' (BLOCKING)' : ''}`);
      if (w.command) {
        console.log(`       fix: ${w.command}`);
      }
    }
  }
  const left = report.left > 0 ? ` · ${report.left} left` : '';
  console.log(`\nSet up: ${report.done} of ${report.total}${left} (${report.blocking} blocking)`);
}

function runHealth(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      json: { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
      only: { type: 'string', multiple: true },
      root: { type: 'string' },
    },
    allowPositionals: true,
  });

  const root = path.resolve(values.root ?? process.cwd());
  const report = runChecks({ root, only: values.only });

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printHealth(report);
  }

  const blockingWarning = report.warnings.some((w) => w.blocking);
  if (report.left > 0 || (values.strict && (report.blocking > 0 || blockingWarning))) {
    process.exitCode = 1;
  }
}

function forward(script, argv) {
  const res = spawnSync(process.execPath, [script, ...argv], {
    stdio: 'inherit',
    cwd: process.cwd(),
    env: withCommand(process.env, { cli: import.meta.filename }),
    windowsHide: true,
  });
  process.exit(res.status ?? 1);
}

const UPDATES_SKILLS = new Set(['webui', 'ui', 'setup']);

function updateUserSkills() {
  try {
    refreshUserInstall({ version: PKG.version });
  } catch (error) {
    console.error(`Could not update the skills in your home folder: ${error.message}`);
  }
}

const [asked, ...rest] = process.argv.slice(2);
const cmd = asked ?? (process.stdout.isTTY ? 'webui' : undefined);

const asksHelp = rest.some((one) => one === '--help' || one === '-h');

if (UPDATES_SKILLS.has(cmd) && !asksHelp) {
  updateUserSkills();
}

if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
  printHelp();
} else if (cmd === '--version' || cmd === '-v') {
  console.log(PKG.version);
} else if (cmd === 'health') {
  runHealth(rest);
} else if (cmd === 'init') {
  runInit(rest);
} else if (cmd === 'copies') {
  runCopies(rest);
} else if (cmd === 'setup') {
  try {
    await runSetup(rest);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else if (Object.hasOwn(SCRIPTS, cmd)) {
  forward(cmd === 'journeys' ? journeysScript(rest) : SCRIPTS[cmd], rest);
} else {
  console.error(`Unknown command: ${cmd}\n`);
  printHelp();
  process.exit(1);
}
