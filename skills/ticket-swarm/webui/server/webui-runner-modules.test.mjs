// A runner module a page imports is served at the path the browser resolves it to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './webui-server.mjs';

const V2 = path.join(import.meta.dirname, '..', 'v2');
const RUNNER = path.join(import.meta.dirname, '..', '..', 'runner');
const IMPORT = /from\s+'(?<spec>(?:\.\.\/)+runner\/[^']+)'/gu;
const RUNNER_IMPORT = /from\s+'(?<spec>\.{1,2}\/[^']+)'/gu;

// Every runner path a v2 browser module imports, as the browser resolves it from `/v2/<dir>/<file>`.
const browserPaths = () => {
  const found = new Set();
  const files = readdirSync(V2, { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  for (const file of files) {
    const text = readFileSync(path.join(V2, file), 'utf8');
    const from = path.posix.dirname(`/v2/${file}`);
    for (const { groups } of text.matchAll(IMPORT)) {
      const route = path.posix.resolve(from, groups.spec);
      if (route.startsWith('/runner/')) found.add(route);
    }
  }
  return [...found].toSorted();
};

// The runner modules the pages reach, including the ones a reached module imports or re-exports in turn.
const reachablePaths = () => {
  const seen = new Set();
  const queue = [...browserPaths()];
  while (queue.length > 0) {
    const route = queue.pop();
    if (seen.has(route)) continue;
    seen.add(route);
    const text = readFileSync(path.join(RUNNER, route.slice('/runner/'.length)), 'utf8');
    for (const { groups } of text.matchAll(RUNNER_IMPORT)) {
      const next = path.posix.resolve(path.posix.dirname(route), groups.spec);
      if (next.startsWith('/runner/')) queue.push(next);
    }
  }
  return [...seen].toSorted();
};

test('the page imports at least the ladder and the pipeline shape from the runner', () => {
  const paths = reachablePaths();
  assert.ok(paths.some((p) => p.endsWith('/ladder.mjs')));
  assert.ok(paths.some((p) => p.endsWith('/pipeline-shape.mjs')));
});

test('the server serves each runner module a page imports as JavaScript', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'webui-runner-modules-'));
  const server = await startServer({ root: home, port: 0, home });
  t.after(() => {
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  await server.loaded?.();
  const url = server.url.replace(/\/$/u, '');
  const served = await Promise.all(
    browserPaths().map(async (route) => {
      const res = await fetch(`${url}${route}`);
      return { route, status: res.status, type: res.headers.get('content-type') ?? '', text: await res.text() };
    }),
  );
  for (const { route, status, type, text } of served) {
    assert.equal(status, 200, `${route} is served`);
    assert.match(type, /javascript/u, `${route} is JavaScript`);
    assert.match(text, /export /u, `${route} is a module`);
  }
});
