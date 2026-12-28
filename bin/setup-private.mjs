import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { askRemote, backupState, backupStore, restoreStore } from '../skills/ticket-swarm/private/backup.mjs';
import { exposedFiles, gitText, theirFiles, upstreamOf } from '../skills/ticket-swarm/private/files.mjs';
import { guardEnv, installGuards } from '../skills/ticket-swarm/private/guards.mjs';
import { undoMark } from '../skills/ticket-swarm/private/leave.mjs';
import { enterPrivate, privateState } from '../skills/ticket-swarm/private/state.mjs';
import { syncDocs } from '../skills/ticket-swarm/private/sync.mjs';
import { PROJECT_GUIDE } from './init.mjs';
import { buildMapMd, ensureTriageLabels, GLOSSARY_MD, parseGitHubRemote, readSeed, scaffoldFile } from './setup.mjs';
import { installAtHome } from './user-install.mjs';

const BOARD = 'docs/agents/board.json';
const PUSHERS = new Set(['ADMIN', 'MAINTAIN', 'WRITE']);
const REPO_NAME = /^[\w.-]+\/[\w.-]+$/u;

const said = (error) => String(error?.stderr || error?.message || error).trim();

function jsonOf(exec, args) {
  try {
    return JSON.parse(String(exec('gh', args)));
  } catch {
    return null;
  }
}

function originUrl(root, exec) {
  try {
    return String(exec('git', ['remote', 'get-url', 'origin'], { cwd: root })).trim();
  } catch {
    return '';
  }
}

const urlLike = (origin) => (repo) =>
  /^(?:ssh:|[\w.-]+@)/u.test(origin) ? `git@github.com:${repo}.git` : `https://github.com/${repo}.git`;

function boardRepoOf(root) {
  try {
    return JSON.parse(readFileSync(path.join(root, BOARD), 'utf8')).repo ?? null;
  } catch {
    return null;
  }
}

function problemsOf(root, { sharedRepo, ticketRepo, visibility, fork }) {
  const bad = [];
  if (!sharedRepo) {
    bad.push('The origin remote is no GitHub repo.');
  }
  if (!upstreamOf(root)) {
    bad.push('The default branch of origin is not here: run git fetch origin first.');
  } else if (theirFiles(root, root, [BOARD]).size > 0 && !privateState(root)) {
    bad.push(`This repo already tracks ${BOARD}: it is set up for a team, and private mode cannot take over.`);
  }
  for (const name of [ticketRepo, fork].filter(Boolean)) {
    if (!REPO_NAME.test(name)) {
      bad.push(`"${name}" is no owner/name of a repo.`);
    }
  }
  if (ticketRepo.toLowerCase() === sharedRepo?.toLowerCase()) {
    bad.push('Your private repo cannot be the shared repo.');
  }
  const named = boardRepoOf(root);
  if (named && named.toLowerCase() !== ticketRepo.toLowerCase()) {
    bad.push(`${BOARD} names ${named}, not ${ticketRepo}: move it aside and run setup again.`);
  }
  if (visibility && visibility !== 'PRIVATE') {
    bad.push(`${ticketRepo} is ${visibility.toLowerCase()}: your tickets and files need a private repo.`);
  }
  return bad;
}

