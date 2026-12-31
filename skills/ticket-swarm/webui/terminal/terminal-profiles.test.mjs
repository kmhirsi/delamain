import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProfiles, launchOf, shellEnv } from './terminal-profiles.mjs';

const ENV = {
  SystemRoot: 'C:\\Windows',
  SystemDrive: 'C:',
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
  ComSpec: 'C:\\Windows\\system32\\cmd.exe',
  Path: 'D:\\Tools\\Git\\cmd;relative;C:\\bin',
};
const windows = (files, distros = '') =>
  findProfiles({
    platform: 'win32',
    env: ENV,
    exists: (file) => files.includes(file),
    exec: async () => ({ stdout: distros }),
  });

test('Windows: only the shells that are there, with each WSL distribution but those of Docker', async () => {
  const list = await windows(
    [
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      'C:\\Windows\\system32\\cmd.exe',
      'D:\\Tools\\Git\\bin\\bash.exe',
      'C:\\Windows\\System32\\wsl.exe',
    ],
    'U\0b\0u\0n\0t\0u\0\r\n\0docker-desktop\r\nDebian\r\n$(evil)\r\n',
  );
  assert.deepEqual(
    list.map(({ id, icon }) => [id, icon]),
    [
      ['pwsh', 'powershell'],
      ['powershell', 'powershell'],
      ['cmd', 'cmd'],
      ['git-bash', 'git'],
      ['wsl-ubuntu', 'ubuntu'],
      ['wsl-debian', 'debian'],
    ],
  );
});

test('Windows without WSL never asks for its distributions', async () => {
  const list = await windows(['C:\\Windows\\system32\\cmd.exe'], 'Ubuntu');
  assert.deepEqual(
    list.map(({ id }) => id),
    ['cmd'],
  );
});

test('elsewhere: the shell of the owner first, each kind once', async () => {
  const files = new Set(['/bin/zsh', '/bin/bash', '/usr/bin/bash', '/usr/bin/fish']);
  const list = await findProfiles({
    platform: 'linux',
    env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
    exists: (file) => files.has(file),
    read: () => '# shells\n/bin/sh\n/bin/bash\n/usr/bin/bash\n',
    exec: async () => ({ stdout: 'GNU bash, version 5.2.21(1)-release\n' }),
  });
  assert.deepEqual(
    list.map(({ id, file }) => [id, file]),
    [
      ['zsh', '/bin/zsh'],
      ['bash', '/bin/bash'],
      ['fish', '/usr/bin/fish'],
    ],
  );
});

const bashOf = (versions) =>
  findProfiles({
    platform: 'darwin',
    env: { SHELL: '/bin/bash', PATH: '/opt/homebrew/bin' },
    exists: (file) => Object.hasOwn(versions, file),
    read: () => '',
    exec: async (file) => {
      if (versions[file] === null) {
        throw new Error('It did not start.');
      }
      return { stdout: `GNU bash, version ${versions[file]}(1)-release\n` };
    },
  });

test('the Bash of macOS is too old for the marks, and opens as a basic shell', async () => {
  const [bash] = await bashOf({ '/bin/bash': '3.2.57' });
  assert.deepEqual([bash.file, bash.kind, bash.args], ['/bin/bash', 'plain', ['-l', '-i']]);
  assert.match(bash.detail, /3\.2, too old/u);
});

test('a newer Bash is used in place of one that is too old', async () => {
  const [bash] = await bashOf({ '/bin/bash': '3.2.57', '/opt/homebrew/bin/bash': '5.3.9' });
  assert.deepEqual([bash.file, bash.kind, bash.detail], ['/opt/homebrew/bin/bash', 'bash', '/opt/homebrew/bin/bash']);
});

test('a Bash that does not tell its version never takes the place of the first one', async () => {
  const [old] = await bashOf({ '/bin/bash': '3.2.57', '/opt/homebrew/bin/bash': null });
  assert.deepEqual([old.file, old.kind], ['/bin/bash', 'plain']);
  const [silent] = await bashOf({ '/bin/bash': null });
  assert.deepEqual([silent.file, silent.kind], ['/bin/bash', 'bash']);
});

test('a shell gets the environment of the owner without that of the program that started Delamain', () => {
  const env = shellEnv({
    PATH: '/bin',
    CLAUDECODE: '1',
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    npm_config_x: '1',
    EDITOR: 'vim',
  });
  assert.deepEqual(env, { PATH: '/bin', EDITOR: 'vim' });
});

test('WSL gets its folder and the files of Delamain as arguments and variables, never as shell text', () => {
  const { args, env } = launchOf(
    { kind: 'wsl', file: 'wsl.exe', distro: 'Ubuntu', paths: 'wsl' },
    { secret: 'abc', cwd: 'C:\\a $(b)', history: 'C:\\h', prompt: 'delamain', env: { WSLENV: 'MINE' } },
  );
  assert.deepEqual(args.slice(0, 4), ['-d', 'Ubuntu', '--cd', 'C:\\a $(b)']);
  assert.match(env.WSLENV, /^MINE:DELAMAIN_TERM_MARK:/u);
});
