import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { loopWhile } from '../loop/loop-while.mjs';
import { gitAt } from './snapshot.mjs';

const MARK = '\n#worker-result ';
const RESULT = /^\n#worker-result (?<json>\{.*\})\n$/u;
const KEEP = 4096;
const TRIES = 8;
export const lostRun = (why) => ({ kind: 'machine', code: null, why });

function heldBack(onOut) {
  let kept = Buffer.alloc(0);
  return {
    take(chunk) {
      kept = Buffer.concat([kept, chunk]);
      const mark = kept.lastIndexOf(MARK);
      const upTo = mark >= 0 && kept.length - mark < KEEP ? mark : Math.max(0, kept.length - MARK.length);
      if (upTo > 0) {
        onOut(kept.subarray(0, upTo));
        kept = kept.subarray(upTo);
      }
    },
    result() {
      const found = RESULT.exec(kept.toString('utf8'));
      if (found) {
        kept = Buffer.alloc(0);
      }
      return found ? JSON.parse(found.groups.json) : null;
    },
    rest() {
      onOut(kept);
      kept = Buffer.alloc(0);
    },
  };
}

async function send(dial, { cwd, repo, sha, id }) {
  if ((await dial.call(['ready', repo, sha])) === 'yes') {
    return;
  }
  const { url, env } = dial.push(repo);
  await gitAt(cwd, ['send-pack', '--force', url, `${sha}:refs/runs/${id}`], env);
}

async function follow(dial, { repo, id }, onOut) {
  const held = heldBack(onOut);
  let offset = 0;
  let quiet = 0;
  for await (const _ of loopWhile(() => quiet < TRIES)) {
    const child = dial.follow(['follow', repo, id, String(offset)]);
    const closed = Promise.withResolvers();
    const before = offset;
    child.stdout.on('data', (chunk) => {
      offset += chunk.length;
      held.take(chunk);
    });
    child.on('error', closed.resolve).on('close', closed.resolve);
    await closed.promise;
    const result = held.result();
    if (result) {
      return result;
    }
    quiet = offset > before ? 0 : quiet + 1;
    await sleep(1000);
  }
  held.rest();
  return lostRun('It stopped answering during the run.');
}

export async function runRemote(dial, job, { onOut = () => {}, onStart = () => {} } = {}) {
  const id = `r-${randomUUID().slice(0, 13)}`;
  const { cwd, repo, ...order } = job;
  const { sha } = order;
  const began = Date.now();
  try {
    await send(dial, { cwd, repo, sha, id });
    await dial.call(['start', repo, id], JSON.stringify(order));
  } catch (error) {
    return { ...lostRun(error.message), sendMs: Date.now() - began };
  }
  const sendMs = Date.now() - began;
  onStart({ stop: async () => await dial.call(['stop', repo, id]) });
  const result = await follow(dial, { repo, id }, onOut);
  await dial.call(['clean', repo, id]).catch(() => null);
  return { ...result, sendMs };
}
