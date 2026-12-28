export const SILENT_MS = 40e3;
export const GRACE_MS = 3e3;
const FRESH_MS = 20e3;
const OPENING_MS = 20e3;
const ASK_MS = 5e3;
const GAPS = [1e3, 2e3, 4e3, 8e3, 15e3];
const CARRIED = ['message', 'action', 'chat', 'plans'];
const SIGNS = ['open', 'beat', ...CARRIED];
const GAVE_UP = 2;

export function liveStream({ url, open, now, wait, page, refusal = async () => null, onMessage, onState }) {
  const timers = new Map();
  let state = 'live';
  let source = null;
  let trying = false;
  let started = false;
  let turn = 0;
  let tries = 0;
  let heard = now();
  let tryAt = null;
  let words = null;

  function stop(name) {
    timers.get(name)?.();
    timers.delete(name);
  }

  function later(name, ms, act) {
    stop(name);
    timers.set(
      name,
      wait(() => {
        timers.delete(name);
        act();
      }, ms),
    );
  }

  function tell(next) {
    state = next;
    onState(state, { heard, tryAt, trying, words });
  }

  function drop() {
    const old = source;
    source = null;
    turn += 1;
    tryAt = null;
    stop('silence');
    stop('retry');
    old?.close();
  }

  function startGrace() {
    if (state === 'live' && !timers.has('grace')) {
      later('grace', GRACE_MS, () => {
        if (!page.hidden) {
          tell('lost');
        }
      });
    }
  }

  function schedule() {
    const gap = GAPS[Math.min(tries, GAPS.length - 1)];
    tries += 1;
    trying = false;
    words = null;
    tryAt = now() + gap;
    later('retry', gap, reach);
    if (state !== 'live') {
      tell('lost');
    }
  }

  function lose() {
    drop();
    startGrace();
    schedule();
  }

  function refuse(why) {
    drop();
    stop('grace');
    trying = false;
    words = why;
    tell('refused');
  }

  async function fail(failed) {
    if (failed !== source) {
      return;
    }
    if (failed.readyState !== GAVE_UP) {
      lose();
      return;
    }
    drop();
    startGrace();
    const asked = turn;
    const why = await refusal().catch(() => null);
    if (asked !== turn) {
      return;
    }
    if (why === null) {
      schedule();
    } else {
      refuse(why);
    }
  }

  function hear() {
    heard = now();
    tries = 0;
    trying = false;
    stop('grace');
    later('silence', SILENT_MS, lose);
    if (state !== 'live') {
      words = null;
      tell('live');
    }
  }

  function reach() {
    drop();
    const opened = open(url());
    source = opened;
    trying = true;
    later('silence', OPENING_MS, lose);
    for (const type of SIGNS) {
      opened.addEventListener(type, (event) => {
        if (opened !== source) {
          return;
        }
        hear();
        if (CARRIED.includes(type)) {
          onMessage(type, event.data);
        }
      });
    }
    opened.addEventListener('error', () => void fail(opened));
    if (state !== 'live') {
      tell(state);
    }
  }

  function again() {
    if (state !== 'live') {
      tries = 0;
      reach();
    }
  }

  function wake({ moved = false } = {}) {
    if (!started || state === 'refused') {
      return;
    }
    if (source && !moved && now() - heard < FRESH_MS) {
      return;
    }
    stop('grace');
    tries = 0;
    reach();
    startGrace();
  }

  return {
    connect() {
      started = true;
      if (state !== 'refused') {
        reach();
      }
    },
    close() {
      drop();
      stop('grace');
      started = false;
    },
    again,
    wake,
    refuse,
    lose() {
      if (source) {
        lose();
      }
    },
  };
}

const streams = new Set();
let listening = false;

const each = (act) => {
  for (const stream of streams) {
    act(stream);
  }
};

export const tryStreams = () => each((stream) => stream.again());
export const loseStreams = () => each((stream) => stream.lose());
export const refuseStreams = (words) => each((stream) => stream.refuse(words));

function listen() {
  if (listening) {
    return;
  }
  listening = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      each((stream) => stream.wake());
    }
  });
  globalThis.addEventListener?.('online', () => each((stream) => stream.wake({ moved: true })));
}

async function askRefusal() {
  const response = await fetch('/v2/shell/stream.mjs', { cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) });
  return response.status === 403 ? ((await response.json()).error ?? '') : null;
}

function pageWait(act, ms) {
  const timer = setTimeout(act, ms);
  return () => clearTimeout(timer);
}

export function pageStream({ url, onMessage, onState = () => {} }) {
  listen();
  const stream = liveStream({
    url,
    open: (at) => new EventSource(at),
    now: Date.now,
    wait: pageWait,
    page: document,
    refusal: askRefusal,
    onMessage,
    onState(state, facts) {
      onState(state, facts);
      if (state === 'live') {
        each((other) => other.wake());
      }
    },
  });
  streams.add(stream);
  return {
    ...stream,
    close() {
      stream.close();
      streams.delete(stream);
    },
  };
}
