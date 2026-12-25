import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { git as procGit, gitOk } from '../../runner/interface-processes.mjs';

const LEAST = 4;
const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
const wordOf = (name) => new RegExp(String.raw`(?<![\w-])${escaped(name)}(?![\w-])`, 'iu');

function neighbours(root) {
  const parent = path.dirname(path.resolve(root));
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((one) => one.isDirectory() && existsSync(path.join(parent, one.name, '.git')))
      .map((one) => one.name)
      .filter((name) => name !== path.basename(path.resolve(root)));
  } catch {
    return [];
  }
}

function emailOf(root, git) {
  try {
    return git(root, 'config', 'user.email').trim();
  } catch {
    return '';
  }
}

function namesOf(root, home, git) {
  return [
    ...neighbours(root).map((name) => ({ name, what: 'another project on this PC' })),
    { name: emailOf(root, git), what: 'your e-mail address' },
    { name: path.basename(home), what: 'your user name on this PC' },
  ].filter(({ name }) => name.length >= LEAST);
}

export function privateIn(root, texts, { home = homedir(), git = procGit, inRepo = gitOk } = {}) {
  const own = new Map();
  const ownWord = (name) => {
    if (!own.has(name)) {
      own.set(name, inRepo(root, 'grep', '-q', '-i', '-w', '-F', '-e', name, 'HEAD', '--'));
    }
    return own.get(name);
  };
  const whole = texts
    .map(({ text }) => text ?? '')
    .join('\n')
    .toLowerCase();
  const near = namesOf(root, home, git).filter(({ name }) => whole.includes(name.toLowerCase()));
  return texts.flatMap(({ title, text }) =>
    near
      .filter(({ name }) => wordOf(name).test(text ?? '') && !ownWord(name))
      .map((one) => Object.assign({ title }, one)),
  );
}

export const privateWords = (found) =>
  `This would publish private names: ${found.map(({ name, what, title }) => `"${name}" (${what}) in ${title}`).join('; ')}. Ask for invented names first.`;
