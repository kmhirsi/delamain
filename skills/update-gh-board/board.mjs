#!/usr/bin/env node
// Board CLI for a GitHub Projects board. Config: <repo>/docs/agents/board.json.
// Usage: node board.mjs <show|json|status|planned|rounds|done|sync|archive|init|migrate-tiers> ...  (run with no args for help)
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  ARCHIVE_DAYS,
  PLANNED,
  STATUSES,
  archive,
  done,
  getIssue,
  loadConfig,
  setCost,
  setPlanned,
  setRounds,
  setStatus,
  sync,
} from './github.mjs';
import { boardJson } from './board-json.mjs';
import { init } from './init.mjs';
import { migrateTiers } from './migrate-tiers.mjs';

export {
  ARCHIVE_DAYS,
  PLANNED,
  STATUSES,
  archive,
  comment,
  configPath,
  done,
  gh,
  getIssue,
  historyPath,
  loadConfig,
  plannedName,
  readHistory,
  readWaits,
  repoRoot,
  run,
  setCost,
  setPlanned,
  setStatus,
  sync,
} from './github.mjs';
export { init, migrateTiers };
export { TIERS, tierKey, tierTitle } from './tiers.mjs';

const HELP = `board.mjs: GitHub Projects board CLI (config docs/agents/board.json)
  show <n>                 status, planned model, rounds, open blockers, children
  json <parent>            parent and children as one JSON document (read only)
  issue <n>                text, board fields and blockers as one JSON document (read only)
  status <n> <Status>      ${STATUSES.join(' | ')}
  planned <n> <Model>      ${PLANNED.join(' | ')} (also tier1 | tier2 | tier3; Haiku | Sonnet | Opus read as
                           Tier 1 | Tier 2 | Tier 3)
  rounds <n> <k>
  cost <n> <usd>
  done <n> [rounds] [msg]  close with msg, set Rounds and Done
  sync <parent> [--dry]    children: closed->Done, held->Backlog, unblocked->Ready, blocked->Backlog
  archive [--dry] [--before <days>]  move finished items (closed, parent closed, ${ARCHIVE_DAYS}+ days) to
                           docs/agents/board-history.jsonl and off the board
  init <owner> <number> <owner/repo>                  write board.json (configures fields & Status options)
  init --create <owner> <owner/repo> [--title <name>] create & link project, then write board.json
  migrate-tiers [--apply]  rename the Planned model options Haiku | Sonnet | Opus to Tier 1 | Tier 2 | Tier 3,
                           in place (items keep their values), and board.json with them; a dry run without --apply`;

