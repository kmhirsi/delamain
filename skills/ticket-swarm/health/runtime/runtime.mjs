import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { agentFile } from '../../agent-streams/agent-files/agent-files.mjs';
import { depsDir, depsHash, linkedDeps, backupOf } from '../../runner/interface-files.mjs';
import { DEFAULT_PROVIDER, getProvider, listProviders, providerEnv } from '../../providers/index.mjs';
import { overLimit, parseUsageText, usageLine, usageText, usageWindows } from '../../agent-streams/usage/usage.mjs';
import { configOf, result } from '../registry/shared.mjs';

const AGENTS = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'].map((role) => `swarm-${role}`);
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

function providerOf(root, id, cfg = undefined) {
  return getProvider((cfg === undefined ? configOf(root) : cfg) ?? {}, id);
}

const CLIS = {
  claude: {
    bin: 'claude',
    skills: '.claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    status: ['auth', 'status'],
    signIn: 'claude auth login',
    update: 'claude update',
    flags: ['--permission-prompts'],
  },
  antigravity: {
    bin: 'agy',
    skills: '.agents',
    get install() {
      return process.platform === 'win32'
        ? 'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"'
        : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
    },
    status: ['usage'],
    signIn: 'agy',
  },
};

const cliOf = (id) => CLIS[id] ?? CLIS.claude;

export function defaultProvider(root) {
  return configOf(root)?.swarm?.provider || DEFAULT_PROVIDER;
}

function roleProviders(cfg) {
  const pins = cfg?.swarm?.roleModels;
  const values = pins && typeof pins === 'object' ? Object.values(pins) : [];
  return values.map((pin) => (typeof pin === 'string' ? pin.split(':')[0] : pin?.provider));
}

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

export const installCommand = (id) => CLIS[id]?.install ?? null;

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

function execOptions(provider) {
  const env = providerEnv(provider);
  return { timeout: TIMEOUT_MS, ...(env && { env }) };
}

const AGY_SIGNED_OUT = /not (?:logged|signed) in|please (?:sign|log) ?in|unauthenticated|authentication required/iu;

function loggedOut(text) {
  try {
    return JSON.parse(text).loggedIn === false;
  } catch {
    return AGY_SIGNED_OUT.test(text);
  }
}

function lackingFlags(run, flags = []) {
  let help;
  try {
    help = run(['--help']);
  } catch {
    return [];
  }
  if (!/\s--[a-z]/u.test(help)) {
    return [];
  }
  return flags.filter((flag) => !new RegExp(`${flag}\\b`, 'u').test(help));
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
  const lacking = /Claude Code/u.test(version) ? lackingFlags(run, cli.flags) : [];
  if (lacking.length > 0) {
    const detail = `${version} is too old: it has no ${lacking.join(', ')}. Update Claude Code, then run health again.`;
    return result('fail', detail, { command: cli.update });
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

function ownInstall(root, command) {
  return command ? { command: `node "${UNLINK}" "${root}" && ${command}` } : undefined;
}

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
const perProvider = (id, title, run) => ({ ...check(id, title, run), perProvider: true });

export const runtimeChecks = [
  perProvider('agent-cli', 'Agent CLI version and sign-in', agentCli),
  perProvider('plan-usage', 'Plan usage', planUsage),
  perProvider('agent-definitions', 'Agent definitions', agentDefinitions),
  perProvider('webui-skills', 'Skills the Web UI starts', webuiSkills),
  check('shared-install', 'Shared install matches the lockfile', sharedInstall),
];
