import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const MARK = ['delamain', 'private.json'];

function commonDirAt(dir) {
  const dot = path.join(dir, '.git');
  if (!existsSync(dot)) {
    return null;
  }
  if (statSync(dot).isDirectory()) {
    return dot;
  }
  const own = path.resolve(
    dir,
    readFileSync(dot, 'utf8')
      .replace(/^gitdir:\s*/u, '')
      .trim(),
  );
  const shared = path.join(own, 'commondir');
  return existsSync(shared) ? path.resolve(own, readFileSync(shared, 'utf8').trim()) : own;
}

export function commonGitDir(root) {
  let dir = path.resolve(root);
  for (;;) {
    const found = commonDirAt(dir);
    if (found || path.dirname(dir) === dir) {
      return found;
    }
    dir = path.dirname(dir);
  }
}

export function markFile(root) {
  const common = commonGitDir(root);
  return common ? path.join(common, ...MARK) : null;
}

export function readMark(root) {
  if (!root) {
    return null;
  }
  const file = markFile(root);
  if (!file || !existsSync(file)) {
    return null;
  }
  try {
    const mark = JSON.parse(readFileSync(file, 'utf8'));
    return typeof mark?.sharedRepo === 'string' && mark.sharedRepo ? mark : { broken: true };
  } catch {
    return { broken: true };
  }
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export const namingOf = (repo) => new RegExp(`(?<![\\w.-])${escaped(repo)}(?![\\w-])`, 'giu');

export function scrubShared(root, text) {
  const shared = readMark(root)?.sharedRepo;
  return shared ? String(text).replace(namingOf(shared), 'the shared repo') : String(text);
}

export function textRule(root) {
  const shared = readMark(root)?.sharedRepo;
  return shared
    ? `Private mode: ticket titles, bodies and comments never name ${shared} or its issue and pull request numbers.\n`
    : '';
}

const WRITES = {
  issue: new Set(['create', 'edit', 'comment', 'close', 'reopen']),
  label: new Set(['create', 'edit', 'delete']),
  project: new Set(['item-add', 'item-create', 'item-edit']),
};
const TEXT_FLAGS = ['--title', '-t', '--body', '-b', '--comment', '-c', '--url'];
const FILE_FLAGS = ['--body-file', '-F'];
const REPO_FLAGS = ['--repo', '-R'];

function valuesOf(args, flags) {
  return args.flatMap((arg, at) => {
    if (flags.includes(arg)) {
      return [String(args[at + 1] ?? '')];
    }
    const flag = flags.find((one) => one.startsWith('--') && arg.startsWith(`${one}=`));
    return flag ? [arg.slice(flag.length + 1)] : [];
  });
}

const refused = (why) => new Error(`Refused in private mode: ${why}`);

function textsOf(root, args) {
  const files = valuesOf(args, FILE_FLAGS).map((file) => {
    if (file === '-') {
      throw refused('ticket text from standard input cannot be checked.');
    }
    return readFileSync(path.resolve(root, file), 'utf8');
  });
  return [...valuesOf(args, TEXT_FLAGS), ...files];
}

export function refuseSharedText(root, args) {
  const [group, verb] = args;
  if (!WRITES[group]?.has(verb)) {
    return;
  }
  const mark = readMark(root);
  if (!mark) {
    return;
  }
  if (mark.broken) {
    throw refused(`${markFile(root)} cannot be read, so the shared repo is unknown. Set private mode up again.`);
  }
  const shared = mark.sharedRepo;
  const [repo] = valuesOf(args, REPO_FLAGS);
  if (group !== 'project' && (!repo || repo.toLowerCase() === shared.toLowerCase())) {
    throw refused(`a ticket or label is written to your private repo only, never to ${shared} or the origin remote.`);
  }
  if (textsOf(root, args).some((text) => namingOf(shared).test(text))) {
    throw refused(`ticket text must not name ${shared} or its issues and pull requests, or GitHub records it there.`);
  }
}
