// The repo and the running Web UI server of the tests of one setting of `POST /settings`: a git repo whose board
// config holds `swarm.claudeBin` and the `swarm` values a test gives, and a server that spawns no process.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from '../webui/server/webui-server.mjs';

export const noSpawn = () => {
  throw new Error('no process is spawned for a setting');
};

/**
 * A repo in a new temp folder named after `prefix`, removed at the end of `t` after each function of `ends`, last
 * first. `config()` reads its board config again; `file` is the path of that config.
 */
export function settingsRepo(t, prefix, swarm = {}) {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const ends = [];
  t.after(async () => {
    for await (const end of ends.toReversed()) {
      await end();
    }
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const file = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ repo: 'o/r', swarm: { claudeBin: 'c', ...swarm } }, null, 2));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const config = () => JSON.parse(readFileSync(file, 'utf8'));
  return { root, config, ends, file };
}

/**
 * The Web UI server of the repo `repo` of `settingsRepo`, closed at the end of its test. `post(body)` sends `body` to
 * `POST /settings` and returns `{ status, body }`; `send(body)` returns the response itself.
 */
export async function settingsServer({ root, ends }) {
  const server = await startServer({ root, port: 0, spawn: noSpawn, kill: () => {}, home: root });
  ends.push(server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const send = (body) =>
    fetch(`${url}/settings`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
  const post = async (body) => {
    const response = await send(body);
    return { status: response.status, body: await response.json() };
  };
  return { url, send, post };
}
