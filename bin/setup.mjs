// `delamain setup`: one-command zero-friction bootstrap for any repository.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFile as defaultExec, runChecks as defaultRunChecks } from '../skills/ticket-swarm/health/index.mjs';
import { init as defaultInitBoard } from '../skills/update-gh-board/board.mjs';
import { parseTarget, runInit as defaultRunInit } from './init.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const SEED_DIR = path.join(PKG_ROOT, 'skills', 'setup-khalil-skills');

const GITHUB_SCP_RE = /^(?:[^@\s]+@)?github\.com:(?<owner>[^/\s]+)\/(?<rawRepo>[^/\s]+?)\/?$/iu;
const GITHUB_URL_RE =
  /^(?:https?|ssh|git):\/\/(?:[^@\s/]+@)?github\.com(?::\d+)?\/(?<owner>[^/\s]+)\/(?<rawRepo>[^/\s]+?)\/?$/iu;

const TRIAGE_LABELS = [
  { name: 'needs-triage', color: 'FBCA04', description: 'Maintainer needs to evaluate this issue' },
  { name: 'needs-info', color: 'D876E3', description: 'Waiting on reporter for more information' },
  { name: 'ready-for-agent', color: '0E8A16', description: 'Fully specified, ready for an AFK agent' },
  { name: 'ready-for-human', color: '1D76DB', description: 'Requires human implementation' },
  { name: 'wontfix', color: 'CCCCCC', description: 'Will not be actioned' },
];

const MCP_JSON = `${JSON.stringify(
  {
    mcpServers: {
      'cocoindex-code': {
        command: 'ccc',
        args: ['mcp'],
      },
    },
  },
  null,
  2,
)}\n`;

const CLAUDE_MD = `# Project Guide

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

const GLOSSARY_MD = `# Glossary

Canonical domain terms for this repository. Add terms as they are introduced so humans and agents use consistent vocabulary.

| Term | Definition |
| ---- | ---------- |
`;

/**
 * Parse a GitHub remote URL (HTTPS, SSH SCP-style, or ssh://) into `{ owner, repo, fullName }`.
 * Returns `null` for non-GitHub or malformed URLs.
 */
export function parseGitHubRemote(url) {
  if (typeof url !== 'string') {
    return null;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  const match = GITHUB_SCP_RE.exec(trimmed) ?? GITHUB_URL_RE.exec(trimmed);
  if (!match?.groups) {
    return null;
  }
  const { owner, rawRepo } = match.groups;
  const repo = rawRepo.replace(/\.git$/iu, '');
  if (!owner || !repo) {
    return null;
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

function readSeed(name) {
  return readFileSync(path.join(SEED_DIR, name), 'utf8');
}

function buildMapMd(root) {
  const features = ['src/features', 'features'].flatMap((dir) => {
    const full = path.join(root, dir);
    if (!existsSync(full)) {
      return [];
    }
    return readdirSync(full, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${dir}/${entry.name}`);
  });

  const featureSection =
    features.length > 0
      ? `\n## Features\n\n${features.map((f) => `- \`${f}\``).join('\n')}\n`
      : '\n## Features\n\nAdd key modules and feature folders here as the codebase grows.\n';

  return `# Repository Map\n\nHigh-level map of where code, docs, and configuration live in this repository.\n${featureSection}\n## Agent Docs\n\n- \`docs/agents/issue-tracker.md\` — issue tracker conventions\n- \`docs/agents/triage-labels.md\` — triage label mapping\n- \`docs/agents/domain.md\` — domain doc conventions\n- \`docs/agents/board.json\` — GitHub Projects board & swarm config\n`;
}

function scaffoldFile(root, relPath, content, { created, skipped }) {
  const fullPath = path.join(root, relPath);
  if (existsSync(fullPath)) {
    skipped.push(relPath);
    return false;
  }
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
  created.push(relPath);
  return true;
}

