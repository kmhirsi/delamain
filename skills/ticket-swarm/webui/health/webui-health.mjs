import { execFile, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { ASKED, ASK_SERVER } from '../../health/coverage-record.mjs';
import { PROVIDER_CHECKS } from '../../health/index.mjs';
import { builder } from '../codebase/webui-codebase-thread.mjs';

const HEALTH = path.join(import.meta.dirname, '../..', 'health', 'registry', 'schedule.mjs');
const INDEX = path.join(import.meta.dirname, '../..', 'health', 'index.mjs');
const GATE = path.join(import.meta.dirname, '../..', 'health', 'start', 'start-gate.mjs');
const CHECK_MS = 3 * 60e3;
const CLOSE_MS = 5e3;

export async function providerChecks(root, id) {
  const args = [INDEX, root, '--provider', id, '--only', PROVIDER_CHECKS.join(',')];
  const { stdout } = await promisify(execFile)(process.execPath, args, { windowsHide: true, timeout: CHECK_MS });
  return JSON.parse(stdout).checks;
}

export async function startGate(root, parent) {
  const args = [GATE, root, String(parent ?? '')];
  const { stdout } = await promisify(execFile)(process.execPath, args, { windowsHide: true, timeout: CHECK_MS });
  return JSON.parse(stdout).checks;
}

const readHere = async (root) => builder.call('countCheckout', root);

async function answerWith(child, read) {
  const answer = await read().catch((error) => ({ error: String(error) }));
  if (child.stdin.writable) {
    child.stdin.write(`${ASKED} ${JSON.stringify(answer)}\n`);
  }
}

export function healthSource(root, { read = readHere, script = HEALTH } = {}) {
  let child = null;
  let lines = null;
  let latest = null;
  let first = null;
  let closed = false;
  const results = new EventEmitter();
  let exited = Promise.resolve();
  let answered = Promise.resolve();
  const start = () => {
    first = Promise.withResolvers();
    child = spawn(process.execPath, [script, root, ASK_SERVER], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    exited = once(child, 'close').then(() => {});
    child.stdin.on('error', () => {});
    lines = createInterface({ input: child.stdout });
    const asker = child;
    lines.on('line', (line) => {
      if (line === ASKED) {
        answered = answerWith(asker, () => read(root));
        return;
      }
      latest = JSON.parse(line);
      first.resolve();
      results.emit('result');
    });
    const { resolve, reject } = first;
    child.on('close', (code) => {
      child = null;
      if (closed) {
        resolve();
      } else {
        reject(new Error(`the health checks ended (${code})`));
      }
    });
  };
  const ask = async (line) => {
    if (child && !closed) {
      const answer = Promise.race([once(results, 'result'), once(child, 'close')]);
      child.stdin.write(`${line}\n`);
      await answer;
    }
  };
  return {
    providerChecks: async (id) => providerChecks(root, id),
    startGate: async (parent) => startGate(root, parent),
    health: async () => {
      if (!child && !closed) {
        start();
      }
      await first?.promise;
      return latest;
    },
    recheck: async () => ask(''),
    run: async (provider, check) => ask(['run', provider, check].filter(Boolean).join(' ')),
    close: async () => {
      closed = true;
      const current = child;
      current?.stdin.end();
      const timer = setTimeout(() => current?.kill(), CLOSE_MS);
      await Promise.all([exited, Promise.race([answered, wait(CLOSE_MS, undefined, { ref: false })])]);
      clearTimeout(timer);
    },
  };
}
