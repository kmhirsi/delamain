import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { RefusalError } from '../server/webui-http.mjs';
import { isRemote, remoteRefusal, trustOf } from '../server/webui-trust.mjs';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const WRONG_MAX = 5;
const LINK_MS = 5 * 60e3;
const BROWSERS_MAX = 20;
export const PROTOCOL = 'delamain-terminal';
const KEY_PROTOCOL = /^key\.(?<key>[0-9a-f]{64})$/u;

export const terminalDir = (home) => path.join(home, '.claude', 'swarm', 'terminal');

const CHOICES = {
  on: (value) => typeof value === 'boolean',
  remote: (value) => typeof value === 'boolean',
  profile: (value) => typeof value === 'string' && /^[\w.-]{1,80}$/u.test(value),
  prompt: (value) => ['delamain', 'own'].includes(value),
  suggest: (value) => typeof value === 'boolean',
  tab: (value) => typeof value === 'boolean',
  size: (value) => Number.isInteger(value) && value >= 9 && value <= 24,
};
const DEFAULTS = {
  on: true,
  remote: false,
  profile: null,
  prompt: 'delamain',
  suggest: true,
  tab: true,
  size: 13,
};
export const PC_ONLY = new Set(['on', 'remote']);

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

function writeOwn(file, text) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, text, { mode: 0o600 });
  renameRetry(draft, file);
}

export function terminalSettings(home) {
  const file = path.join(terminalDir(home), 'settings.json');
  const read = () => {
    const saved = readJson(file) ?? {};
    const valid = Object.entries(saved).filter(([name, value]) => CHOICES[name]?.(value));
    return { ...DEFAULTS, ...Object.fromEntries(valid) };
  };
  const change = (wanted) => {
    const entries = Object.entries(wanted ?? {});
    if (
      entries.length === 0 ||
      entries.some(([name, value]) => !Object.hasOwn(CHOICES, name) || !CHOICES[name](value))
    ) {
      throw new RefusalError(400, 'This is not a setting of the terminal.');
    }
    const next = { ...read(), ...Object.fromEntries(entries) };
    writeOwn(file, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  };
  return { read, change };
}

const hashOf = (text) => createHash('sha256').update(text).digest();

const same = (left, right) => timingSafeEqual(hashOf(left), hashOf(right));

const freshCode = () =>
  Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)])
    .join('')
    .replace(/^(?<head>.{4})/u, '$<head>-');

const plainCode = (text) => text.toUpperCase().replaceAll(/[^A-Z0-9]/gu, '');

export function pairing({ home, port, now = Date.now }) {
  const file = path.join(terminalDir(home), 'browsers.json');
  const codeFile = path.join(terminalDir(home), `code-${port}.txt`);
  let code = null;
  let wrong = 0;
  let link = null;
  const browsers = () => {
    const saved = readJson(file);
    return Array.isArray(saved) ? saved.filter((one) => /^[0-9a-f]{64}$/u.test(one?.hash)) : [];
  };
  const renew = () => {
    code = freshCode();
    wrong = 0;
    writeOwn(codeFile, `${code}\n`);
  };
  const trust = (name) => {
    const key = randomBytes(32).toString('hex');
    const one = { hash: hashOf(key).toString('hex'), name: String(name ?? '').slice(0, 120), at: now() };
    writeOwn(file, `${JSON.stringify([one, ...browsers()].slice(0, BROWSERS_MAX), null, 2)}\n`);
    return key;
  };
  const holdsLink = (given) => {
    const good = link !== null && now() < link.until && same(given, link.code);
    if (good) {
      link = null;
    }
    return good;
  };
  const pair = (given, name) => {
    if (typeof given !== 'string' || given.length > 200) {
      throw new RefusalError(400, 'Send the code.');
    }
    if (holdsLink(given)) {
      return trust(name);
    }
    if (code !== null && same(plainCode(given), plainCode(code))) {
      renew();
      return trust(name);
    }
    wrong += 1;
    if (wrong >= WRONG_MAX) {
      renew();
    }
    throw new RefusalError(401, 'This code is wrong. Read it again: after five wrong codes there is a new one.');
  };
  const knows = (key) => {
    const asked = hashOf(key);
    return browsers().some(({ hash }) => timingSafeEqual(Buffer.from(hash, 'hex'), asked));
  };
  return {
    codeFile,
    ready: () => {
      if (code === null) {
        renew();
      }
    },
    pair,
    knows,
    count: () => browsers().length,
    link: () => {
      link = { code: randomBytes(24).toString('hex'), until: now() + LINK_MS };
      return link.code;
    },
    forget: () => writeOwn(file, '[]\n'),
    close: () => rmSync(codeFile, { force: true }),
  };
}

export const allowedByEnv = (env = process.env) => env.DELAMAIN_TERMINAL !== 'off';

const protocolsOf = (req) =>
  String(req.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map((one) => one.trim());

export const keyOfSocket = (req) =>
  protocolsOf(req)
    .map((one) => KEY_PROTOCOL.exec(one)?.groups.key)
    .find(Boolean) ?? null;

export function reachRefusal(req, { settings, env = process.env }) {
  const refused = remoteRefusal(req);
  if (refused) {
    return [403, refused];
  }
  if (!trustOf(req).hasHost(req.headers.host)) {
    return [403, 'Only the Web UI address can open a terminal.'];
  }
  if (!allowedByEnv(env)) {
    return [403, 'The terminal is off: Delamain was started with DELAMAIN_TERMINAL=off.'];
  }
  const { on, remote } = settings.read();
  if (!on) {
    return [403, 'The terminal is off.'];
  }
  return isRemote(req) && !remote ? [403, 'The terminal is off for other devices. Turn it on at your PC.'] : null;
}

export function socketRefusal(req, { settings, pairs, env = process.env }) {
  const refused = reachRefusal(req, { settings, env });
  if (refused) {
    return refused;
  }
  if (!trustOf(req).hasOrigin(req.headers.origin)) {
    return [403, 'Only the Web UI page can open a terminal.'];
  }
  const key = keyOfSocket(req);
  if (!protocolsOf(req).includes(PROTOCOL) || key === null || !pairs.knows(key)) {
    return [401, 'This browser is not allowed to use the terminal yet.'];
  }
  return null;
}
