import { FakeEl } from '../../../fixtures/view-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const WORDS = {
  off: 'Remote control is off',
  on: 'Remote control is on and no phone is connected',
  connected: 'A phone is connected',
};

const scene = async () => (await import('./tunnel.mjs')).tunnelScene();
const stateOf = (el) => el.dataset.state ?? el.getAttribute('data-state');
const titleOf = (el) => [...el.childNodes].find((node) => node.tagName === 'TITLE');
const nameOf = (el) => el.getAttribute('aria-label') ?? el.ariaLabel ?? titleOf(el)?.textContent;

function shape(node, top = true) {
  if (typeof node === 'string') {
    return node;
  }
  const skip = new Set(['data-state', ...(top ? ['aria-label'] : [])]);
  const attrs = [...node.attrs].filter(([name]) => !skip.has(name)).toSorted();
  const data = Object.entries(node.dataset).filter(([name]) => name !== 'state');
  const kids = node.tagName === 'TITLE' ? [] : node.childNodes.map((kid) => shape(kid, false));
  return { node, tag: node.tagName, className: node.className, attrs, data, kids };
}

function same(now, before) {
  if (typeof before === 'string') {
    assert.equal(now, before);
    return;
  }
  assert.equal(now.node, before.node, `the ${before.tag} node is kept, not drawn again`);
  assert.equal(now.className, before.className);
  assert.deepEqual(now.attrs, before.attrs);
  assert.deepEqual(now.data, before.data);
  assert.equal(now.kids.length, before.kids.length, `the children of ${before.tag}`);
  for (const [i, kid] of before.kids.entries()) {
    same(now.kids[i], kid);
  }
}

void test('the scene is one SVG with the role img', async () => {
  const { el } = await scene();
  assert.equal(el.tagName.toLowerCase(), 'svg');
  assert.equal(el.getAttribute('role'), 'img');
});

void test('each state sets data-state and a name that says it in words', async () => {
  const { el, set } = await scene();
  for (const state of ['off', 'on', 'connected', 'on', 'off']) {
    set(state, WORDS[state]);
    assert.equal(stateOf(el), state);
    assert.equal(nameOf(el), WORDS[state]);
    assert.equal(el.getAttribute('role'), 'img');
  }
});

void test('a change of state sets data-state and the name, and nothing else in the DOM changes', async () => {
  const { el, set } = await scene();
  set('off', WORDS.off);
  const before = shape(el);
  assert.ok(before.kids.length > 0, 'the scene draws its parts');
  for (const state of ['on', 'connected', 'off']) {
    set(state, WORDS[state]);
    same(shape(el), before);
  }
});

void test('a redraw with the same state keeps every node', async () => {
  const { el, set } = await scene();
  set('connected', WORDS.connected);
  const before = shape(el);
  set('connected', WORDS.connected);
  same(shape(el), before);
  assert.equal(stateOf(el), 'connected');
  assert.equal(nameOf(el), WORDS.connected);
});

void test('two scenes keep their own states', async () => {
  const one = await scene();
  const two = await scene();
  assert.notEqual(one.el, two.el);
  one.set('off', WORDS.off);
  two.set('connected', WORDS.connected);
  assert.equal(stateOf(one.el), 'off');
  assert.equal(stateOf(two.el), 'connected');
});

FakeEl.prototype.showModal = function showModal() {
  this.open = true;
};
FakeEl.prototype.close = function close() {
  this.open = false;
};

const LOGIN = 'sam@example.com';
const URL_ON = 'https://studio-pc.example.ts.net:4401/';
const FUNNEL = 'Remote control was turned off: Tailscale Funnel was on for a Delamain port.';
const ADMIN = 'https://login.tailscale.com/admin/dns';
const PHONE_DEVICE = { name: 'iphone', os: 'iOS' };
const STEPS = [
  ['installed', 'Tailscale is on this PC', 'Install Tailscale on this PC'],
  ['signed-in', 'You are signed in here', 'Sign in to Tailscale with your account'],
  ['https', 'HTTPS certificates are on', 'Turn on HTTPS certificates for your tailnet'],
  ['phone', 'A phone uses the same account', 'Add your phone with the same account'],
];

const stateWith = (over = {}) => ({
  on: true,
  state: 'on',
  steps: STEPS.map(([id, words]) => ({ id, state: 'done', words })),
  url: URL_ON,
  login: LOGIN,
  machine: 'studio-pc.example.ts.net',
  error: null,
  devices: [],
  awake: { wanted: true, held: true, error: null },
  ...over,
});

const OFF = stateWith({ on: false, state: 'off', url: null });
const STARTING = stateWith({ state: 'starting', url: null });
const ON = stateWith();
const CONNECTED = stateWith({ devices: [PHONE_DEVICE] });

