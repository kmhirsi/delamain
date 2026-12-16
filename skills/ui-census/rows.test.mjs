// Unit tests for rows.mjs: reading an explorer's answer, checking its rows against the shard, and checking a folder of shards.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { checkAll, checkRows, linesOf } from './rows.mjs';

const dirs = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const row = (id, extra = {}) => ({ id, verdict: 'ok', what: 'a thing', ...extra });

describe('linesOf', () => {
  test('keeps the JSON lines and leaves the text around them', () => {
    const text = 'Here you go:\n```json\n{"id":"a"}\n```\n  {"id":"b"}  \nDone.';
    assert.deepEqual(linesOf(text), [{ id: 'a' }, { id: 'b' }]);
  });

  test('keeps a broken line as invalid', () => {
    assert.deepEqual(linesOf('{"id": "a"'), [{ invalid: '{"id": "a"' }]);
  });

  test('is empty for an answer with no JSON', () => {
    assert.deepEqual(linesOf('nothing here'), []);
  });
});

describe('checkRows', () => {
  const one = { items: ['a', 'b'] };

  test('accepts a valid row for each item', () => {
    const result = checkRows(one, [row('a'), row('b', { verdict: 'variant' })]);
    assert.equal(result.rows.length, 2);
    assert.deepEqual([result.missing, result.unknown, result.invalid, result.missed], [[], [], [], []]);
  });

  test('reports a missing item', () => {
    const result = checkRows(one, [row('a')]);
    assert.deepEqual(result.missing, ['b']);
  });

  test('reports an unknown id, and still wants the item', () => {
    const result = checkRows(one, [row('a'), row('zzz')]);
    assert.deepEqual(result.unknown, ['zzz']);
    assert.deepEqual(result.missing, ['b']);
  });

  test('reports an invalid verdict, a row with no what, and a row with no id', () => {
    const result = checkRows(one, [
      row('a', { verdict: 'great' }),
      row('b', { what: '' }),
      { verdict: 'ok', what: 'x' },
      { invalid: '{x' },
    ]);
    assert.equal(result.invalid.length, 4);
    assert.deepEqual(result.missing, ['a', 'b']);
  });

  test('wants a duplicate to say what it copies', () => {
    assert.equal(checkRows(one, [row('a', { verdict: 'duplicate' })]).invalid.length, 1);
    const named = checkRows(one, [row('a', { verdict: 'duplicate', sameAs: 'b' })]);
    assert.deepEqual(named.invalid, []);
    assert.equal(named.rows.length, 1);
  });

  test('sets aside a missed line, which is not a row', () => {
    const result = checkRows(one, [row('a'), row('b'), { missed: 'x.css:3', what: 'a toast' }]);
    assert.deepEqual(result.missed, [{ missed: 'x.css:3', what: 'a toast' }]);
    assert.deepEqual(result.missing, []);
  });

  test('keeps the last row of an id given twice', () => {
    const result = checkRows(one, [row('a', { what: 'first' }), row('a', { what: 'second' }), row('b')]);
    assert.equal(result.rows.find((r) => r.id === 'a').what, 'second');
  });
});

function folderOf(shards, answers) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-census-rows-'));
  dirs.push(dir);
  writeFileSync(path.join(dir, 'shards.json'), JSON.stringify({ shards, uncovered: [] }));
  for (const [name, text] of Object.entries(answers)) {
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const lines = (...list) => list.map((line) => JSON.stringify(line)).join('\n');

test('collects labels and retries what is missing', () => {
  const dir = folderOf([{ id: 'shard-01', items: ['a', 'b'] }], {
    'shard-01.rows.jsonl': lines(row('a'), row('zzz')),
  });
  const result = checkAll(dir);
  assert.deepEqual(
    result.labels.map((label) => label.id),
    ['a'],
  );
  assert.deepEqual(result.retry, [{ shard: 'shard-01', items: ['b'], why: '0 invalid, 1 unknown' }]);
  assert.equal(result.answered, 1);
  assert.equal(result.shards, 1);
});

describe('checkAll', () => {
  test('sends back the whole shard when there is no answer file', () => {
    const dir = folderOf([{ id: 'shard-01', items: ['a', 'b'] }], {});
    const result = checkAll(dir);
    assert.deepEqual(result.retry, [{ shard: 'shard-01', items: ['a', 'b'], why: 'no answer' }]);
    assert.equal(result.answered, 0);
    assert.equal(result.missRate, 0);
  });

  test('counts the share of answered shards with a missed line', () => {
    const dir = folderOf(
      [
        { id: 'shard-01', items: ['a'] },
        { id: 'shard-02', items: ['b'] },
        { id: 'shard-03', items: ['c'] },
      ],
      {
        'shard-01.rows.jsonl': lines(row('a'), { missed: 'x.css:1', what: 'toast' }),
        'shard-02.rows.jsonl': lines(row('b')),
      },
    );
    const result = checkAll(dir);
    assert.equal(result.missRate, 0.5);
    assert.deepEqual(result.missed, [{ shard: 'shard-01', missed: 'x.css:1', what: 'toast' }]);
    assert.equal(result.labels.length, 2);
    assert.equal(result.retry.length, 1);
  });
});
