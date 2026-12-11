// cspell:ignore numstat
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorktrees } from '../model/webui-git.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';

const WEBUI = fileURLToPath(new URL('../../webui.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const REPO = fileURLToPath(new URL('../../../..', import.meta.url));

const MAIN = 'C:/work/repo';
const CODER = 'C:/work/repo/.claude/worktrees/t201-coder';
const TESTER = 'C:/work/repo/.claude/worktrees/t201-tester';
const SHA_MAIN = '1111111111111111111111111111111111111111';
const SHA_CODER = '2222222222222222222222222222222222222222';
const SHA_TESTER = '3333333333333333333333333333333333333333';

// Recorded `git worktree list --porcelain` output.
const PORCELAIN = `worktree ${MAIN}
HEAD ${SHA_MAIN}
branch refs/heads/main

worktree ${CODER}
HEAD ${SHA_CODER}
branch refs/heads/ticket/201-coder

worktree ${TESTER}
HEAD ${SHA_TESTER}
branch refs/heads/ticket/201-tester

`;

// Recorded `git diff --numstat` output of each worktree. A binary file has "-" counts.
const CODER_STAT = '10\t3\tsrc/a.ts\n5\t0\tsrc/b.ts\n-\t-\tpublic/icon.png\n';

/** The numstat record, under the path and under the folder name of each worktree. */
const NUMSTAT = {
  [CODER]: CODER_STAT,
  't201-coder': CODER_STAT,
  [TESTER]: '',
  't201-tester': '',
};

const sleep = async (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const byName = (list, name) => list.find((w) => w.name === name);
const counts = ({ dirtyFiles, added, deleted }) => ({ dirtyFiles, added, deleted });

void test('parseWorktrees reads the name, branch and commit of each worktree', () => {
  const list = parseWorktrees(PORCELAIN, NUMSTAT);
  const coder = byName(list, 't201-coder');
  const tester = byName(list, 't201-tester');
  assert.ok(coder, 'no t201-coder');
  assert.ok(tester, 'no t201-tester');
  assert.equal(coder.branch, 'ticket/201-coder');
  assert.equal(tester.branch, 'ticket/201-tester');
  assert.ok(coder.sha.length >= 7 && SHA_CODER.startsWith(coder.sha), coder.sha);
  assert.ok(tester.sha.length >= 7 && SHA_TESTER.startsWith(tester.sha), tester.sha);
});

void test('parseWorktrees counts the changed files and lines from numstat', () => {
  const list = parseWorktrees(PORCELAIN, NUMSTAT);
  assert.deepEqual(counts(byName(list, 't201-coder')), { dirtyFiles: 3, added: 15, deleted: 3 });
  assert.deepEqual(counts(byName(list, 't201-tester')), { dirtyFiles: 0, added: 0, deleted: 0 });
});

void test('parseWorktrees takes CRLF output and a worktree with no numstat entry', () => {
  const list = parseWorktrees(PORCELAIN.replaceAll('\n', '\r\n'), {});
  const coder = byName(list, 't201-coder');
  assert.equal(coder.branch, 'ticket/201-coder');
  assert.deepEqual([coder.dirtyFiles, coder.added, coder.deleted], [0, 0, 0]);
});

/** A private copy of the fixture. */
function fixtureCopy(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-server-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** The port in the address that the server prints. */
async function printedPort(child) {
  return new Promise((resolve, reject) => {
    let out = '';
    const fail = (why) => reject(new Error(`${why}; output: ${out}`));
    const timer = setTimeout(() => fail('no address with a port in 15 s'), 15e3);
    const read = (chunk) => {
      out += chunk;
      const port = /(?:127\.0\.0\.1|localhost):(?<port>\d+)/u.exec(out)?.groups.port;
      if (port && port !== '0') {
        clearTimeout(timer);
        resolve(Number(port));
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      fail(`the server exited with ${code}`);
    });
  });
}

/** Start the server on a free port. `t` stops it at the end of the test. */
async function serve(t, root) {
  const child = spawn(process.execPath, [WEBUI, '--root', root, '--port', '0', '--no-open'], { cwd: REPO });
  const exited = once(child, 'exit');
  // Registered before the removal of a fixture copy can matter: the removal retries.
  t.after(async () => {
    child.kill();
    await exited;
  });
  const port = await printedPort(child);
  return { port, url: `http://127.0.0.1:${port}` };
}

/** The models of an event stream, with the time each one arrived. */
async function events(t, url) {
  const abort = new AbortController();
  t.after(() => abort.abort());
  const response = await fetch(url, { signal: abort.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/u);
  const models = [];
  const read = async () => {
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text = (text + decoder.decode(chunk, { stream: true })).replaceAll('\r\n', '\n');
      const blocks = text.split('\n\n');
      text = blocks.pop();
      for (const block of blocks) {
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (data.startsWith('{')) {
          const model = JSON.parse(data);
          if (Array.isArray(model.runs)) {
            models.push({ at: Date.now(), model });
          }
        }
      }
    }
  };
  // The abort at the end of the test ends the read with an error. A stream that ends early fails a wait.
  void Promise.allSettled([read()]);
  return models;
}

/** The first value of `find` that is not undefined, within `ms`. */
async function within(ms, find, what) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    const found = find();
    if (found !== undefined) {
      return found;
    }
    assert.ok(Date.now() < end, `${what}: not within ${ms} ms`);
    await sleep(20);
  }
}

const costOf = (model, n) => model.run?.tickets.find((x) => x.n === n)?.costUsd;

/** Set the cost of ticket 201 in the state file of run p200. */
function setCost(root, cost) {
  const file = path.join(root, '.claude', 'swarm', 'p200.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.tickets['201'].cost = cost;
  writeFileSync(file, JSON.stringify(state));
}

void test('the first event of the fixture holds the full model', { timeout: 30e3 }, async (t) => {
  const { url } = await serve(t, 'skills/ticket-swarm/fixtures/webui');
  const models = await events(t, `${url}/events`);
  const { model } = await within(5000, () => models[0], 'first event');
  assert.deepEqual(model.runs.map((r) => r.key).toSorted(), ['p100', 'p200']);
  assert.ok(model.run, 'no selected run');
  for (const part of ['tickets', 'agents', 'failures', 'events', 'alerts', 'worktrees', 'usage']) {
    assert.ok(part in model.run, `no run.${part}`);
  }
});

void test('?key= selects the run', { timeout: 30e3 }, async (t) => {
  const { url } = await serve(t, FIXTURE);
  for await (const [key, tickets] of [
    ['p100', [101]],
    ['p200', [201, 202, 203]],
  ]) {
    const models = await events(t, `${url}/events?key=${key}`);
    const { model } = await within(5000, () => models[0], `first event of ${key}`);
    const numbers = new Set(model.run.tickets.map((x) => x.n));
    for (const n of tickets) {
      assert.ok(numbers.has(n), `${key} lacks ticket ${n}`);
    }
    assert.equal(numbers.has(101), key === 'p100');
  }
});

void test('a changed file reaches an open stream in under 2 s', { timeout: 30e3 }, async (t) => {
  const root = fixtureCopy(t);
  const { url } = await serve(t, root);
  const models = await events(t, `${url}/events?key=p200`);
  await within(5000, () => models[0], 'first event');
  await sleep(700);
  setCost(root, 123.5);
  await within(2000, () => models.find((m) => costOf(m.model, 201) === 123.5), 'the new cost');
});

void test('many changes give at most one event per 500 ms', { timeout: 30e3 }, async (t) => {
  const root = fixtureCopy(t);
  const { url } = await serve(t, root);
  const models = await events(t, `${url}/events?key=p200`);
  await within(5000, () => models[0], 'first event');
  await sleep(700);
  const before = models.length;
  const start = Date.now();
  for await (const k of loopWhile((at) => at < 20)) {
    const i = k + 1;
    setCost(root, 200 + i);
    await sleep(100);
  }
  await within(2000, () => models.find((m) => costOf(m.model, 201) === 220), 'the last cost');
  await sleep(600);
  const pushed = models.length - before;
  const most = Math.ceil((Date.now() - start) / 500) + 1;
  assert.ok(pushed <= most, `${pushed} events, at most ${most}`);
});

/** True when a TCP connection to `host:port` opens. */
async function reaches(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const end = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(1000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

void test('the server listens on 127.0.0.1 only', { timeout: 30e3 }, async (t) => {
  const { port } = await serve(t, FIXTURE);
  assert.equal(await reaches('127.0.0.1', port), true);
  const others = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i.family === 'IPv4' && i.address !== '127.0.0.1')
    .map((i) => i.address);
  for await (const host of ['::1', '127.0.0.2', ...others]) {
    assert.equal(await reaches(host, port), false, `${host} is open`);
  }
});

void test('the page and the orb engine are served with no network use', { timeout: 30e3 }, async (t) => {
  const { url } = await serve(t, FIXTURE);
  const page = await fetch(`${url}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/u);
  const html = await page.text();
  const remote = /(?:\bsrc\s*=|<link\b[^>]*\bhref\s*=|@import|url\(|\bfrom|\bimport\()\s*["']?(?:https?:)?\/\//iu;
  assert.doesNotMatch(html, remote);
  const links = html.matchAll(/<link\b[^>]*\bhref="(?<href>[^"]+\.css)"/gu);
  const styles = await Promise.all(
    Array.from(links, async ({ groups }) => {
      const sheet = await fetch(new URL(groups.href, `${url}/`));
      assert.equal(sheet.status, 200, groups.href);
      return sheet.text();
    }),
  );
  const css = styles.join('\n');
  // Both themes follow the system, and the motion preference is read.
  assert.match(css, /prefers-color-scheme|color-scheme:\s*light dark/u);
  assert.match(css, /prefers-reduced-motion/u);
  assert.doesNotMatch(css, remote);

  const orbs = await fetch(`${url}/orbs.js`);
  assert.equal(orbs.status, 200);
  assert.match(orbs.headers.get('content-type'), /javascript/u);
  const engine = await orbs.text();
  assert.ok(engine.length > 1000, 'the orb engine is empty');
  assert.doesNotMatch(engine, /(?:\bfrom|\bimport\()\s*["']https?:/u);
});
