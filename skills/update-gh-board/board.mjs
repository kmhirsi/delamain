#!/usr/bin/env node
// Board CLI for a GitHub Projects board. Config: <repo>/docs/agents/board.json.
// Usage: node board.mjs <show|json|status|planned|rounds|done|sync|archive|init> ...  (run with no args for help)
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  STATUSES,
  PLANNED,
  gh,
  repoRoot,
  configPath,
  loadConfig,
  getIssue,
  setStatus,
  setPlanned,
  setRounds,
  setCost,
  done,
  sync,
  archive,
  ARCHIVE_DAYS,
} from './api.mjs';

export {
  STATUSES,
  PLANNED,
  run,
  gh,
  repoRoot,
  configPath,
  loadConfig,
  getIssue,
  ensureItem,
  setStatus,
  setPlanned,
  setRounds,
  setCost,
  comment,
  done,
  sync,
  archive,
  ARCHIVE_DAYS,
  historyPath,
  readHistory,
  projectItems,
  readWaits,
} from './api.mjs';

const VALID_COLORS = new Set(['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']);
const STATUS_COLORS = {
  Backlog: 'GRAY',
  Ready: 'BLUE',
  'In progress': 'YELLOW',
  'In review': 'PURPLE',
  Done: 'GREEN',
};
const DEFAULT_TEST_FILE = String.raw`(^|/)(test_[^/]+|[^/]+_test)\.\w+$|\.(test|spec)\.\w+$`;

// The option ids of a single-select field, by option name. Throws when the field lacks one.
function optionIds(f, names) {
  const o = {};
  for (const nm of names) {
    const hit = (f.options || []).find((x) => x.name.toLowerCase() === nm.toLowerCase());
    if (!hit) {
      throw new Error(`Field "${f.name}" lacks option "${nm}". Add it in the board UI, then rerun init.`);
    }
    o[nm] = hit.id;
  }
  return o;
}

function optionColor(opt) {
  const upper = typeof opt.color === 'string' ? opt.color.toUpperCase() : '';
  if (VALID_COLORS.has(upper)) {
    return upper;
  }
  const canonical = STATUSES.find((s) => s.toLowerCase() === opt.name.toLowerCase());
  return (canonical && STATUS_COLORS[canonical]) || 'GRAY';
}

function buildStatusMutation(options) {
  const entries = options.map(
    (opt) =>
      `{name:${JSON.stringify(opt.name)},color:${optionColor(opt)},description:${JSON.stringify(opt.description ?? '')}}`,
  );
  return (
    `mutation($fieldId:ID!){updateProjectV2Field(input:{fieldId:$fieldId,singleSelectOptions:[${entries.join(',')}]})` +
    `{projectV2Field{... on ProjectV2SingleSelectField{id options{id name}}}}}`
  );
}

function parseUpdatedOptions(out) {
  if (!out) {
    return null;
  }
  try {
    const options = JSON.parse(out)?.data?.updateProjectV2Field?.projectV2Field?.options;
    return Array.isArray(options) ? options : null;
  } catch {
    return null;
  }
}

/** Add any missing canonical Status options via GraphQL while preserving existing options. */
function ensureStatusOptions(status, exec) {
  const existing = status.options || [];
  const missing = STATUSES.filter((nm) => !existing.some((x) => x.name.toLowerCase() === nm.toLowerCase()));
  if (missing.length === 0) {
    return { updated: false, options: null };
  }
  const merged = [
    ...existing,
    ...missing.map((name) => ({ name, color: STATUS_COLORS[name] ?? 'GRAY', description: '' })),
  ];
  const query = buildStatusMutation(merged);
  const out = exec(['api', 'graphql', '-f', `query=${query}`, '-f', `fieldId=${status.id}`]);
  return { updated: true, options: parseUpdatedOptions(out) };
}

function createMissingFields({ owner, number }, find, exec) {
  let created = false;
  if (!find('Planned model')) {
    exec([
      'project',
      'field-create',
      String(number),
      '--owner',
      owner,
      '--name',
      'Planned model',
      '--data-type',
      'SINGLE_SELECT',
      '--single-select-options',
      PLANNED.join(','),
    ]);
    created = true;
  }
  for (const nm of ['Rounds', 'Cost']) {
    if (!find(nm)) {
      exec(['project', 'field-create', String(number), '--owner', owner, '--name', nm, '--data-type', 'NUMBER']);
      created = true;
    }
  }
  return created;
}

function createProject({ owner, repo, title }, exec) {
  const projectTitle = title || repo.split('/').pop() || repo;
  const created = JSON.parse(
    exec(['project', 'create', '--owner', owner, '--title', projectTitle, '--format', 'json']),
  );
  const projectNumber = created.number;
  if (projectNumber === undefined || projectNumber === null) {
    throw new Error('gh project create did not return a project number.');
  }
  exec(['project', 'link', String(projectNumber), '--owner', owner, '--repo', repo]);
  return { number: projectNumber, projectId: created.id || null };
}

function detectPackageManager(root) {
  if (existsSync(path.join(root, 'pnpm-lock.yaml'))) {
    return { install: 'pnpm install --frozen-lockfile', run: 'pnpm run', test: 'pnpm test' };
  }
  if (existsSync(path.join(root, 'yarn.lock'))) {
    return { install: 'yarn install --frozen-lockfile', run: 'yarn', test: 'yarn test' };
  }
  if (existsSync(path.join(root, 'bun.lock')) || existsSync(path.join(root, 'bun.lockb'))) {
    return { install: 'bun install --frozen-lockfile', run: 'bun run', test: 'bun run test' };
  }
  if (existsSync(path.join(root, 'package-lock.json'))) {
    return { install: 'npm ci', run: 'npm run', test: 'npm test' };
  }
  return { install: 'npm install', run: 'npm run', test: 'npm test' };
}