function detectRemote(root, exec) {
  try {
    const raw = exec('git', ['remote', 'get-url', 'origin'], { cwd: root });
    return parseGitHubRemote(String(raw ?? ''));
  } catch {
    return null;
  }
}

function ensureTriageLabels(remote, exec, log) {
  let existing = new Set();
  try {
    const out = exec('gh', ['label', 'list', '--repo', remote.fullName, '--limit', '500', '--json', 'name']);
    const parsed = JSON.parse(String(out || '[]'));
    if (Array.isArray(parsed)) {
      existing = new Set(parsed.map((label) => String(label.name).toLowerCase()));
    }
  } catch {
    // Fall back to creating all canonical labels with --force.
  }

  for (const label of TRIAGE_LABELS) {
    if (existing.has(label.name.toLowerCase())) {
      continue;
    }
    try {
      exec('gh', [
        'label',
        'create',
        label.name,
        '--repo',
        remote.fullName,
        '--color',
        label.color,
        '--description',
        label.description,
        '--force',
      ]);
    } catch (err) {
      log(`  warn: could not create label "${label.name}": ${String(err?.stderr || err?.message || err).trim()}`);
    }
  }
}

function setupBoard({ root, remote, project, skipBoard, initBoard, created, skipped, log }) {
  if (skipBoard) {
    log('Skipping GitHub Project board setup (--skip-board).');
    return;
  }
  if (!remote) {
    log('Skipping GitHub Project board setup (no GitHub origin remote detected).');
    return;
  }

  const boardRel = 'docs/agents/board.json';
  const boardPath = path.join(root, boardRel);
  const hadBoard = existsSync(boardPath);

  if (hadBoard && project === undefined) {
    skipped.push(boardRel);
    log(`Keeping existing ${boardRel}.`);
    return;
  }

  let opts;
  if (project !== undefined) {
    const projectNumber = Number(project);
    if (!Number.isInteger(projectNumber) || projectNumber <= 0) {
      throw new Error(`Invalid --project value "${project}". Expected a positive integer.`);
    }
    opts = { owner: remote.owner, number: projectNumber, repo: remote.fullName, root, create: false };
  } else {
    opts = { owner: remote.owner, repo: remote.fullName, root, create: true };
  }

  try {
    initBoard(opts);
    if (!hadBoard && existsSync(boardPath)) {
      created.push(boardRel);
    }
  } catch (err) {
    log(`  warn: board init failed: ${String(err?.stderr || err?.message || err).trim()}`);
  }
}

