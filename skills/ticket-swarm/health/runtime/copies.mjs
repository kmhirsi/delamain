import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { delamain, result } from '../registry/shared.mjs';

const PKG_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const MARK = path.join('ticket-swarm', 'SKILL.md');
const LEFT_OUT = /(?:^|\/)fixtures\/|\.test\.mjs$|\.tape$/u;
const MB = 1024 ** 2;
const LOG_START = '\u0001';

export const COPY_FOLDERS = ['.claude', '.agents'];

const slashed = (file) => file.replaceAll('\\', '/');
const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

function versionIn(pkg) {
  try {
    return JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

const entries = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

export const shippedSkills = (pkg = PKG_ROOT) =>
  entries(path.join(pkg, 'skills'))
    .filter((one) => one.isDirectory() && existsSync(path.join(pkg, 'skills', one.name, 'SKILL.md')))
    .map((one) => one.name);

export const shippedAgents = (pkg = PKG_ROOT) =>
  entries(path.join(pkg, 'agents'))
    .filter((one) => one.isFile() && /^swarm-.*\.md$/u.test(one.name))
    .map((one) => one.name.slice(0, -'.md'.length));

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((one) => one.isFile())
    .map((one) => slashed(path.relative(dir, path.join(one.parentPath, one.name))))
    .filter((file) => !LEFT_OUT.test(file));
}

const unixEnds = (bytes) => bytes.toString('latin1').replaceAll('\r\n', '\n');

export function sameFile(one, other) {
  if (!existsSync(one) || !existsSync(other)) {
    return false;
  }
  const [a, b] = [readFileSync(one), readFileSync(other)];
  return a.equals(b) || unixEnds(a) === unixEnds(b);
}

function stateOf(source, dest) {
  const found = lstatSync(dest, { throwIfNoEntry: false });
  if (!found) {
    return 'missing';
  }
  if (found.isSymbolicLink()) {
    return 'same';
  }
  return filesIn(source).every((file) => sameFile(path.join(source, file), path.join(dest, file))) ? 'same' : 'old';
}

export function skillCopies(root, folder, { pkg = PKG_ROOT } = {}) {
  const base = path.join(root, folder, 'skills');
  if (!versionIn(pkg) || !existsSync(path.join(base, MARK))) {
    return null;
  }
  const states = Map.groupBy(shippedSkills(pkg), (name) =>
    stateOf(path.join(pkg, 'skills', name), path.join(base, name)),
  );
  const of = (state) => states.get(state) ?? [];
  return { version: versionIn(pkg), same: of('same'), old: of('old'), missing: of('missing') };
}

function git(root, args) {
  try {
    const out = execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * MB,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out;
  } catch {
    return '';
  }
}

const agentPath = (name) => `.claude/agents/${name}.md`;

export function editedAgents(root, { pkg = PKG_ROOT } = {}) {
  const differ = shippedAgents(pkg)
    .map(agentPath)
    .filter((file) => existsSync(path.join(root, file)))
    .filter((file) => !sameFile(path.join(root, file), path.join(pkg, file.replace('.claude/', ''))));
  if (differ.length === 0) {
    return [];
  }
  const changed = git(root, ['status', '--porcelain', '--untracked-files=no', '--', ...differ]);
  const skills = '.claude/skills/ticket-swarm';
  const log = git(root, ['log', '--format=%x01', '--name-only', '--', ...differ, skills]);
  const alone = new Set(
    log
      .split(LOG_START)
      .map((commit) => commit.split(/\r?\n/u).filter(Boolean))
      .filter((files) => !files.some((file) => file.startsWith(skills)))
      .flat(),
  );
  return differ.filter((file) => changed.includes(file) || alone.has(file));
}

export function copiesOnDisk(root, { pkg = PKG_ROOT } = {}) {
  const folders = COPY_FOLDERS.filter((folder) => existsSync(path.join(root, folder, 'skills', MARK)));
  const skills = folders.flatMap((folder) => shippedSkills(pkg).map((name) => `${folder}/skills/${name}/`));
  const agents = shippedAgents(pkg)
    .map(agentPath)
    .filter((file) => lstatSync(path.join(root, file), { throwIfNoEntry: false })?.isFile());
  return [...skills, ...agents];
}

export const isShipped = (root, file, pkg = PKG_ROOT) => sameFile(path.join(root, file), sourceOf(file, pkg));

export function trackedCopies(root, { pkg = PKG_ROOT } = {}) {
  const paths = COPY_FOLDERS.filter((folder) => existsSync(path.join(root, folder, 'skills', MARK))).flatMap((folder) =>
    shippedSkills(pkg).map((name) => `${folder}/skills/${name}`),
  );
  if (!versionIn(pkg) || paths.length === 0) {
    return [];
  }
  const agents = shippedAgents(pkg).map(agentPath);
  return git(root, ['ls-files', '-z', '--', ...paths, ...agents])
    .split('\0')
    .filter(Boolean);
}

function keptInGit(root, files) {
  const skill = files.find((file) => file.includes('/skills/')) ?? files[0];
  const said = git(root, ['check-attr', 'linguist-generated', 'linguist-vendored', '--', skill]);
  return /: (?:set|true)\s*$/mu.test(said);
}

const sourceOf = (file, pkg) => path.join(pkg, file.replace(/^\.(?:claude|agents)\//u, ''));

const sizeOf = (root, file) => lstatSync(path.join(root, file), { throwIfNoEntry: false })?.size ?? 0;

const KEEP = [
  'Keep the copies of Delamain in git (.claude/skills, .claude/agents, .agents/skills, the ones this repo has) and leave them out of the gates of this repo.',
  'They are the code of Delamain, not of this repo, so no rule for the code of this repo changes and none gets weaker.',
  '1. Find each gate that reads the whole repo (format, lint, markdown, spelling, editor settings, types, dead code, tests) in the scripts, the hooks and the CI, and add only those folders to its ignore list.',
  '2. Add these lines to .gitattributes, for the folders this repo has, so GitHub folds them in a pull request and Health knows it is on purpose: ".claude/skills/** linguist-generated", ".claude/agents/swarm-*.md linguist-generated", ".agents/skills/** linguist-generated".',
  `3. Update the copies: ${delamain('init --target claude --force')} (--target antigravity for .agents).`,
  '4. Run every gate once and say what each one printed. Then show me the change and ask before you commit.',
].join('\n');

export function ownCopies(root, { pkg = PKG_ROOT } = {}) {
  const version = versionIn(pkg);
  const found = COPY_FOLDERS.map((folder) => skillCopies(root, folder, { pkg })).filter(Boolean);
  if (found.length === 0) {
    return result('skip', 'this repo has no copies of its own');
  }
  const files = trackedCopies(root, { pkg });
  if (files.length === 0) {
    return result('pass', 'not in git');
  }
  const old = found.some((one) => one.old.length > 0);
  if (keptInGit(root, files)) {
    return result('pass', `${count(files.length, 'file')} kept in git on purpose, folded in pull requests`);
  }
  const changes = files.filter((file) => !sameFile(path.join(root, file), sourceOf(file, pkg))).length;
  const mb = Math.round(files.reduce((sum, file) => sum + sizeOf(root, file), 0) / MB);
  const detail = `${count(files.length, 'file')} of Delamain in git${old ? ', from another version' : ''}: take them out, or keep them on purpose`;
  return {
    ...result('warn', detail, { command: delamain(`copies out --root "${root}"`) }),
    choice: { files: files.length, changes, mb, old, version, keep: KEEP },
  };
}

export const copyChecks = [
  { id: 'own-copies', group: 'swarm', title: 'Copies of Delamain', blocking: false, run: (root) => ownCopies(root) },
];
