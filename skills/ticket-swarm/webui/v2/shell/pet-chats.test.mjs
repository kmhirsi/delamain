import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bubblesOf, chatName, chatsShown, markOf } from './pet-chats.mjs';

const HOUR = 60 * 60e3;
const NOW = 100 * HOUR;
const chat = (id, at, updated = NOW - HOUR, born = 1) => ({
  id,
  at,
  updated,
  born,
  title: `${id} chat`,
  model: 'sonnet',
});

void test('a chat is named by the first line of its first message, with no greeting', () => {
  assert.equal(chatName('can you fix the lint errors\nand the tests'), 'Fix the lint errors');
  assert.equal(chatName('  Map the codebase'), 'Map the codebase');
  assert.equal(chatName(''), 'Untitled chat');
});

void test('a mark says at work and waiting first, then what the owner did not read yet', () => {
  const past = { current: 'open', seen: { read: NOW }, since: NOW - 2 * HOUR };
  assert.equal(markOf(chat('open', 'work'), past), 'work');
  assert.equal(markOf(chat('read', 'need'), past), 'need');
  assert.equal(markOf(chat('a', 'done'), past), 'new');
  assert.equal(markOf(chat('a', 'fail'), past), 'fail');
  assert.equal(markOf(chat('read', 'done'), past), 'done');
  assert.equal(markOf(chat('open', 'done'), past), 'done');
  assert.equal(markOf(chat('old', 'done', NOW - 3 * HOUR), past), 'done', 'older than this page');
});

void test('the row shows every live and unread chat, and the read ones of the last hours until put away', () => {
  const threads = [
    chat('live', 'work', NOW - 20 * HOUR, 5),
    chat('unread', 'done', NOW - 20 * HOUR, 4),
    chat('fresh', 'done', NOW - HOUR, 3),
    chat('away', 'done', NOW - HOUR, 2),
    chat('old', 'done', NOW - 20 * HOUR, 1),
  ];
  const past = {
    current: null,
    seen: { fresh: NOW, away: NOW, old: NOW },
    closed: { away: NOW, live: NOW },
    since: 0,
    now: NOW,
  };
  assert.deepEqual(
    chatsShown(threads, past).map(({ id }) => id),
    ['fresh', 'unread', 'live'],
    'oldest first, so no chat moves when another one answers',
  );
  assert.ok(chatsShown(threads, { ...past, current: 'old' }).some(({ id }) => id === 'old'));
});

void test('each other chat that lives or has news is a bubble that says so', () => {
  const shown = [
    { ...chat('a', 'work'), mark: 'work' },
    { ...chat('b', 'need'), mark: 'need' },
    { ...chat('c', 'done'), mark: 'done' },
    { ...chat('d', 'work'), mark: 'work' },
  ];
  assert.deepEqual(
    bubblesOf(shown, 'd').map(({ id, word, halo }) => [id, word, halo]),
    [
      ['a', 'Working', null],
      ['b', 'Needs your OK', 'call'],
    ],
  );
});
