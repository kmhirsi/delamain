import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cheatingChecks } from './cheating.mjs';
import { acceptRules, LINT_REASONS, reopenRule, turnOnRule } from './lint-rules.mjs';

const CONFIG = `{
  // The rules of the game
  "categories": { "restriction": "error", "style": "error" },
  "rules": {
    "eslint/no-magic-numbers": "off",
    "import/no-named-export": "off",
    "max-len": ["warn", { "max": 100 }]
  },
  "overrides": [{ "files": ["tools/**"], "rules": { "eslint/no-console": "off" } }]
}
`;
const CONSOLE = 'eslint/no-console off (override tools/**)';

function repo(t, files = { '.oxlintrc.json': CONFIG }) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-lint-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const all = { 'package.json': '{"scripts":{"lint":"oxlint --deny-warnings ."}}', ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

const rowOf = (root) => cheatingChecks.find((one) => one.id === 'lint-strict').run(root, {});
const states = (root) => Object.fromEntries((rowOf(root).rules ?? []).map((one) => [one.id, one.state]));

test('a rule that is off waits for a reason, except one whose opposite is on', (t) => {
  const row = rowOf(repo(t));
  assert.equal(row.status, 'warn');
  assert.deepEqual(row.fix, { open: '.oxlintrc.json' });
  assert.match(row.detail, /^4 rules are off or weaker, 1 left out: the opposite rule is on, 3 waiting for a reason/u);
  assert.deepEqual(
    row.rules.map((one) => [one.id, one.state, one.opposite]),
    [
      ['eslint/no-magic-numbers off', 'open', undefined],
      ['import/no-named-export off', 'left', 'import/no-default-export'],
      ['max-len warn', 'open', undefined],
      [CONSOLE, 'open', undefined],
    ],
  );
});

test('two opposite rules that are both off both wait for a reason', (t) => {
  const rules = { 'import/no-named-export': 'off', 'import/no-default-export': 'off' };
  const root = repo(t, { '.oxlintrc.json': JSON.stringify({ categories: { restriction: 'error' }, rules }) });
  assert.deepEqual(Object.values(states(root)), ['open', 'open']);
});

test('the row passes when each rule has a reason, and a change of the rule asks again', (t) => {
  const root = repo(t);
  acceptRules(root, ['eslint/no-magic-numbers off', 'max-len warn'], ' Game numbers\n are the design ', '2026-12-28');
  assert.match(rowOf(root).detail, /2 with a reason you accepted, 1 left out.*, 1 waiting for a reason/u);
  acceptRules(root, [CONSOLE], 'Tools print', '2026-12-28');
  assert.equal(rowOf(root).status, 'pass');
  const saved = JSON.parse(readFileSync(path.join(root, LINT_REASONS), 'utf8'));
  assert.equal(saved.length, 3);
  assert.deepEqual(
    saved.find((one) => one.id.startsWith('eslint/no-magic')),
    { id: 'eslint/no-magic-numbers off', reason: 'Game numbers are the design', at: '2026-12-28' },
  );
  writeFileSync(path.join(root, '.oxlintrc.json'), CONFIG.replace('tools/**', '**'));
  assert.equal(rowOf(root).status, 'warn', 'the rule is off in more files than the reason was given for');
  reopenRule(root, 'max-len warn');
  assert.equal(states(root)['max-len warn'], 'open');
  assert.throws(() => reopenRule(root, 'max-len warn'), { status: 400 });
});

test('an empty reason, a rule that is not in the config and a broken file are refused', (t) => {
  const root = repo(t);
  assert.throws(() => acceptRules(root, ['max-len warn'], '  ', ''), /Say why/u);
  assert.throws(() => acceptRules(root, [], 'Why', ''), /Name a rule/u);
  assert.throws(() => acceptRules(root, ['no-var off'], 'Why', ''), /not in the lint config/u);
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, LINT_REASONS), '{');
  assert.throws(() => acceptRules(root, ['max-len warn'], 'Why', ''), /cannot be read/u);
  assert.match(rowOf(root).detail, /no reason counts/u);
});

test('turning a rule on changes its level in the config and nothing else', (t) => {
  const root = repo(t);
  const text = () => readFileSync(path.join(root, '.oxlintrc.json'), 'utf8');
  turnOnRule(root, 'max-len warn');
  assert.equal(text(), CONFIG.replace('"warn"', '"error"'));
  turnOnRule(root, CONSOLE);
  assert.equal(text(), CONFIG.replace('"warn"', '"error"').replace('no-console": "off"', 'no-console": "error"'));
  assert.throws(() => turnOnRule(root, CONSOLE), /cannot turn on/u);
  const script = repo(t, { 'eslint.config.mjs': "export default [{ rules: { 'no-var': 0, eqeqeq: 'off' } }];\n" });
  turnOnRule(script, 'no-var 0');
  assert.equal(
    readFileSync(path.join(script, 'eslint.config.mjs'), 'utf8'),
    "export default [{ rules: { 'no-var': 'error', eqeqeq: 'off' } }];\n",
  );
  const biome = repo(t, { 'biome.json': '{ "linter": { "enabled": false } }' });
  turnOnRule(biome, 'linter disabled');
  assert.equal(readFileSync(path.join(biome, 'biome.json'), 'utf8'), '{ "linter": { "enabled": true } }');
});
