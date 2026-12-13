// The busy mark of a pressed control: on from the press until the answer, kept over a redraw, and deaf to a second
// press. A small fake DOM: a tree of elements with a tag, attributes and text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hold, onPress, remark } from './pressed.mjs';

class El {
  constructor(tag, text = '', kids = []) {
    Object.assign(this, { tagName: tag.toUpperCase(), text, kids, attrs: new Map(), parent: null });
    for (const kid of kids) {
      kid.parent = this;
    }
  }

  get textContent() {
    return this.text + this.kids.map((k) => k.textContent).join('');
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, value);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  matches(selector) {
    return selector
      .split(',')
      .map((s) => s.trim())
      .some((s) =>
        s.startsWith('[') ? this.attrs.has(s.slice(1, -1).split('=')[0]) : this.tagName === s.toUpperCase(),
      );
  }

  closest(selector) {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }

  contains(el) {
    return el === this || this.kids.some((k) => k.contains(el));
  }

  querySelectorAll(selector) {
    return this.kids.flatMap((k) => [...(k.matches(selector) ? [k] : []), ...k.querySelectorAll(selector)]);
  }
}

/** A press on `target`: its turn ends when `end()` is called. */
function press(target) {
  const event = { target, stopped: false, prevented: false };
  event.preventDefault = () => {
    event.prevented = true;
  };
  event.stopPropagation = () => {
    event.stopped = true;
  };
  const turn = [];
  onPress(event, (fn) => turn.push(fn));
  return { event, end: () => turn.forEach((fn) => fn()) };
}

/** A request that waits for `answer()`. */
function request() {
  const { promise, resolve, reject } = Promise.withResolvers();
  return { promise, answer: resolve, refuse: reject };
}

const busy = (el) => el.attrs.has('data-sent') && el.getAttribute('aria-busy') === 'true';

void test('a pressed button is busy from the press until the answer', async () => {
  const button = new El('button', 'Hold');
  const { end } = press(button);
  const { promise, answer } = request();
  assert.equal(hold(promise), promise);
  end();
  assert.ok(busy(button));
  answer(true);
  await promise;
  assert.ok(!busy(button));
});

void test('a refused request takes the mark off too', async () => {
  const button = new El('button', 'Deny');
  const { end } = press(button);
  const { promise, refuse } = request();
  hold(promise);
  end();
  refuse(new Error('no'));
  await assert.rejects(promise);
  assert.ok(!busy(button));
});

void test('a second press on a busy control is dropped', async () => {
  const button = new El('button', 'Allow');
  const first = press(button);
  const { promise, answer } = request();
  hold(promise);
  first.end();
  const second = press(button);
  assert.ok(second.event.prevented && second.event.stopped);
  answer(true);
  await promise;
  assert.ok(!press(button).event.prevented);
});

void test('a checkbox shows the mark on its label', async () => {
  const box = new El('input');
  const label = new El('label', 'Auto merge', [box]);
  const { end } = press(box);
  const { promise, answer } = request();
  hold(promise);
  end();
  assert.ok(busy(label) && !busy(box));
  answer(true);
  await promise;
});

void test('a request that no press started marks nothing', async () => {
  const button = new El('button', 'Pause now');
  press(button).end();
  const { promise, answer } = request();
  hold(promise);
  assert.ok(!busy(button));
  answer(true);
  await promise;
});

void test('a redraw moves the mark to the new control with the same words', async () => {
  const old = new El('button', 'Catch up');
  const root = new El('div', '', [old]);
  const { end } = press(old);
  const { promise, answer } = request();
  hold(promise);
  end();
  const next = new El('button', 'Catch up');
  const other = new El('button', 'Pause now');
  root.kids = [other, next];
  remark(root);
  assert.ok(busy(next) && !busy(other));
  answer(true);
  await promise;
  assert.ok(!busy(next));
});
