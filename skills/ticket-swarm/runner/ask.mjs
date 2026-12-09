// `swarm.mjs ask` and `swarm.mjs allow`, and the request that waits for the owner's answer.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configPath } from '../../update-gh-board/board.mjs';
import { answerFile, askDir, DEFAULT_TIMEOUT_MIN, requestFile, writeAnswer } from './decisions.mjs';
import { readJson } from './files.mjs';
import { opt } from './options.mjs';
import { loopWhile } from './loop-while.mjs';

const POLL_MS = 500;

/** The MCP server of the owner's decisions (`mcp/ask-mcp.mjs`): its name, and how a Provider starts it. */
export const ASK_SERVER = 'swarm-ask';
export const ASK_SERVER_LAUNCH = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs')],
};
/** Its permission prompt tool, and its question tool: the Orchestrator and the chats ask the owner through it. */
export const APPROVE_TOOL = 'approve';
export const ASK_TOOL = 'ask';
export const PROMPT_TOOL = `mcp__${ASK_SERVER}__${APPROVE_TOOL}`;
export const QUESTION_TOOL = `mcp__${ASK_SERVER}__${ASK_TOOL}`;

/**
 * True for a session that a person watches: Claude Code names its entry point, and `-p` runs are `sdk-*`.
 * The Web UI marks the orchestrators it starts.
 */
export function interactiveSession(env = process.env) {
  const entry = env.CLAUDE_CODE_ENTRYPOINT ?? '';
  return !env.SWARM_HEADLESS && entry !== '' && !entry.startsWith('sdk');
}

/** Write a request for the Web UI. Returns its id. */
export function createRequest(dir, fields) {
  mkdirSync(askDir(dir), { recursive: true });
  const id = `${fields.source}-${Date.now()}-${randomBytes(3).toString('hex')}`;
  writeFileSync(requestFile(dir, id), JSON.stringify({ ...fields, since: new Date().toISOString() }, null, 2));
  return id;
}

/**
 * Wait for the answer of request `id`. When its time ends, `fallback` becomes the answer and goes to the
 * action log of run `key`; the Web UI logs the answers it writes. A `timeoutMin` of `Infinity` never ends; an
 * aborted `signal` stops the wait with null and no answer.
 */
export async function waitForAnswer(dir, { id, key, timeoutMin, fallback, signal }) {
  const end = Date.now() + timeoutMin * 60e3;
  for await (const _ of loopWhile()) {
    const answer = readJson(answerFile(dir, id));
    if (typeof answer?.label === 'string') {
      return answer.label;
    }
    if (signal?.aborted) {
      return null;
    }
    if (Date.now() >= end) {
      break;
    }
    const left = Math.max(10, end - Date.now());
    await sleep(Math.min(POLL_MS, left));
  }
  writeAnswer(dir, id, fallback);
  const line = { t: new Date().toISOString(), action: 'answer', id, label: fallback, timedOut: true };
  appendFileSync(path.join(dir, `${key}.actions.jsonl`), `${JSON.stringify(line)}\n`);
  return fallback;
}

const optionsOf = (a) => a.flatMap((word, i) => (word === '--option' ? [a[i + 1]] : [])).filter(Boolean);

function askArgs(a) {
  const key = opt(a, '--key');
  const text = opt(a, '--question');
  if (!/^\w[\w-]*$/u.test(key ?? '') || !text) {
    throw new Error('ask needs --key <key> and --question <text>');
  }
  const timeoutMin = Number(opt(a, '--timeout', DEFAULT_TIMEOUT_MIN));
  if (!(timeoutMin >= 0)) {
    throw new Error('ask: --timeout needs a number of minutes');
  }
  const preset = opt(a, '--default', '');
  const given = optionsOf(a);
  const options = given.length > 0 ? given : [preset || 'OK'];
  const fallback = preset || options[0];
  const ticket = Number(opt(a, '--ticket')) || null;
  return { key, text, ticket, options, fallback, timeoutMin };
}

/** `ask --key <key> --question <text> ...`: prints the owner's answer, or the default after the timeout. */
export async function ask(cfg, a) {
  const { fallback, ...fields } = askArgs(a);
  const dir = path.join(cfg.root, '.claude', 'swarm');
  const id = createRequest(dir, { source: 'ask', ...fields, default: fallback, interactive: interactiveSession() });
  const { key, timeoutMin } = fields;
  console.log(await waitForAnswer(dir, { id, key, timeoutMin, fallback }));
}

const WIDTH = 120;
const UNIT = 2;
const STRING = /"(?:[^"\\]|\\.)*"/uy;
const SCALAR = /-?\d[\d.eE+-]*|true|false|null/uy;

