import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { terminalDir } from './terminal-access.mjs';

const KEEP = 4000;
const TEXT_MAX = 2000;
const OWN_LINES = 1500;
const SECRET =
  /pass(?:word|wd|phrase)|secret|token|api[_-]?key|credential|authorization|bearer |AKIA[0-9A-Z]{16}|gh[pousr]_/iu;

export const familyOf = ({ kind }) => (kind === 'powershell' || kind === 'cmd' ? kind : 'posix');

export const keepable = (text) =>
  text.trim() !== '' && !/^\s/u.test(text) && text.length <= TEXT_MAX && !SECRET.test(text);

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

function parseLine(line) {
  try {
    const one = JSON.parse(line);
    return typeof one?.text === 'string' ? one : null;
  } catch {
    return null;
  }
}

export function ownLines(text, { powershell = false } = {}) {
  return text
    .split(powershell ? /(?<!`\r?)\r?\n/u : /\r?\n/u)
    .filter((line) => !/^#\d+$/u.test(line) && keepable(line) && !line.includes('\n'))
    .slice(-OWN_LINES);
}

const shellFileOf = (profile, { home, shellHome, env }) => {
  if (profile.kind === 'powershell') {
    return env.APPDATA
      ? path.join(env.APPDATA, 'Microsoft', 'Windows', 'PowerShell', 'PSReadLine', 'ConsoleHost_history.txt')
      : path.join(home, '.local', 'share', 'powershell', 'PSReadLine', 'ConsoleHost_history.txt');
  }
  if (profile.kind === 'wsl') {
    return shellHome ? path.join(shellHome, '.bash_history') : null;
  }
  const name = { bash: '.bash_history', zsh: '.zsh_history' }[profile.kind];
  return name ? path.join(home, name) : null;
};

export function terminalHistory(home, { env = process.env, userHome = homedir() } = {}) {
  const dir = path.join(terminalDir(home), 'history');
  const file = path.join(dir, 'commands.jsonl');
  let kept = null;
  const own = new Map();
  const load = () => {
    if (kept === null) {
      kept = readText(file).split('\n').map(parseLine).filter(Boolean);
      if (kept.length > KEEP) {
        kept = kept.slice(-KEEP);
        writeFileSync(file, `${kept.map((one) => JSON.stringify(one)).join('\n')}\n`, { mode: 0o600 });
      }
    }
    return kept;
  };
  const add = (one) => {
    if (!keepable(one.text)) {
      return false;
    }
    load().push(one);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(file, `${JSON.stringify(one)}\n`, { mode: 0o600 });
    return true;
  };
  const read = (profile, shellHome = null) => {
    const from = shellFileOf(profile, { home: userHome, shellHome, env });
    if (from && !own.has(from)) {
      own.set(from, ownLines(readText(from), { powershell: profile.kind === 'powershell' }));
    }
  };
  const recall = (profile, shellHome = null) => {
    read(profile, shellHome);
    const family = familyOf(profile);
    const seen = new Set();
    const from = shellFileOf(profile, { home: userHome, shellHome, env });
    const all = [
      ...(own.get(from) ?? []).map((text) => ({ text })),
      ...load().filter((one) => one.family === family),
    ].toReversed();
    return all.filter(({ text }) => !seen.has(text) && seen.add(text));
  };
  const clear = () => {
    kept = [];
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, '', { mode: 0o600 });
  };
  const folder = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const seeded = path.join(dir, 'powershell.txt');
    const mine = shellFileOf({ kind: 'powershell' }, { home: userHome, env });
    try {
      writeFileSync(seeded, `${ownLines(readText(mine), { powershell: true }).join('\r\n')}\r\n`, {
        flag: 'wx',
        mode: 0o600,
      });
    } catch {
      return dir;
    }
    return dir;
  };
  return { add, recall, clear, folder };
}
