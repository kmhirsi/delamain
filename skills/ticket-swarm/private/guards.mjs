import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { commonGitDir, loadConfig, readMark } from '../../update-gh-board/board.mjs';
import { denySwarm } from '../providers/shared.mjs';
import { ignoreOwnFiles } from '../runner/run-files/own-files.mjs';
import { gitText, isTheirs } from './files.mjs';

const SETTINGS = '.claude/settings.local.json';
const HOOK_MARK = 'delamain-private-pre-push';
const THEIRS = 'pre-push.delamain-theirs';

const slashed = (file) => file.replaceAll('\\', '/');
const INSTALLED = '.claude/skills/ticket-swarm/private';

function script(root, name) {
  const own = path.join(path.dirname(commonGitDir(root)), INSTALLED, name);
  return slashed(existsSync(own) ? own : path.join(import.meta.dirname, name));
}

export const DENY_IN_PRIVATE = [
  'Bash(git push:*)',
  'Bash(gh pr create:*)',
  'Bash(gh pr merge:*)',
  'Bash(gh pr comment:*)',
  'Bash(gh pr edit:*)',
  'Bash(gh repo delete:*)',
  ...denySwarm('publish*--approve*'),
  ...denySwarm('automerge*'),
];

export function ticketRepoOf(root) {
  const mark = readMark(root);
  if (!mark) {
    return null;
  }
  try {
    return loadConfig(root).repo;
  } catch {
    return mark.ticketRepo ?? null;
  }
}

export function guardEnv(root, env = process.env) {
  const repo = ticketRepoOf(root);
  if (repo) {
    env.GH_REPO = repo;
  }
  return env;
}

export function refuseAntigravity(root) {
  if (root && readMark(root)) {
    throw new Error('Antigravity is not supported in private mode yet: use Claude Code.');
  }
}

const hookEntry = (command) => ({ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command }] });

export function guardSettings(root) {
  if (!readMark(root)) {
    return null;
  }
  return {
    permissions: { deny: DENY_IN_PRIVATE },
    hooks: { PreToolUse: [hookEntry(`node "${script(root, 'tool-guard.mjs')}"`)] },
  };
}

function withHook(settings, entry) {
  const others = (settings.hooks?.PreToolUse ?? []).filter((one) => !JSON.stringify(one).includes('tool-guard.mjs'));
  return { ...settings, hooks: { ...settings.hooks, PreToolUse: [...others, entry] } };
}

export function withGuards(root, settings) {
  const guard = guardSettings(root);
  if (!guard) {
    return settings;
  }
  const deny = [...new Set([...(settings.permissions?.deny ?? []), ...guard.permissions.deny])];
  return withHook({ ...settings, permissions: { ...settings.permissions, deny } }, guard.hooks.PreToolUse[0]);
}

export function withAgentGuard(root, settings, kind) {
  const command = `"${slashed(process.execPath)}" "${slashed(path.join(import.meta.dirname, 'tool-guard.mjs'))}" ${kind}`;
  return withHook(withGuards(root, settings), hookEntry(command));
}

function writeSettings(root) {
  if (isTheirs(root, SETTINGS)) {
    return 'theirs';
  }
  const file = path.join(root, SETTINGS);
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(withGuards(root, old), null, 2)}\n`);
  return 'written';
}

const hooksDirOf = (root) =>
  path.resolve(gitText(root, ['rev-parse', '--path-format=absolute', '--git-path', 'hooks']));

function real(file) {
  try {
    return realpathSync.native(file);
  } catch {
    const up = path.dirname(file);
    return up === file ? file : path.join(real(up), path.basename(file));
  }
}

const inside = (dir, of) => !path.relative(of, dir).startsWith('..') && !path.isAbsolute(path.relative(of, dir));

const hookText = (root) => `#!/bin/sh
: ${HOOK_MARK}
refs=$(cat)
printf '%s\\n' "$refs" | node "${script(root, 'push-guard.mjs')}" "$@" || exit 1
theirs="$(dirname "$0")/${THEIRS}"
[ -x "$theirs" ] || exit 0
case "$(head -n 1 "$theirs")" in
*bash*) printf '%s\\n' "$refs" | bash -c '. "$(dirname "$0")/${THEIRS}"' "$0" "$@" ;;
*"/sh"* | *"env sh"*) printf '%s\\n' "$refs" | sh -c '. "$(dirname "$0")/${THEIRS}"' "$0" "$@" ;;
*) printf '%s\\n' "$refs" | "$theirs" "$@" ;;
esac
`;

const isOurs = (file) => existsSync(file) && readFileSync(file, 'utf8').includes(HOOK_MARK);

function hookPlace(root) {
  const dir = real(hooksDirOf(root));
  const common = real(commonGitDir(root));
  const main = path.dirname(common);
  if (!inside(dir, main)) {
    return { refused: 'outside the repo' };
  }
  const file = path.join(dir, 'pre-push');
  const tracked = !inside(dir, common) && isTheirs(root, slashed(path.relative(main, file)));
  return tracked ? { refused: 'theirs' } : { dir, file, main, common };
}

function writeHook(root) {
  const { refused, dir, file, main, common } = hookPlace(root);
  if (refused) {
    return refused;
  }
  const kept = path.join(dir, THEIRS);
  if (existsSync(file) && !isOurs(file)) {
    renameSync(file, kept);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, hookText(root));
  chmodSync(file, 0o755);
  if (!inside(dir, common)) {
    ignoreOwnFiles(
      main,
      [file, kept].map((one) => slashed(path.relative(main, one))),
    );
  }
  return existsSync(kept) ? 'chained' : 'installed';
}

export function installGuards(root) {
  if (!readMark(root)) {
    throw new Error('Guards belong to private mode: enter it first.');
  }
  return { settings: writeSettings(root), hook: writeHook(root) };
}

function clearSettings(root) {
  const file = path.join(root, SETTINGS);
  if (!existsSync(file) || isTheirs(root, SETTINGS)) {
    return;
  }
  const { permissions = {}, hooks = {}, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
  const deny = (permissions.deny ?? []).filter((rule) => !DENY_IN_PRIVATE.includes(rule));
  const before = (hooks.PreToolUse ?? []).filter((one) => !JSON.stringify(one).includes('tool-guard.mjs'));
  const left = {
    ...rest,
    permissions: { ...permissions, deny: deny.length > 0 ? deny : undefined },
    hooks: { ...hooks, PreToolUse: before.length > 0 ? before : undefined },
  };
  const filled = Object.entries(left).filter(([, value]) => JSON.stringify(value) !== '{}');
  if (filled.length > 0) {
    writeFileSync(file, `${JSON.stringify(Object.fromEntries(filled), null, 2)}\n`);
  } else {
    rmSync(file);
  }
}

export function removeGuards(root) {
  clearSettings(root);
  const { file, dir } = hookPlace(root);
  if (!file || !isOurs(file)) {
    return;
  }
  const kept = path.join(dir, THEIRS);
  if (existsSync(kept)) {
    renameSync(kept, file);
  } else {
    rmSync(file);
  }
}

export function guardState(root) {
  const file = path.join(root, SETTINGS);
  const settings = existsSync(file) && readFileSync(file, 'utf8').includes('tool-guard.mjs');
  return { settings, hook: isOurs(path.join(hooksDirOf(root), 'pre-push')) };
}
