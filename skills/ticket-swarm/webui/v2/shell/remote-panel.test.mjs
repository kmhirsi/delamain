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

async function open(t, state, here = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { remotePanel } = await import('./remote-panel.mjs');
  const server = { state, reads: 0, posts: [], known: [] };
  const ask = async (path) => {
    if (String(path) !== '/remote') return answer({ repos: server.known });
    server.reads += 1;
    return answer(server.state);
  };
  const post = async (path, body) => {
    server.posts.push([path, body]);
    return true;
  };
  const panel = remotePanel({ ask, post, here: { remote: false, ...here } });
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

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';

void test('addWords says how to add the page: for the phone it is on, and for both at the desk', async () => {
  const { addWords } = await import('./device.mjs');
  const iphone = addWords({ userAgent: IPHONE, standalone: false, remote: true });
  const android = addWords({ userAgent: ANDROID, standalone: false, remote: true });
  assert.equal(iphone.length, 1);
  assert.match(iphone[0], /Safari.*Share.*Add to Home Screen/u);
  assert.equal(android.length, 1);
  assert.match(android[0], /Chrome.*menu.*Add to Home screen/u);
  const desk = addWords({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0', standalone: false, remote: false });
  assert.deepEqual(desk, [...iphone, ...android]);
  assert.deepEqual(addWords({ userAgent: IPHONE, standalone: true, remote: true }), []);
});

const media = (matches) => () => ({ matches });

void test('isStandalone knows a page that runs from the icon, on an iPhone and on Android', async () => {
  const { isStandalone } = await import('./device.mjs');
  assert.equal(isStandalone({ navigator: { standalone: true }, matchMedia: media(false) }), true);
  assert.equal(isStandalone({ navigator: {}, matchMedia: media(true) }), true);
  assert.equal(isStandalone({ navigator: { standalone: false }, matchMedia: media(false) }), false);
});

void test('the view says how to add the page to the home screen, until it runs from the icon', async (t) => {
  const phone = await open(t, CONNECTED, { remote: true, userAgent: IPHONE });
  assert.match(textOf(phone.el), /Add to Home Screen/u);
  assert.doesNotMatch(textOf(phone.el), /Android/u);
});

void test('the line on the home screen does not show from the icon', async (t) => {
  const app = await open(t, CONNECTED, { remote: true, userAgent: IPHONE, standalone: true });
  assert.doesNotMatch(textOf(app.el), /Add to Home Screen/iu);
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
  assert.doesNotMatch(textOf(el), /\biphone\b/u);
  server.state = CONNECTED;
  await tick();
  assert.match(textOf(el), /\biphone\b/u);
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

void test('no switch takes a press before the PC has said how things stand', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { remotePanel } = await import('./remote-panel.mjs');
  const panel = remotePanel({ ask: () => new Promise(() => {}), post: async () => true, here: { remote: true } });
  t.after(() => panel.close());
  assert.deepEqual(
    byRole(panel.el, 'switch').map((input) => input.disabled),
    [true],
  );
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

void test('on the phone the page says where you are, and the code is for another device', async (t) => {
  const { el } = await open(t, CONNECTED, { remote: true });
  assert.match(textOf(el), /You are here, on .*iphone/iu);
  assert.match(textOf(el), /Add another phone or tablet/u);
  assert.equal(qrOf(el).length, 1);
});

const URL_TIDE = 'https://studio-pc.example.ts.net:4402/';
const REPOS = [
  { name: 'paper-trail', url: URL_ON, here: true },
  { name: 'tide-table', url: URL_TIDE, here: false },
];
const radios = (el) => nodesOf(el).filter((node) => node.getAttribute('type') === 'radio');
const addressIn = (el) => textOf(nodesOf(el).find((node) => node.tagName === 'OUTPUT')).trim();

void test('the code opens this repo, and another repo that runs switches the code and the address', async (t) => {
  const { el, server, tick } = await open(t, stateWith({ repos: REPOS }), { repo: 'paper-trail' });
  assert.deepEqual(
    radios(el).map((input) => textOf(input.parentElement).trim()),
    ['paper-trail This repo', 'tide-table Running'],
  );
  assert.equal(addressIn(el), URL_ON);
  assert.match(labelOf(qrOf(el)[0]), /opens paper-trail/u);
  press(radios(el)[1]);
  assert.equal(addressIn(el), URL_TIDE);
  assert.match(labelOf(qrOf(el)[0]), /opens tide-table/u);

  server.state = stateWith({ repos: [...REPOS, { name: 'orchard', url: 'https://studio-pc.example.ts.net:4403/' }] });
  await tick();
  assert.equal(radios(el).length, 3);
  assert.equal(addressIn(el), URL_TIDE, 'a new repo in the list keeps the choice');

  server.state = stateWith({ repos: REPOS.slice(0, 1) });
  await tick();
  assert.equal(addressIn(el), URL_ON, 'a repo that stopped gives the code back to this repo');
});

const row = (name, more) => ({ name, root: `/repos/${name}`, current: false, running: false, ...more });
const startsIn = (el) => nodesOf(el).filter((node) => (node.getAttribute('aria-label') ?? '').startsWith('Start '));

void test('on the phone a repo that does not run has a Start button, and joins the codes when it runs', async (t) => {
  const { el, server, tick } = await open(t, ON, { remote: true, repo: 'paper-trail' });
  assert.doesNotMatch(textOf(el), /Not running/u);
  server.known = [
    row('paper-trail', { current: true, running: true }),
    row('tide-table', { running: true }),
    row('elm'),
  ];
  server.state = stateWith({ repos: REPOS });
  await tick();
  const start = nodesOf(el).find((node) => node.getAttribute('aria-label') === 'Start elm');
  assert.ok(start);
  assert.equal(startsIn(el).length, 1);
  server.known = server.known.map((repo) => ({ ...repo, running: true }));
  server.state = stateWith({ repos: [...REPOS, { name: 'elm', url: 'https://studio-pc.example.ts.net:4403/' }] });
  press(start);
  await settle();
  assert.deepEqual(server.posts, [['/repos/open', { root: '/repos/elm' }]]);
  assert.doesNotMatch(textOf(el), /Not running/u);
  assert.match(textOf(el), /elm Running/u);
});

void test('at the PC the list has only repos that run', async (t) => {
  const { el } = await open(t, stateWith({ repos: REPOS }));
  assert.equal(startsIn(el).length, 0);
});

void test('each card is a region with a name, and each step says how far it is', async (t) => {
  const { el, server, tick } = await open(t, stateWith({ repos: REPOS, devices: [PHONE_DEVICE] }));
  const regions = () =>
    nodesOf(el)
      .filter((node) => node.tagName === 'SECTION')
      .map((node) => node.getAttribute('aria-label'));
  assert.deepEqual(regions(), [
    'Your phone is connected',
    'Open it on your phone',
    'Only you can get in',
    'While it is on',
  ]);
  server.state = { ...setupWith(2), on: false };
  await tick();
  assert.deepEqual(regions(), ['What is ready', 'Set it up once', 'Who can get in', 'While it is on']);
  const marks = byRole(
    nodesOf(el).find((node) => node.tagName === 'OL'),
    'img',
  ).map(labelOf);
  assert.deepEqual(
    marks.map((name) => name.trim()),
    ['Done', 'Done', 'Your turn', 'Not done'],
  );
  server.state = OFF;
  await tick();
  assert.deepEqual(regions(), ['Only this PC can open Delamain', 'When it is on']);
  const off = nodesOf(el).find((node) => node.getAttribute('aria-label') === 'When it is on');
  assert.equal(byRole(off, 'switch').length, 1, 'Keep this PC awake stands with what the switch does');
});

void test('before the switch, an open step that Remote control needs keeps the switch off', async (t) => {
  const { el } = await open(t, { ...setupWith(2), on: false, ready: false });
  assert.equal(remoteSwitch(el).disabled, true);
  assert.match(textOf(el), /Off until the setup is done/u);
  assert.match(textOf(el), /Nobody yet/u);
  assert.match(textOf(el), /Then you can turn it on/u);
});

void test('before the switch, a missing phone shows its step and leaves the switch free', async (t) => {
  const { el, server } = await open(t, { ...setupWith(1), on: false, ready: true });
  assert.match(textOf(el), /Get the phone app/u);
  assert.match(textOf(el), /You can turn it on now/u);
  assert.equal(remoteSwitch(el).disabled, false);
  press(remoteSwitch(el));
  await settle();
  assert.deepEqual(server.posts, [['/remote', { on: true }]]);
});

void test('an error of the switch-off shows on the setup page too', async (t) => {
  const { el } = await open(t, { ...setupWith(1), on: false, ready: true, error: { words: 'Not removed' } });
  assert.match(textOf(el), /Not removed/u);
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

const REASON =
  'Remote control was turned off: Tailscale Funnel was on for a Delamain port, which opens it to the internet. Turn Funnel off, then turn Remote control on again.';
const ALL_WELL = 'Only this PC can open Delamain';
const READY = 'Tailscale is connected on this PC';
const FUNNEL_PAGES = {
  off: { ...OFF, error: { words: REASON } },
  setup: { ...setupWith(2), on: false, error: { words: REASON } },
};

const bannersOf = (el) => byRole(el, 'alert').filter((node) => node.getAttribute('data-tone') === 'red');
const timesIn = (text, part) => text.split(part).length - 1;

for (const [name, state] of Object.entries(FUNNEL_PAGES)) {
  void test(`Funnel on the ${name} page: a red alert comes right after the page title, before the artwork`, async (t) => {
    const { el } = await open(t, state);
    const found = bannersOf(el);
    assert.equal(found.length, 1, 'one red alert');
    const parts = el.children.filter((kid) => textOf(kid).trim() || byRole(kid, 'img').length);
    assert.match(textOf(parts[0]), /Remote control/u);
    assert.ok(nodesOf(parts[0]).some((node) => node.tagName === 'H1'));
    assert.ok(nodesOf(parts[1]).includes(found[0]), 'the alert is next after the title block');
    assert.equal(byRole(parts[1], 'img').length, 0, 'the artwork comes after the alert');
  });

  void test(`Funnel on the ${name} page: the alert has a short title, the reason once and what to do`, async (t) => {
    const { el } = await open(t, state);
    const [shown] = bannersOf(el);
    assert.ok(shown, 'a red alert');
    const text = textOf(shown);
    assert.equal(timesIn(text, REASON), 1, text);
    const title = text.replace(REASON, '').trim();
    assert.match(title, /turned off/iu);
    assert.match(title, /Funnel/u);
    assert.ok(title.length <= 80, `the title is short: ${title}`);
  });

  void test(`Funnel on the ${name} page: nothing reads as if all is well`, async (t) => {
    const { el } = await open(t, state);
    assert.ok(!textOf(el).includes(ALL_WELL));
    assert.ok(!textOf(el).includes(READY));
    const { remoteRows } = await import('./remote-panel.mjs');
    const rows = remoteRows(state, { remote: false });
    assert.notEqual(rows.stage.title, ALL_WELL);
    assert.ok(!rows.ready);
  });
}

void test('the Funnel alert holds the words that the state gives', async (t) => {
  const words = 'Funnel stand-in reason. Do the stand-in step.';
  const { el } = await open(t, { ...OFF, error: { words } });
  const [shown] = bannersOf(el);
  assert.ok(shown, 'a red alert');
  assert.equal(timesIn(textOf(shown), words), 1);
  assert.ok(!textOf(shown).includes(REASON));
});

void test('the Funnel alert is kept across reads and goes away with the reason', async (t) => {
  const { el, server, tick } = await open(t, OFF);
  assert.equal(bannersOf(el).length, 0);
  server.state = FUNNEL_PAGES.off;
  await tick();
  const [first] = bannersOf(el);
  assert.ok(first, 'a red alert');
  const inside = nodesOf(first);
  const reads = server.reads;
  server.state = structuredClone(FUNNEL_PAGES.off);
  await tick();
  await tick();
  assert.ok(server.reads >= reads + 2, 'the page read the state again');
  const now = bannersOf(el);
  assert.equal(now.length, 1);
  assert.equal(now[0], first, 'the alert is not drawn again');
  assert.ok(
    nodesOf(now[0]).every((node, i) => node === inside[i]),
    'its parts are not drawn again',
  );
  server.state = OFF;
  await tick();
  assert.equal(bannersOf(el).length, 0);
  assert.ok(!textOf(el).includes(REASON));
  assert.ok(textOf(el).includes(ALL_WELL));
  assert.ok(textOf(el).includes(READY));
});

for (const [name, state] of Object.entries({ off: OFF, setup: setupWith(2), starting: STARTING, on: ON })) {
  void test(`with no Funnel reason the ${name} page has no red alert`, async (t) => {
    const { el } = await open(t, state);
    assert.equal(bannersOf(el).length, 0);
    assert.equal(textOf(el).includes(ALL_WELL), name === 'off');
    assert.equal(textOf(el).includes(READY), name === 'off');
  });
}

void test('off with another error shows its own card with the link, and no red alert', async (t) => {
  const words = 'Delamain could not close the port';
  const { el } = await open(t, { ...OFF, error: { words, link: ADMIN } });
  assert.equal(bannersOf(el).length, 0);
  assert.ok(byRole(el, 'alert').some((node) => textOf(node).includes(words) && hrefsOf(node).includes(ADMIN)));
  assert.ok(textOf(el).includes(ALL_WELL));
});

function keyboardPage(height) {
  const sizes = new Map();
  const marks = new Set();
  const root = {
    clientHeight: 800,
    ownerDocument: { activeElement: null },
    style: { setProperty: (name, value) => sizes.set(name, value), removeProperty: (name) => sizes.delete(name) },
    toggleAttribute: (name, on) => (on ? marks.add(name) : marks.delete(name)),
  };
  const viewport = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 });
  const change = (now) => {
    Object.assign(viewport, now);
    viewport.dispatchEvent(new Event('resize'));
    return { ...Object.fromEntries(sizes), up: marks.has('data-keyboard') };
  };
  return { root, viewport, change };
}

void test('the page takes the height that the keyboard leaves, and gets its own back', async () => {
  const { keepAboveKeyboard } = await import('./device.mjs');
  const { root, viewport, change } = keyboardPage(800);
  const stop = keepAboveKeyboard(root, viewport);

  assert.deepEqual(change({ height: 420, offsetTop: 90 }), {
    '--seen': '420px',
    '--seen-top': '90px',
    '--under': '290px',
    up: true,
  });
  assert.deepEqual(change({ height: 740, offsetTop: 0 }), { up: false }, 'the bars of the browser are no keyboard');
  assert.deepEqual(change({ height: 400, scale: 2 }), { up: false }, 'a zoom is no keyboard');
  stop();
  assert.deepEqual(change({ height: 420, scale: 1 }), { up: false });
});