const setupWith = (left) =>
  stateWith({
    state: 'setup',
    url: null,
    steps: STEPS.map(([id, done, todo], i) => {
      const at = STEPS.length - left;
      if (i < at) return { id, state: 'done', words: done };
      if (i === at) return { id, state: 'failed', words: todo, link: `https://tailscale.com/step-${id}` };
      return { id, state: 'open', words: todo };
    }),
  });

const nodesOf = (el) =>
  el.hidden || el.getAttribute('hidden') !== null ? [] : [el, ...el.children.flatMap((kid) => nodesOf(kid))];
const wordsOf = (el) => {
  if (el.hidden || el.getAttribute('hidden') !== null) return '';
  return el.childNodes.map((kid) => (typeof kid === 'string' ? kid : wordsOf(kid))).join(' ');
};
const textOf = (el) => wordsOf(el).replaceAll(/\s+/gu, ' ');
const labelOf = (el) => `${el.getAttribute('aria-label') ?? ''} ${textOf(el)}`;
const byRole = (el, role) => nodesOf(el).filter((node) => node.getAttribute('role') === role);
const qrOf = (el) => byRole(el, 'img').filter((node) => /QR/iu.test(labelOf(node)));
const hrefsOf = (el) => nodesOf(el).map((node) => node.getAttribute('href') ?? node.href);
const remoteSwitch = (el) => {
  const all = byRole(el, 'switch');
  return (
    all.find((node) => /Remote control/iu.test(labelOf(node))) ?? all.find((node) => !/awake/iu.test(labelOf(node)))
  );
};

function press(el) {
  const fire = (type) => {
    const event = { type, target: el, preventDefault() {}, stopPropagation() {} };
    for (let at = el; at; at = at.parentElement) {
      for (const fn of at.listeners.get(type) ?? []) fn({ ...event, currentTarget: at });
    }
  };
  fire('click');
  if (el.tagName === 'INPUT') {
    el.checked = !el.checked;
    fire('change');
  }
}

const inTurn = (items, job) => items.reduce((done, item) => done.then(() => job(item)), Promise.resolve());
const settle = () => inTurn(Array.from({ length: 20 }), () => new Promise((resolve) => setImmediate(resolve)));

const answer = (body) => ({ ...body, ok: true, status: 200, json: async () => body });

