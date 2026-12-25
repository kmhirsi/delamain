import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SHARED = 'acme/payments';
export const NOTES = 'me/payments-notes';

const IDENTITY = ['-c', 'user.name=Me', '-c', 'user.email=me@example.com', '-c', 'commit.gpgsign=false'];

export const git = (cwd, ...args) =>
  execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();

export function write(dir, file, text) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

export const read = (dir, file) => readFileSync(path.join(dir, file), 'utf8');

export function commit(dir, message, files) {
  for (const [file, text] of Object.entries(files)) {
    write(dir, file, text);
  }
  git(dir, 'add', '-f', '--', ...Object.keys(files));
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

function init(dir, ...args) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main', ...args);
  git(dir, 'config', 'user.name', 'Me');
  git(dir, 'config', 'user.email', 'me@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
}

export function teamRepo(t, files = { 'src/app.js': 'export const app = 1;\n' }) {
  const top = mkdtempSync(path.join(tmpdir(), 'private-'));
  t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  const bare = path.join(top, 'shared.git');
  const colleague = path.join(top, 'colleague');
  const mine = path.join(top, 'mine');
  init(bare, '--bare');
  init(colleague);
  commit(colleague, 'start', files);
  git(colleague, 'remote', 'add', 'origin', bare);
  git(colleague, 'push', '-q', 'origin', 'main');
  git(top, 'clone', '-q', '-c', 'core.autocrlf=false', bare, mine);
  git(mine, 'config', 'user.name', 'Me');
  git(mine, 'config', 'user.email', 'me@example.com');
  git(mine, 'config', 'commit.gpgsign', 'false');
  const publish = (message, added) => {
    commit(colleague, message, added);
    git(colleague, 'push', '-q', 'origin', 'main');
  };
  return { top, bare, mine, colleague, publish };
}
