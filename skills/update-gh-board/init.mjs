import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PLANNED, STATUSES, configPath, gh, repoRoot } from './github.mjs';

const VALID_COLORS = new Set(['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']);
const STATUS_COLORS = {
  Backlog: 'GRAY',
  Ready: 'BLUE',
  'In progress': 'YELLOW',
  'In review': 'PURPLE',
  Done: 'GREEN',
};
const DEFAULT_TEST_FILE = String.raw`(^|/)(test_[^/]+|[^/]+_test)\.\w+$|\.(test|spec)\.\w+$`;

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

const OPTIONS_QUERY =
  'query($fieldId:ID!){node(id:$fieldId){... on ProjectV2SingleSelectField{options{id name color description}}}}';

function buildOptionsMutation(options) {
  const entries = options.map((opt) => {
    const id = opt.id ? `id:${JSON.stringify(opt.id)},` : '';
    const description = JSON.stringify(opt.description ?? '');
    return `{${id}name:${JSON.stringify(opt.name)},color:${optionColor(opt)},description:${description}}`;
  });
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

function optionsNow(field, exec) {
  const out = exec(['api', 'graphql', '-f', `query=${OPTIONS_QUERY}`, '-f', `fieldId=${field.id}`]);
  const options = JSON.parse(out)?.data?.node?.options;
  if (!Array.isArray(options) || options.some((one) => !one.id)) {
    throw new Error(
      `The options of the field "${field.name}" cannot be read, so none is added: tickets could lose theirs.`,
    );
  }
  return options;
}

const lacking = (options, names) =>
  names.filter((name) => !options.some((one) => one.name.toLowerCase() === name.toLowerCase()));

function ensureOptions(field, names, exec) {
  if (lacking(field.options ?? [], names).length === 0) {
    return field;
  }
  const existing = optionsNow(field, exec);
  const merged = [...existing, ...lacking(existing, names).map((name) => ({ name }))];
  const query = buildOptionsMutation(merged);
  const out = exec(['api', 'graphql', '-f', `query=${query}`, '-f', `fieldId=${field.id}`]);
  return { ...field, options: parseUpdatedOptions(out) ?? existing };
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
  if (!find('Status')) {
    throw new Error(`Project #${projectNumber} has no "Status" field.`);
  }
  if (fieldsCreated) {
    fields = listFields();
  }
  const status = ensureOptions(find('Status'), STATUSES, ghExec);
  const planned = ensureOptions(find('Planned model'), PLANNED, ghExec);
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
