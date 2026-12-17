import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { passportScript, uiScript, uxScript } from './adapters.mjs';
import { questionOf } from './codebook.mjs';

const DELAMAIN = path.resolve(import.meta.dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(DELAMAIN, rel)).href);
const { cheapRun } = await load('skills/ticket-swarm/health/index.mjs');
const { mapRun } = await load('skills/ticket-swarm/webui/codebase/webui-codebase-map.mjs');

export const TIERS = ['tier1', 'tier2', 'tier3'];
export const AXES = ['passport', 'ux', 'ui'];
const SKIP = /[\\/](?:node_modules|\.venv|\.delamain|\.claude)(?:[\\/]|$)/u;
const MODEL = /"model":"(claude-[^"]+)"/u;
const INSTALL_MS = 10 * 60e3;
const RUN_MS = 8 * 60e3;

export function dataDir() {
  const dir = process.env.DISCOVERY_DATA;
  if (!dir) {
    throw new Error('Set DISCOVERY_DATA to the folder that holds clones/ and runs/.');
  }
  return dir;
}

export function workCopy(clone, tag) {
  const dir = path.join(dataDir(), 'work', `${path.basename(clone)}--${tag}`);
  rmSync(dir, { recursive: true, force: true });
  cpSync(clone, dir, { recursive: true, filter: (src) => !SKIP.test(src) });
  return dir;
}

