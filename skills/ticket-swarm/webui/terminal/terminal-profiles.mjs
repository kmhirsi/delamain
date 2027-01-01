import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const HIDDEN_DISTROS = /^(?:docker-desktop|rancher-desktop|podman-)/u;
const DISTRO_ICONS = [
  [/ubuntu/iu, 'ubuntu'],
  [/debian/iu, 'debian'],
  [/arch/iu, 'arch'],
  [/alpine/iu, 'alpine'],
  [/fedora/iu, 'fedora'],
  [/suse/iu, 'suse'],
  [/kali/iu, 'kali'],
];
const SHELL_NAMES = { bash: 'Bash', zsh: 'Zsh', fish: 'Fish', pwsh: 'PowerShell 7', nu: 'Nushell' };
const POSIX_KINDS = new Set(['bash', 'zsh', 'fish']);

export const isThere = (file) => {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

const foldersOf = (env, delimiter) => {
  const name = Object.keys(env).find((key) => key.toLowerCase() === 'path');
  return (env[name] ?? '').split(delimiter).filter(Boolean);
};

const list = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

async function distrosHere(exec, wsl) {
  try {
    const { stdout } = await exec(wsl, ['--list', '--quiet'], {
      env: { ...process.env, WSL_UTF8: '1' },
      timeout: 8000,
      windowsHide: true,
    });
    return stdout
      .replaceAll('\0', '')
      .split(/\r?\n/u)
      .map((name) => name.trim())
      .filter((name) => /^[\w.-]+$/u.test(name) && !HIDDEN_DISTROS.test(name));
  } catch {
    return [];
  }
}

const under = (dir, ...rest) => path.win32.join(dir, ...rest);

function windowsShells({ env, exists }) {
  const system = env.SystemRoot ?? 'C:\\Windows';
  const programs = env.ProgramFiles ?? 'C:\\Program Files';
  const local = env.LOCALAPPDATA ?? '';
  const onPath = foldersOf(env, ';');
  const first = (files) => files.find((file) => path.win32.isAbsolute(file) && exists(file)) ?? null;
  const git = first([
    under(programs, 'Git', 'bin', 'bash.exe'),
    under(local, 'Programs', 'Git', 'bin', 'bash.exe'),
    ...onPath
      .filter((dir) => /[\\/]Git[\\/]cmd[\\/]?$/iu.test(dir))
      .map((dir) => path.win32.resolve(dir, '..', 'bin', 'bash.exe')),
  ]);
  const seven = first([
    under(programs, 'PowerShell', '7', 'pwsh.exe'),
    ...onPath.map((dir) => under(dir, 'pwsh.exe')),
    under(local, 'Microsoft', 'WindowsApps', 'pwsh.exe'),
  ]);
  const drive = env.SystemDrive ?? 'C:';
  const msys = first([`${drive}\\msys64\\usr\\bin\\bash.exe`]);
  const cygwin = first([`${drive}\\cygwin64\\bin\\bash.exe`, `${drive}\\cygwin\\bin\\bash.exe`]);
  const nu = first([under(programs, 'nu', 'bin', 'nu.exe'), ...onPath.map((dir) => under(dir, 'nu.exe'))]);
  return [
    { id: 'pwsh', name: 'PowerShell 7', icon: 'powershell', kind: 'powershell', paths: 'native', file: seven },
    {
      id: 'powershell',
      name: 'Windows PowerShell',
      icon: 'powershell',
      kind: 'powershell',
      paths: 'native',
      file: first([under(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')]),
    },
    {
      id: 'cmd',
      name: 'Command Prompt',
      icon: 'cmd',
      kind: 'cmd',
      paths: 'native',
      file: first([env.ComSpec ?? '', under(system, 'System32', 'cmd.exe')]),
    },
    { id: 'git-bash', name: 'Git Bash', icon: 'git', kind: 'bash', paths: 'msys', file: git },
    {
      id: 'msys2',
      name: 'MSYS2',
      icon: 'bash',
      kind: 'bash',
      paths: 'msys',
      file: msys,
      env: { MSYSTEM: 'MINGW64', MSYS2_PATH_TYPE: 'inherit' },
    },
    {
      id: 'cygwin',
      name: 'Cygwin',
      icon: 'bash',
      kind: 'plain',
      paths: 'native',
      file: cygwin,
      args: ['--login', '-i'],
    },
    { id: 'nu', name: 'Nushell', icon: 'nu', kind: 'plain', paths: 'native', file: nu },
  ].filter(({ file }) => file !== null);
}

async function onWindows({ env, exists, exec }) {
  const shells = windowsShells({ env, exists });
  const wsl = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');
  const distros = exists(wsl) ? await distrosHere(exec, wsl) : [];
  return [
    ...shells,
    ...distros.map((distro) => ({
      id: `wsl-${distro.toLowerCase()}`,
      name: distro,
      icon: DISTRO_ICONS.find(([words]) => words.test(distro))?.[1] ?? 'linux',
      kind: 'wsl',
      paths: 'wsl',
      distro,
      file: wsl,
      detail: 'WSL',
    })),
  ];
}

async function bashVersion(exec, file) {
  try {
    const { stdout } = await exec(file, ['--version'], { timeout: 8000 });
    const found = /version (?<major>\d+)\.(?<minor>\d+)/u.exec(stdout)?.groups;
    return found ? { text: `${found.major}.${found.minor}`, old: found.major * 100 + Number(found.minor) < 404 } : null;
  } catch {
    return null;
  }
}

async function chooseBash({ exec, files }) {
  const versions = await Promise.all(files.map((file) => bashVersion(exec, file)));
  const at = Math.max(
    versions.findIndex((version) => version?.old === false),
    0,
  );
  const version = versions[at];
  return version?.old
    ? {
        file: files[at],
        kind: 'plain',
        args: ['-l', '-i'],
        detail: `${files[at]} (${version.text}, too old for marks and suggestions)`,
      }
    : { file: files[at] };
}

async function onPosix({ env, exists, read, exec }) {
  const listed = read('/etc/shells')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'));
  const onPath = ['zsh', 'bash', 'fish', 'pwsh', 'nu'].flatMap((name) =>
    foldersOf(env, ':').map((dir) => path.posix.join(dir, name)),
  );
  const found = new Map();
  const files = [...new Set([env.SHELL ?? '', ...listed, ...onPath])];
  for (const file of files) {
    const name = path.posix.basename(file);
    if (Object.hasOwn(SHELL_NAMES, name) && !found.has(name) && path.posix.isAbsolute(file) && exists(file)) {
      const kind = name === 'pwsh' ? 'powershell' : 'plain';
      found.set(name, {
        id: name,
        name: SHELL_NAMES[name],
        icon: name === 'pwsh' ? 'powershell' : name,
        kind: POSIX_KINDS.has(name) ? name : kind,
        paths: 'posix',
        file,
      });
    }
  }
  if (found.has('bash')) {
    const all = files.filter(
      (file) => path.posix.basename(file) === 'bash' && path.posix.isAbsolute(file) && exists(file),
    );
    Object.assign(found.get('bash'), await chooseBash({ exec, files: all }));
  }
  return [...found.values()];
}

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

export async function findProfiles({
  platform = process.platform,
  env = process.env,
  exists = isThere,
  exec = run,
  read = readText,
} = {}) {
  const found =
    platform === 'win32' ? await onWindows({ env, exists, exec }) : await onPosix({ env, exists, read, exec });
  return found.map((profile) => Object.assign({ args: [], env: {}, detail: profile.file }, profile));
}

export const executablesOf = (env, delimiter = path.delimiter) =>
  foldersOf(env, delimiter).flatMap((dir) => (path.isAbsolute(dir) ? list(dir) : []));

const DIR = path.join(import.meta.dirname, 'integration');
const slashed = (file) => file.replaceAll('\\', '/');
const quoted = (text) => `'${text.replaceAll("'", "''")}'`;

const CMD_PROMPT = (secret, own) => {
  const mark = (body) => `$e]6973;${secret};${body}$e\\`;
  const face = own ?? '$e[34m\uf07c  $e[1m$P$e[0m$_$e[32m\u276f$e[0m ';
  return `${mark('D;?')}${mark('P;$P')}${mark('A')}${face}${mark('B')}`;
};

const SHAPES = {
  powershell: ({ file }) => ({
    args: [
      '-NoLogo',
      '-NoExit',
      '-Command',
      `. ([ScriptBlock]::Create([IO.File]::ReadAllText(${quoted(path.join(DIR, 'integration.ps1'))})))`,
    ],
    file,
  }),
  cmd: ({ file, secret, prompt, env }) => ({
    file,
    args: [],
    env: { PROMPT: CMD_PROMPT(secret, prompt === 'own' ? (env.PROMPT ?? '$P$G') : null) },
  }),
  bash: ({ file }) => ({
    file,
    args: ['--rcfile', slashed(path.join(DIR, 'integration.bash')), '-i'],
    env: { TERM: 'xterm-256color' },
  }),
  zsh: ({ file, env }) => ({
    file,
    args: ['-l', '-i'],
    env: { DELAMAIN_TERM_ZDOTDIR: env.ZDOTDIR ?? env.HOME ?? '', ZDOTDIR: path.join(DIR, 'zsh') },
  }),
  fish: ({ file }) => ({
    file,
    args: ['-l', '-i', '--init-command', `source '${path.join(DIR, 'integration.fish')}'`],
  }),
  wsl: ({ file, distro, cwd, env }) => ({
    file,
    args: ['-d', distro, '--cd', cwd, '-e', '/bin/sh', '-c', 'exec /bin/sh "$DELAMAIN_TERM_DIR/launch.sh"'],
    env: {
      WSL_UTF8: '1',
      WSLENV: [
        env.WSLENV,
        'DELAMAIN_TERM_MARK',
        'DELAMAIN_TERM_PROMPT',
        'DELAMAIN_TERM_HISTORY/p',
        'DELAMAIN_TERM_DIR/p',
        'COLORTERM',
        'TERM_PROGRAM',
        'TERM_PROGRAM_VERSION',
      ]
        .filter(Boolean)
        .join(':'),
    },
  }),
  plain: ({ file, args }) => ({ file, args }),
};

const DROPPED = /^(?:CLAUDECODE|CLAUDE_CODE_.*|npm_.*|NODE_TEST_CONTEXT|INIT_CWD|NODE_CHANNEL_FD)$/iu;

export const shellEnv = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !DROPPED.test(name)));

const POWERSHELL_TAIL = '$ok = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $ok) { exit 1 }';
const posixTask = ({ file, command }) => ({ file, args: ['-l', '-i', '-c', command] });

const TASKS = {
  powershell: ({ file, command }) => ({
    file,
    args: ['-NoLogo', '-EncodedCommand', Buffer.from(`${command}\n${POWERSHELL_TAIL}`, 'utf16le').toString('base64')],
  }),
  cmd: ({ file, command }) => ({ file, args: `/d /s /c "${command}"` }),
  bash: (task) => ({ ...posixTask(task), env: { TERM: 'xterm-256color', CHERE_INVOKING: '1' } }),
  zsh: posixTask,
  fish: posixTask,
  wsl: ({ file, distro, cwd, command, env, variables }) => ({
    file,
    args: ['-d', distro, '--cd', cwd, '-e', '/bin/sh', '-c', 'exec "${SHELL:-/bin/sh}" -lic "$DELAMAIN_TASK"'],
    env: {
      WSL_UTF8: '1',
      DELAMAIN_TASK: command,
      WSLENV: [env.WSLENV, 'DELAMAIN_TASK', 'COLORTERM', ...Object.keys(variables)].filter(Boolean).join(':'),
    },
  }),
  plain: ({ file, command }) => ({ file, args: ['-c', command] }),
};

export function taskLaunchOf(profile, { command, variables, cwd, env = process.env, version = '' }) {
  const base = shellEnv(env);
  const shape = TASKS[profile.kind]({ ...profile, command, variables, cwd, env: base });
  return {
    file: shape.file,
    args: shape.args,
    cwd,
    env: {
      ...base,
      ...(profile.paths === 'posix' ? { TERM: 'xterm-256color' } : {}),
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'Delamain',
      TERM_PROGRAM_VERSION: version,
      ...profile.env,
      ...shape.env,
      ...variables,
    },
  };
}

export const taskProfile = (shells, { asked, chosen, platform = process.platform }) =>
  shells.find(({ id }) => id === asked) ??
  shells.find(({ id }) => id === chosen) ??
  (platform === 'win32' ? shells.find(({ id }) => id === 'cmd') : null) ??
  shells[0] ??
  null;

export function launchOf(profile, { secret, cwd, history, prompt, env = process.env, version = '' }) {
  const base = shellEnv(env);
  const shape = SHAPES[profile.kind]({ ...profile, secret, cwd, prompt, env: base });
  const posix = profile.paths === 'posix' ? { TERM: 'xterm-256color' } : {};
  return {
    file: shape.file,
    args: shape.args,
    cwd,
    env: {
      ...base,
      ...posix,
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'Delamain',
      TERM_PROGRAM_VERSION: version,
      DELAMAIN_TERM_MARK: secret,
      DELAMAIN_TERM_PROMPT: prompt,
      DELAMAIN_TERM_HISTORY: profile.kind === 'bash' ? slashed(history) : history,
      DELAMAIN_TERM_DIR: profile.kind === 'bash' ? slashed(DIR) : DIR,
      ...profile.env,
      ...shape.env,
    },
  };
}