function show(cfg, n) {
  const is = getIssue(cfg, n);
  const cost = typeof is.item?.cost === 'number' ? `$${is.item.cost}` : '-';
  console.log(`#${is.n} ${is.state} "${is.title}"`);
  console.log(
    `  status=${is.item?.status ?? '(not on board)'} planned=${is.item?.planned ?? '-'} rounds=${is.item?.rounds ?? '-'} cost=${cost}`,
  );
  console.log(`  open blockers: ${is.openBlockers.map((b) => `#${b}`).join(' ') || 'none'}`);
  if (is.children.length > 0) {
    console.log(
      `  children: ${is.children.map((c) => `#${c.number}${c.state === 'OPEN' ? '' : '(closed)'}`).join(' ')}`,
    );
  }
}

function showSync(cfg, n, a) {
  const r = sync(cfg, n, { dry: a.includes('--dry') });
  for (const m of r.moves) {
    console.log(`${a.includes('--dry') ? 'would move' : 'moved'} ${m}`);
  }
  console.log(`ready: ${r.ready.join(' ') || '-'}`);
  console.log(`in flight: ${r.inFlight.join(' ') || '-'}`);
  console.log(`blocked: ${r.blocked.join(' ') || '-'}`);
  console.log(`held: ${r.held.join(' ') || '-'}`);
  if (r.noPlanned.length > 0) {
    console.log(`NO PLANNED MODEL (set before swarming): ${r.noPlanned.join(' ')}`);
  }
}

function showArchive(cfg, argv) {
  const { values } = parseArgs({
    args: argv,
    options: { dry: { type: 'boolean', default: false }, before: { type: 'string' } },
  });
  const before = values.before === undefined ? ARCHIVE_DAYS : Number(values.before);
  if (!Number.isFinite(before) || before < 0) {
    throw new Error('Usage: board.mjs archive [--dry] [--before <days>]');
  }
  const r = archive(cfg, { dry: values.dry, before });
  for (const line of r.finished) {
    console.log(`${values.dry ? 'would archive' : 'archive'} #${line.number} ${line.title}`);
  }
  for (const f of r.failed) {
    console.log(`#${f.n} stays on the board, delete failed: ${f.error}`);
  }
  const tally = values.dry
    ? `${r.finished.length} to archive`
    : `${r.deleted.length} archived, ${r.written.length} lines written`;
  console.log(`${tally} of ${r.total} items`);
  if (r.failed.length > 0) {
    process.exitCode = 1;
  }
}
function json(cfg, n) {
  const p = getIssue(cfg, n);
  const kids = p.children.map((c) => getIssue(cfg, c.number));
  console.log(JSON.stringify(boardJson(p, kids), null, 2));
}

function issue(cfg, n) {
  const { title, body, updatedAt, item, blockers, blocks } = getIssue(cfg, n);
  const blockedBy = blockers.map((x) => x.number);
  const [status, planned] = [item?.status ?? null, item?.planned ?? null];
  console.log(JSON.stringify({ n, title, body, updatedAt, status, planned, blockedBy, blocks }));
}

// Commands that act on one issue: (cfg, issue number, the other args).
const COMMANDS = {
  show,
  json,
  issue,
  status: (cfg, n, a) => console.log(`#${n} status=${setStatus(cfg, n, a[1]).item.status}`),
  planned: (cfg, n, a) => console.log(`#${n} planned=${setPlanned(cfg, n, a[1]).item.planned}`),
  rounds: (cfg, n, a) => {
    setRounds(cfg, n, Number(a[1]));
    console.log(`#${n} rounds=${a[1]}`);
  },
  cost: (cfg, n, a) => {
    setCost(cfg, n, Number(a[1]));
    console.log(`#${n} cost=$${a[1]}`);
  },
  done: (cfg, n, a) => {
    const rounds = a[1] === undefined ? null : Number(a[1]);
    console.log(`#${n} status=${done(cfg, n, { rounds, body: a[2] }).item.status}`);
  },
  sync: showSync,
};

/** `migrate-tiers [--apply]`: print the renames, and make them with --apply. */
function showMigrate(cfg, a) {
  const apply = a.includes('--apply');
  const r = migrateTiers(cfg, { apply });
  if (r.renames.length === 0) {
    console.log('Planned model: no option to rename; the board names its tiers Tier 1, Tier 2 and Tier 3.');
    return;
  }
  for (const { from, to, id } of r.renames) {
    console.log(`${r.applied ? 'renamed' : 'would rename'} ${from} -> ${to} (option ${id}; its items keep it)`);
  }
  console.log(`board.json fields.planned.options${r.applied ? '' : ' would be'}: ${JSON.stringify(r.options)}`);
  if (!r.applied) {
    console.log('Dry run: nothing changed. Run again with --apply to rename.');
  }
}

function parseInitArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      create: { type: 'boolean', default: false },
      title: { type: 'string' },
    },
    allowPositionals: true,
  });
  if (values.create) {
    const [owner, repo] = positionals;
    if (!owner || !repo) {
      throw new Error('Usage: board.mjs init --create <owner> <owner/repo> [--title <name>]');
    }
    return { owner, repo, create: true, title: values.title };
  }
  const [owner, number, repo] = positionals;
  if (!owner || !number || !repo) {
    throw new Error('Usage: board.mjs init <owner> <number> <owner/repo>');
  }
  return { owner, number, repo };
}

function main(argv) {
  const [cmd, ...a] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(HELP);
    return;
  }
  if (cmd === 'archive') {
    showArchive(loadConfig(), a);
    return;
  }
  if (cmd === 'migrate-tiers') {
    showMigrate(loadConfig(), a);
    return;
  }
  if (cmd === 'init') {
    console.log(`wrote ${init(parseInitArgs(a))}`);
    return;
  }
  const cfg = loadConfig();
  const command = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : null;
  if (!command) {
    throw new Error(`Unknown command "${cmd}".\n${HELP}`);
  }
  command(cfg, Number(a[0]), a);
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
    main(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.stderr || error.message || error).trim());
    process.exit(1);
  }
}
