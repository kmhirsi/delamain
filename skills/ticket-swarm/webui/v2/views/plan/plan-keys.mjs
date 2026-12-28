const HOLD_MS = 300;
const PRESSES = new Set(['Enter', ' ', 'Tab']);

const PLAIN = {
  Enter: (card) => card.enter(),
  ArrowDown: (card) => card.select(Math.min(card.at + 1, card.count)),
  ArrowUp: (card) => card.select(Math.max(card.at - 1, 0)),
  ArrowRight: (card) => card.step(1),
  ArrowLeft: (card) => card.step(-1),
  '?': (card) => card.ask(),
  Tab: (card) => card.but(),
};

const inField = (key, card) => {
  if (key.length === 1) {
    card.write(key);
  } else if (key === 'Enter') {
    card.enter();
  } else if (key === 'Escape') {
    card.close();
  } else {
    return false;
  }
  return true;
};

export function answerKeys(read, clock = globalThis) {
  let held = null;
  const drop = () => {
    clock.clearTimeout(held?.timer);
    held = null;
  };
  const hold = (key, card, at) => {
    const run = () => {
      held = null;
      card.take(at);
    };
    held = { key, run, timer: clock.setTimeout(run, HOLD_MS) };
    card.mark(at);
  };
  const afterHold = (key, card) => {
    const { key: first, run } = held;
    drop();
    if (key.length === 1) {
      card.write(first + key);
    } else if (key === 'Escape') {
      card.mark(null);
    } else {
      run();
    }
    return true;
  };
  return (key, { shift = false, repeat = false, onButton = false } = {}) => {
    const card = read();
    if (!card) {
      drop();
      return false;
    }
    if (repeat && (key.length === 1 || key === 'Enter')) {
      return true;
    }
    if (held) {
      return afterHold(key, card);
    }
    if ((onButton && !card.opening && PRESSES.has(key)) || (key === 'Tab' && shift)) {
      return false;
    }
    if (card.field) {
      return inField(key, card);
    }
    if (key === 'Escape') {
      return card.cancel();
    }
    if (Object.hasOwn(PLAIN, key)) {
      PLAIN[key](card);
      return true;
    }
    const n = Number(key);
    if (/^[1-9]$/u.test(key) && n <= card.count) {
      hold(key, card, n - 1);
      return true;
    }
    if (/^y$/iu.test(key) && card.count > 0) {
      hold(key, card, 0);
      return true;
    }
    if (key.length === 1 && key !== ' ') {
      card.write(key);
      return true;
    }
    return false;
  };
}
