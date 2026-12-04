// The `search-use` health check (#132): how much the agent runs of the last 7 days used code search, from the
// `tools` of the records of `usage.jsonl`.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from './index.mjs';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const SEARCH = 'mcp__cocoindex-code__search';

/** One record of an agent run, `age` ms old; no `tools` when it is undefined. */
const record = (tools, age = HOUR) => ({
  t: new Date(Date.now() - age).toISOString(),
  key: 'p1',
  ticket: 1,
  role: 'coder',
  model: 'haiku',
  effort: 'medium',
  costUsd: 1,
  usage: { input: 1, output: 1 },
  ...(tools ? { tools } : {}),
});

/** `n` records with these tools. */
const times = (n, tools) => Array.from({ length: n }, () => record(tools));

const exec = () => {
  throw new Error('the check starts no program');
};

/** The outcome of the check in a temporary repo with these records; no `usage.jsonl` when `records` is null. */
function check(t, records) {
  const root = mkdtempSync(path.join(tmpdir(), 'search-use-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  if (records) {
    const dir = path.join(root, '.claude', 'swarm');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'usage.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  }
  const { checks } = runChecks({ root, exec, only: 'search-use' });
  assert.equal(checks.length, 1, 'there is one search-use check');
  return checks[0];
}

void test('search-use is a check of the search group that does not block', (t) => {
  const outcome = check(t, times(1, { [SEARCH]: 1 }));
  assert.equal(outcome.id, 'search-use');
  assert.equal(outcome.group, 'search');
  assert.equal(outcome.blocking, false);
});

void test('the detail gives the share of runs with search, the search calls and the Grep and Glob counts', (t) => {
  const outcome = check(t, [
    record({ [SEARCH]: 3, Grep: 2, Read: 9 }),
    record({ mcp__plugin_cocoindex__find: 4, Glob: 1 }, 2 * DAY),
    record({ Grep: 5, Glob: 6, mcp__other__search: 7 }, 3 * DAY),
    record({ Bash: 1 }, 6 * DAY),
  ]);
  assert.equal(outcome.detail, 'search used in 50% of agent runs, 7 calls in 7 d; Grep 7, Glob 7');
  assert.equal(outcome.status, 'pass');
});

void test('records older than 7 days are not counted', (t) => {
  const outcome = check(t, [
    record({ [SEARCH]: 2, Grep: 1 }),
    record({ Read: 1 }),
    record({ [SEARCH]: 50, Grep: 60, Glob: 70 }, 8 * DAY),
  ]);
  assert.equal(outcome.detail, 'search used in 50% of agent runs, 2 calls in 7 d; Grep 1, Glob 0');
});

void test('search in exactly 20% of the runs passes', (t) => {
  const outcome = check(t, [...times(1, { [SEARCH]: 1 }), ...times(4, { Grep: 1 })]);
  assert.match(outcome.detail, /^search used in 20% /u);
  assert.equal(outcome.status, 'pass');
});

void test('search in under 20% of the runs warns', (t) => {
  const outcome = check(t, [...times(1, { [SEARCH]: 30 }), ...times(5, { Grep: 1 })]);
  assert.equal(outcome.detail, 'search used in 17% of agent runs, 30 calls in 7 d; Grep 5, Glob 0');
  assert.equal(outcome.status, 'warn');
});

void test('no search at all warns and does not fail', (t) => {
  const outcome = check(t, times(3, { Glob: 2 }));
  assert.equal(outcome.detail, 'search used in 0% of agent runs, 0 calls in 7 d; Grep 0, Glob 6');
  assert.equal(outcome.status, 'warn');
});

void test('with no usage.jsonl the check skips', (t) => {
  assert.equal(check(t, null).status, 'skip');
});

void test('with no record that has tools the check skips', (t) => {
  assert.equal(check(t, times(3)).status, 'skip');
});
