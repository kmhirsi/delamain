import { readFileSync } from 'node:fs';
import path from 'node:path';

export const SCRIPT = path.join('.claude', 'stand-in-drafts.json');

export function scripted(folder = process.cwd()) {
  try {
    const list = JSON.parse(readFileSync(path.join(folder, SCRIPT), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function wordsOfTurn(text) {
  try {
    const { content } = JSON.parse(text).message ?? {};
    const parts = typeof content === 'string' ? [content] : (content ?? []).map((part) => part?.text ?? '');
    const said = parts.join('\n');
    const at = said.lastIndexOf('MESSAGE OF THE OWNER:');
    return at === -1 ? said : said.slice(at);
  } catch {
    return '';
  }
}

export const draftFor = (words, list) =>
  list.find((one) => typeof one?.when === 'string' && (one.propose || one.report) && words.includes(one.when)) ?? null;