function detectChecksFromScripts(scripts, pm) {
  const checks = [];
  if (scripts.check) {
    checks.push(`${pm.run} check`);
  } else {
    if (scripts.lint) {
      checks.push(`${pm.run} lint`);
    }
    if (scripts.typecheck) {
      checks.push(`${pm.run} typecheck`);
    } else if (scripts['type-check']) {
      checks.push(`${pm.run} type-check`);
    }
  }
  if (scripts.test && !/no test specified/iu.test(scripts.test)) {
    checks.push(pm.test);
  }
  return checks;
}

/** Inspect a repo root and return sensible default `swarm` config keys. */
export function detectSwarmDefaults(root = repoRoot()) {
  const defaults = {
    slots: 2,
    testFile: DEFAULT_TEST_FILE,
    checks: [],
  };
  const pkgPath = path.join(root, 'package.json');
  if (!existsSync(pkgPath)) {
    return defaults;
  }
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch {
    return defaults;
  }
  const pm = detectPackageManager(root);
  const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  return {
    ...defaults,
    install: pm.install,
    checks: detectChecksFromScripts(scripts, pm),
  };
}

/**
 * Discover ids for a project and write docs/agents/board.json.
 * Optionally creates & links the project (`create: true`), creates missing fields,
 * adds missing canonical Status options, and merges auto-detected `swarm` defaults.
 */
export function init({ owner, number, repo, root = repoRoot(), create = false, title, ghExec = gh }) {
  let projectNumber = number;
  let createdProjectId = null;
  if (create) {
    const created = createProject({ owner, repo, title }, ghExec);
    projectNumber = created.number;
    createdProjectId = created.projectId;
  }
  const listFields = () =>
    JSON.parse(ghExec(['project', 'field-list', String(projectNumber), '--owner', owner, '--format', 'json'])).fields;
  let fields = listFields();
  const find = (name) => fields.find((f) => f.name.toLowerCase() === name.toLowerCase());
  const fieldsCreated = createMissingFields({ owner, number: projectNumber }, find, ghExec);
  const initialStatus = find('Status');
  if (!initialStatus) {
    throw new Error(`Project #${projectNumber} has no "Status" field.`);
  }
  const statusUpdate = ensureStatusOptions(initialStatus, ghExec);
  if (fieldsCreated || statusUpdate.updated) {
    fields = listFields();
  }
  let status = find('Status');
  if (
    statusUpdate.options &&
    STATUSES.some((nm) => !(status.options || []).some((x) => x.name.toLowerCase() === nm.toLowerCase()))
  ) {
    status = { ...status, options: statusUpdate.options };
  }
  const planned = find('Planned model');
  const p = configPath(root);
  const prev = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
  const projectId =
    createdProjectId ||
    ghExec(['project', 'view', String(projectNumber), '--owner', owner, '--format', 'json', '--jq', '.id']);
  const swarm = { ...detectSwarmDefaults(root), ...prev.swarm };
  const cfg = {
    ...prev,
    owner,
    number: Number(projectNumber),
    repo,
    projectId,
    fields: {
      status: { id: status.id, options: optionIds(status, STATUSES) },
      planned: { id: planned.id, options: optionIds(planned, PLANNED) },
      rounds: { id: find('Rounds').id },
      cost: { id: find('Cost').id },
    },
    swarm,
  };
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(cfg, null, 2)}\n`);
  return p;
}

const HELP = `board.mjs: GitHub Projects board CLI (config docs/agents/board.json)
  show <n>                 status, planned model, rounds, open blockers, children
  json <parent>            parent and children as one JSON document (read only)
  issue <n>                text, board fields and blockers as one JSON document (read only)
  status <n> <Status>      ${STATUSES.join(' | ')}
  planned <n> <Model>      ${PLANNED.join(' | ')}
  rounds <n> <k>
  cost <n> <usd>
  done <n> [rounds] [msg]  close with msg, set Rounds and Done
  sync <parent> [--dry]    children: closed->Done, held->Backlog, unblocked->Ready, blocked->Backlog
  archive [--dry] [--before <days>]  move finished items (closed, parent closed, ${ARCHIVE_DAYS}+ days) to
                           docs/agents/board-history.jsonl and off the board
  init <owner> <number> <owner/repo>                  write board.json (configures fields & Status options)
  init --create <owner> <owner/repo> [--title <name>] create & link project, then write board.json`;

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

/** The JSON document for `json <parent>`: a parent and its children, from getIssue objects. Pure. */
const head = (is) => ({ n: is.n, title: is.title, state: is.state, status: is.item?.status ?? null });

/** `{ unit }` from the `Unit:` line of the text of the issue; empty with none. */
function unitOfIssue({ body }) {
  const unit = /^unit:[ \t]*(?<name>\S+)/imu.exec(body ?? '')?.groups.name;
  return unit ? { unit } : {};
}

export function boardJson(parent, children) {
  return {
    parent: head(parent),
    children: children.map((c) => ({
      ...head(c),
      planned: c.item?.planned ?? null,
      rounds: c.item?.rounds ?? null,
      cost: c.item?.cost ?? null,
      openBlockers: c.openBlockers,
      ...unitOfIssue(c),
    })),
  };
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