/**
 * A JSON text as a tree: objects keep their members, arrays their items, and other values their text. `newline`
 * is set when the first key of an object sits on a line after its `{`; prettier keeps such an object expanded.
 */
function parseJson(text) {
  let i = 0;
  const skip = () => {
    while (/\s/u.test(text[i] ?? '')) {
      i++;
    }
  };
  const token = (re) => {
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) {
      throw new Error('board.json: unexpected text');
    }
    i += m[0].length;
    return m[0];
  };
  const expect = (c) => {
    skip();
    if (text[i] !== c) {
      throw new Error(`board.json: expected ${c}`);
    }
    i++;
  };
  const value = () => {
    skip();
    if (text[i] === '{') {
      i++;
      const start = i;
      skip();
      const node = { kind: 'object', newline: text.slice(start, i).includes('\n'), members: [] };
      if (text[i] === '}') {
        i++;
        return node;
      }
      for (;;) {
        skip();
        const raw = token(STRING);
        expect(':');
        node.members.push({ key: JSON.parse(raw), raw, value: value() });
        skip();
        if (text[i] !== ',') {
          expect('}');
          return node;
        }
        i++;
      }
    }
    if (text[i] === '[') {
      i++;
      const node = { kind: 'array', items: [] };
      skip();
      if (text[i] === ']') {
        i++;
        return node;
      }
      for (;;) {
        node.items.push(value());
        skip();
        if (text[i] !== ',') {
          expect(']');
          return node;
        }
        i++;
      }
    }
    return { kind: 'raw', text: token(text[i] === '"' ? STRING : SCALAR) };
  };
  return value();
}

/** Whether prettier must break `n`: an object expanded in the source, or one holding such an object. */
function forced(n) {
  if (n.kind === 'raw') {
    return false;
  }
  if (n.kind === 'array') {
    return n.items.some(forced);
  }
  return (n.newline && n.members.length > 0) || n.members.some((m) => forced(m.value));
}

/** `n` on one line, as prettier prints it when it fits. */
function flat(n) {
  if (n.kind === 'raw') {
    return n.text;
  }
  if (n.kind === 'array') {
    return `[${n.items.map(flat).join(', ')}]`;
  }
  return n.members.length ? `{ ${n.members.map((m) => `${m.raw}: ${flat(m.value)}`).join(', ')} }` : '{}';
}

/**
 * `n` as prettier prints it: `ind` is the indent of the line its opening bracket sits on, `col` the column `n`
 * starts at, and `tail` the characters that follow `n` on its last line.
 */
function print(n, ind, col, tail) {
  if (n.kind === 'raw') {
    return n.text;
  }
  if (!forced(n) && col + flat(n).length + tail <= WIDTH) {
    return flat(n);
  }
  const inner = ' '.repeat(ind + UNIT);
  const close = `\n${' '.repeat(ind)}`;
  if (n.kind === 'array') {
    const items = n.items.map((x, k) => `${inner}${print(x, ind + UNIT, ind + UNIT, k < n.items.length - 1 ? 1 : 0)}`);
    return `[\n${items.join(',\n')}${close}]`;
  }
  const members = n.members.map((m, k) => {
    const head = `${inner}${m.raw}: `;
    return head + print(m.value, ind + UNIT, head.length, k < n.members.length - 1 ? 1 : 0);
  });
  return `{\n${members.join(',\n')}${close}}`;
}

/** The board config text with `rule` first in `swarm.allow`, laid out the way prettier lays out the file. */
function withRule(text, rule) {
  const root = parseJson(text);
  let swarm = root.members.find((m) => m.key === 'swarm')?.value;
  if (!swarm) {
    swarm = { kind: 'object', newline: false, members: [] };
    root.members.push({ key: 'swarm', raw: '"swarm"', value: swarm });
  }
  let list = swarm.members.find((m) => m.key === 'allow')?.value;
  if (!list) {
    list = { kind: 'array', items: [] };
    swarm.members.push({ key: 'allow', raw: '"allow"', value: list });
  }
  list.items.unshift({ kind: 'raw', text: JSON.stringify(rule) });
  return `${print(root, 0, 0, 0)}\n`;
}

/** `allow <rule>`: add a permission rule to `swarm.allow` of the board config. */
export function allow(cfg, [rule]) {
  if (!rule || rule.startsWith('--')) {
    throw new Error('allow needs a permission rule, like: allow "Bash(npm run:*)"');
  }
  const file = configPath(cfg.root);
  const text = readFileSync(file, 'utf8');
  if (JSON.parse(text).swarm?.allow?.includes(rule)) {
    console.log(`swarm.allow already has ${rule}`);
    return;
  }
  const next = withRule(text, rule);
  JSON.parse(next); // never write a config that cannot be read
  writeFileSync(file, next);
  console.log(`swarm.allow: added ${rule}`);
}