export function planPrivate(root, values, { exec }) {
  const origin = originUrl(root, exec);
  const shared = parseGitHubRemote(origin);
  const mark = privateState(root);
  const sharedRepo = mark?.sharedRepo ?? shared?.fullName ?? null;
  const login = String(exec('gh', ['api', 'user', '--jq', '.login'])).trim();
  const ticketRepo = values.repo ?? mark?.ticketRepo ?? `${login}/${shared?.repo ?? 'project'}-notes`;
  const visibility = jsonOf(exec, ['repo', 'view', ticketRepo, '--json', 'visibility'])?.visibility ?? null;
  const permission = sharedRepo && jsonOf(exec, ['repo', 'view', sharedRepo, '--json', 'viewerPermission']);
  const canPush = PUSHERS.has(permission?.viewerPermission);
  const fork = values.fork ?? mark?.fork?.repo ?? null;
  const warnings =
    canPush || fork || !sharedRepo
      ? []
      : [`You cannot push to ${sharedRepo}. Fork it on GitHub, then give the name of your fork.`];
  const steps = [
    visibility ? `Use your private repo ${ticketRepo}` : `Create the private repo ${ticketRepo}`,
    `Mark this clone private: nothing reaches ${sharedRepo} without your approval`,
    'Restore your files from the private repo, if it holds any',
    'Install skills and agents that the shared repo does not track',
    `Create labels and a project board on ${ticketRepo}`,
    'Write the starting docs, kept out of the shared repo',
    'Install the guards: deny rules, a tool hook and a git pre-push check',
  ];
  const problems = problemsOf(root, { sharedRepo, ticketRepo, visibility, fork });
  return { sharedRepo, ticketRepo, exists: visibility !== null, canPush, fork, warnings, problems, steps, origin };
}

function createRepo(ticketRepo, exec) {
  try {
    exec('gh', ['repo', 'create', ticketRepo, '--private', '--description', 'Private tickets and files of Delamain']);
  } catch (error) {
    throw new Error(
      `GitHub did not create ${ticketRepo}: ${said(error)}\nA managed account may not create personal repos: make a private repo yourself and pass --repo <owner/name>.`,
      { cause: error },
    );
  }
}

function reachGitHub(root, url) {
  try {
    askRemote(root, url);
  } catch (error) {
    throw new Error(
      `git cannot reach GitHub, so nothing was created. Make "git ls-remote origin" work, then try again.\n${said(error)}`,
      { cause: error },
    );
  }
}

function addFork(root, fork, urlOf) {
  if (!gitText(root, ['remote']).split('\n').includes('fork')) {
    gitText(root, ['remote', 'add', 'fork', urlOf(fork)]);
  }
}

function boardOf(root, plan, { values, initBoard, warnings, log }) {
  if (existsSync(path.join(root, BOARD))) {
    const repo = boardRepoOf(root);
    if (repo?.toLowerCase() !== plan.ticketRepo.toLowerCase()) {
      throw new Error(`${BOARD} names ${repo}, not ${plan.ticketRepo}: move it aside and run setup again.`);
    }
    return;
  }
  if (values['skip-board']) {
    return;
  }
  const number = values.project === undefined ? undefined : Number(values.project);
  const owner = plan.ticketRepo.split('/')[0];
  try {
    initBoard({ owner, number, repo: plan.ticketRepo, root, create: number === undefined });
  } catch (error) {
    warnings.push(`The project board was not set up: ${said(error)}`);
    log(`  warn: ${warnings.at(-1)}`);
  }
}

const guideOf = ({ ticketRepo, sharedRepo }) =>
  `${PROJECT_GUIDE}\n## Private mode\n\nTickets live in ${ticketRepo}: pass \`--repo ${ticketRepo}\` to every \`gh issue\` command. ${sharedRepo} is shared: never push to it or write on it, and never name it in a ticket. Publish with \`swarm.mjs publish <parent>\`; the owner approves it.\n`;

function scaffold(root, plan) {
  const out = { created: [], skipped: [] };
  const files = {
    'docs/agents/issue-tracker.md': () => readSeed('issue-tracker-github.md'),
    'docs/agents/triage-labels.md': () => readSeed('triage-labels.md'),
    'docs/agents/domain.md': () => readSeed('domain.md'),
    'CLAUDE.local.md': () => guideOf(plan),
    'docs/MAP.md': () => buildMapMd(root),
    'GLOSSARY.md': () => GLOSSARY_MD,
  };
  const theirs = theirFiles(root, root, Object.keys(files));
  for (const [file, content] of Object.entries(files)) {
    if (!theirs.has(file)) {
      scaffoldFile(root, file, content(), out);
    }
  }
  return out;
}

