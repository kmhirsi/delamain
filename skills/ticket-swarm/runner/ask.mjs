// `swarm.mjs ask` and `swarm.mjs allow`, and the request that waits for the owner's answer.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { configPath } from '../../update-gh-board/api.mjs';
import { answerFile, askDir, DEFAULT_TIMEOUT_MIN, requestFile, writeAnswer } from './decisions.mjs';
import { readJson } from './files.mjs';
import { opt } from './options.mjs';

const POLL_MS = 500;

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
  for (;;) {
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

/** The board config text with `rule` first in `swarm.allow`; the rest of the file stays as it is. */
function withRule(text, rule) {
  const cfg = JSON.parse(text);
  const list = cfg.swarm?.allow;
  const open = /"allow"\s*:\s*\[/u.exec(text);
  if (list && open) {
    const at = open.index + open[0].length;
    const comma = list.length > 0 ? ',' : '';
    return `${text.slice(0, at)}\n      ${JSON.stringify(rule)}${comma}${text.slice(at)}`;
  }
  cfg.swarm = { ...cfg.swarm, allow: [rule] };
  return `${JSON.stringify(cfg, null, 2)}\n`;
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
