import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveStream } from './stream.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function rig({ refusal } = {}) {
  let clock = 0;
  let next = 0;
  const timers = new Map();
  const opened = [];
  const heard = [];
  const states = [];
  const page = { hidden: false };
  let address = '/events';

  const open = (url) => {
    const listeners = new Map();
    const source = {
      url,
      readyState: 0,
      closed: false,
      addEventListener: (type, fn) => listeners.set(type, fn),
      close() {
        source.closed = true;
        source.readyState = 2;
      },
      say(type, data) {
        source.readyState = 1;
        listeners.get(type)?.({ data });
      },
      drop(readyState = 0) {
        source.readyState = readyState;
        listeners.get('error')?.({});
      },
    };
    opened.push(source);
    return source;
  };

  function advance(ms) {
    const end = clock + ms;
    const due = () => [...timers].filter(([, timer]) => timer.at <= end).toSorted((a, b) => a[1].at - b[1].at)[0];
    for (let one = due(); one; one = due()) {
      timers.delete(one[0]);
      clock = one[1].at;
      one[1].act();
    }
    clock = end;
  }

  const stream = liveStream({
    url: () => address,
    open,
    now: () => clock,
    wait(act, ms) {
      const id = (next += 1);
      timers.set(id, { act, at: clock + ms });
      return () => timers.delete(id);
    },
    page,
    refusal,
    onMessage: (type, data) => heard.push([type, data]),
    onState: (state, facts) => states.push([state, facts]),
  });
  return {
    stream,
    page,
    opened,
    heard,
    states,
    advance,
    follow: (url) => {
      address = url;
    },
    sleep: (ms) => {
      clock += ms;
    },
    names: () => states.map(([state]) => state),
    last: () => opened.at(-1),
    held: () => opened.filter((source) => !source.closed).length,
  };
}

function live(options) {
  const one = rig(options);
  one.stream.connect();
  one.last().say('open');
  return one;
}

void test('the stream gives the messages, the actions, the chat and the plans, and keeps the beat for itself', () => {
  const one = live();
  one.last().say('message', 'a');
  one.last().say('action', 'b');
  one.last().say('chat', 'c');
  one.last().say('plans', 'd');
  one.last().say('beat', '{}');
  assert.deepEqual(one.heard, [
    ['message', 'a'],
    ['action', 'b'],
    ['chat', 'c'],
    ['plans', 'd'],
  ]);
  assert.deepEqual(one.states, []);
});

void test('a dropped stream opens again after 1 s, then up to 15 s apart, and never holds two', () => {
  const one = live();
  one.last().drop();
  const gaps = [1, 2, 4, 8, 15, 15];
  for (const [i, seconds] of gaps.entries()) {
    assert.equal(one.held(), 0);
    one.advance(seconds * 1e3 - 1);
    assert.equal(one.opened.length, i + 1, `not before ${seconds} s`);
    one.advance(1);
    assert.equal(one.opened.length, i + 2, `after ${seconds} s`);
    assert.equal(one.held(), 1);
    one.last().drop();
  }
});

void test('a stream that came back starts again at 1 s', () => {
  const one = live();
  one.last().drop();
  one.advance(1e3);
  one.last().drop();
  one.advance(2e3);
  one.last().say('open');
  one.last().drop();
  one.advance(1e3);
  assert.equal(one.opened.length, 4);
});

void test('a gap under 3 s is not told, and a longer one is told until the stream is back', () => {
  const short = live();
  short.last().drop();
  short.advance(1e3);
  short.last().say('open');
  short.advance(10e3);
  assert.deepEqual(short.names(), []);

  const long = live();
  long.last().drop();
  long.advance(2999);
  assert.deepEqual(long.names(), []);
  long.advance(1);
  assert.equal(long.names().at(-1), 'lost');
  long.advance(1);
  long.last().say('open');
  assert.equal(long.names().at(-1), 'live');
});

void test('while it is lost, it tells the time of the next try, the try and the last sign of life', () => {
  const one = live();
  one.advance(5e3);
  one.last().say('beat');
  one.last().drop();
  one.advance(1e3);
  one.last().drop();
  one.advance(2e3);
  assert.deepEqual(one.states.at(-1), ['lost', { heard: 5e3, tryAt: null, trying: true, words: null }]);
  one.last().drop();
  assert.deepEqual(one.states.at(-1), ['lost', { heard: 5e3, tryAt: 12e3, trying: false, words: null }]);
});

