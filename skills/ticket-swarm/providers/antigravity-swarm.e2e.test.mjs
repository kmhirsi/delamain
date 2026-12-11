// One ticket end to end on the Antigravity Provider, with a faked `agy`, faked tracker and a temporary repo.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../runner/interface-commands.mjs';
import { agyPermissions } from './antigravity.mjs';
import {
  N,
  OPTIONS,
  NEON_RUN_USD,
  git,
  makeRepo,
  configOf,
  denyRules,
  flag,
  runTicket,
} from '../fixtures/antigravity-swarm-harness.mjs';

void test(
  'a ticket completes on the faked agy, with each agent started with the Antigravity flags',
  OPTIONS,
  async (t) => {
    const { runs, log, state, home } = await runTicket(t, 'Sonnet');
    assert.equal(state.provider, 'antigravity', log);
    assert.equal(state.tickets[N].phase, 'done', log);
    assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester'], log);
    for (const r of runs) {
      const why = `${r.role}: ${r.args.join(' ')}`;
      assert.equal(flag(r.args, '--input-format'), 'stream-json', why);
      assert.equal(flag(r.args, '--output-format'), 'stream-json', why);
      assert.equal(flag(r.args, '--model'), 'gemini-4-neon', why);
      assert.equal(flag(r.args, '--effort'), 'medium', why);
      assert.ok(r.schema && typeof r.schema === 'object', `${why}: a JSON schema for the result`);
      assert.match(flag(r.args, '--agent') ?? '', new RegExp(r.role, 'u'), why);
      assert.ok(
        r.defs.some((f) => f.includes(r.role)),
        `${r.role}: its definition is in .agents/agents/ when it starts (${r.defs.join(', ')})`,
      );
      assert.ok(!r.args.some((a) => /^--sandbox/iu.test(a)), `${why}: no sandbox flag`);
      assert.doesNotMatch(JSON.stringify(r.settings ?? ''), /sandbox\?"\s*:\s*true/iu, `${why}: no sandbox`);
      assert.ok(
        r.args.includes('--dangerously-skip-permissions') ||
          /always-proceed|turbo/iu.test(JSON.stringify(r.settings ?? '')),
        `${why}: turbo`,
      );
      const deny = denyRules(r.settings);
      for (const rule of agyPermissions(`swarm-${r.role}`).deny) {
        assert.ok(deny.includes(rule), `${r.role}: the run refuses ${rule}`);
      }
      const line = JSON.parse(r.stdin.trim().split(/\r?\n/u)[0]);
      assert.equal(line.event, 'user', `${r.role}: the prompt goes on stdin as a stream-json user event`);
      assert.equal(typeof line.message?.content, 'string');
      assert.ok(line.message.content.length > 0);
    }
    assert.ok(
      !readdirSync(home).some((f) => /gemini|agy|antigravity/iu.test(f)),
      `no user settings written: ${readdirSync(home).join(', ')}`,
    );
  },
);

void test('the effort is lowered to the highest the model offers', OPTIONS, async (t) => {
  process.env.SWARM_EFFORT = 'xhigh';
  t.after(() => Reflect.deleteProperty(process.env, 'SWARM_EFFORT'));
  const { runs, log, state } = await runTicket(t, 'Opus');
  assert.equal(state.tickets[N].phase, 'done', log);
  const coder = runs.find((r) => r.role === 'coder');
  assert.equal(flag(coder.args, '--model'), 'gemini-4-carbon');
  assert.equal(flag(coder.args, '--effort'), 'high', 'Carbon offers up to high');
});

void test('generated files never appear in a commit', OPTIONS, async (t) => {
  const { root, log, state } = await runTicket(t, 'Sonnet');
  assert.equal(state.tickets[N].phase, 'done', log);
  const files = new Set(git(root, 'log', '--all', '--name-only', '--format=').split(/\r?\n/u).filter(Boolean));
  assert.deepEqual([...files].toSorted(), ['.gitignore', 'source.test.js', 'source.txt']);
});

void test('the run records tokens and an estimated cost', OPTIONS, async (t) => {
  const { root, log, state } = await runTicket(t, 'Sonnet');
  assert.equal(state.tickets[N].phase, 'done', log);
  const records = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((l) => JSON.parse(l));
  assert.ok(records.length >= 3);
  for (const rec of records) {
    assert.equal(rec.costEstimate, true);
    assert.ok(Math.abs(rec.costUsd - NEON_RUN_USD) < 1e-6, `${rec.role}: ${rec.costUsd}`);
    assert.match(JSON.stringify(rec.usage), /1000000/u, `${rec.role}: tokens recorded`);
    assert.match(JSON.stringify(rec.usage), /100000\b/u, `${rec.role}: output tokens recorded`);
  }
  assert.ok(Math.abs(state.tickets[N].cost - NEON_RUN_USD * records.length) < 1e-6, String(state.tickets[N].cost));
});

void test('without agy installed, the run is refused with how to set its path', (t) => {
  const root = makeRepo(t);
  const before = { PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA };
  process.env.PATH =
    process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  process.env.LOCALAPPDATA = path.join(root, 'empty');
  t.after(() => Object.assign(process.env, before));
  const cfg = configOf(root, { agyBin: undefined });
  assert.throws(
    () => new Swarm(cfg, `t${N}`, 'base', { provider: 'antigravity' }),
    (err) => /AGY_BIN/u.test(err.message) && /agyBin/u.test(err.message),
  );
});
