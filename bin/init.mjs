// `delamain init`: install Claude skills & agents into a target repo (or ~/.claude) and check prerequisites.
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

const PKG_ROOT = path.resolve(import.meta.dirname, '..');

function hasCli(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, { stdio: 'ignore', shell: process.platform === 'win32' });
  return res.status === 0;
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
      if (!isDir && err.code === 'EPERM' && process.platform === 'win32') {
        cpSync(src, dest);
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
  if (lines.has('.claude/') || lines.has('.claude')) {
    return;
  }
  const missing = ['.claude/skills/', '.claude/agents/'].filter((entry) => !lines.has(entry));
  if (missing.length === 0) {
    return;
  }
  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(file, `${prefix}${missing.join('\n')}\n`);
}

export function runInit(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      global: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      link: { type: 'boolean', default: false },
      root: { type: 'string' },
    },
    allowPositionals: true,
  });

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

  if (values.link && !values.global) {
    ensureGitignore(targetBase);
  }

  console.log(`Target: ${claudeDir}`);
  console.log(
    `Skills: ${skillsResult.copied} copied, ${skillsResult.linked} linked, ${skillsResult.kept} kept (use --force to overwrite)`,
  );
  console.log(`Agents: ${agentsResult.copied} copied, ${agentsResult.linked} linked, ${agentsResult.kept} kept`);

  console.log('\nPrerequisites:');
  console.log(`  git:    ${hasCli('git') ? 'ok' : 'missing'}`);
  console.log(`  gh:     ${hasCli('gh') ? 'ok' : 'missing (needed for GitHub Projects & PRs)'}`);
  console.log(`  claude: ${hasCli('claude') ? 'ok' : 'missing (needed for swarm & plan sessions)'}`);
  console.log(`  ccc:    ${hasCli('ccc', ['--help']) ? 'ok' : 'optional (cocoindex-code MCP search)'}`);

  if (!values.global) {
    console.log('\nNext steps:');
    console.log('  1. Run `delamain health` to check repo readiness');
    console.log('  2. Run `delamain hud` to open the dashboard');
    console.log('  3. Run `/setup-khalil-skills` in Claude Code (or `delamain board init <owner> <num> <owner/repo>`)');
  }
}
