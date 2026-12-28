import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { findAgy as defaultFindAgy } from '../skills/ticket-swarm/providers/index.mjs';
import { findClaude as defaultFindClaude } from '../skills/ticket-swarm/runner/interface-commands.mjs';

import { editedAgents } from '../skills/ticket-swarm/health/runtime/copies.mjs';
import { theirFiles } from '../skills/ticket-swarm/private/files.mjs';
import { privateState } from '../skills/ticket-swarm/private/state.mjs';
import { hasSkills, recordUserInstall } from './user-install.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const { version: VERSION } = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
const VALID_TARGETS = new Set(['claude', 'antigravity', 'all']);

export const PROJECT_GUIDE = `# Project Guide

## Agent skills

### Issue tracker

GitHub Issues (via \`gh\`). See \`docs/agents/issue-tracker.md\`.

### Triage labels

Canonical triage label vocabulary. See \`docs/agents/triage-labels.md\`.

### Domain docs

Single-context (\`GLOSSARY.md\` and \`docs/adr/\`). See \`docs/agents/domain.md\`.

### Project board

GitHub Projects board managed with \`delamain board\` (\`update-gh-board\`); swarms run through \`delamain swarm\` (\`ticket-swarm\`). Config: \`docs/agents/board.json\`.

## Key docs

- \`docs/MAP.md\` — repository layout and feature map
- \`GLOSSARY.md\` — domain terminology
`;

export function parseTarget(raw) {
  const value = raw ?? 'claude';
  if (!VALID_TARGETS.has(value)) {
    throw new Error(`Invalid --target value "${value}". Expected one of: claude, antigravity, all.`);
  }
  return value;
}

function hasCli(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, { stdio: 'ignore', shell: process.platform === 'win32' });
  return res.status === 0;
}

function runGh(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
}

function isMissingError(text) {
  return /ENOENT|not recognized|command not found/iu.test(text);
}

function hasProjectScope(text) {
  const matches = [...text.matchAll(/Token scopes:(?<list>.*)/gu)];
  if (matches.length === 0) {
    return true;
  }
  return matches.some((m) =>
    m.groups.list
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/gu, ''))
      .includes('project'),
  );
}

export function checkGhAuth(run = runGh) {
  let res;
  try {
    res = run('gh', ['auth', 'status']);
  } catch (err) {
    if (err?.code === 'ENOENT' || isMissingError(String(err?.message ?? err))) {
      return { ok: false, reason: 'missing' };
    }
    return { ok: false, reason: 'unauthenticated', fix: 'gh auth login' };
  }

  if (typeof res === 'string') {
    return hasProjectScope(res)
      ? { ok: true }
      : { ok: false, reason: 'missing-project-scope', fix: 'gh auth refresh -s project' };
  }

  if (!res) {
    return { ok: false, reason: 'missing' };
  }

  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  if (
    res.error?.code === 'ENOENT' ||
    res.status === 127 ||
    res.status === 9009 ||
    (res.status !== 0 && isMissingError(output))
  ) {
    return { ok: false, reason: 'missing' };
  }
  if (res.error || res.status !== 0) {
    return { ok: false, reason: 'unauthenticated', fix: 'gh auth login' };
  }
  if (!hasProjectScope(output)) {
    return { ok: false, reason: 'missing-project-scope', fix: 'gh auth refresh -s project' };
  }
  return { ok: true };
}

function hasBin(find) {
  try {
    return Boolean(find({}));
  } catch {
    return false;
  }
}

function formatGhStatus(gh) {
  if (gh.ok) {
    return 'ok';
  }
  if (gh.reason === 'unauthenticated') {
    return `not logged in (run \`${gh.fix ?? 'gh auth login'}\`)`;
  }
  if (gh.reason === 'missing-project-scope') {
    return `missing project scope (run \`${gh.fix ?? 'gh auth refresh -s project'}\`)`;
  }
  return gh.fix ? `missing (${gh.fix})` : 'missing (needed for GitHub Projects & PRs)';
}

function linkOrCopyDir(src, dest, { force, link }) {
  const existing = lstatSync(dest, { throwIfNoEntry: false });
  if (existing) {
    if (!force && !existing.isSymbolicLink()) {
      return 'kept';
    }
    rmSync(dest, { recursive: true, force: true });
  }
  const isDir = lstatSync(src).isDirectory();
  if (link) {
    try {
      symlinkSync(src, dest, isDir ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file');
      return 'linked';
    } catch (err) {
      if (err.code === 'EPERM' && process.platform === 'win32') {
        cpSync(src, dest, { recursive: isDir });
        return 'copied';
      }
      throw err;
    }
  }
  cpSync(src, dest, { recursive: isDir });
  return 'copied';
}

function syncFolder(srcDir, destDir, { force, link, filter, keep = () => false }) {
  mkdirSync(destDir, { recursive: true });
  const counts = { copied: 0, linked: 0, kept: 0, written: [] };
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (filter && !filter(entry)) {
      continue;
    }
    const dest = path.join(destDir, entry.name);
    const status = keep(dest) ? 'kept' : linkOrCopyDir(path.join(srcDir, entry.name), dest, { force, link });
    counts[status] += 1;
    if (status !== 'kept') {
      counts.written.push(entry.name);
    }
  }
  return counts;
}

