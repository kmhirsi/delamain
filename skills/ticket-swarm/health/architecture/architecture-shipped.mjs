import path from 'node:path';
import { GENERATED_HEAD, GENERATED_NAME } from '../quality/quality.mjs';

const ANYWHERE =
  /^(?:.*\/)?(?:examples?|samples?|bench(?:mark)?s?|fuzz(?:ing|ers?|tests?)?|unit[_-]?tests?|extras?)(?=\/)/iu;
const ON_TOP = /^(?:docs?|scripts)(?=\/)/iu;
const ENTRIES = ['main', 'module', 'browser', 'bin', 'exports', 'files'];
const ASIDE = /\[\[(?:example|bench|test)\]\][^[]*/gu;
const NAMING = /^\s*(?:packages|py_modules|path|package[_-]dir|where|include)\b.*$/gmu;
const MANIFESTS = ['pyproject.toml', 'setup.cfg', 'setup.py', 'Cargo.toml'];

const HEAD_LINES = 5;
const LONG = { text: 2000, line: 200 };

export function isGenerated(file, text) {
  const long = text.length > LONG.text && text.length / text.split('\n').length > LONG.line;
  return long || GENERATED_NAME.test(file) || GENERATED_HEAD.test(text.split('\n', HEAD_LINES).join('\n'));
}

function entriesOf(text) {
  try {
    const read = JSON.parse(text);
    return JSON.stringify(ENTRIES.map((key) => read[key] ?? null));
  } catch {
    return '';
  }
}

function namesOf(texts, home) {
  const at = (name) => texts.get(path.posix.join(home, name)) ?? '';
  const lines = MANIFESTS.flatMap((name) => at(name).replaceAll(ASIDE, '').match(NAMING) ?? []);
  return [entriesOf(at('package.json')), ...lines].join('\n');
}

export function aside(files, texts) {
  const shipped = new Map();
  const isAside = (file) => {
    const [folder] = ANYWHERE.exec(file) ?? ON_TOP.exec(file) ?? [];
    if (!folder) {
      return false;
    }
    if (!shipped.has(folder)) {
      const name = path.posix.basename(folder);
      const named = new RegExp(`["'](?:\\./)?${name}(?:["'/.])`, 'u');
      shipped.set(folder, named.test(namesOf(texts, path.posix.dirname(folder))));
    }
    return !shipped.get(folder);
  };
  const found = new Set(files.filter(isAside));
  return found.size === files.length ? new Set() : found;
}
