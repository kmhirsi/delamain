import { existsSync, readFileSync } from 'node:fs';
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
  ];
  return docs.filter(([, file]) => existsSync(path.join(root, file)));
}

function entry(root, [kind, file]) {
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
  return { ...entry(root, doc), text };
}
