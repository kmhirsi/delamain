import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFile as defaultExec, runChecks as defaultRunChecks } from '../skills/ticket-swarm/health/index.mjs';
import { MAP_PLACEHOLDER } from '../skills/ticket-swarm/health/architecture/map-reader.mjs';
import { init as defaultInitBoard } from '../skills/update-gh-board/board.mjs';
import { PROJECT_GUIDE, parseTarget, runInit as defaultRunInit, syncMcpConfig } from './init.mjs';
import { offerAgent as defaultOfferAgent } from './setup-agent.mjs';
import { runPrivateSetup } from './setup-private.mjs';
import { privateState } from '../skills/ticket-swarm/private/state.mjs';
import { installAtHome } from './user-install.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const SEED_DIR = path.join(PKG_ROOT, 'skills', 'setup-khalil-skills');

const GITHUB_SCP_RE = /^(?:[^@\s]+@)?github\.com:(?<owner>[^/\s]+)\/(?<rawRepo>[^/\s]+?)\/?$/iu;
const GITHUB_URL_RE =
  /^(?:https?|ssh|git):\/\/(?:[^@\s/]+@)?github\.com(?::\d+)?\/(?<owner>[^/\s]+)\/(?<rawRepo>[^/\s]+?)\/?$/iu;

const TRIAGE_LABELS = [
  { name: 'needs-triage', color: 'FBCA04', description: 'Maintainer needs to evaluate this issue' },
  { name: 'needs-info', color: 'D876E3', description: 'Waiting on reporter for more information' },
  {
    name: 'ready-for-agent',
    color: '0E8A16',
    description: 'Fully specified, ready for an AFK agent',
  },
  { name: 'ready-for-human', color: '1D76DB', description: 'Requires human implementation' },
  { name: 'wontfix', color: 'CCCCCC', description: 'Will not be actioned' },
];

export const GLOSSARY_MD = `# Glossary

Canonical domain terms for this repository. Add terms as they are introduced so humans and agents use consistent vocabulary.

| Term | Definition |
| ---- | ---------- |
`;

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

export function readSeed(name) {
  return readFileSync(path.join(SEED_DIR, name), 'utf8');
}

export function buildMapMd(root) {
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
      : `\n## Features\n\n${MAP_PLACEHOLDER}\n`;

  return `# Repository Map\n\nHigh-level map of where code, docs, and configuration live in this repository.\n${featureSection}\n## Agent Docs\n\n- \`docs/agents/issue-tracker.md\` — issue tracker conventions\n- \`docs/agents/triage-labels.md\` — triage label mapping\n- \`docs/agents/domain.md\` — domain doc conventions\n- \`docs/agents/board.json\` — GitHub Projects board & swarm config\n`;
}

export function scaffoldFile(root, relPath, content, { created, skipped }) {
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

export function ensureTriageLabels(remote, exec, log) {
  let existing = new Set();
  try {
    const out = exec('gh', ['label', 'list', '--repo', remote.fullName, '--limit', '500', '--json', 'name']);
    const parsed = JSON.parse(String(out || '[]'));
    if (Array.isArray(parsed)) {
      existing = new Set(parsed.map((label) => String(label.name).toLowerCase()));
    }
  } catch {}

  const made = [];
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
      made.push(label.name);
    } catch (err) {
      log(`  warn: could not create label "${label.name}": ${String(err?.stderr || err?.message || err).trim()}`);
    }
  }
  if (made.length > 0) {
    log(`Created labels on ${remote.fullName}: ${made.join(', ')}`);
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
    opts = {
      owner: remote.owner,
      number: projectNumber,
      repo: remote.fullName,
      root,
      create: false,
    };
  } else {
    opts = { owner: remote.owner, repo: remote.fullName, root, create: true };
  }

  try {
    initBoard(opts);
    if (!hadBoard && existsSync(boardPath)) {
      created.push(boardRel);
    }
    const board = existsSync(boardPath) ? JSON.parse(readFileSync(boardPath, 'utf8')) : {};
    if (board.number) {
      const verb = opts.create ? 'Created' : 'Linked';
      log(`${verb} GitHub Project board ${board.number} of ${board.owner ?? remote.owner} for ${remote.fullName}`);
    }
  } catch (err) {
    log(`  warn: board init failed: ${String(err?.stderr || err?.message || err).trim()}`);
  }
}

