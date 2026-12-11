// The health checks of the swarm runtime: the agent CLI, the plan usage, the agents, the skills and the
// shared install.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { agentFile } from '../../agent-streams/agent-files/agent-files.mjs';
import { depsDir, depsHash, linkedDeps } from '../../runner/worktrees/deps.mjs';
import { backupOf } from '../../runner/ladder/backup.mjs';
import { DEFAULT_PROVIDER, getProvider, listProviders, providerEnv } from '../../providers/index.mjs';
import { overLimit, parseUsageText, usageLine, usageText, usageWindows } from '../../agent-streams/usage/usage.mjs';
import { configOf, result } from '../registry/shared.mjs';

const AGENTS = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'].map((role) => `swarm-${role}`);
/** The skills the Web UI starts. */
export const SKILLS = [
  'grilling',
  'to-spec',
  'to-tickets',
  'domain-modeling',
  'setup-coding-standards',
  'retro',
  'orchestrate-parent',
];
const SETUP = { skill: '/setup-khalil-skills' };
const TIMEOUT_MS = 60e3;
const UNLINK = path.join(import.meta.dirname, '..', 'hygiene', 'unlink-deps.mjs');

/** The Provider `id` of the repo `root`; its default with none. */
function providerOf(root, id, cfg = undefined) {
  return getProvider((cfg === undefined ? configOf(root) : cfg) ?? {}, id);
}

/** What differs between the agent CLIs: its program, its skills folder, its install and its sign-in. */
const CLIS = {
  claude: {
    bin: 'claude',
    skills: '.claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    status: ['auth', 'status'],
    signIn: 'claude auth login',
  },
  antigravity: {
    bin: 'agy',
    skills: '.agents',
    get install() {
      return process.platform === 'win32'
        ? 'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"'
        : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
    },
    // `agy` has no auth command: its usage command needs a signed-in account.
    status: ['usage'],
    signIn: 'agy',
  },
};

const cliOf = (id) => CLIS[id] ?? CLIS.claude;

/** The id of the default Provider of the repo `root`: `swarm.provider`, else `claude`. */
export function defaultProvider(root) {
  return configOf(root)?.swarm?.provider || DEFAULT_PROVIDER;
}

/** The Provider ids that `swarm.roleModels` pins: a `{ provider }` value, or a `<provider>:<model>` string. */
function roleProviders(cfg) {
  const pins = cfg?.swarm?.roleModels;
  const values = pins && typeof pins === 'object' ? Object.values(pins) : [];
  return values.map((pin) => (typeof pin === 'string' ? pin.split(':')[0] : pin?.provider));
}

