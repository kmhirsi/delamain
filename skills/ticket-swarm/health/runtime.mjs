// The health checks of the swarm runtime: the Claude CLI, the plan usage, the agents, the skills and the
// shared install.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { findClaude } from '../agents.mjs';
import { depsDir, depsHash, linkedDeps } from '../deps.mjs';
import { PROBE_ARGS, overLimit, parseUsageText, usageLine, usageText } from '../usage.mjs';
import { configOf, result } from './shared.mjs';

const AGENTS = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'].map((role) => `swarm-${role}`);
/** The skills the Web UI starts. */
const SKILLS = [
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
const UNLINK = path.join(import.meta.dirname, 'unlink-deps.mjs');

function claudeBin(root) {
  try {
    return findClaude(configOf(root) ?? {});
  } catch {
    return 'claude';
  }
}

/** True when `claude auth status` says nobody is logged in. */
function loggedOut(text) {
  try {
    return JSON.parse(text).loggedIn === false;
  } catch {
    return /not logged in/iu.test(text);
  }
}

function agentCli(root, { exec }) {
  const bin = claudeBin(root);
  const run = (args) => String(exec(bin, args, { timeout: TIMEOUT_MS })).trim();
  let version;
  try {
    version = run(['--version']);
  } catch (error) {
    const command = 'npm install -g @anthropic-ai/claude-code';
    return result('fail', `the CLI does not run: ${error.message}`, { command });
  }
  const fix = { command: 'claude auth login' };
  try {
    if (loggedOut(run(['auth', 'status']))) {
      return result('fail', `${version}: not logged in`, fix);
    }
  } catch (error) {
    return result('fail', `${version}: ${String(error.stderr || error.message).trim()}`, fix);
  }
  return result('pass', `${version}, logged in`);
}

function planUsage(root, { exec }) {
  const out = String(exec(claudeBin(root), PROBE_ARGS, { timeout: TIMEOUT_MS }));
  const info = parseUsageText(usageText(out));
  if (!info) {
    return result('skip', 'no usage data');
  }
  const over = overLimit(info, configOf(root)?.swarm?.autoPause?.atPercent ?? 95);
  return result(over ? 'warn' : 'pass', usageLine(info));
}

function agentDefinitions(root) {
  const missing = AGENTS.filter((name) => !existsSync(path.join(root, '.claude', 'agents', `${name}.md`)));
  return missing.length > 0
    ? result('fail', `missing in .claude/agents: ${missing.join(', ')}`, SETUP)
    : result('pass', `${AGENTS.length} agent definitions`);
}

function webuiSkills(root) {
  const homes = [root, homedir()].map((dir) => path.join(dir, '.claude', 'skills'));
  const missing = SKILLS.filter((name) => !homes.some((dir) => existsSync(path.join(dir, name, 'SKILL.md'))));
  return missing.length > 0
    ? result('warn', `missing skills: ${missing.join(', ')}`, SETUP)
    : result('pass', `${SKILLS.length} skills`);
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

export const runtimeChecks = [
  check('agent-cli', 'Agent CLI version and sign-in', agentCli),
  check('plan-usage', 'Plan usage', planUsage),
  check('agent-definitions', 'Agent definitions', agentDefinitions),
  check('webui-skills', 'Skills the Web UI starts', webuiSkills),
  check('shared-install', 'Shared install matches the lockfile', sharedInstall),
];
