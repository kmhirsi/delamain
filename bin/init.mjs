// `delamain init`: install agent skills (and Claude agents) into a target repo (or ~/.claude) and check prerequisites.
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
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { findClaude as defaultFindClaude } from '../skills/ticket-swarm/runner/agents.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const VALID_TARGETS = new Set(['claude', 'all']);

export function parseTarget(raw) {
  const value = raw ?? 'claude';
  if (!VALID_TARGETS.has(value)) {
    throw new Error(`Invalid --target value "${value}". Expected one of: claude, all.`);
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

function hasClaude(findClaudeFn) {
  try {
    return Boolean(findClaudeFn({}));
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
  const counts = { copied: 0, linked: 0, kept: 0 };
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (filter && !filter(entry)) {
      continue;
    }
    const status = linkOrCopyDir(path.join(srcDir, entry.name), path.join(destDir, entry.name), { force, link });
    counts[status] += 1;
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

export function runInit(argv = [], deps = {}) {
  const {
    hasCli: checkCli = hasCli,
    findClaude: resolveClaude = defaultFindClaude,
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

  parseTarget(values.target);
  const targetBase = values.global ? homedir() : path.resolve(values.root ?? process.cwd());

  const claudeDir = path.join(targetBase, '.claude');
  const skillsResult = syncFolder(path.join(PKG_ROOT, 'skills'), path.join(claudeDir, 'skills'), {
    force: values.force,
    link: values.link,
    filter: (e) => e.isDirectory(),
  });
  const agentsResult = syncFolder(path.join(PKG_ROOT, 'agents'), path.join(claudeDir, 'agents'), {
    force: values.force,
    link: values.link,
    filter: (e) => e.isFile() && e.name.endsWith('.md'),
  });

  log(`Target: ${claudeDir}`);
  log(
    `Skills: ${skillsResult.copied} copied, ${skillsResult.linked} linked, ${skillsResult.kept} kept (use --force to overwrite)`,
  );
  log(`Agents: ${agentsResult.copied} copied, ${agentsResult.linked} linked, ${agentsResult.kept} kept`);

  if (!values.global && values.link) {
    ensureGitignore(targetBase);
  }

  log('\nPrerequisites:');
  log(`  git:    ${checkCli('git') ? 'ok' : 'missing'}`);
  log(`  gh:     ${formatGhStatus(resolveGhAuth())}`);
  log(`  claude: ${hasClaude(resolveClaude) ? 'ok' : 'missing (needed for swarm & plan sessions)'}`);
  log(`  ccc:    ${checkCli('ccc', ['--help']) ? 'ok' : 'optional (cocoindex-code MCP search)'}`);

  if (!values.global) {
    log('\nNext steps:');
    log('  1. Run `delamain health` to check repo readiness');
    log('  2. Run `delamain webui` to open the dashboard');
    log('  3. Run `/setup-khalil-skills` in Claude Code (or `delamain board init <owner> <num> <owner/repo>`)');
  }
}
