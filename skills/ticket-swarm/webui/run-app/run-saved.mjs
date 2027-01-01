import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readApp } from '../../mcp/run-app-tool.mjs';
import { renameRetry } from '../../runner/interface-files.mjs';
import { RefusalError } from '../server/webui-http.mjs';
import { digestOf } from './run-found.mjs';

const APPS_MAX = 30;
const ALLOWED_MAX = 12;
const VARIABLES_MAX = 40;
const VARIABLE = /^(?<name>[A-Za-z_]\w{0,99})=(?<value>.*)$/u;
const EMPTY = { apps: [], allowed: {}, pick: null };

export function readVariables(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const pairs = lines.map((line) => VARIABLE.exec(line)?.groups);
  if (pairs.includes(undefined) || pairs.length > VARIABLES_MAX || lines.some((line) => /\p{Cc}/u.test(line))) {
    throw new RefusalError(400, 'Write each variable as KEY=value, one on each line.');
  }
  return Object.fromEntries(pairs.map(({ name, value }) => [name, value]));
}

const fileOf = (home, root) =>
  path.join(home, '.claude', 'swarm', 'run-app', `${digestOf(path.resolve(root)).slice(0, 16)}.json`);

export function savedApps({ home, root }) {
  const file = fileOf(home, root);
  const read = () => {
    try {
      const { apps, allowed, pick } = JSON.parse(readFileSync(file, 'utf8'));
      return {
        apps: Array.isArray(apps) ? apps.filter((app) => /^own:\w+$/u.test(app?.id) && readApp(app).ok) : [],
        allowed: { ...allowed },
        pick: typeof pick?.app === 'string' ? { app: pick.app, tree: String(pick.tree ?? 'main') } : null,
      };
    } catch {
      return structuredClone(EMPTY);
    }
  };
  const write = (next) => {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const draft = `${file}.${process.pid}.tmp`;
    writeFileSync(draft, `${JSON.stringify({ root, ...next }, null, 2)}\n`, { mode: 0o600 });
    renameRetry(draft, file);
  };

  const save = (given, { from = 'you' } = {}) => {
    const { ok, error, app } = readApp(given);
    if (!ok) {
      throw new RefusalError(400, error);
    }
    const now = read();
    const old = now.apps.find(({ id }) => id === given.id) ?? null;
    if (given.id && !old) {
      throw new RefusalError(404, 'This command is gone.');
    }
    if (!old && now.apps.length >= APPS_MAX) {
      throw new RefusalError(400, `${APPS_MAX} commands are saved. Remove one first.`);
    }
    const next = {
      id: old?.id ?? `own:${randomBytes(5).toString('hex')}`,
      ...app,
      shell: typeof given.shell === 'string' && /^[\w.-]{1,80}$/u.test(given.shell) ? given.shell : null,
      variables: readVariables(given.variables),
      from: old?.from ?? (from === 'delamain' ? 'delamain' : 'you'),
    };
    write({ ...now, apps: old ? now.apps.map((one) => (one === old ? next : one)) : [...now.apps, next] });
    return next;
  };
  const remove = (id) => {
    const now = read();
    write({
      ...now,
      apps: now.apps.filter((app) => app.id !== id),
      pick: now.pick?.app === id ? null : now.pick,
    });
  };
  const allow = (id, digest) => {
    const now = read();
    const had = Array.isArray(now.allowed[id]) ? now.allowed[id] : [];
    const list = [digest, ...had.filter((one) => one !== digest)].slice(0, ALLOWED_MAX);
    write({ ...now, allowed: { ...now.allowed, [id]: list } });
  };
  const isAllowed = (id, digest) => {
    const { allowed } = read();
    return Object.hasOwn(allowed, id) && Array.isArray(allowed[id]) && allowed[id].includes(digest);
  };
  const choose = (app, tree) => write({ ...read(), pick: { app, tree } });
  return { read, save, remove, allow, isAllowed, choose };
}
