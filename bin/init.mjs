// `delamain init`: install agent skills into a target repo (or the home folder) and check prerequisites. Claude
// Code gets `.claude/skills` and `.claude/agents`; Antigravity gets `.agents/skills`, `AGENTS.md`,
// `.agents/mcp_config.json` and the agent definitions in `.claude/agents` (the swarm reads them for every Provider).
// The generated files Antigravity needs are ignored by Git.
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
import { findAgy as defaultFindAgy } from '../skills/ticket-swarm/providers/antigravity.mjs';
import { findClaude as defaultFindClaude } from '../skills/ticket-swarm/runner/interface-commands.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const VALID_TARGETS = new Set(['claude', 'antigravity', 'all']);

/** The rules file of a repo that has none yet. */
export const PROJECT_GUIDE = `# Project Guide

## Agent skills

### Issue tracker

GitHub Issues (via \`gh\`). See \`docs/agents/issue-tracker.md\`.

### Triage labels

Canonical triage label vocabulary. See \`docs/agents/triage-labels.md\`.

### Domain docs

Single-context (\`GLOSSARY.md\` and \`docs/adr/\`). See \`docs/agents/domain.md\`.

### Project board

GitHub Projects board managed with \`board.mjs\` (\`update-gh-board\`); swarms run through \`swarm.mjs\` (\`ticket-swarm\`). Config: \`docs/agents/board.json\`.

### Code search

Use the \`cocoindex-code\` MCP search before Grep or Glob when \`.mcp.json\` is configured.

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

function syncFolder(srcDir, destDir, { force, link, filter }) {
  mkdirSync(destDir, { recursive: true });
  const counts = { copied: 0, linked: 0, kept: 0, written: [] };
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (filter && !filter(entry)) {
      continue;
    }
    const status = linkOrCopyDir(path.join(srcDir, entry.name), path.join(destDir, entry.name), {
      force,
      link,
    });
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

/**
 * Keep the generated `paths` (relative to `root`) out of `git status`: in `.git/info/exclude`, so no tracked
 * file changes; in `.gitignore` when `root` is not in a Git repo yet.
 */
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

/**
 * Add the MCP servers of `<root>/.mcp.json` to `<root>/.agents/mcp_config.json`. A server already there stays as
 * it is.
 */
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

/** Write `AGENTS.md` (`agy` does not read `CLAUDE.md`) from `CLAUDE.md`, else the guide; never over a file. */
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

function installSkills(destDir, { force, link }) {
  return syncFolder(path.join(PKG_ROOT, 'skills'), destDir, {
    force,
    link,
    filter: (e) => e.isDirectory(),
  });
}

function installAgentDefinitions(claudeDir, values) {
  return syncFolder(path.join(PKG_ROOT, 'agents'), path.join(claudeDir, 'agents'), {
    force: values.force,
    link: values.link,
    filter: (e) => e.isFile() && e.name.endsWith('.md'),
  });
}

function installClaude(targetBase, values, log) {
  const claudeDir = path.join(targetBase, '.claude');
  const skillsResult = installSkills(path.join(claudeDir, 'skills'), values);
  const agentsResult = installAgentDefinitions(claudeDir, values);

  log(`Target: ${claudeDir}`);
  logSkills(skillsResult, log);
  log(`Agents: ${agentsResult.copied} copied, ${agentsResult.linked} linked, ${agentsResult.kept} kept`);

  if (!values.global && values.link) {
    ensureGitignore(targetBase);
  }
}

/**
 * A global install takes the skills and the agent definitions only: the rules file and the MCP config belong to a
 * repo. The swarm reads the agent definitions from `.claude/agents/` for every Provider, so `agents` is set when
 * the Claude target did not install them already.
 */
function installAntigravity(targetBase, values, log, { agents }) {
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
    return;
  }
  ignoreGenerated(
    targetBase,
    skillsResult.written.map((name) => `.agents/skills/${name}`),
  );
  writeRules(targetBase, log);
  syncMcpConfig(targetBase, log);
}

export function runInit(argv = [], deps = {}) {
  const {
    hasCli: checkCli = hasCli,
    findClaude: resolveClaude = defaultFindClaude,
    findAgy: resolveAgy = defaultFindAgy,
    checkGhAuth: resolveGhAuth = checkGhAuth,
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
    },
    allowPositionals: true,
  });

  const target = parseTarget(values.target);
  const targetBase = values.global ? homedir() : path.resolve(values.root ?? process.cwd());
  const claude = target !== 'antigravity';
  const antigravity = target !== 'claude';

  if (claude) {
    installClaude(targetBase, values, log);
  }
  if (antigravity) {
    installAntigravity(targetBase, values, log, { agents: !claude });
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
  log(`  ccc:    ${checkCli('ccc', ['--help']) ? 'ok' : 'optional (cocoindex-code MCP search)'}`);

  if (!values.global) {
    log('\nNext steps:');
    log('  1. Run `delamain health` to check repo readiness');
    log('  2. Run `delamain webui` to open the dashboard');
    log('  3. Run `/setup-khalil-skills` in Claude Code (or `delamain board init <owner> <num> <owner/repo>`)');
  }
}
