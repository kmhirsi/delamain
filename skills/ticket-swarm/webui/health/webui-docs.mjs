import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { adrFiles, STANDARDS } from '../../health/index.mjs';

const DOC_MAX = 500_000;

const FRONTMATTER = /^---\r?\n(?<head>[\s\S]*?)\r?\n---(?:\r?\n|$)/u;

function fieldOf(text, name) {
  const head = FRONTMATTER.exec(text)?.groups.head ?? '';
  const body = text.replace(FRONTMATTER, '').replaceAll(/^```[\s\S]*?^```/gmu, '');
  const line = new RegExp(
    `^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*)?${name}(?:\\*\\*)?[ \\t]*:(?:\\*\\*)?[ \\t]*(.+)$`,
    'imu',
  );
  const section = new RegExp(`^#{2,}[ \\t]+${name}[ \\t]*\\r?\\n\\s*([^#\\s].*)$`, 'imu');
  const match = line.exec(head) ?? line.exec(body) ?? section.exec(body);
  return match?.[1].trim().replaceAll(/^["'*_]+|["'*_]+$/gu, '') || null;
}

export function parseAdr(text) {
  const body = text.replace(FRONTMATTER, '');
  const title = /^#[ \t]+(?<title>.+)$/mu.exec(body)?.groups.title.trim() ?? fieldOf(text, 'title');
  return { title, status: fieldOf(text, 'status'), date: fieldOf(text, 'date') };
}

const STUDIES = 'docs/studies';
const PAPER = 'docs/DISCOVERY-PAPER.md';

function studies(root) {
  const dir = path.join(root, STUDIES);
  const pages = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.md')) : [];
  const rest = pages.filter((name) => name !== 'README.md').toSorted();
  return [...(pages.includes('README.md') ? ['README.md'] : []), ...rest].map((name) => `${STUDIES}/${name}`);
}

function found(root) {
  const standards = STANDARDS.find((file) => existsSync(path.join(root, file)));
  const adrs = adrFiles(root)
    .map((file) => path.relative(root, file).replaceAll('\\', '/'))
    .toSorted();
  const docs = [
    ['rules', 'CLAUDE.md'],
    ['rules', 'AGENTS.md'],
    ['map', 'docs/MAP.md'],
    ['glossary', 'GLOSSARY.md'],
    ...adrs.map((file) => ['adr', file]),
    ...(standards ? [['standards', standards]] : []),
    ...studies(root).map((file) => ['studies', file]),
    ['studies', PAPER],
  ];
  return docs.filter(([, file]) => existsSync(path.join(root, file)));
}

const headingOf = (text) => /^#[ \t]+(?<title>.+)$/mu.exec(text)?.groups.title.trim();

function entry(root, [kind, file]) {
  if (kind === 'studies') {
    return { kind, path: file, title: headingOf(readFileSync(path.join(root, file), 'utf8')) ?? file };
  }
  if (kind !== 'adr') {
    return { kind, path: file, title: file };
  }
  const adr = parseAdr(readFileSync(path.join(root, file), 'utf8'));
  return { kind, path: file, ...adr, title: adr.title ?? path.basename(file, '.md') };
}

export const contextDocs = (root) => found(root).map((doc) => entry(root, doc));

export function contextDoc(root, file) {
  const doc = found(root).find(([, name]) => name === file);
  if (!doc) {
    return null;
  }
  const text = readFileSync(path.join(root, file), 'utf8').slice(0, DOC_MAX);
  return { ...entry(root, doc), text: doc[0] === 'studies' ? linked(root, file, text) : text };
}

function linked(root, file, text) {
  const pages = new Set(
    found(root)
      .filter(([kind]) => kind === 'studies')
      .map(([, name]) => name),
  );
  return text.replaceAll(/\]\((?<target>[^)#\s]+\.md)\)/gu, (whole, target) => {
    const name = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
    return pages.has(name) ? `](#health/docs/studies/${path.posix.basename(name, '.md')})` : whole;
  });
}
