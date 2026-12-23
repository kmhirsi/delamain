#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runChecks } from '../skills/ticket-swarm/health/index.mjs';
import { runInit } from './init.mjs';
import { runSetup } from './setup.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const PKG = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));

const SCRIPTS = {
  webui: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'webui.mjs'),
  ui: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'webui.mjs'),
  swarm: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'swarm.mjs'),
  board: path.join(PKG_ROOT, 'skills', 'update-gh-board', 'board.mjs'),
  check: path.join(PKG_ROOT, 'skills', 'setup-coding-standards', 'check.mjs'),
  journeys: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'journeys', 'capture.mjs'),
  findings: path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'health', 'findings.mjs'),
  design: path.join(PKG_ROOT, 'skills', 'design-spec', 'spec.mjs'),
};

const EXPLORE = path.join(PKG_ROOT, 'skills', 'ticket-swarm', 'journeys', 'explore', 'explore.mjs');

const ICONS = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' };

function printHelp() {
  console.log(`delamain v${PKG.version} — Delamain Web UI, autonomous agent swarms, health monitor & workflow toolkit

Usage:
  delamain webui [options]     Launch the Delamain Web UI (alias: ui)
  delamain health [options]    Check repo readiness for autonomous agents
  delamain swarm <args...>     Run or manage a ticket swarm
  delamain board <args...>     Read or update the GitHub Projects board
  delamain check [args...]     Run repo coding-standards gates
  delamain journeys [story...] Build the journeys of the Web UI: shots and clips on a demo repo
  delamain journeys --repo <dir>  Walk another repo's web app and map its screens into <dir>/.claude/journeys
  delamain findings [accept|reopen] List the architecture findings, or record one as an accepted exception
  delamain design [repo]       Read a repo's design spec from its code, grade it, write docs/design
  delamain init [options]      Install agent skills (Claude Code, Antigravity) into a repo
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
  --global                     Install into ~/.claude or ~/.agents instead of repo
  --link                       Use symlinks/junctions instead of copying
  --force                      Overwrite existing skills/agents
  --root <dir>                 Target repo root (default: current directory)

Setup options:
  --target <name>              claude, antigravity or all (default: claude)
  --root <dir>                 Target repo root (default: current directory)
  --link                       Use symlinks/junctions instead of copying skills/agents
  --project <number>           Link an existing GitHub Project board number
  --skip-board                 Skip GitHub Project board creation/linking
  --no-search                  Skip cocoindex-code (.mcp.json & ccc index) setup`);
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
    let currentGroup = '';
    for (const c of report.checks) {
      if (c.group !== currentGroup) {
        currentGroup = c.group;
        console.log(`\n[${currentGroup}]`);
      }
      const tag = ICONS[c.status] ?? c.status.toUpperCase();
      const block = c.blocking && c.status === 'fail' ? ' (BLOCKING)' : '';
      console.log(`  ${tag.padEnd(4)} ${c.title}${block}: ${c.detail}`);
      if (c.fix?.command) {
        console.log(`       fix: ${c.fix.command}`);
      } else if (c.fix?.skill) {
        console.log(`       fix: run ${c.fix.skill}`);
      } else if (c.fix?.open) {
        console.log(`       open: ${c.fix.open}`);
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
    console.log(`\nScore: ${report.score}/100 (${report.blocking} blocking)`);
  }

  if (values.strict && (report.blocking > 0 || report.warnings.some((w) => w.blocking))) {
    process.exit(1);
  }
}

function forward(script, argv) {
  const res = spawnSync(process.execPath, [script, ...argv], {
    stdio: 'inherit',
    cwd: process.cwd(),
    windowsHide: true,
  });
  process.exit(res.status ?? 1);
}

const [cmd, ...rest] = process.argv.slice(2);

if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
  printHelp();
} else if (cmd === '--version' || cmd === '-v') {
  console.log(PKG.version);
} else if (cmd === 'health') {
  runHealth(rest);
} else if (cmd === 'init') {
  runInit(rest);
} else if (cmd === 'setup') {
  await runSetup(rest);
} else if (Object.hasOwn(SCRIPTS, cmd)) {
  forward(
    cmd === 'journeys' && rest.some((arg) => arg === '--repo' || arg.startsWith('--repo=')) ? EXPLORE : SCRIPTS[cmd],
    rest,
  );
} else {
  console.error(`Unknown command: ${cmd}\n`);
  printHelp();
  process.exit(1);
}