async function open(t, state, { remote = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { remotePanel } = await import('./remote-panel.mjs');
  const server = { state, reads: 0, posts: [] };
  const ask = async (path) => {
    if (String(path) !== '/remote') return answer({ repos: [] });
    server.reads += 1;
    return answer(server.state);
  };
  const post = async (path, body) => {
    server.posts.push([path, body]);
    return true;
  };
  const panel = remotePanel({ ask, post, here: { remote } });
  document.body.append(panel.el);
  t.after(() => {
    panel.close();
    panel.el.remove();
  });
  const tick = async (ms = 3000) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  panel.update({ webui: { remote: { on: state.on, state: state.state, devices: state.devices } } });
  await settle();
  await tick();
  return { panel, el: panel.el, server, tick };
}

void test('isRemotePage is true only for a page that is open through the tunnel', async () => {
  const { isRemotePage } = await import('./device.mjs');
  for (const hostname of ['127.0.0.1', 'localhost']) {
    assert.equal(isRemotePage({ hostname }), false, hostname);
  }
  assert.equal(isRemotePage({ hostname: 'studio-pc.example.ts.net' }), true);
});

void test('remoteRows gives a different object for each state and for the phone', async () => {
  const { remoteRows } = await import('./remote-panel.mjs');
  const states = [OFF, setupWith(2), STARTING, ON, CONNECTED, stateWith({ state: 'error', error: { words: 'No' } })];
  const rows = states.map((state) => remoteRows(state, { remote: false }));
  for (const row of rows) assert.equal(typeof row, 'object');
  assert.equal(new Set(rows.map((row) => JSON.stringify(row))).size, states.length);
  assert.notDeepEqual(remoteRows(CONNECTED, { remote: true }), remoteRows(CONNECTED, { remote: false }));
});

void test('off shows the switch off, and no address or QR code', async (t) => {
  const { el } = await open(t, OFF);
  assert.equal(remoteSwitch(el).getAttribute('aria-checked'), 'false');
  assert.equal(qrOf(el).length, 0);
  assert.ok(!textOf(el).includes(URL_ON));
});

for (const count of [1, 2, 3, 4]) {
  void test(`setup with ${count} open steps lists the steps, one link and no QR code`, async (t) => {
    const state = setupWith(count);
    const { el } = await open(t, state);
    for (const step of state.steps) assert.ok(textOf(el).includes(step.words), step.words);
    const links = hrefsOf(el);
    assert.ok(links.includes(state.steps.find((step) => step.link).link));
    assert.equal(qrOf(el).length, 0);
  });
}

void test('starting shows the switch on and no QR code yet', async (t) => {
  const { el } = await open(t, STARTING);
  assert.equal(remoteSwitch(el).getAttribute('aria-checked'), 'true');
  assert.equal(qrOf(el).length, 0);
});

void test('on shows the switch on, the QR code, the address and Copy', async (t) => {
  const { el } = await open(t, ON);
  assert.equal(remoteSwitch(el).getAttribute('aria-checked'), 'true');
  assert.equal(qrOf(el).length, 1);
  assert.ok(textOf(el).includes(URL_ON));
  assert.ok(nodesOf(el).some((node) => node.tagName === 'BUTTON' && /\bCopy\b/u.test(labelOf(node))));
});

void test('on with a device names the connected device', async (t) => {
  const { el, server, tick } = await open(t, ON);
  assert.doesNotMatch(textOf(el), /iphone/iu);
  server.state = CONNECTED;
  await tick();
  assert.match(textOf(el), /iphone/iu);
});

for (const [kind, extra] of [
  ['link', { link: ADMIN }],
  ['command', { command: 'tailscale set --operator=sam' }],
]) {
  void test(`error shows its words and the ${kind}, and no QR code`, async (t) => {
    const words = 'Delamain could not open the port';
    const { el } = await open(t, stateWith({ state: 'error', url: null, error: { words, ...extra } }));
    assert.ok(textOf(el).includes(words));
    if (extra.link) assert.ok(hrefsOf(el).includes(extra.link));
    else assert.ok(textOf(el).includes(extra.command));
    assert.equal(qrOf(el).length, 0);
  });
}

void test('the safe lines name the login, and no login line shows when none is known', async (t) => {
  const { el, server, tick } = await open(t, ON);
  assert.ok(textOf(el).includes(LOGIN));
  server.state = stateWith({ login: null });
  await tick();
  assert.ok(!textOf(el).includes(LOGIN));
  assert.doesNotMatch(textOf(el), /Only your login|signed in to Tailscale as|other login/iu);
});

void test('Funnel found shows the reason why Remote control turned off', async (t) => {
  const { el, server, tick } = await open(t, OFF);
  assert.ok(!textOf(el).includes(FUNNEL));
  server.state = { ...OFF, error: { words: FUNNEL } };
  await tick();
  assert.ok(textOf(el).includes(FUNNEL));
});

void test('the switch is a control that the keyboard reaches, and turns Remote control on', async (t) => {
  const { el, server } = await open(t, OFF);
  const button = remoteSwitch(el);
  assert.ok(['BUTTON', 'INPUT'].includes(button.tagName), button.tagName);
  press(button);
  await settle();
  assert.equal(server.posts.length, 1);
  assert.equal(server.posts[0][0], '/remote');
  assert.equal(server.posts[0][1].on, true);
});

void test('off at the PC asks nothing and sends the turn-off at once', async (t) => {
  const { el, server } = await open(t, ON);
  press(remoteSwitch(el));
  await settle();
  assert.equal(server.posts.length, 1);
  assert.equal(server.posts[0][0], '/remote');
  assert.equal(server.posts[0][1].on, false);
  assert.ok(!nodesOf(document.body).some((node) => node.tagName === 'DIALOG' && node.open));
});

void test('off on a remote page sends nothing before the dialog is answered', async (t) => {
  const { el, server } = await open(t, CONNECTED, { remote: true });
  press(remoteSwitch(el));
  await settle();
  assert.deepEqual(server.posts, []);
});

void test('on the phone the page says where you are in place of the QR code', async (t) => {
  const { el } = await open(t, CONNECTED, { remote: true });
  assert.match(textOf(el), /You are here, on .*iphone/iu);
  assert.equal(qrOf(el).length, 0);
});

void test('keep awake shows the reason when it is not held, and the line on the lid and Sleep', async (t) => {
  const error = 'systemd-inhibit is not installed';
  const { el, server, tick } = await open(t, stateWith({ awake: { wanted: true, held: false, error } }));
  assert.ok(textOf(el).includes(error));
  assert.match(textOf(el), /\blid\b/iu);
  assert.match(textOf(el), /\bSleep\b/u);
  server.state = ON;
  await tick();
  assert.ok(!textOf(el).includes(error));
  assert.match(textOf(el), /\blid\b/iu);
});

void test('the open view reads GET /remote every 3 s, and stops when it closes', async (t) => {
  const { panel, el, server, tick } = await open(t, setupWith(1));
  const before = server.reads;
  await inTurn([1, 2, 3], () => tick());
  assert.equal(server.reads - before, 3);
  server.state = ON;
  await tick();
  assert.equal(qrOf(el).length, 1, 'the last step ticked itself');
  panel.close();
  const closed = server.reads;
  await inTurn([1, 2, 3], () => tick());
  assert.equal(server.reads, closed);
});