/** True when the CLI of Provider `id` is a file in a folder of PATH. Reads the disk only: it starts no program. */
function onPath(id) {
  const bin = CLIS[id]?.bin;
  if (!bin) {
    return false;
  }
  const dirs = String(process.env.PATH ?? process.env.Path ?? '')
    .split(path.delimiter)
    .filter(Boolean);
  const exts =
    process.platform === 'win32' ? ['', ...String(process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')] : [''];
  return dirs.some((dir) => exts.some((ext) => existsSync(path.join(dir, `${bin}${ext.toLowerCase()}`))));
}

/**
 * The Providers the per-Provider checks run for, the default first: `swarm.provider`, the backup, the Providers of
 * `swarm.roleModels`, and each known one whose CLI is on PATH. A named `provider` (a start on it) is the whole set.
 * @param {string} root
 * @param {{ exec?: (cmd: string, args: string[]) => string, provider?: string }} tools
 * @returns {string[]}
 */
export function providerSet(root, { provider } = {}) {
  if (provider) {
    return [provider];
  }
  const cfg = configOf(root) ?? {};
  const main = defaultProvider(root);
  const known = new Set(listProviders());
  const listed = [cfg.swarm?.provider, backupOf(cfg.swarm?.backup, main), ...roleProviders(cfg)].filter((id) =>
    known.has(id),
  );
  const found = [...known].filter((id) => !listed.includes(id) && onPath(id));
  return [...new Set([main, ...listed, ...found])];
}

/** The command that installs the CLI of Provider `id`; null for one with none. */
export const installCommand = (id) => CLIS[id]?.install ?? null;

/** The skills of `SKILLS` that Provider `providerId` finds neither in the repo `root` nor in the home folder. */
export function missingSkills(root, providerId, cfg = undefined) {
  const folder = cliOf(providerOf(root, providerId, cfg).id).skills;
  const homes = [root, homedir()].map((dir) => path.join(dir, folder, 'skills'));
  return SKILLS.filter((name) => !homes.some((dir) => existsSync(path.join(dir, name, 'SKILL.md'))));
}

function providerBin(root, provider) {
  try {
    return provider.findBin(configOf(root) ?? {});
  } catch {
    return CLIS[provider.id]?.bin ?? provider.id;
  }
}

/** The options of a run of the CLI of `provider`. */
function execOptions(provider) {
  const env = providerEnv(provider);
  return { timeout: TIMEOUT_MS, ...(env && { env }) };
}

const AGY_SIGNED_OUT = /not (?:logged|signed) in|please (?:sign|log) ?in|unauthenticated|authentication required/iu;

/** True when `claude auth status` (or `agy usage`) says nobody is logged in. */
function loggedOut(text) {
  try {
    return JSON.parse(text).loggedIn === false;
  } catch {
    return AGY_SIGNED_OUT.test(text);
  }
}

function agentCli(root, { exec, provider: id }) {
  const provider = providerOf(root, id);
  const cli = cliOf(provider.id);
  const bin = providerBin(root, provider);
  const run = (args) => String(exec(bin, args, execOptions(provider))).trim();
  let version;
  try {
    version = run(['--version']);
  } catch (error) {
    return result('fail', `the CLI does not run: ${error.message}`, { command: cli.install });
  }
  const fix = { command: cli.signIn };
  try {
    if (loggedOut(run(cli.status))) {
      return result('fail', `${version}: not logged in`, fix);
    }
  } catch (error) {
    return result('fail', `${version}: ${String(error.stderr || error.message).trim()}`, fix);
  }
  return result('pass', `${version}, logged in`);
}

function planUsage(root, { exec, provider: id }) {
  const provider = providerOf(root, id);
  if (!provider.capabilities?.proactiveUsage) {
    return result('skip', `proactive usage polling not supported for ${provider.id}`);
  }
  const out = String(exec(providerBin(root, provider), provider.probeArgs, execOptions(provider)));
  const parse = provider.parseUsage ?? parseUsageText;
  const info = parse(usageText(out));
  if (!info) {
    return result('skip', 'no usage data');
  }
  const over = overLimit(info, configOf(root)?.swarm?.autoPause?.atPercent ?? 95);
  return { ...result(over ? 'warn' : 'pass', usageLine(info)), windows: usageWindows(info) };
}

/**
 * A Provider with `checkDefinitions` (antigravity) generates its definitions from `.claude/agents` and checks them;
 * the others read those files as they are. `generate` replaces the generator of the Provider.
 * @param {string} root
 * @param {{ exec?: (cmd: string, args: string[], options?: object) => string, provider?: string,
 *   generate?: (root: string, dir: string, role: string) => boolean }} tools
 */
export function agentDefinitions(root, { exec, provider: id, generate } = {}) {
  const provider = providerOf(root, id);
  const passed = result('pass', `${AGENTS.length} agent definitions`);
  if (provider.checkDefinitions) {
    const run = (args) => exec(providerBin(root, provider), args, execOptions(provider));
    const bad = provider.checkDefinitions({ root, roles: AGENTS, run, generate });
    const fix = { command: `delamain init --target ${provider.id}` };
    return bad.length > 0 ? result('fail', bad.join('; '), fix) : passed;
  }
  const missing = AGENTS.filter((name) => !agentFile(root, name));
  return missing.length > 0 ? result('fail', `missing in .claude/agents: ${missing.join(', ')}`, SETUP) : passed;
}

/** For a named Provider (a start on it) a missing skill fails; else it only warns. */
function webuiSkills(root, { provider: id, named = Boolean(id) }) {
  const provider = providerOf(root, id).id;
  const missing = missingSkills(root, provider);
  if (missing.length === 0) {
    return result('pass', `${SKILLS.length} skills`);
  }
  const detail = `missing skills: ${missing.join(', ')}`;
  const command = `delamain init --target ${provider}`;
  if (named) {
    return result('fail', detail, { command });
  }
  return result('warn', detail, provider === 'antigravity' ? { command } : SETUP);
}

/**
 * The install in a checkout that links to a shared install. The links go first: an install through a link
 * empties the shared install that other worktrees use.
 */
function ownInstall(root, command) {
  return command ? { command: `node "${UNLINK}" "${root}" && ${command}` } : undefined;
}

/** The shared installs of the repo, by the hash of their key files. */
function installs(root) {
  const dir = path.join(root, '.claude', 'worktrees');
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return names
    .filter((name) => existsSync(path.join(dir, name, '.swarm-deps-ok')))
    .map((name) => name.replace(/^deps-/u, ''));
}

function sharedInstall(root) {
  const swarm = configOf(root)?.swarm;
  const share = swarm?.shareDeps;
  if (!share) {
    return result('skip', 'no shared install');
  }
  const hash = depsHash(share, root);
  const stale = linkedDeps(share, root).filter((linked) => linked !== hash);
  if (stale.length > 0) {
    const detail = `the checkout links to install ${stale[0]}; the lockfile needs ${hash}`;
    return result('warn', detail, ownInstall(root, swarm.install));
  }
  if (existsSync(path.join(depsDir(root, hash), '.swarm-deps-ok'))) {
    return result('pass', `install ${hash} matches the lockfile`);
  }
  return installs(root).length > 0
    ? result('warn', `no shared install matches the lockfile (${hash}); the next run builds it`)
    : result('pass', 'no shared install yet');
}

const check = (id, title, run) => ({ id, group: 'runtime', title, blocking: false, run });
/** A check that runs once for each Provider of `providerSet`. */
const perProvider = (id, title, run) => ({ ...check(id, title, run), perProvider: true });

export const runtimeChecks = [
  perProvider('agent-cli', 'Agent CLI version and sign-in', agentCli),
  perProvider('plan-usage', 'Plan usage', planUsage),
  perProvider('agent-definitions', 'Agent definitions', agentDefinitions),
  perProvider('webui-skills', 'Skills the Web UI starts', webuiSkills),
  check('shared-install', 'Shared install matches the lockfile', sharedInstall),
];