void test('40 s with no beat is a lost stream, and a beat keeps it', () => {
  const one = live();
  for (const beat of [1, 2, 3, 4]) {
    one.advance(15e3);
    one.last().say('beat');
    assert.equal(one.opened.length, 1, `beat ${beat}`);
  }
  one.advance(39_999);
  assert.equal(one.held(), 1);
  one.advance(1);
  assert.equal(one.held(), 0, 'the silent stream is closed');
  one.advance(1e3);
  assert.equal(one.opened.length, 2);
  one.advance(2e3);
  assert.equal(one.names().at(-1), 'lost');
});

void test('a stream that never opens is given up and tried again', () => {
  const one = rig();
  one.stream.connect();
  one.advance(21e3);
  assert.equal(one.opened.length, 2);
  assert.equal(one.held(), 1);
});

void test('shown again after a long lock, it opens a new stream at once and holds one', () => {
  const one = live();
  one.page.hidden = true;
  one.sleep(10 * 60e3);
  one.page.hidden = false;
  one.stream.wake();
  assert.equal(one.opened.length, 2);
  assert.equal(one.held(), 1);
  assert.deepEqual(one.names(), [], 'the lock itself is no message');
  one.last().say('open');
  one.advance(10e3);
  assert.deepEqual(one.names(), []);
});

void test('a page that was hidden while the stream was lost says so 3 s after it shows', () => {
  const one = live();
  one.page.hidden = true;
  one.last().drop();
  one.advance(60e3);
  assert.deepEqual(one.names(), []);
  one.page.hidden = false;
  one.stream.wake();
  one.advance(2999);
  assert.deepEqual(one.names(), []);
  one.advance(1);
  assert.equal(one.names().at(-1), 'lost');
  assert.equal(one.held(), 1);
});

void test('shown again with a stream that is alive changes nothing, and a new network opens a new one', () => {
  const one = live();
  one.advance(15e3);
  one.last().say('beat');
  one.stream.wake();
  assert.equal(one.opened.length, 1);
  one.stream.wake({ moved: true });
  assert.equal(one.opened.length, 2);
  assert.equal(one.held(), 1);
});

void test('after a reconnect it follows the address of that moment', () => {
  const one = live();
  one.follow('/events?key=p312');
  one.stream.connect();
  assert.equal(one.held(), 1);
  one.last().say('open');
  one.last().drop();
  one.advance(1e3);
  assert.equal(one.last().url, '/events?key=p312');
});

void test('a stream that was replaced or closed is no longer heard', () => {
  const one = live();
  const [old] = one.opened;
  one.stream.connect();
  old.say('message', 'late');
  old.drop();
  assert.deepEqual(one.heard, []);
  one.stream.close();
  one.last().say('message', 'later');
  one.last().drop();
  one.stream.wake({ moved: true });
  one.advance(120e3);
  assert.equal(one.opened.length, 2);
  assert.equal(one.held(), 0);
  assert.deepEqual(one.heard, []);
});

void test('a 403 is told with its words and stops the tries until Try again', async () => {
  const answers = ['Remote control is off.', null];
  const one = live({ refusal: async () => answers.shift() });
  one.last().drop(2);
  await settle();
  assert.equal(one.names().at(-1), 'refused');
  assert.equal(one.states.at(-1)[1].words, 'Remote control is off.');
  one.advance(10 * 60e3);
  one.stream.wake({ moved: true });
  one.stream.connect();
  assert.equal(one.opened.length, 1);
  one.stream.again();
  assert.equal(one.opened.length, 2);
  assert.equal(one.states.at(-1)[1].trying, true);
  one.last().say('open');
  assert.equal(one.names().at(-1), 'live');
});

void test('a stream that the browser gave up for another reason is tried again', async () => {
  for await (const refusal of [async () => null, async () => Promise.reject(new TypeError('Failed to fetch'))]) {
    const one = live({ refusal });
    one.last().drop(2);
    await settle();
    one.advance(1e3);
    assert.equal(one.opened.length, 2);
    assert.equal(one.held(), 1);
  }
});

void test('Try now does not wait for the next try', () => {
  const one = live();
  one.last().drop();
  one.advance(1e3);
  one.last().drop();
  one.advance(2e3);
  one.last().drop();
  const before = one.opened.length;
  one.stream.again();
  assert.equal(one.opened.length, before + 1);
  assert.equal(one.held(), 1);
});