export function strippedOf(clone) {
  const tracked = execFileSync('git', ['ls-files'], { cwd: clone, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n');
  return tracked.filter((file) => file && SKIP.test(`/${file}`));
}

const cached = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

export function traceOf(out, root) {
  const reads = [];
  for (const line of String(out).split(/\r?\n/u)) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    for (const part of event?.message?.content ?? []) {
      if (part?.type !== 'tool_use') {
        continue;
      }
      const input = part.input ?? {};
      for (const value of [input.file_path, input.path, input.notebook_path]) {
        if (typeof value === 'string' && value) {
          reads.push({ tool: part.name, path: value });
        }
      }
      if (typeof input.pattern === 'string' && part.name === 'Glob' && path.isAbsolute(input.pattern)) {
        reads.push({ tool: part.name, path: input.pattern });
      }
    }
  }
  const inside = (one) => {
    const rel = path.relative(path.resolve(root), path.resolve(root, one.path));
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  return { reads: reads.length, outside: reads.filter((one) => !inside(one)).map((one) => `${one.tool} ${one.path}`) };
}

function save(file, result) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

export function cliVersion() {
  try {
    return execFileSync('claude', ['--version'], { encoding: 'utf8', shell: true }).trim();
  } catch {
    return null;
  }
}

const has = (root, file) => existsSync(path.join(root, file));

const NODE = [
  [(dir) => has(dir, 'pnpm-lock.yaml'), ['pnpm install --frozen-lockfile']],
  [(dir) => has(dir, 'yarn.lock'), ['yarn install --frozen-lockfile']],
  [(dir) => has(dir, 'package-lock.json'), ['npm ci']],
  [() => true, ['npm install']],
];
const PYTHON = [
  [(dir) => has(dir, 'uv.lock'), ['uv sync']],
  [(dir) => has(dir, 'poetry.lock'), ['poetry install']],
  [(dir) => has(dir, 'requirements.txt'), ['python -m venv .venv', venvPip('-r requirements.txt')]],
  [() => true, ['python -m venv .venv', venvPip('-e .')]],
];
const ECOSYSTEMS = [
  { manifest: ['package.json'], steps: NODE },
  { manifest: ['uv.lock', 'poetry.lock', 'requirements.txt', 'pyproject.toml', 'setup.py'], steps: PYTHON },
  { manifest: ['Gemfile'], steps: [[() => true, ['bundle install']]] },
  { manifest: ['composer.json'], steps: [[() => true, ['composer install']]] },
];
export const MANAGERS = ['pnpm', 'yarn', 'npm', 'uv', 'poetry', 'python', 'bundle', 'composer'];
const ASIDE = /^(?:node_modules|docs?|dev-docs|documentation|examples?|samples?|tests?|benchmarks?|scripts|tooling)$/iu;
const MANIFESTS = ECOSYSTEMS.flatMap((one) => one.manifest);
process.env.pnpm_config_strict_dep_builds = 'false';
const ENV = { ...process.env, POETRY_VIRTUALENVS_IN_PROJECT: 'true', CI: '1' };

function venvPip(args) {
  const pip = process.platform === 'win32' ? '.venv\\Scripts\\pip' : '.venv/bin/pip';
  return `${pip} install ${args}`;
}

export function toolchain() {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  return Object.fromEntries(
    MANAGERS.map((one) => [one, spawnSync(probe, [one], { shell: true, encoding: 'utf8' }).status === 0]),
  );
}

export function installDirs(root) {
  const top = readdirSync(root, { withFileTypes: true })
    .filter((one) => one.isDirectory() && !one.name.startsWith('.') && !ASIDE.test(one.name))
    .map((one) => one.name)
    .filter((name) => MANIFESTS.some((file) => has(path.join(root, name), file)))
    .sort();
  return ['.', ...top];
}

function workspacePatterns(root) {
  const patterns = [];
  if (has(root, 'package.json')) {
    try {
      const { workspaces } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
      patterns.push(...(Array.isArray(workspaces) ? workspaces : (workspaces?.packages ?? [])));
    } catch {}
  }
  if (has(root, 'pnpm-workspace.yaml')) {
    const yaml = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
    const block = /^packages:\s*\n((?:[ \t]+-.*\n?)+)/mu.exec(yaml)?.[1] ?? '';
    patterns.push(...[...block.matchAll(/-\s*['"]?([^'"\n]+?)['"]?\s*$/gmu)].map((one) => one[1]));
  }
  return patterns.map((one) => one.replace(/^\.\//u, '').replace(/\/$/u, ''));
}

export function workspaceMember(root, dir) {
  return workspacePatterns(root).some((one) => {
    if (one.includes('/')) {
      return false;
    }
    const glob = new RegExp(`^${one.replace(/[.+^${}()|[\]\\]/gu, String.raw`\$&`).replaceAll('*', '.*')}$`, 'u');
    return glob.test(dir);
  });
}

export function install(root) {
  const ran = [];
  for (const dir of installDirs(root)) {
    const cwd = path.join(root, dir);
    for (const { manifest, steps } of ECOSYSTEMS) {
      if (dir !== '.' && steps === NODE && workspaceMember(root, dir)) {
        continue;
      }
      if (!manifest.some((file) => has(cwd, file))) {
        continue;
      }
      for (const command of steps.find(([match]) => match(cwd))[1]) {
        const r = spawnSync(command, { cwd, env: ENV, shell: true, timeout: INSTALL_MS, encoding: 'utf8' });
        ran.push({ dir, command, ok: r.status === 0, tail: `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-1500) });
        if (r.status !== 0) {
          return { commands: ran, ok: false };
        }
      }
    }
  }
  return { commands: ran, ok: true };
}

const plain = ({ status, detail, findings, costUsd, at, ...answer }) => answer;

export async function modelArm({ repo, axis, tier, rep = 1 }) {
  const file = path.join(dataDir(), 'runs', axis, `${repo}--${tier}--${rep}.json`);
  const hit = cached(file);
  if (hit) {
    return hit;
  }
  const root = workCopy(path.join(dataDir(), 'clones', repo), `${axis}-${tier}-${rep}`);
  const { prompt, schema } = questionOf(axis);
  let out = '';
  const t0 = Date.now();
  const r = await cheapRun({
    root,
    prompt,
    schema: JSON.stringify(schema),
    model: tier,
    timeoutMs: RUN_MS,
    onOut: (chunk) => {
      out += chunk;
    },
  });
  rmSync(root, { recursive: true, force: true });
  return save(file, {
    trace: traceOf(out, root),
    repo,
    axis,
    arm: tier,
    rep,
    seconds: Math.round((Date.now() - t0) / 1000),
    costUsd: r.costUsd ?? 0,
    status: r.status,
    detail: r.status === 'pass' ? '' : r.detail,
    modelId: MODEL.exec(out)?.[1] ?? null,
    cli: cliVersion(),
    stripped: strippedOf(path.join(dataDir(), 'clones', repo)),
    answer: r.status === 'pass' ? plain(r) : null,
  });
}

async function walkOf(root) {
  const { main } = await load('skills/ticket-swarm/journeys/explore/explore.mjs');
  return main(['--repo', root], () => {});
}

const SCRIPTS = {
  passport: (root) => passportScript(root),
  ui: (root) => uiScript(root),
  ux: async (root) => {
    const installed = install(root);
    return { ...(await uxScript(root, { walk: walkOf })), installed };
  },
};

export async function scriptArm({ repo, axis, rep = 1 }) {
  const file = path.join(dataDir(), 'runs', axis, `${repo}--script--${rep}.json`);
  const hit = cached(file);
  if (hit) {
    return hit;
  }
  const root = workCopy(path.join(dataDir(), 'clones', repo), `${axis}-script-${rep}`);
  const t0 = Date.now();
  let answer = null;
  let error = null;
  try {
    answer = await SCRIPTS[axis](root);
  } catch (e) {
    error = String(e?.message ?? e).slice(0, 400);
  }
  rmSync(root, { recursive: true, force: true });
  return save(file, {
    repo,
    axis,
    arm: 'script',
    rep,
    seconds: Math.round((Date.now() - t0) / 1000),
    costUsd: 0,
    status: error ? 'fail' : 'pass',
    detail: error ?? '',
    stripped: strippedOf(path.join(dataDir(), 'clones', repo)),
    answer,
  });
}

export async function mapArm({ repo, tier, rep = 1 }) {
  const file = path.join(dataDir(), 'runs', 'arch', `${repo}--${tier}--${rep}.json`);
  const hit = cached(file);
  if (hit) {
    return hit;
  }
  const root = workCopy(path.join(dataDir(), 'clones', repo), `arch-${tier}-${rep}`);
  const t0 = Date.now();
  let map = null;
  let error = null;
  let cost = 0;
  let out = '';
  try {
    const run = (options) =>
      cheapRun({
        ...options,
        model: tier,
        onOut: (chunk) => {
          out += chunk;
        },
      });
    const draw = async ({ after }) => {
      map = after;
      return null;
    };
    const r = await mapRun({ root, mode: 'first', dryRun: true, run, draw });
    cost = r?.cost ?? 0;
  } catch (e) {
    error = String(e?.message ?? e).slice(0, 400);
  }
  rmSync(root, { recursive: true, force: true });
  return save(file, {
    repo,
    axis: 'arch',
    arm: tier,
    rep,
    seconds: Math.round((Date.now() - t0) / 1000),
    costUsd: cost,
    error,
    modelId: MODEL.exec(out)?.[1] ?? null,
    cli: cliVersion(),
    stripped: strippedOf(path.join(dataDir(), 'clones', repo)),
    map,
  });
}
