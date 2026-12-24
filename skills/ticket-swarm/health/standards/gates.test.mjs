import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GATE_EXAMPLES, GATE_PATTERNS, cheatingChecks, gateExamples } from './cheating.mjs';
import { PACKS } from '../stacks.mjs';

const KINDS = ['format', 'lint', 'tests'];

void test('every gate a verified standards pack runs counts as that gate', () => {
  for (const pack of PACKS.filter((one) => one.verified && one.checks)) {
    for (const kind of KINDS.filter((one) => pack.checks[one])) {
      const parts = pack.checks[kind].split(/&&|\|\||;|\|/u).map((part) => part.trim());
      assert.ok(
        parts.some((part) => GATE_PATTERNS[kind].test(part)),
        `${pack.id} ${kind}: ${pack.checks[kind]}`,
      );
    }
  }
});

void test('every example Health gives counts as the gate it is given for', () => {
  for (const [file, examples] of GATE_EXAMPLES) {
    for (const [kind, command] of Object.entries(examples)) {
      assert.ok(GATE_PATTERNS[kind].test(command), `${file} ${kind}: ${command}`);
    }
  }
});

void test('a format command does not pass as a linter', () => {
  assert.equal(GATE_PATTERNS.lint.test('golangci-lint fmt --diff'), false);
  assert.equal(GATE_PATTERNS.lint.test('golangci-lint run ./...'), true);
  assert.equal(GATE_PATTERNS.format.test('golangci-lint fmt'), false);
  assert.equal(GATE_PATTERNS.format.test('clang-format -i src/a.cpp'), false);
});

void test('a mixed repo gets an example for each of its languages', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-gates-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(gateExamples(root, ['format']), ['prettier --check .']);
  writeFileSync(path.join(root, 'Cargo.toml'), '[package]\n');
  writeFileSync(path.join(root, 'package.json'), '{}\n');
  assert.deepEqual(gateExamples(root, ['format', 'tests']), [
    'cargo fmt --all --check',
    'prettier --check .',
    'cargo test',
    'node --test',
  ]);
  assert.deepEqual(gateExamples(root, ['types']), ['tsc --noEmit']);
});

void test('clippy that lets warnings through is not a strict lint', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-clippy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const board = (lint) =>
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { checks: [lint] } }));
  const row = () => cheatingChecks.find((one) => one.id === 'lint-strict').run(root, {});
  board('cargo clippy --all-targets');
  assert.equal(row().status, 'fail');
  assert.match(row().detail, /add -- -D warnings: cargo clippy --all-targets/u);
  assert.deepEqual(row().fix, { open: 'docs/agents/board.json' });
  board('cargo clippy --all-targets -- -D warnings');
  assert.equal(row().status, 'pass');
});
