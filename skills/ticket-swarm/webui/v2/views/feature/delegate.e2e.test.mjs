import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { AttrElement } from '../../../../fixtures/attr-test-dom.mjs';
import { OWN_CHOICES, registerStandInProvider } from '../../../../fixtures/stand-in-provider.mjs';
import { startServer } from '../../../server/webui-server.mjs';
import { matchCommands } from '../../shell/commands.mjs';

registerStandInProvider({ mapModel: OWN_CHOICES.mapModel });
const FIXTURE = path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'webui');
const REGISTER = pathToFileURL(
  path.join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'stand-in-register.mjs'),
).href;
const REPO = path.join(import.meta.dirname, '..', '..', '..', '..', '..', '..');
const PARENT = 315;
const NOTE = 'Merge the small tickets first.\nKeep the API stable.';
const GATE = { id: 'standards-main', title: 'Standards on main' };

const cleanups = new WeakMap();
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for await (const run of stack.toReversed()) {
        await run();
      }
    });
  }
  cleanups.get(t).push(fn);
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  defer(t, () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function setEnv(t, key, value) {
  const before = process.env[key];
  const put = (next) => {
    if (next === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = next;
    }
  };
  put(value);
  defer(t, () => put(before));
}

const healthOf = (status) => ({
  checks: [{ ...GATE, group: 'standards', blocking: true, status, detail: 'detail' }],
  score: status === 'fail' ? 40 : 100,
  blocking: status === 'fail' ? 1 : 0,
});

const execInto = (ran) => async (argv) => {
  await sleep(0);
  ran.push(argv);
  return { code: 0, out: '' };
};

async function serve(t, { orchestrator, gate = 'pass', startGate = [] } = {}) {
  setEnv(t, 'CLAUDE_BIN', undefined);
  setEnv(t, 'NODE_OPTIONS', `${process.env.NODE_OPTIONS ?? ''} --import=${REGISTER}`);
  const root = tempDir(t, 'delegate-');
  cpSync(FIXTURE, root, { recursive: true });
  const bins = tempDir(t, 'delegate-bin-');
  const claude = path.join(bins, 'claude');
  const standin = path.join(bins, 'standin');
  writeFileSync(claude, '');
  writeFileSync(standin, '');
  const board = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(board), { recursive: true });
  const swarm = { provider: 'claude', claudeBin: claude, standinBin: standin, ...(orchestrator && { orchestrator }) };
  writeFileSync(board, JSON.stringify({ repo: 'acme/demo', swarm }));
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...data, health: healthOf(gate), startGate }));
  const spawned = [];
  const ran = [];
  const exec = execInto(ran);
  const spawn = (command, argv, options) => {
    spawned.push({ command, argv: Array.isArray(argv) ? argv : [], inbox: options?.env?.SWARM_INBOX });
    return { pid: process.pid, on: () => {}, unref: () => {}, kill: () => true };
  };
  const home = tempDir(t, 'delegate-home-');
  const server = await startServer({ root, port: 0, exec, spawn, kill: () => {}, home });
  defer(t, () => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (body) => {
    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20e3),
    });
    return { status: response.status, text: await response.text() };
  };
  const orchs = () =>
    spawned
      .map(({ command, argv, inbox }) => ({ command, argv: [...argv, ...inboxTexts(inbox)] }))
      .filter((s) => s.argv.some((a) => String(a).includes('/orchestrate-parent')));
  return { root, url, post, orchs, ran };
}

const inboxTexts = (inbox) =>
  inbox && existsSync(inbox)
    ? readFileSync(inbox, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l).message?.content?.[0]?.text)
    : [];

const startBody = (more = {}) => ({ action: 'start', parent: PARENT, ...more });
const promptOf = (run) => run.argv.find((a) => String(a).includes(`/orchestrate-parent ${PARENT}`));
const accepted = ({ status, text }) => assert.ok(status >= 200 && status < 300, `status ${status}: ${text}`);

