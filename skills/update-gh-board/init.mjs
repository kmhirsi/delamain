// board.mjs init: discover the ids of a project and write docs/agents/board.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PLANNED, STATUSES, configPath, gh, repoRoot } from './github.mjs';
import { tierKey } from './tiers.mjs';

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

/**
 * The option ids of the Planned model field. A board not yet migrated names a tier by its old model name (Opus for
 * Tier 3): that option stands for the tier, under its own name, until `board.mjs migrate-tiers --apply`.
 */
function plannedIds(f) {
  const options = f.options || [];
  const o = {};
  for (const nm of PLANNED) {
    const hit =
      options.find((x) => x.name.toLowerCase() === nm.toLowerCase()) ??
      options.find((x) => tierKey(nm) && tierKey(x.name) === tierKey(nm));
    if (!hit) {
      throw new Error(`Field "${f.name}" lacks option "${nm}". Add it in the board UI, then rerun init.`);
    }
    o[hit.name] = hit.id;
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
      planned: { id: planned.id, options: plannedIds(planned) },
      rounds: { id: find('Rounds').id },
      cost: { id: find('Cost').id },
    },
    swarm,
  };
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(cfg, null, 2)}\n`);
  return p;
}
