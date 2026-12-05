// This repo carries no suppression: none in a file, and none moved into the lint config or the lint command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const scanner = path.join(root, 'skills/ticket-swarm/health/suppressions.mjs');
const oxlint = path.join(root, 'node_modules/oxlint/bin/oxlint');

const readJson = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));

/** The severity of a rule or category setting, which is either `severity` or `[severity, options]`. */
const severity = (setting) => (Array.isArray(setting) ? setting[0] : setting);
const FAILING = new Set(['error', 'deny', 2]);

/** The settings of a `rules` or `categories` object that do not fail the lint, as `name=severity`. */
function lowered(settings = {}) {
  return Object.entries(settings)
    .filter(([, setting]) => !FAILING.has(severity(setting)))
    .map(([name, setting]) => `${name}=${severity(setting)}`);
}

/** The config oxlint really applies at the repo root. */
const effectiveConfig = () =>
  JSON.parse(execFileSync(process.execPath, [oxlint, '--print-config'], { cwd: root, encoding: 'utf8' }));

test('the suppression scanner finds nothing in this repo', () => {
  const run = spawnSync(process.execPath, [scanner, root], { encoding: 'utf8' });
  assert.equal(run.stdout, '');
  assert.equal(run.status, 0, run.stderr);
});

test('.oxlintrc.json turns no rule off or down', () => {
  const config = readJson('.oxlintrc.json');
  const blocks = [config, ...(config.overrides ?? [])];
  assert.deepEqual(
    blocks.flatMap((block) => lowered(block.rules).concat(lowered(block.categories))),
    [],
  );
  for (const category of ['correctness', 'suspicious', 'perf']) {
    assert.ok(FAILING.has(severity(config.categories?.[category])), `category ${category} fails the lint`);
  }
  assert.deepEqual(lowered(effectiveConfig().rules), []);
});

test('no-await-in-loop applies', () => {
  assert.equal(severity(effectiveConfig().rules['no-await-in-loop']), 'deny');
});

test('the vitest plugin is not enabled', () => {
  const config = readJson('.oxlintrc.json');
  const plugins = [config, ...(config.overrides ?? []), effectiveConfig()].flatMap((block) => block.plugins ?? []);
  assert.deepEqual(
    plugins.filter((plugin) => plugin.includes('vitest')),
    [],
  );
});

test('no suppression moved into another lint config or an ignore list', () => {
  const config = readJson('.oxlintrc.json');
  assert.deepEqual(config.ignorePatterns, ['skills/ticket-swarm/vendor/**']);
  assert.equal(config.extends, undefined);
  const configs = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 ** 2 })
    .split('\0')
    .filter((file) => !/(?:^|\/)(?:fixtures|vendor)\//u.test(file))
    .filter((file) => /(?:^|\/)(?:\.oxlintrc[^/]*|oxlint\.config\.[^/]+|\.eslintignore)$/u.test(file));
  assert.deepEqual(configs, ['.oxlintrc.json']);
});

test('the lint command denies warnings and lowers no rule', () => {
  const command = readJson('package.json').scripts['check:lint'];
  assert.match(command, /(?:^|\s)--deny-warnings(?:\s|$)/u);
  assert.doesNotMatch(command, /\s(?:-A|--allow|-W|--warn|--ignore-pattern|--ignore-path)(?:[\s=]|$)/u);
  for (const dir of ['bin', 'skills', 'agents']) {
    assert.match(command, new RegExp(`\\s${dir}(?:\\s|$)`, 'u'));
  }
});