const USAGE = `Usage: delamain setup [options]

Sets Delamain up in a repo: installs the skills and agents, creates the triage labels
and a GitHub Project board on the repo of the origin remote, writes the starting docs,
then prints the Health count. Skills you installed once for all your repos
(delamain init --global) are used as they are, and not copied into the repo. When rows are left, it offers to open a Claude Code
session that writes, installs and sets up the rest (Claude Code asks before each step).

Options:
  --root <dir>       repo to set up (default: current directory)
  --target <name>    claude, antigravity or all (default: claude)
  --project <n>      link the existing GitHub Project board <n>, create none
  --skip-board       create and link no board
  --local            touch nothing outside this computer: no labels, no board, no Health count
  --no-health        leave out the Health count at the end
  --skills-home      with no skills yet, put them in your home folder, not in the repo
  --private          you alone use Delamain in a shared repo: tickets and your files go to a
                     private repo of yours, and nothing reaches the shared one without approval
  --repo <o/name>    the private repo of --private (default: <you>/<repo>-notes, created if missing)
  --fork <o/name>    your fork, when you cannot push to the shared repo
  --dry-run          with --private: say what would happen and change nothing (--json: as JSON)
  --link             link the skills, do not copy them
  --agent            open the Claude Code session for the rows left, without asking
  --no-agent         do not offer the Claude Code session
  -h, --help         show this text`;

export async function runSetup(argv = [], deps = {}) {
  const {
    exec = defaultExec,
    runInit = defaultRunInit,
    initBoard = defaultInitBoard,
    runChecks = defaultRunChecks,
    offerAgent = defaultOfferAgent,
    log = console.log,
  } = deps;

  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string' },
      link: { type: 'boolean', default: false },
      project: { type: 'string' },
      'skip-board': { type: 'boolean', default: false },
      target: { type: 'string', default: 'claude' },
      agent: { type: 'boolean' },
      'no-agent': { type: 'boolean' },
      local: { type: 'boolean', default: false },
      'no-health': { type: 'boolean', default: false },
      'skills-home': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      private: { type: 'boolean', default: false },
      repo: { type: 'string' },
      fork: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    log(USAGE);
    return { done: 0, total: 0, blocking: 0, created: [], skipped: [] };
  }

  if (values.agent && values['no-agent']) {
    throw new Error('Pass --agent or --no-agent, not both.');
  }
  const target = parseTarget(values.target);
  const root = path.resolve(values.root ?? process.cwd());
  if (values.private) {
    return runPrivateSetup(root, values, { exec, runInit, initBoard, log, urlOf: deps.urlOf, home: deps.home });
  }
  if (privateState(root)) {
    throw new Error('This clone is in private mode: run delamain setup --private.');
  }
  const created = [];
  const skipped = [];

  const remote = detectRemote(root, exec);
  if (remote) {
    log(`Detected GitHub repo: ${remote.fullName}`);
  } else {
    log('No GitHub origin remote detected; GitHub labels and board setup will be skipped.');
  }

  const initArgs = ['--force', '--root', root, '--target', target];
  if (values.link) {
    initArgs.push('--link');
  }
  if (values['skills-home']) {
    installAtHome({ root, runInit, log, home: deps.home });
  }
  runInit(initArgs, { log, nextSteps: false, userSkills: true, home: deps.home });

  if (remote && !values.local) {
    ensureTriageLabels(remote, exec, log);
  }

  setupBoard({
    root,
    remote,
    project: values.project,
    skipBoard: values['skip-board'] || values.local,
    initBoard,
    created,
    skipped,
    log,
  });

  scaffoldFile(root, 'docs/agents/issue-tracker.md', readSeed('issue-tracker-github.md'), {
    created,
    skipped,
  });
  scaffoldFile(root, 'docs/agents/triage-labels.md', readSeed('triage-labels.md'), {
    created,
    skipped,
  });
  scaffoldFile(root, 'docs/agents/domain.md', readSeed('domain.md'), { created, skipped });
  if (target !== 'antigravity') {
    scaffoldFile(root, 'CLAUDE.md', PROJECT_GUIDE, { created, skipped });
  }
  scaffoldFile(root, 'docs/MAP.md', buildMapMd(root), { created, skipped });
  scaffoldFile(root, 'GLOSSARY.md', GLOSSARY_MD, { created, skipped });

  if (target !== 'claude') {
    syncMcpConfig(root, log);
  }

  if (created.length > 0) {
    log(`\nCreated: ${created.join(', ')}`);
  }
  if (skipped.length > 0) {
    log(`Kept existing: ${skipped.join(', ')}`);
  }

  if (values['no-health'] || values.local) {
    return { done: 0, total: 0, blocking: 0, created, skipped };
  }

  const provider = target === 'antigravity' ? target : undefined;
  const check = async () => {
    const report = await runChecks({ root, exec, provider });
    const done = report?.done ?? 0;
    const total = report?.total ?? 0;
    const left = report?.left ?? total - done;
    const blocking = report?.blocking ?? 0;
    log(`\nSet up: ${done} of ${total}${left > 0 ? ` · ${left} left` : ''} (${blocking} blocking)`);
    return { done, total, left, blocking, prompt: report?.setup ?? null };
  };
  let health = await check();
  const choice = values['no-agent'] ? false : values.agent;
  const agent = await offerAgent({ root, left: health.left, prompt: health.prompt, choice }, { log });
  if (agent === 'ran' || agent === 'failed') {
    health = await check();
  }
  if (agent !== 'later' && agent !== 'declined') {
    log('Next step: npx @kmhirsi/delamain webui');
  }

  const { done, total, blocking } = health;
  return { done, total, blocking, agent, created, skipped };
}
