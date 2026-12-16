import { readFileSync, writeFileSync } from 'node:fs';
import { configPath } from '../../../update-gh-board/board.mjs';

export const demonstratorOn = (cfg) => cfg?.swarm?.demonstrator !== false;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const TOKEN = /"(?:\\.|[^"\\])*"|[{}[\]:,]|[^\s{}[\]:,"]+/gu;
const NESTING = { '{': 1, '[': 1, '}': -1, ']': -1 };

function memberSpan(text, from, key) {
  let depth = 0;
  let previous = '';
  let name;
  let start = -1;
  let span = null;
  for (const match of text.slice(from).matchAll(TOKEN)) {
    const [token] = match;
    const at = from + match.index;
    if (depth === 1 && previous === ':' && name === key) {
      start = at;
    }
    if (depth === 1 && token === ':') {
      name = JSON.parse(previous);
    }
    depth += NESTING[token] ?? 0;
    if (depth === 1 && start >= 0) {
      span = { start, end: at + token.length };
      start = -1;
    }
    if (depth === 0) {
      break;
    }
    previous = token;
  }
  return span;
}

export function withDemonstrator(text, on) {
  const cfg = JSON.parse(text);
  if (!isObject(cfg)) {
    throw new TypeError('The board config must be a JSON object.');
  }
  const value = on ? 'true' : 'false';
  const block = `{\n    "demonstrator": ${value}\n  }`;
  const root = text.indexOf('{');
  const swarm = memberSpan(text, root, 'swarm');
  if (!swarm) {
    const comma = Object.keys(cfg).length > 0 ? ',' : '';
    return `${text.slice(0, root + 1)}\n  "swarm": ${block}${comma}${text.slice(root + 1)}`;
  }
  if (!isObject(cfg.swarm)) {
    return `${text.slice(0, swarm.start)}${block}${text.slice(swarm.end)}`;
  }
  const set = memberSpan(text, swarm.start, 'demonstrator');
  if (set) {
    return `${text.slice(0, set.start)}${value}${text.slice(set.end)}`;
  }
  const at = swarm.start + 1;
  const comma = Object.keys(cfg.swarm).length > 0 ? ',' : '';
  return `${text.slice(0, at)}\n    "demonstrator": ${value}${comma}${text.slice(at)}`;
}

export function setDemonstrator(root, on) {
  if (typeof on !== 'boolean') {
    throw new TypeError('The demonstrator setting must be true or false.');
  }
  const file = configPath(root);
  const next = withDemonstrator(readFileSync(file, 'utf8'), on);
  JSON.parse(next);
  writeFileSync(file, next);
}
