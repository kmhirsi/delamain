import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DAY = 24 * 60 * 60e3;

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

export function gitIn(cwd, args, { at, input } = {}) {
  const date = at
    ? { GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() }
    : {};
  return execFileSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd,
    input,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...date },
  }).trimEnd();
}

export const put = (dir, file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

export const text = (dir, file) => readFileSync(path.join(dir, file), 'utf8');

export const numbered = (n, change = {}) =>
  `${Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n')}\n`;

function setUp(dir) {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, ['init', '-q', '-b', 'main']);
  gitIn(dir, ['config', 'user.name', 'Test']);
  gitIn(dir, ['config', 'user.email', 'test@example.com']);
  gitIn(dir, ['config', 'core.autocrlf', 'false']);
  gitIn(dir, ['config', 'core.hooksPath', '.git/no-hooks']);
  gitIn(dir, ['config', 'commit.gpgsign', 'false']);
}

export function commitIn(dir, message, files = {}, options) {
  for (const [file, words] of Object.entries(files)) {
    if (words === null) {
      rmSync(path.join(dir, file));
    } else {
      put(dir, file, words);
    }
  }
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '--allow-empty', '-m', message], options);
  return gitIn(dir, ['rev-parse', 'HEAD']);
}

export function gitRepo(t, { origin = false, name = 'app' } = {}) {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'git-view-')));
  t?.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  const root = path.join(base, name);
  const home = path.join(base, 'home');
  mkdirSync(home);
  setUp(root);
  put(root, '.gitignore', 'node_modules\n.claude/\n.env\ndist/\n');
  commitIn(
    root,
    'Start',
    { 'src/one.mjs': numbered(40), 'src/two.mjs': 'export const two = 2;\n', 'README.md': '# App\n' },
    { at: Date.now() - 60 * DAY },
  );
  const far = path.join(base, 'origin.git');
  if (origin) {
    gitIn(base, ['init', '-q', '--bare', '-b', 'main', far]);
    gitIn(root, ['remote', 'add', 'origin', far]);
    gitIn(root, ['push', '-q', '-u', 'origin', 'main']);
    gitIn(root, ['remote', 'set-head', 'origin', 'main']);
  }
  const git = (...args) => gitIn(root, args);
  return {
    base,
    root,
    home,
    far,
    git,
    where: { root, home },
    put: (file, words) => put(root, file, words),
    text: (file) => text(root, file),
    there: (file) => existsSync(path.join(root, file)),
    commit: (message, files, options) => commitIn(root, message, files, options),
    tree: (folder, branch, from = 'main') => {
      const dir = path.join(root, '.claude', 'worktrees', folder);
      git('worktree', 'add', '-q', ...(branch ? ['-b', branch] : ['--detach']), dir, from);
      return dir;
    },
    friend: () => {
      const dir = path.join(base, 'friend');
      gitIn(base, ['clone', '-q', '-c', 'core.autocrlf=false', far, dir]);
      gitIn(dir, ['config', 'user.name', 'Friend']);
      gitIn(dir, ['config', 'user.email', 'friend@example.com']);
      return dir;
    },
    session: (pid, cwd) => put(home, `.claude/sessions/${pid}.json`, JSON.stringify({ pid, cwd, name: 'A session' })),
    swarm: ({ key = 'p7', base: on = 'parent/7', tickets, pid = process.pid, live = true }) => {
      put(root, `.claude/swarm/${key}.json`, JSON.stringify({ base: on, tickets }));
      if (live) {
        put(root, `.claude/swarm/${key}.alive`, JSON.stringify({ pid, t: new Date().toISOString() }));
      }
    },
  };
}

export function linkFolder(target, link) {
  mkdirSync(path.dirname(link), { recursive: true });
  symlinkSync(target, link, 'junction');
}
