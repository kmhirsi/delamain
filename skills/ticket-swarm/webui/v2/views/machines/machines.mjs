import { banner } from '../../shell/banner.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { answerOf, failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { addRow } from './machine-add.mjs';
import { press } from './machine-parts.mjs';
import { machineRow } from './machine-row.mjs';
import { headText, lengthText, underText } from './machine-words.mjs';

const FAST_MS = 1500;
const SLOW_MS = 5000;

const page = {
  root: null,
  parts: null,
  rows: new Map(),
  data: null,
  error: '',
  refused: '',
  adding: null,
  nav: null,
  host: null,
  timer: 0,
};

async function ask(path, body) {
  const headers = { 'content-type': 'application/json' };
  try {
    return await answerOf(await fetch(path, body && { method: 'POST', headers, body: JSON.stringify(body) }));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

const shown = () => Boolean(page.host?.isConnected) && page.root.parentElement === page.host;

const lively = (data) =>
  Boolean(data?.machines.some((m) => m.state === 'trial' || m.lanes.some((lane) => lane.now.length > 0)));

async function read() {
  clearTimeout(page.timer);
  const answer = await ask('/machines');
  page.error = answer.error ?? '';
  page.data = answer.error ? page.data : answer;
  clearTimeout(page.timer);
  if (shown()) {
    draw();
    page.timer = setTimeout(() => void read(), lively(page.data) ? FAST_MS : SLOW_MS);
  }
}

async function act(name, body) {
  const answer = await ask(`/machines/${name}`, body);
  page.refused = answer.error ?? '';
  await read();
}

async function openAdd() {
  page.adding = { devices: null, error: '' };
  draw();
  const { devices = [], error = '' } = await ask('/machines/devices');
  if (page.adding) {
    page.adding = { devices, error };
    draw();
  }
}

function closeAdd() {
  page.adding = null;
  draw();
}

async function pick(device) {
  const { error } = await ask('/machines/add', device);
  if (error) {
    page.adding = { ...page.adding, error };
    draw();
    return;
  }
  page.adding = null;
  await read();
}

function homeRow(ready) {
  const words = ready
    ? 'Runs tests only when no machine answers.'
    : 'Runs all tests now. Add a machine, and the gates and the test files of agents run there.';
  return h(
    'section',
    { class: 'mc-row', 'data-machine': 'home' },
    h(
      'div',
      { class: 'mc-who' },
      h('b', {}, icon('desktop'), 'This PC'),
      h('small', {}, ready ? 'Backup' : 'Runs the tests'),
    ),
    h('div', { class: 'mc-lanes' }, h('div', { class: 'mc-note' }, words)),
  );
}

const readingRow = () =>
  h(
    'section',
    { class: 'mc-row' },
    h('div', { class: 'mc-who', role: 'status' }, h('b', {}, h('span', { class: 'spinner' }), 'Reading')),
  );

function alarmOf({ home, now }) {
  const runs = home.length === 1 ? '1 test run' : `${home.length} test runs`;
  const last = lengthText(now - home.at(-1).at);
  return banner(
    'red',
    'No test machine answered',
    `${runs} used this PC in the last hour, the last one ${last} ago. Check that the machines are on and connected to Tailscale.`,
  );
}

function part(name, sign, make) {
  const { parts } = page;
  const text = JSON.stringify(sign);
  if (parts.signs[name] !== text) {
    parts.signs[name] = text;
    parts[name].replaceChildren(...make().filter(Boolean));
  }
}

function drawRows(data) {
  const ids = new Set(data.machines.map((m) => m.id));
  for (const [id, row] of page.rows) {
    if (!ids.has(id)) {
      row.drop();
      page.rows.delete(id);
    }
  }
  const { list } = page.parts;
  const tools = { now: data.now, command: data.command, act, draft: (text) => page.nav.draft(text) };
  for (const [i, machine] of data.machines.entries()) {
    if (!page.rows.has(machine.id)) {
      page.rows.set(machine.id, machineRow(machine.id));
    }
    const row = page.rows.get(machine.id);
    if (list.children[i] !== row.el) {
      list.insertBefore(row.el, list.children[i] ?? null);
    }
    row.draw(machine, tools);
  }
}

function sees(data) {
  const { count, waits } = headText(data);
  petSees('machines', {
    title: 'Machines',
    lines: [
      count,
      waits,
      ...data.machines.map((m) => `${m.name}: ${underText(m, data.now)}${m.trial?.why ? `. ${m.trial.why}` : ''}`),
    ],
  });
}

function draw() {
  const { data, parts, adding } = page;
  const wrong = page.error || page.refused;
  const home = data?.home ?? [];
  part('alarm', [wrong, home, home.length > 0 && lengthText(data.now - home.at(-1).at)], () => [
    wrong ? h('p', { class: 'mc-error', role: 'alert' }, wrong) : null,
    home.length > 0 ? alarmOf(data) : null,
  ]);
  part('add', adding, () => [adding && addRow({ ...adding, pick, cancel: closeAdd })]);
  parts.button.disabled = adding !== null;
  if (!data) {
    parts.cols.hidden = true;
    part('home', page.error ? 'none' : 'reading', () => [page.error ? null : readingRow()]);
    return;
  }
  const { count, waits } = headText(data);
  parts.count.textContent = count;
  parts.waits.textContent = waits;
  parts.cols.hidden = data.machines.length === 0;
  drawRows(data);
  part('home', data.places > 0, () => [homeRow(data.places > 0)]);
  sees(data);
}

const box = (name) => h('div', { class: name });

function build() {
  const button = press('Add a machine', () => void openAdd(), { cls: 'primary', mark: 'more' });
  const cols = [h('span'), h('span', {}, 'Last hour'), h('span', {}, 'Now')];
  page.parts = {
    signs: {},
    count: h('p'),
    waits: h('strong', { class: 'mc-waits', role: 'status' }),
    button,
    alarm: box('mc-alarm'),
    cols: h('div', { class: 'mc-cols', 'aria-hidden': 'true' }, ...cols),
    list: box('mc-list'),
    add: box('mc-adding'),
    home: box('mc-home'),
  };
  const { count, waits, alarm, list, add, home } = page.parts;
  page.root = h(
    'div',
    { class: 'mc' },
    h('header', { class: 'mc-head' }, h('h1', {}, 'Machines'), count, waits, button),
    alarm,
    page.parts.cols,
    h('div', { class: 'mc-box' }, add, list, home),
  );
}

export function render(el, _model, nav) {
  page.nav = nav;
  if (!page.root) {
    build();
  }
  if (page.host !== el || page.root.parentElement !== el) {
    page.host = el;
    el.replaceChildren(page.root);
    draw();
    void read();
  }
}