void test('the note reaches the first prompt of the orchestrator', { timeout: 30e3 }, async (t) => {
  const s = await serve(t);
  accepted(await s.post(startBody({ note: NOTE })));
  const [run] = s.orchs();
  assert.ok(run, 'no orchestrator started');
  const prompt = promptOf(run);
  assert.ok(prompt, run.argv.join(' '));
  for (const line of NOTE.split('\n')) {
    assert.ok(prompt.includes(line), `the prompt has no "${line}": ${prompt}`);
  }
});

void test('a start with the model of the dialog spawns that model', { timeout: 30e3 }, async (t) => {
  const s = await serve(t, { orchestrator: { model: 'sonnet' } });
  accepted(await s.post(startBody({ model: 'haiku', note: 'x', optimizer: true })));
  const [run] = s.orchs();
  assert.equal(run.argv[run.argv.indexOf('--model') + 1], 'haiku');
});

function footprint(s) {
  const dir = path.join(s.root, '.claude', 'swarm');
  const files = existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && !e.name.endsWith('.jsonl') && !e.name.endsWith('.err'))
        .map((e) => `${e.name} ${readFileSync(path.join(e.parentPath, e.name), 'utf8')}`)
    : [];
  return [...s.orchs().flatMap((r) => r.argv), ...files].join('\n');
}

