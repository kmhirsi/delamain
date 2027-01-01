const KEY = 'delamain.terminal.key';
const PROTOCOL = 'delamain-terminal';
const NOT_ALLOWED = 4403;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];

export const keptKey = () => localStorage.getItem(KEY);

export const keepKey = (key) => localStorage.setItem(KEY, key);

export async function sendCode(code) {
  const response = await fetch('/terminal/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const { key, error } = await response.json();
  if (!response.ok) {
    throw new Error(error);
  }
  keepKey(key);
}

export async function turnOn() {
  await fetch('/terminal/on', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
}

async function statusNow() {
  try {
    const response = await fetch('/terminal');
    return response.ok ? await response.json() : { open: false, words: (await response.json()).error, here: false };
  } catch {
    return null;
  }
}

export function terminalWire() {
  const listeners = new Set();
  const shown = { state: 'none', status: {} };
  let socket = null;
  let tries = 0;
  let timer = 0;
  const onMessage = (message) => {
    for (const one of listeners) {
      one.onMessage(message);
    }
  };
  const onState = (state, status = {}) => {
    Object.assign(shown, { state, status });
    for (const one of listeners) {
      one.onState(state, status);
    }
  };
  const join = (listener) => {
    listeners.add(listener);
    if (shown.state !== 'none') {
      listener.onState(shown.state, shown.status);
    }
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(connect, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
    tries += 1;
  };
  async function connect() {
    clearTimeout(timer);
    if (socket) {
      return;
    }
    const status = await statusNow();
    if (status === null) {
      onState('lost');
      later();
      return;
    }
    if (!status.open) {
      onState('off', status);
      return;
    }
    const key = keptKey();
    if (!key) {
      onState('code', status);
      return;
    }
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const next = new WebSocket(`${scheme}://${location.host}/terminal/socket`, [PROTOCOL, `key.${key}`]);
    let opened = false;
    socket = next;
    next.addEventListener('open', () => {
      opened = true;
      tries = 0;
      onState('open', status);
    });
    next.addEventListener('message', ({ data }) => onMessage(JSON.parse(data)));
    next.addEventListener('close', ({ code }) => {
      if (socket !== next) {
        return;
      }
      socket = null;
      if (!opened || code === NOT_ALLOWED) {
        void statusNow().then((now) => {
          if (now?.open) {
            onState('code', now);
          } else if (now) {
            onState('off', now);
          } else {
            onState('lost');
            later();
          }
        });
        return;
      }
      onState('lost');
      later();
    });
  }
  const send = (message) => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  };
  return { join, connect, send, state: () => shown.state };
}
