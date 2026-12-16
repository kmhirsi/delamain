// Unit tests for config.mjs: the globs of a census config, its exclusions, and reading the config file.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { configOf, excludeOf, globToRegExp } from './config.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'ui-census-config-'));
after(() => rmSync(dir, { recursive: true, force: true }));

describe('globToRegExp', () => {
  test('matches a path exactly, with dots literal', () => {
    const re = globToRegExp('docs/mock.html');
    assert.ok(re.test('docs/mock.html'));
    assert.ok(!re.test('docs/mockXhtml'));
    assert.ok(!re.test('x/docs/mock.html'));
  });

  test('stops a star at a folder', () => {
    const re = globToRegExp('src/*.css');
    assert.ok(re.test('src/a.css'));
    assert.ok(!re.test('src/deep/a.css'));
  });

  test('lets a double star cross folders', () => {
    const re = globToRegExp('docs/**');
    assert.ok(re.test('docs/a/b/c.html'));
    assert.ok(!re.test('src/docs/a.html'));
    assert.ok(globToRegExp('**/agent-test-dom.mjs').test('skills/x/agent-test-dom.mjs'));
  });

  test('takes a question mark as one character within a folder', () => {
    const re = globToRegExp('a?.css');
    assert.ok(re.test('ab.css'));
    assert.ok(!re.test('a/.css'));
    assert.ok(!re.test('abc.css'));
  });

  test('takes regex characters in a path as text', () => {
    const re = globToRegExp('a+(b).css');
    assert.ok(re.test('a+(b).css'));
    assert.ok(!re.test('aab.css'));
  });
});

describe('excludeOf', () => {
  test('turns each exclude line into a regular expression of its match', () => {
    const list = excludeOf({ exclude: [{ match: 'mocks/**', reason: 'x' }, { match: '*.svg' }] });
    assert.equal(list.length, 2);
    assert.ok(list[0].test('mocks/a.png'));
    assert.ok(list[1].test('logo.svg'));
  });

  test('is empty without exclude lines', () => {
    assert.deepEqual(excludeOf({}), []);
  });
});

describe('configOf', () => {
  test('reads ui-census.json of a root', () => {
    writeFileSync(path.join(dir, 'ui-census.json'), JSON.stringify({ baseline: { literal: 3 } }));
    assert.deepEqual(configOf(dir), { baseline: { literal: 3 } });
  });

  test('reads another file when given its name', () => {
    writeFileSync(path.join(dir, 'other.json'), '{"exclude":[]}');
    assert.deepEqual(configOf(dir, 'other.json'), { exclude: [] });
  });

  test('is empty when the file is missing or not JSON', () => {
    assert.deepEqual(configOf(dir, 'missing.json'), {});
    writeFileSync(path.join(dir, 'bad.json'), '{ nope');
    assert.deepEqual(configOf(dir, 'bad.json'), {});
  });
});
