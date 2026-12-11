// `swarm.demonstrator` of the board config: whether a finished ticket is shown by the swarm-demonstrator agent.
// On by default: a config with no `swarm.demonstrator` key reads as on.
import { readFileSync, writeFileSync } from 'node:fs';
import { configPath } from '../../../update-gh-board/board.mjs';

/** True unless the board config turns `swarm.demonstrator` off; a missing key reads as on. */
export const demonstratorOn = (cfg) => cfg?.swarm?.demonstrator !== false;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const TOKEN = /"(?:\\.|[^"\\])*"|[{}[\]:,]|[^\s{}[\]:,"]+/gu;
const NESTING = { '{': 1, '[': 1, '}': -1, ']': -1 };

/**
 * Where the value of member `key` sits in the object that opens at `from` of valid JSON `text`, or null. A key
 * written twice gives the last value, the one `JSON.parse` keeps.
 */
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

/**
 * The board config text with `swarm.demonstrator` set to `on`. The rest of the file stays as it is: the value is
 * changed in place, or the key is added to the `swarm` object, or the `swarm` object is added after the root brace.
 * A `swarm` value that is not an object is replaced by one.
 */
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

/** Turn `swarm.demonstrator` of the board config of repo `root` on or off. */
export function setDemonstrator(root, on) {
  if (typeof on !== 'boolean') {
    throw new TypeError('The demonstrator setting must be true or false.');
  }
  const file = configPath(root);
  const next = withDemonstrator(readFileSync(file, 'utf8'), on);
  JSON.parse(next); // never write a config that cannot be read
  writeFileSync(file, next);
}