function ensureSwarmProvider(root, provider, { created, log }) {
  const boardRel = 'docs/agents/board.json';
  const boardPath = path.join(root, boardRel);
  const existed = existsSync(boardPath);
  let data = {};
  if (existed) {
    try {
      const parsed = JSON.parse(readFileSync(boardPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed;
      }
    } catch (err) {
      log(`  warn: could not parse ${boardRel}; skipping swarm.provider update: ${String(err?.message || err)}`);
      return;
    }
  }

  const swarm = data.swarm && typeof data.swarm === 'object' && !Array.isArray(data.swarm) ? { ...data.swarm } : {};
  swarm.provider = provider;
  const next = { ...data, swarm };

  mkdirSync(path.dirname(boardPath), { recursive: true });
  writeFileSync(boardPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  if (!existed && !created.includes(boardRel)) {
    created.push(boardRel);
  }
}

function setupSearch({ root, noSearch, exec, created, skipped, log }) {
  if (noSearch) {
    log('Skipping code search setup (--no-search).');
    return;
  }

  let hasCcc = false;
  try {
    exec('ccc', ['--help']);
    hasCcc = true;
  } catch {
    hasCcc = false;
  }

  if (!hasCcc) {
    log('Optional `ccc` (cocoindex-code) not found; skipping code search setup.');
    return;
  }

  scaffoldFile(root, '.mcp.json', MCP_JSON, { created, skipped });

  const globalSettings = path.join(homedir(), '.cocoindex_code', 'global_settings.yml');
  if (!existsSync(globalSettings)) {
    try {
      exec('ccc', ['init'], { cwd: root });
    } catch (err) {
      log(`  warn: ccc init failed: ${String(err?.stderr || err?.message || err).trim()}`);
    }
  }

  try {
    exec('ccc', ['index'], { cwd: root });
  } catch (err) {
    log(`  warn: ccc index failed: ${String(err?.stderr || err?.message || err).trim()}`);
  }
}

export async function runSetup(argv = [], deps = {}) {
  const {
    exec = defaultExec,
    runInit = defaultRunInit,
    initBoard = defaultInitBoard,
    runChecks = defaultRunChecks,
    log = console.log,
  } = deps;

  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string' },
      link: { type: 'boolean', default: false },
      project: { type: 'string' },
      'skip-board': { type: 'boolean', default: false },
      'no-search': { type: 'boolean', default: false },
      target: { type: 'string', default: 'claude' },
    },
    allowPositionals: true,
  });

  const target = parseTarget(values.target);
  const root = path.resolve(values.root ?? process.cwd());
  const created = [];
  const skipped = [];

  // 1. Detect GitHub remote
  const remote = detectRemote(root, exec);
  if (remote) {
    log(`Detected GitHub repo: ${remote.fullName}`);
  } else {
    log('No GitHub origin remote detected; GitHub labels and board setup will be skipped.');
  }

  // 2. Populate skills (and Claude agents) for the chosen target (copy mode by default, --link when requested)
  const initArgs = ['--force', '--root', root, '--target', target];
  if (values.link) {
    initArgs.push('--link');
  }
  runInit(initArgs, { log });

  // 3. Ensure canonical triage labels exist on GitHub
  if (remote) {
    ensureTriageLabels(remote, exec, log);
  }

  // 4. Create or link GitHub Project board
  setupBoard({
    root,
    remote,
    project: values.project,
    skipBoard: values['skip-board'],
    initBoard,
    created,
    skipped,
    log,
  });

  if (target === 'gemini') {
    ensureSwarmProvider(root, 'gemini', { created, log });
  }

  // 5. Non-destructively scaffold agent & context docs
  scaffoldFile(root, 'docs/agents/issue-tracker.md', readSeed('issue-tracker-github.md'), { created, skipped });
  scaffoldFile(root, 'docs/agents/triage-labels.md', readSeed('triage-labels.md'), { created, skipped });
  scaffoldFile(root, 'docs/agents/domain.md', readSeed('domain.md'), { created, skipped });
  if (target === 'claude' || target === 'all') {
    scaffoldFile(root, 'CLAUDE.md', CLAUDE_MD, { created, skipped });
  }
  if (target === 'gemini' || target === 'all') {
    scaffoldFile(root, 'GEMINI.md', CLAUDE_MD, { created, skipped });
  }
  scaffoldFile(root, 'docs/MAP.md', buildMapMd(root), { created, skipped });
  scaffoldFile(root, 'GLOSSARY.md', GLOSSARY_MD, { created, skipped });

  // 6. Optional cocoindex-code MCP & indexing
  setupSearch({
    root,
    noSearch: values['no-search'],
    exec,
    created,
    skipped,
    log,
  });

  if (created.length > 0) {
    log(`\nCreated: ${created.join(', ')}`);
  }
  if (skipped.length > 0) {
    log(`Kept existing: ${skipped.join(', ')}`);
  }

  // 7. Run health check and report readiness
  const report = await runChecks({ root, exec });
  const score = report?.score ?? 0;
  const blocking = report?.blocking ?? 0;
  log(`\nReadiness score: ${score}/100 (${blocking} blocking)`);
  log('Next step: npx delamain webui');

  return { score, blocking, created, skipped };
}