function ensureGitignore(targetBase) {
  const file = path.join(targetBase, '.gitignore');
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/u).map((l) => l.trim()));
  const missing = [];
  if (!lines.has('.claude/') && !lines.has('.claude')) {
    for (const entry of ['.claude/skills/', '.claude/agents/']) {
      if (!lines.has(entry)) {
        missing.push(entry);
      }
    }
  }
  if (missing.length === 0) {
    return;
  }
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(file, `${prefix}${missing.join('\n')}\n`);
}

function ignoreGenerated(root, paths) {
  if (paths.length === 0) {
    return;
  }
  const git = spawnSync('git', ['-C', root, 'rev-parse', '--show-prefix', '--git-path', 'info/exclude'], {
    encoding: 'utf8',
  });
  const [prefix, exclude] = git.status === 0 ? git.stdout.split(/\r?\n/u) : ['', ''];
  const file = exclude ? path.resolve(root, exclude) : path.join(root, '.gitignore');
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/u));
  const missing = paths.map((p) => `/${prefix}${p}`).filter((line) => !lines.has(line));
  if (missing.length === 0) {
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const start = existing && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(file, `${start}${missing.join('\n')}\n`);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read ${file}: ${err.message}`, { cause: err });
  }
}

export function syncMcpConfig(root, log = console.log) {
  const source = path.join(root, '.mcp.json');
  if (!existsSync(source)) {
    return;
  }
  const file = path.join(root, '.agents', 'mcp_config.json');
  const created = !existsSync(file);
  let servers;
  let config;
  try {
    servers = readJson(source)?.mcpServers ?? {};
    config = created ? {} : readJson(file);
  } catch (err) {
    log(`  warn: MCP servers not copied. ${err.message}`);
    return;
  }
  const merged = { ...servers, ...config.mcpServers };
  const added = Object.keys(merged).length - Object.keys(config.mcpServers ?? {}).length;
  if (created || added > 0) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...config, mcpServers: merged }, null, 2)}\n`);
  }
  if (created) {
    ignoreGenerated(root, ['.agents/mcp_config.json']);
  }
  log(`MCP:    ${added} server(s) added to .agents/mcp_config.json`);
}

function writeRules(root, log) {
  const file = path.join(root, 'AGENTS.md');
  if (existsSync(file)) {
    log('Rules:  kept AGENTS.md');
    return;
  }
  const claude = path.join(root, 'CLAUDE.md');
  writeFileSync(file, existsSync(claude) ? readFileSync(claude, 'utf8') : PROJECT_GUIDE);
  ignoreGenerated(root, ['AGENTS.md']);
  log('Rules:  wrote AGENTS.md');
}

function logSkills(result, log) {
  log(`Skills: ${result.copied} copied, ${result.linked} linked, ${result.kept} kept (use --force to overwrite)`);
}

function installSkills(destDir, { force, link, keep }) {
  return syncFolder(path.join(PKG_ROOT, 'skills'), destDir, {
    force,
    link,
    keep,
    filter: (e) => e.isDirectory(),
  });
}

function installAgentDefinitions(claudeDir, values) {
  return syncFolder(path.join(PKG_ROOT, 'agents'), path.join(claudeDir, 'agents'), {
    force: values.force,
    link: values.link,
    keep: values.keep,
    filter: (e) => e.isFile() && e.name.endsWith('.md'),
  });
}

const trackedIn = (root) => (dest) =>
  theirFiles(root, root, [path.relative(root, dest).replaceAll('\\', '/')]).size > 0;

const itemsOf = (folder, result) => result.written.map((name) => `${folder}/${name}`);

function usesUserSkills(targetBase, folder, values, log) {
  if (!values.userHome || hasSkills(targetBase, folder) || !hasSkills(values.userHome, folder)) {
    return false;
  }
  log(`Skills: this repo uses the ones in ${path.join(values.userHome, folder, 'skills')}`);
  return true;
}