const OPTIMIZER_OFF = /no[-_ ]?optimi[sz]er|optimi[sz]er["'\\:=\s-]{0,8}(?:false|off)/iu;

for (const [optimizer, off] of [
  [false, true],
  [true, false],
]) {
  void test(
    `a start with optimizer ${optimizer} ${off ? 'turns' : 'does not turn'} the optimizer off for the run`,
    {
      timeout: 30e3,
    },
    async (t) => {
      const s = await serve(t);
      accepted(await s.post(startBody({ optimizer })));
      assert.equal(s.orchs().length, 1);
      assert.equal(OPTIMIZER_OFF.test(footprint(s)), off, footprint(s).slice(0, 2000));
    },
  );
}

function matchesOne(el, compound) {
  const parts = compound.match(/\[[^\]]*\]|[#.:]?[\w-]+|\*/gu) ?? [];
  return parts.every((part) => {
    if (part === '*' || part === ':scope') {
      return true;
    }
    if (part.startsWith('#')) {
      return el.getAttribute('id') === part.slice(1);
    }
    if (part.startsWith('.')) {
      return el.hasClass(part.slice(1));
    }
    if (part.startsWith(':')) {
      return part === ':checked' && Boolean(el.checked);
    }
    if (part.startsWith('[')) {
      const [name, value] = part.slice(1, -1).split('=');
      return value === undefined ? el.attrs.has(name) : el.getAttribute(name) === value.replaceAll(/["']/gu, '');
    }
    return el.tag === part.toLowerCase();
  });
}

function matches(el, selector) {
  return selector.split(',').some((one) => {
    const chain = one
      .trim()
      .replace(/^:scope\s*>\s*/u, '')
      .replaceAll(/\s*>\s*/gu, ' ')
      .split(/\s+/u);
    if (!matchesOne(el, chain.at(-1))) {
      return false;
    }
    let up = el.parent;
    for (const compound of chain.slice(0, -1).toReversed()) {
      while (up && !matchesOne(up, compound)) {
        up = up.parent;
      }
      if (!up) {
        return false;
      }
      up = up.parent;
    }
    return true;
  });
}

const dataName = (name) => `data-${String(name).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

const datasetOf = (el) =>
  new Proxy(
    {},
    {
      get: (_, name) => el.getAttribute(dataName(name)) ?? undefined,
      set: (_, name, value) => {
        el.setAttribute(dataName(name), value);
        return true;
      },
    },
  );

function classListOf(el) {
  const names = () => new Set(el.className.split(' ').filter(Boolean));
  const write = (set) => el.setAttribute('class', [...set].join(' '));
  const add = (...n) => write(new Set([...names(), ...n]));
  const remove = (...n) => write(new Set([...names()].filter((x) => !n.includes(x))));
  const toggle = (n, on = !names().has(n)) => (on ? add(n) : remove(n));
  return { add, remove, toggle, contains: (n) => names().has(n) };
}

class El extends AttrElement {
  constructor(tag) {
    super();
    this.tag = tag.toLowerCase();
    this.style = { setProperty: () => {} };
    this.kids = [];
    this.parent = null;
    this.state = {};
  }

  get tagName() {
    return this.tag.toUpperCase();
  }

  get children() {
    return this.kids.filter((c) => c instanceof El);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get childNodes() {
    return this.kids;
  }

  get parentElement() {
    return this.parent;
  }

  get parentNode() {
    return this.parent;
  }

  hasClass(name) {
    return (this.attrs.get('class') ?? '').split(' ').includes(name);
  }

  get classList() {
    return classListOf(this);
  }

  get dataset() {
    return datasetOf(this);
  }

  get id() {
    return this.attrs.get('id') ?? '';
  }

  set id(value) {
    this.setAttribute('id', value);
  }

  get name() {
    return this.attrs.get('name') ?? '';
  }

  set name(value) {
    this.setAttribute('name', value);
  }

  get type() {
    return this.attrs.get('type') ?? (this.tag === 'button' ? 'submit' : 'text');
  }

  set type(value) {
    this.setAttribute('type', value);
  }

  get disabled() {
    return this.attrs.has('disabled');
  }

  set disabled(on) {
    this.toggleAttribute('disabled', Boolean(on));
  }

  get checked() {
    return this.state.checked ?? this.attrs.has('checked');
  }

  set checked(on) {
    this.state.checked = Boolean(on);
  }

  get selected() {
    return this.state.selected ?? this.attrs.has('selected');
  }

  set selected(on) {
    this.state.selected = Boolean(on);
  }

  get options() {
    return this.all().filter((e) => e.tag === 'option');
  }

  get value() {
    if (this.tag === 'select') {
      const { options } = this;
      const chosen = options.find((o) => o.value === this.state.value) ?? options.find((o) => o.selected);
      return (chosen ?? options[0])?.value ?? '';
    }
    if (this.tag === 'option') {
      return this.attrs.get('value') ?? this.textContent;
    }
    if (this.tag === 'textarea') {
      return this.state.value ?? this.textContent;
    }
    return this.state.value ?? this.attrs.get('value') ?? '';
  }

  set value(next) {
    this.state.value = String(next);
    if (this.tag === 'option') {
      this.setAttribute('value', next);
    }
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof El) {
        kid.remove();
        kid.parent = this;
      }
      this.kids.push(kid);
    }
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  prepend(...kids) {
    const rest = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...rest);
  }

  replaceChildren(...kids) {
    for (const kid of this.children) {
      kid.parent = null;
    }
    this.kids = [];
    this.append(...kids);
  }

  replaceWith(...next) {
    const { parent } = this;
    if (parent) {
      for (const n of next) {
        n.remove?.();
        n.parent = parent;
      }
      parent.kids.splice(parent.kids.indexOf(this), 1, ...next);
      this.parent = null;
    }
  }

  remove() {
    if (this.parent) {
      this.parent.kids = this.parent.kids.filter((c) => c !== this);
      this.parent = null;
    }
  }

  set innerHTML(html) {
    this.replaceChildren(String(html).replaceAll(/<[^>]*>/gu, ''));
  }

  set textContent(text) {
    this.replaceChildren(String(text));
  }

  get textContent() {
    return this.kids.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }

  all() {
    return [this, ...this.children.flatMap((c) => c.all())];
  }

  querySelectorAll(selector) {
    return this.all()
      .slice(1)
      .filter((e) => matches(e, selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  matches(selector) {
    return matches(this, selector);
  }

  closest(selector) {
    return matches(this, selector) ? this : (this.parent?.closest(selector) ?? null);
  }

  contains(other) {
    return this.all().includes(other);
  }

  removeEventListener(type, run) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((r) => r !== run),
    );
  }

  emit(type, bubbles = true) {
    const event = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault: () => {
        event.defaultPrevented = true;
      },
      stopPropagation: () => {
        event.stopped = true;
      },
    };
    for (let el = this; el && !event.stopped; el = bubbles ? el.parent : null) {
      event.currentTarget = el;
      el[`on${type}`]?.(event);
      for (const run of el.listeners.get(type) ?? []) {
        run.call(el, event);
      }
    }
    return event;
  }

  dispatchEvent(event) {
    return !this.emit(event.type).defaultPrevented;
  }

  click() {
    if (this.disabled) {
      return;
    }
    const box = this.tag === 'input' && ['checkbox', 'radio'].includes(this.type);
    if (box) {
      this.checked = this.type === 'radio' ? true : !this.checked;
    }
    const event = this.emit('click');
    if (box) {
      this.emit('input');
      this.emit('change');
      return;
    }
    const button = this.closest('button');
    if (!event.defaultPrevented && button?.type === 'submit') {
      button.closest('form')?.requestSubmit(button);
    }
  }

  requestSubmit() {
    const event = this.emit('submit');
    if (!event.defaultPrevented && this.getAttribute('method') === 'dialog') {
      this.closest('dialog')?.close();
    }
  }

  showModal() {
    this.setAttribute('open', '');
  }

  show() {
    this.showModal();
  }

  close() {
    this.attrs.delete('open');
    this.emit('close', false);
  }

  focus() {
    this.state.focused = true;
  }

  blur() {
    this.state.focused = false;
  }

  scrollIntoView() {
    this.state.scrolled = true;
  }
}

const pageOf = (body) => ({
  body,
  visibilityState: 'hidden',
  documentElement: new El('html'),
  activeElement: null,
  createElement: (tag) => new El(tag),
  createElementNS: (_, tag) => new El(tag),
  createTextNode: (text) => String(text),
  querySelector: (selector) => body.querySelector(selector),
  querySelectorAll: (selector) => body.querySelectorAll(selector),
  getElementById: (id) => body.all().find((e) => e.id === id) ?? null,
  addEventListener: () => {},
  removeEventListener: () => {},
});

function browser(t, get) {
  const body = new El('body');
  const main = new El('main');
  main.setAttribute('id', 'view');
  body.append(main);
  const requests = [];
  const saved = {
    document: globalThis.document,
    fetch: globalThis.fetch,
    matchMedia: globalThis.matchMedia,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    getComputedStyle: globalThis.getComputedStyle,
  };
  globalThis.matchMedia = () => ({ matches: false, addEventListener: () => {} });
  globalThis.MutationObserver = class {
    observe() {}
  };
  globalThis.ResizeObserver = globalThis.MutationObserver;
  globalThis.getComputedStyle = () => ({ fontSize: '16px', getPropertyValue: () => '' });
  globalThis.document = pageOf(body);
  globalThis.fetch = async (url, options = {}) => {
    if ((options.method ?? 'GET') === 'POST') {
      requests.push({ path: String(url), body: JSON.parse(options.body) });
      return Response.json({ argv: [] }, { status: 202 });
    }
    return get(String(url), saved.fetch);
  };
  const pageLeft = pageOf(new El('body'));
  t.after(() => Object.assign(globalThis, saved, { document: saved.document ?? pageLeft }));
  const nav = {
    arg: undefined,
    query: {},
    went: [],
    go: (hash) => nav.went.push(hash),
    redraw: () => {},
    post: async (url, sent) => {
      requests.push({ path: url, body: sent });
      return true;
    },
  };
  return { body, main, requests, nav, realFetch: saved.fetch };
}

async function until(what, find) {
  const end = Date.now() + 5000;
  const look = async () => {
    const found = find();
    if (found) {
      return found;
    }
    assert.ok(Date.now() < end, `${what} did not show within 5 s`);
    await sleep(20);
    return look();
  };
  return look();
}

const buttons = (root) => root.all().filter((e) => e.tag === 'button');
const buttonNamed = (root, re) => buttons(root).find((b) => re.test(b.textContent.trim()));
const dialogOf = (body, n) =>
  body.all().find((e) => e.tag === 'dialog' && e.textContent.includes(`Delegate #${n} to an orchestrator`));

function nameOf(root, control) {
  const bound = control.id ? root.all().find((e) => e.tag === 'label' && e.getAttribute('for') === control.id) : null;
  return [control.getAttribute('aria-label'), control.closest('label')?.textContent, bound?.textContent]
    .filter(Boolean)
    .join(' ');
}

function switchNamed(dialog, re) {
  const found = dialog
    .all()
    .find(
      (e) =>
        ((e.tag === 'input' && e.type === 'checkbox') || e.getAttribute('role') === 'switch') &&
        re.test(`${nameOf(dialog, e)} ${e.tag === 'button' ? e.textContent : ''}`),
    );
  assert.ok(found, `the dialog has no switch ${re}: ${dialog.textContent}`);
  return found;
}

const isOn = (sw) =>
  sw.tag === 'input' ? sw.checked : [sw.getAttribute('aria-checked'), sw.getAttribute('aria-pressed')].includes('true');

const flip = (sw, on) => {
  if (isOn(sw) !== on) {
    sw.click();
  }
};

const MODEL = /^tier\s*([123])\b/iu;

function modelControl(dialog) {
  const select = dialog.all().find((e) => e.tag === 'select' && e.options.some((o) => MODEL.test(o.value)));
  const radios = dialog.all().filter((e) => e.tag === 'input' && e.type === 'radio' && MODEL.test(e.value));
  const group = buttons(dialog).filter((b) => MODEL.test(b.textContent.trim()));
  assert.ok(select || radios.length > 0 || group.length > 0, `no model choice: ${dialog.textContent}`);
  return { select, radios, group };
}

function chosenModel(dialog) {
  const { select, radios, group } = modelControl(dialog);
  const value = select
    ? select.value
    : (radios.find((r) => r.checked)?.value ??
      group.find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent.trim());
  const n = MODEL.exec(value ?? '')?.[1];
  return n && `tier${n}`;
}

function chooseModel(dialog, model) {
  const { select, radios, group } = modelControl(dialog);
  const is = (text) => `tier${MODEL.exec(text.trim())?.[1]}` === model;
  if (select) {
    select.value = select.options.find((o) => is(o.value)).value;
    select.emit('input');
    select.emit('change');
  } else {
    (radios.find((r) => is(r.value)) ?? group.find((b) => is(b.textContent))).click();
  }
}

function writeNote(dialog, text) {
  const box =
    dialog.all().find((e) => e.tag === 'textarea') ??
    dialog.all().find((e) => e.tag === 'input' && /note/iu.test(nameOf(dialog, e)));
  assert.ok(box, `the dialog has no note: ${dialog.textContent}`);
  box.value = text;
  box.emit('input');
  box.emit('change');
}

async function viewModel(url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10e3);
  try {
    const response = await fetch(`${url}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop();
      const found = blocks
        .filter((b) => b.startsWith('data: '))
        .map((b) => JSON.parse(b.slice(6)))
        .find((m) => m.health);
      if (found) {
        return found;
      }
    }
    throw new Error('the event stream ended with no health result');
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

const feature = (n) => ({
  n,
  title: 'Swarm Web UI',
  status: 'In progress',
  pr: null,
  base: `parent/${n}`,
  behind: 0,
  done: 0,
  total: 1,
  costUsd: 0,
  lane: 'planned',
  lockedProvider: null,
  tickets: [
    {
      n: n + 1,
      title: 'Child',
      state: 'Ready',
      status: 'Ready',
      phase: null,
      run: null,
      planned: 'Tier 1',
      round: 0,
      costUsd: 0,
      blockedBy: [],
      openBlockers: [],
    },
  ],
});

async function modelFor(url, n) {
  const real = await viewModel(url);
  return {
    ...real,
    providers: real.providers.map((p) => Object.assign(p, { available: true, reason: null, fix: null })),
    features: [feature(n)],
    loose: [],
    shipped: [],
    runs: [],
    run: null,
    inbox: [],
    warnings: [],
  };
}

async function mapPage(t, n, options) {
  const s = await serve(t, options);
  const model = await modelFor(s.url, n);
  const page = browser(t, (url, real) => real(`${s.url}${url}`));
  const { render } = await import('../map/map.mjs');
  const draw = () => render(page.main, model, page.nav);
  page.nav.redraw = draw;
  draw();
  const lane = page.main.all().find((e) => e.tag === 'section' && e.getAttribute('data-n') === String(n));
  assert.ok(lane, 'the Map has no lane of the feature');
  return { ...page, model, lane, draw };
}

async function openFromLane(page, n) {
  const button = buttonNamed(page.lane, /^Delegate/u);
  assert.ok(button, `the lane has no Delegate button: ${page.lane.textContent}`);
  button.click();
  return until('the Delegate dialog', () => dialogOf(page.body, n));
}

const starts = (requests) => requests.filter((r) => r.path === '/action' && r.body.action === 'start');

async function confirm(page, n, name = /^Delegate$/u) {
  const button = buttonNamed(dialogOf(page.body, n), name);
  assert.ok(button, `no confirm ${name}: ${buttons(dialogOf(page.body, n)).map((b) => b.textContent)}`);
  button.click();
  await until('the start request', () => starts(page.requests).length > 0);
  await sleep(50);
  assert.equal(starts(page.requests).length, 1);
  return starts(page.requests)[0].body;
}

void test('the lane button says Delegate and opens the dialog before it starts', { timeout: 30e3 }, async (t) => {
  const page = await mapPage(t, 401);
  assert.doesNotMatch(page.lane.textContent, /Start swarm|Start anyway/iu);
  const dialog = await openFromLane(page, 401);
  assert.deepEqual(starts(page.requests), [], 'the start ran before the confirm');
  assert.ok(buttonNamed(dialog, /^Delegate$/u), 'no Delegate confirm');
  assert.ok(!buttonNamed(dialog, /anyway/iu), 'Delegate anyway with no failing check');
});

void test('the Provider and backup switches moved off the lane', { timeout: 30e3 }, async (t) => {
  const page = await mapPage(t, 402);
  const controls = page.lane.all().filter((e) => e.attrs.has('data-provider') || e.attrs.has('data-backup'));
  assert.equal(controls.length, 0, page.lane.textContent);
});

for (const [n, setting, expected] of [
  [403, undefined, 'tier3'],
  [404, { model: 'sonnet' }, 'tier2'],
]) {
  void test(`the dialog preselects ${expected}`, { timeout: 30e3 }, async (t) => {
    const page = await mapPage(t, n, { orchestrator: setting });
    assert.equal(chosenModel(await openFromLane(page, n)), expected);
  });
}

void test('the optimizer switch is on by default and the dialog has no override', { timeout: 30e3 }, async (t) => {
  const page = await mapPage(t, 405);
  const dialog = await openFromLane(page, 405);
  assert.equal(isOn(switchNamed(dialog, /optimi[sz]er/iu)), true);
  const body = await confirm(page, 405);
  assert.equal(body.parent, 405);
  assert.notEqual(body.optimizer, false);
  assert.notEqual(body.override, true);
});

void test('confirm posts the model, Provider, backup, Auto merge, optimizer and note', { timeout: 30e3 }, async (t) => {
  const n = 406;
  const page = await mapPage(t, n);
  await openFromLane(page, n);
  const dialog = () => dialogOf(page.body, n);
  const provider = buttonNamed(dialog(), /^Stand-in/u);
  assert.ok(provider, `the dialog has no Provider choice: ${dialog().textContent}`);
  provider.click();
  flip(switchNamed(dialog(), /backup/iu), true);
  flip(switchNamed(dialog(), /auto.?merge/iu), true);
  flip(switchNamed(dialog(), /optimi[sz]er/iu), false);
  chooseModel(dialog(), 'tier1');
  writeNote(dialog(), NOTE);
  const body = await confirm(page, n);
  assert.equal(body.parent, n);
  assert.equal(body.model, 'tier1');
  assert.equal(body.provider, 'standin');
  assert.equal(body.backup, true);
  assert.equal(body.optimizer, false);
  assert.equal(body.note?.replaceAll('\r', ''), NOTE);
  const merge = page.requests.some((r) => r.body.autoMerge === true);
  assert.ok(merge, `Auto merge was not sent: ${JSON.stringify(page.requests)}`);
});

void test('a failing blocking check gives "Delegate anyway" and override true', { timeout: 30e3 }, async (t) => {
  const n = 407;
  const page = await mapPage(t, n, { gate: 'fail' });
  assert.doesNotMatch(page.lane.textContent, /Start anyway/iu);
  const dialog = await openFromLane(page, n);
  assert.ok(dialog.textContent.includes(GATE.title), `no health block: ${dialog.textContent}`);
  assert.ok(!buttonNamed(dialog, /^Delegate$/u), 'a plain Delegate confirm with a failing check');
  const body = await confirm(page, n, /^Delegate anyway$/u);
  assert.equal(body.override, true);
});

const PLANNED_FAIL = {
  id: 'planned-feature',
  group: 'start',
  title: 'A planned model on each ticket',
  blocking: true,
  status: 'fail',
  detail: 'no planned model: #412',
};
const MAIN_GREEN = {
  id: 'gates-main',
  group: 'start',
  title: 'Gates are green on main',
  blocking: true,
  status: 'pass',
};

void test(
  'the dialog reads the Start gate fresh: a fail shows under Before start and asks Delegate anyway',
  { timeout: 30e3 },
  async (t) => {
    const n = 411;
    const page = await mapPage(t, n, { startGate: [MAIN_GREEN, PLANNED_FAIL] });
    await openFromLane(page, n);
    const dialog = () => dialogOf(page.body, n);
    await until('the Start gate rows', () => dialog().textContent.includes(PLANNED_FAIL.title));
    assert.match(dialog().textContent, /Before start · checked just now/u);
    assert.ok(dialog().textContent.includes(MAIN_GREEN.title), dialog().textContent);
    assert.ok(buttonNamed(dialog(), /^Check again$/u), 'no Check again');
    assert.ok(!buttonNamed(dialog(), /^Delegate$/u), 'a plain Delegate confirm with a Start gate fail');
    const body = await confirm(page, n, /^Delegate anyway$/u);
    assert.equal(body.override, true);
  },
);

void test('a passing Start gate keeps the plain Delegate', { timeout: 30e3 }, async (t) => {
  const n = 412;
  const page = await mapPage(t, n, { startGate: [MAIN_GREEN] });
  await openFromLane(page, n);
  const dialog = () => dialogOf(page.body, n);
  await until('the Start gate rows', () => dialog().textContent.includes(MAIN_GREEN.title));
  assert.ok(buttonNamed(dialog(), /^Delegate$/u), 'no Delegate confirm');
});

for (const gate of ['pass', 'fail']) {
  void test(`the command box says Delegate and opens no start by itself (${gate})`, { timeout: 30e3 }, async (t) => {
    const n = gate === 'pass' ? 408 : 409;
    const page = await mapPage(t, n, { gate });
    const list = matchCommands('delegate', page.model);
    const command = list.find((c) => c.label.includes(`#${n}`));
    assert.ok(command, `no Delegate command: ${list.map((c) => c.label)}`);
    assert.match(command.label, /^Delegate/u);
    assert.ok(!matchCommands('', page.model).some((c) => /start swarm|start anyway/iu.test(c.label)));
    const calls = [];
    const app = new Proxy(
      {},
      {
        get:
          (_, name) =>
          (...args) => {
            calls.push([name, ...args]);
            return Promise.resolve(true);
          },
      },
    );
    command.run(app);
    await until('the dialog or a call of the app', () => dialogOf(page.body, n) || calls.length > 0);
    const posted = calls.filter(([name, url]) => name === 'post' && url === '/action');
    assert.deepEqual(posted, [], 'the command started with no dialog');
    assert.deepEqual(starts(page.requests), []);
  });
}

void test('Publish and delegate publishes, then opens the dialog of the new parent', { timeout: 30e3 }, async (t) => {
  const s = await serve(t);
  const model = await modelFor(s.url, 410);
  const NEW = 900;
  const session = {
    id: 's1',
    state: 'done',
    idea: 'A new thing',
    decisions: [],
    draft: {
      title: 'New thing',
      tickets: [{ id: 'A', title: 'First part', model: 'Tier 2', blockedBy: [], warnings: [] }],
    },
    outline: [],
    published: null,
    estimate: null,
    impact: { story: { stories: [] }, places: [], files: [], interfaces: [], components: [], decisions: [] },
    signoff: { story: true, code: true },
  };
  let published = null;
  const page = browser(t, (url, real) =>
    url.startsWith('/plan') ? Response.json({ ...session, published }) : real(`${s.url}${url}`),
  );
  const { render } = await import('../plan/plan.mjs');
  page.main.setAttribute('data-view', 'plan');
  page.nav.arg = session.id;
  const draw = () => render(page.main, model, page.nav);
  page.nav.redraw = draw;
  const post = page.nav.post;
  page.nav.post = async (url, body) => {
    if (url === '/plan/publish') {
      published = { parent: NEW, complete: true, created: [{ draftId: 'A', number: NEW + 1 }] };
    }
    return post(url, body);
  };
  draw();
  const gate = await until('the open gate', () => buttonNamed(page.body, /^(?:Next: )?create \d+ tickets?/iu));
  gate.click();
  const create = await until('Create on the board', () => buttonNamed(page.body, /^Create .*on the board/iu));
  const both = /^Publish and delegate$/u;
  if (!buttonNamed(page.body, both)) {
    create.click();
  }
  const button = await until('"Publish and delegate"', () => buttonNamed(page.body, both));
  button.click();
  await until('the Delegate dialog of the new parent', () => dialogOf(page.body, NEW));
  const sent = page.requests.find((r) => r.path === '/plan/publish');
  assert.deepEqual(sent?.body, { id: session.id, confirm: true });
  assert.deepEqual(starts(page.requests), [], 'the start ran before the confirm');
  const body = await confirm(page, NEW);
  assert.equal(body.parent, NEW);
});

void test('the glossary defines Orchestrator and Delegate, and the spec says Delegate', () => {
  const glossary = readFileSync(path.join(REPO, 'GLOSSARY.md'), 'utf8');
  for (const term of ['Orchestrator', 'Delegate']) {
    assert.match(glossary, new RegExp(String.raw`^(?:#+\s*|[-*]\s*)?\**${term}\**\s*(?::|$|—|-|\|)`, 'mu'), term);
  }
  assert.match(glossary, /avoid[^\n]*\n?[^\n]*assign/iu);
  const spec = readFileSync(path.join(REPO, 'docs', 'SPEC.md'), 'utf8');
  assert.match(spec, /\bDelegate\b/u);
  assert.doesNotMatch(spec, /Start swarm/u);
});

const swarmFile = (s, name) => path.join(s.root, '.claude', 'swarm', name);

void test(
  'a start with limits leaves the agents for the runner and sets the tests at once',
  { timeout: 30e3 },
  async (t) => {
    const s = await serve(t);
    accepted(await s.post(startBody({ limits: { slots: 5, gates: 2, files: 4 } })));

    assert.deepEqual(JSON.parse(readFileSync(swarmFile(s, `p${PARENT}.slots.json`), 'utf8')), { slots: 5 });
    await until('the test limits', () => s.ran.length > 1);
    assert.deepEqual(s.ran, [
      ['test-slots', '--run', `p${PARENT}`, '--gates', '2'],
      ['test-slots', '--files', '4'],
    ]);
  },
);

void test('a start with a limit out of range starts nothing', { timeout: 30e3 }, async (t) => {
  const s = await serve(t);
  for await (const limits of [{ slots: 0 }, { slots: 9 }, { gates: 99 }, { files: 0 }, { slots: '3' }, [], 4]) {
    const { status, text } = await s.post(startBody({ limits }));
    assert.equal(status, 400, `${JSON.stringify(limits)}: ${text}`);
  }

  assert.deepEqual(s.orchs(), []);
  assert.equal(existsSync(swarmFile(s, `p${PARENT}.slots.json`)), false);
});
