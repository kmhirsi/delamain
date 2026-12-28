import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerKeys } from './plan-keys.mjs';

function desk(over = {}) {
  const did = [];
  const say = (name) => (value) => {
    did.push(value === undefined ? name : `${name}:${value}`);
    return true;
  };
  const names = ['take', 'mark', 'enter', 'select', 'step', 'ask', 'but', 'write', 'close', 'cancel'];
  const card = { at: 0, count: 3, field: null, ...Object.fromEntries(names.map((one) => [one, say(one)])), ...over };
  let due = null;
  const clock = {
    setTimeout: (run, ms) => {
      due = { run, ms };
      return due;
    },
    clearTimeout: () => {
      due = null;
    },
  };
  const press = answerKeys(() => card, clock);
  return { did, press, card, wait: () => due?.run(), due: () => due };
}

void test('a number waits 0.3 s before it is a choice', () => {
  const { did, press, wait, due } = desk();
  assert.equal(press('2'), true);
  assert.deepEqual(did, ['mark:1']);
  assert.equal(due().ms, 300);
  wait();
  assert.deepEqual(did, ['mark:1', 'take:1']);
});

void test('Y and a letter soon after it are the start of an own answer, and no choice', () => {
  const { did, press, due } = desk();
  press('y');
  press('e');
  assert.deepEqual(did, ['mark:0', 'write:ye']);
  assert.equal(due(), null);
});

void test('Escape during the wait takes nothing, and another key takes the choice now', () => {
  const one = desk();
  one.press('1');
  one.press('Escape');
  assert.deepEqual(one.did, ['mark:0', 'mark:null']);
  const two = desk();
  two.press('1');
  two.press('Enter');
  assert.deepEqual(two.did, ['mark:0', 'take:0']);
});

void test('the arrows, Enter, Tab and ? do what the card says', () => {
  const { did, press } = desk();
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', 'Tab', '?', 'Escape']) {
    assert.equal(press(key), true, key);
  }
  assert.deepEqual(did, ['select:1', 'select:0', 'step:1', 'step:-1', 'enter', 'but', 'ask', 'cancel']);
});

void test('a number that is no choice, and any letter, start an own answer', () => {
  const { did, press } = desk();
  press('7');
  press('b');
  assert.deepEqual(did, ['write:7', 'write:b']);
});

void test('a key held down answers once, not the next question too', () => {
  const { did, press } = desk();
  press('y');
  press('y', { repeat: true });
  press('Enter', { repeat: true });
  assert.deepEqual(did, ['mark:0']);
});

void test('with a field open the numbers and Y are text', () => {
  const { did, press } = desk({ field: 'own' });
  for (const key of ['1', 'y', ' ', 'Enter', 'Escape']) {
    press(key);
  }
  assert.deepEqual(did, ['write:1', 'write:y', 'write: ', 'enter', 'close']);
});

void test('a button keeps its own Enter, Space and Tab; Shift Tab goes back as usual', () => {
  const { did, press } = desk();
  assert.equal(press('Enter', { onButton: true }), false);
  assert.equal(press(' ', { onButton: true }), false);
  assert.equal(press('Tab', { shift: true }), false);
  assert.deepEqual(did, []);
});

void test('with no card each key goes on to the page', () => {
  const press = answerKeys(() => null);
  assert.equal(press('y'), false);
});
