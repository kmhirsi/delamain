// The slow tests of this subject are in health.e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS } from '../registry.mjs';
import { trackerChecks } from '../runtime/tracker.mjs';
const LABELS = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const FIELDS = {
  status: ['Backlog', 'Ready', 'In progress', 'In review', 'Done'],
  planned: ['Tier 3', 'Tier 2', 'Tier 1', 'Human', 'Parent'],
};

const CONFIG = {
  owner: 'acme',
  number: 9,
  repo: 'acme/widget',
  projectId: 'PVT_acme',
  fields: {
    status: {
      id: 'F_status',
      options: Object.fromEntries(FIELDS.status.map((s) => [s, `s-${s}`])),
    },
    planned: {
      id: 'F_planned',
      options: Object.fromEntries(FIELDS.planned.map((s) => [s, `p-${s}`])),
    },
    rounds: { id: 'F_rounds' },
    cost: { id: 'F_cost' },
  },
  swarm: {},
};

const FILES = {
  'CLAUDE.md': '# Widget\n\nShort agent notes. Start with docs/MAP.md.\n',
  'docs/MAP.md': '# Map\n\n- `src/features/alpha`: first.\n- `src/features/beta`: second.\n',
  'src/features/alpha/alpha.md': '# Alpha\n',
  'src/features/beta/beta.md': '# Beta\n',
  'GLOSSARY.md': '# Glossary\n\n**Widget**: a thing.\n',
  'docs/adr/0001-first.md': '# First decision\n',
  'docs/agents/coding-standards.md': '# Coding standards\n',
  'docs/agents/triage-labels.md': `# Triage labels\n\n${LABELS.map((l) => `| \`${l}\` | \`${l}\` |`).join('\n')}\n`,
  '.mcp.json': JSON.stringify({ mcpServers: { search: { command: 'search', args: ['mcp'] } } }),
};

/** A temporary repo. `files` replaces files (null removes one); `config` is the board.json, null for none. */
function repo(t, { files = {}, config = CONFIG } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const board = config ? { 'docs/agents/board.json': JSON.stringify(config) } : {};
  for (const [name, text] of Object.entries({ ...FILES, ...board, ...files })) {
    if (text !== null) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  }
  return root;
}

const failure = (message) => Object.assign(new Error(message), { code: 1, status: 1, out: '', stderr: message });

void test('CHECKS lists each check with the fields of the seam and a unique id', () => {
  assert.ok(CHECKS.length >= 11);
  for (const c of CHECKS) {
    assert.equal(typeof c.id, 'string');
    assert.equal(typeof c.group, 'string');
    assert.equal(typeof c.title, 'string');
    assert.equal(typeof c.blocking, 'boolean');
    assert.equal(typeof c.run, 'function');
  }
  assert.equal(new Set(CHECKS.map((c) => c.id)).size, CHECKS.length);
});

// The GitHub API budget card. Each test takes a time hours after the one before, so no cached answer carries over.
let apiTime = Date.now();
const nextTime = () => (apiTime += 3 * 3600e3);

const apiCheck = () => {
  const check = trackerChecks.find((c) => c.title === 'GitHub API');
  assert.ok(check, 'a tracker check titled "GitHub API"');
  return check;
};

/** A reset at 14:37 local time, in epoch seconds. */
const RESET = new Date(2027, 0, 5, 14, 37).getTime() / 1000;
const RESET_TEXT = /(?:\b14|\b0?2)[:.h]37/u;

const budget = (used, limit = 5000) => ({ limit, used, remaining: limit - used, reset: RESET });

/** A fake `exec` that answers `rate_limit` with these budgets and counts the calls. */
function rateLimit({ core = budget(2500), graphql = budget(2500) } = {}) {
  const calls = [];
  const exec = (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (!line.includes('rate_limit')) {
      return '';
    }
    calls.push(line);
    return JSON.stringify({ resources: { core, graphql }, rate: core });
  };
  return { calls, exec };
}

const apiOutcome = (t, budgets) => apiCheck().run(repo(t), { exec: rateLimit(budgets).exec, now: () => nextTime() });

void test('the GitHub API card is in the tracker group and shows both budgets', (t) => {
  assert.equal(apiCheck().group, 'tracker');
  const outcome = apiOutcome(t, { core: budget(1234), graphql: budget(2345, 4800) });
  assert.equal(outcome.status, 'pass');
  for (const value of [1234, 5000, 2345, 4800]) {
    assert.match(JSON.stringify(outcome), new RegExp(String.raw`\b${value}\b`, 'u'));
  }
});

for (const name of ['core', 'graphql']) {
  void test(`the GitHub API check warns above 80% of ${name}`, (t) => {
    const outcome = apiOutcome(t, { [name]: budget(4250) });
    assert.equal(outcome.status, 'warn');
    assert.match(outcome.detail, RESET_TEXT);
  });

  void test(`the GitHub API check fails when ${name} is spent`, (t) => {
    const outcome = apiOutcome(t, { [name]: budget(5000) });
    assert.equal(outcome.status, 'fail');
    assert.match(outcome.detail, RESET_TEXT);
  });
}

void test('the GitHub API check reads rate_limit at most once a minute', (t) => {
  const root = repo(t);
  const { calls, exec } = rateLimit();
  const check = apiCheck();
  const start = nextTime();
  const at = (ms) => check.run(root, { exec, now: () => start + ms });
  assert.equal(at(0).status, 'pass');
  assert.equal(at(30e3).status, 'pass');
  assert.equal(calls.length, 1);
  at(61e3);
  assert.equal(calls.length, 2);
});

for (const [why, message] of [
  ['there is no gh login', 'To get started with GitHub CLI, please run: gh auth login'],
  ['rate_limit fails', 'gh: Server Error (HTTP 500)'],
]) {
  const exec = () => {
    throw failure(message);
  };
  void test(`the GitHub API check is skipped, and says so, when ${why}`, (t) => {
    const outcome = apiCheck().run(repo(t), { exec, now: () => nextTime() });
    assert.equal(outcome.status, 'skip');
    assert.match(outcome.detail, /gh\b|rate.?limit|login/iu);
  });
}