function installClaude(targetBase, values, log) {
  if (usesUserSkills(targetBase, '.claude', values, log)) {
    return;
  }
  const claudeDir = path.join(targetBase, '.claude');
  const skillsResult = installSkills(path.join(claudeDir, 'skills'), values);
  const yours = values.global || values.link ? new Set() : new Set(editedAgents(targetBase));
  const isYours = (dest) => yours.has(path.relative(targetBase, dest).replaceAll('\\', '/'));
  const agentsResult = installAgentDefinitions(claudeDir, {
    ...values,
    keep: (dest) => isYours(dest) || Boolean(values.keep?.(dest)),
  });

  log(`Target: ${claudeDir}`);
  logSkills(skillsResult, log);
  log(`Agents: ${agentsResult.copied} copied, ${agentsResult.linked} linked, ${agentsResult.kept} kept`);
  if (yours.size > 0) {
    log(`  kept, because you changed them: ${[...yours].join(', ')}`);
  }

  if (values.global) {
    const written = [...itemsOf('.claude/skills', skillsResult), ...itemsOf('.claude/agents', agentsResult)];
    recordUserInstall({ version: VERSION, written, home: targetBase });
  } else if (values.link) {
    ensureGitignore(targetBase);
  }
}

function installAntigravity(targetBase, values, log, { agents }) {
  if (usesUserSkills(targetBase, '.agents', values, log)) {
    writeRules(targetBase, log);
    syncMcpConfig(targetBase, log);
    return;
  }
  const agentsDir = path.join(targetBase, '.agents');
  const skillsResult = installSkills(path.join(agentsDir, 'skills'), values);
  log(`Target: ${agentsDir}`);
  logSkills(skillsResult, log);
  if (agents) {
    const claudeDir = path.join(targetBase, '.claude');
    const agentsResult = installAgentDefinitions(claudeDir, values);
    log(`Agents: ${agentsResult.copied} copied, ${agentsResult.linked} linked, ${agentsResult.kept} kept`);
    if (!values.global) {
      ignoreGenerated(
        targetBase,
        agentsResult.written.map((name) => `.claude/agents/${name}`),
      );
    }
  }
  if (values.global) {
    recordUserInstall({ version: VERSION, written: itemsOf('.agents/skills', skillsResult), home: targetBase });
    return;
  }
  ignoreGenerated(
    targetBase,
    skillsResult.written.map((name) => `.agents/skills/${name}`),
  );
  writeRules(targetBase, log);
  syncMcpConfig(targetBase, log);
}

const USAGE = `Usage: delamain init [options]

Installs the skills and the agents of Delamain for the coding agent you use. It creates no board
and writes no docs: delamain setup does that too.

Options:
  --global           install once in your home folder, for all your repos
  --root <dir>       the repo to install into (default: current directory)
  --target <name>    claude, antigravity or all (default: claude)
  --force            replace the copies that are there already
  --link             link to this package instead of copying (kept out of git)
  -h, --help         print this`;

export function runInit(argv = [], deps = {}) {
  const {
    hasCli: checkCli = hasCli,
    findClaude: resolveClaude = defaultFindClaude,
    findAgy: resolveAgy = defaultFindAgy,
    checkGhAuth: resolveGhAuth = checkGhAuth,
    home = homedir(),
    userSkills = false,
    log = console.log,
  } = deps;

  const { values } = parseArgs({
    args: argv,
    options: {
      global: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      link: { type: 'boolean', default: false },
      root: { type: 'string' },
      target: { type: 'string', default: 'claude' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });
  if (values.help) {
    log(USAGE);
    return;
  }

  const target = parseTarget(values.target);
  const targetBase = values.global ? home : path.resolve(values.root ?? process.cwd());
  const claude = target !== 'antigravity';
  const antigravity = target !== 'claude';
  const install = { ...values, userHome: userSkills && !values.global && !values.link ? home : null };

  if (claude) {
    const shared = !values.global && privateState(targetBase);
    if (shared && values.link) {
      throw new Error('Private mode copies the skills: --link would write to the shared .gitignore.');
    }
    installClaude(targetBase, { ...install, keep: shared ? trackedIn(targetBase) : undefined }, log);
  }
  if (antigravity) {
    installAntigravity(targetBase, install, log, { agents: !claude });
  }

  log('\nPrerequisites:');
  log(`  git:    ${checkCli('git') ? 'ok' : 'missing'}`);
  log(`  gh:     ${formatGhStatus(resolveGhAuth())}`);
  if (claude) {
    log(`  claude: ${hasBin(resolveClaude) ? 'ok' : 'missing (needed for swarm & plan sessions)'}`);
  }
  if (antigravity) {
    log(`  agy:    ${hasBin(resolveAgy) ? 'ok' : 'missing (needed for Antigravity swarms)'}`);
  }

  if (!values.global && deps.nextSteps !== false) {
    log('\nNext steps:');
    log('  1. Run `delamain health` to check repo readiness');
    log('  2. Run `delamain webui` to open the dashboard');
    log('  3. Run `/setup-khalil-skills` in Claude Code (or `delamain board init <owner> <num> <owner/repo>`)');
  }
}