function checkValues(values) {
  if (values.link) {
    throw new Error('Private mode copies the skills: --link would write to the shared .gitignore.');
  }
  if (values.target !== 'claude') {
    throw new Error('Antigravity is not supported in private mode yet: use --target claude.');
  }
}

export async function runPrivateSetup(root, values, { exec, runInit, initBoard, log, urlOf, home }) {
  checkValues(values);
  const plan = planPrivate(root, values, { exec });
  const { origin, ...shown } = plan;
  if (values['dry-run']) {
    const hints = plan.warnings.length > 0 ? [`gh repo fork ${plan.sharedRepo}, then --fork <owner/name>`] : [];
    const lines = [...plan.steps, ...plan.problems, ...plan.warnings, ...hints];
    log(values.json ? JSON.stringify(shown, null, 2) : lines.join('\n'));
    return shown;
  }
  if (plan.problems.length > 0) {
    throw new Error(plan.problems.join('\n'));
  }
  const remoteUrl = urlOf ?? urlLike(origin);
  reachGitHub(root, remoteUrl(plan.exists ? plan.ticketRepo : plan.sharedRepo));
  if (!plan.exists) {
    createRepo(plan.ticketRepo, exec);
  }
  const wasPrivate = privateState(root) !== null;
  try {
    return finishSetup(root, plan, { values, exec, runInit, initBoard, log, remoteUrl, home, shown });
  } catch (error) {
    if (wasPrivate) {
      throw new Error(said(error), { cause: error });
    }
    undoMark(root);
    throw new Error(
      `${said(error)}\nThis clone is not in private mode yet. Try again: ${plan.ticketRepo} is used as it is.`,
      { cause: error },
    );
  }
}

function finishSetup(root, plan, { values, exec, runInit, initBoard, log, remoteUrl, home, shown }) {
  const fork = plan.fork && { repo: plan.fork, remote: 'fork' };
  enterPrivate(root, {
    sharedRepo: plan.sharedRepo,
    ticketRepo: plan.ticketRepo,
    storeRemote: remoteUrl(plan.ticketRepo),
    fork,
  });
  if (fork) {
    addFork(root, plan.fork, remoteUrl);
  }
  guardEnv(root);
  restoreStore(root);
  syncDocs(root);
  if (values['skills-home']) {
    installAtHome({ root, runInit, log, home });
  }
  runInit(['--force', '--root', root, '--target', 'claude'], { log, nextSteps: false, userSkills: true, home });
  const warnings = [...plan.warnings];
  const [owner, repo] = plan.ticketRepo.split('/');
  ensureTriageLabels({ owner, repo, fullName: plan.ticketRepo }, exec, log);
  boardOf(root, plan, { values, initBoard, warnings, log });
  const { created, skipped } = scaffold(root, plan);
  const guards = installGuards(root);
  if (guards.hook !== 'installed' && guards.hook !== 'chained') {
    warnings.push(`The git pre-push check is not installed (hooks folder: ${guards.hook}).`);
  }
  if (guards.settings !== 'written') {
    warnings.push('The shared repo tracks .claude/settings.local.json: your own Claude sessions get no guard.');
  }
  syncDocs(root, root, { message: 'Set up private mode' });
  const backup = backupState(root)?.ok ? backupState(root) : backupStore(root);
  if (backup && !backup.ok) {
    warnings.push(`Your files are not backed up to ${plan.ticketRepo}: ${backup.error}`);
  }
  const exposed = exposedFiles(root);
  if (exposed.length > 0) {
    warnings.push(
      `git still sees these private files, a .gitignore of the shared repo shows them: ${exposed.join(', ')}`,
    );
  }
  log(
    `\nPrivate mode: tickets and files in ${plan.ticketRepo}, pull requests to ${plan.sharedRepo} only with your approval.`,
  );
  for (const warning of warnings) {
    log(`WARNING ${warning}`);
  }
  return { ...shown, warnings, guards, created, skipped };
}
