import { agentButton } from '../../shell/agent-button.mjs';
import { copyButton } from '../../shell/code-block.mjs';
import { h, icon, menuOf } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { dropGateMark, keptGateMark } from '../feature/gate-mark.mjs';
import { askAbout, leftText, pastText, placeOf, runText, trialText, underText } from './machine-words.mjs';

const STEP_NAMES = ['Connect', 'Set up', 'Failures show', 'All tests', 'How many at once'];
const MARKS = { ready: 'done', fail: 'failed', down: 'waiting', new: 'todo' };
const MOST = 16;
const GROW = { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
const SANDBOX =
  'The tests run in a container. It gets the code of this repo and can use the internet. It cannot reach the files of its host, your other Tailscale devices or your accounts.';

export function press(text, run, { cls = null, mark = null } = {}) {
  const el = h('button', { type: 'button', class: cls }, mark && icon(mark), text);
  el.addEventListener('click', async () => {
    el.disabled = true;
    await run();
    el.disabled = false;
  });
  return el;
}

function confirmPress(text, sure, run) {
  const words = h('span', {}, text);
  const el = press(
    words,
    async () => {
      if (el.dataset.sure === undefined) {
        el.dataset.sure = '';
        words.textContent = sure;
        return;
      }
      await run();
    },
    { cls: 'ghost' },
  );
  return el;
}

function strip(kind, past, now) {
  const bars = past.map((run) => {
    const { left, width } = placeOf(run, now);
    const style = `left:${left}%;width:${width}%`;
    return h('i', { 'data-kind': kind, 'data-s': run.result, title: pastText(kind, run), style });
  });
  return h('div', { class: 'mc-strip', role: 'img', 'aria-label': `${past.length} runs in the last hour` }, ...bars);
}

const nowBox = (mark, what, end = '') =>
  h('div', { class: 'mc-now' }, mark, h('span', { class: 'cut', title: what }, what), h('small', {}, end));

const freeBox = (words) => h('div', { class: 'mc-now', 'data-free': true }, h('span', { class: 'cut' }, words));

const lives = (...boxes) => h('div', { class: 'mc-lives' }, ...boxes);

function lane({ id }, { kind, now: live, past }, now) {
  const boxes = live.map((run) =>
    nowBox(keptGateMark(`${id}-${kind}-${run.slot}`, run.gate), runText(kind, run), leftText(run.gate)),
  );
  const free = freeBox(kind === 'gate' ? 'Free' : 'No test files of agents');
  return h(
    'div',
    { class: 'mc-slot', 'data-kind': kind },
    strip(kind, past, now),
    lives(...(boxes.length > 0 ? boxes : [free])),
  );
}

function stepState(i, { step, state }) {
  if (i < step || state === 'done') {
    return 'done';
  }
  return i > step ? 'todo' : state;
}

function stepsBar(trial) {
  const pct = trial.gates[0]?.pct ?? 0;
  const items = STEP_NAMES.map((name, i) => {
    const s = stepState(i, trial);
    const at = s === 'run';
    const props = { 'data-s': s, style: at ? `--p:${pct}%` : null, 'aria-current': at ? 'step' : null };
    return h('li', props, h('i'), h('span', {}, name));
  });
  return h('ol', { class: 'mc-steps' }, ...items);
}

const slot = (...kids) => h('div', { class: 'mc-slot' }, ...kids);

function trialLanes({ id, trial }) {
  const { what, end } = trialText(trial);
  if (trial.gates.length === 0) {
    return [slot(stepsBar(trial), nowBox(h('span', { class: 'spinner' }), what, end))];
  }
  const boxes = trial.gates.map((gate, i) =>
    nowBox(keptGateMark(`${id}-trial-${i}`, gate), i === 0 ? what : `Gate ${i + 1}`, leftText(gate)),
  );
  return [slot(stepsBar(trial), lives(...boxes))];
}

function failLane({ trial }) {
  const n = trial.files.length;
  const what = n > 0 ? `${n} test ${n === 1 ? 'file fails' : 'files fail'}` : 'Stopped here';
  return slot(
    stepsBar(trial),
    h('div', { class: 'mc-now', 'data-bad': true }, stateMark('failed'), h('span', { class: 'cut' }, what)),
  );
}

const note = (words, button) => h('div', { class: 'mc-note' }, h('span', {}, words), button);

function lanesOf(machine, { now, act }) {
  const { id, state, joined, down } = machine;
  const lanes = () => machine.lanes.map((one) => lane(machine, one, now));
  const make = {
    ready: lanes,
    trial: () => trialLanes(machine),
    fail: () => [failLane(machine), ...(joined ? lanes() : [])],
    down: () => {
      const past = machine.lanes.filter((one) => one.kind === 'gate').flatMap((one) => one.past);
      return [
        slot(
          strip('gate', past, now),
          note(
            down.why,
            press('Try now', () => act('knock', { id })),
          ),
        ),
      ];
    },
    new: () => [
      note(
        'It joins this repo when a dry run passes.',
        press('Start the dry run', () => act('trial', { id }), { cls: 'primary' }),
      ),
    ],
  };
  return make[state]();
}

const download = () =>
  h('a', { class: 'button', href: '/machines/setup', download: '' }, icon('download'), 'Download the setup file');

const commandBox = (text) => h('div', { class: 'mc-cmd' }, h('code', {}, text), copyButton(text, 'Copy the command'));

function sentWords({ name, sent }) {
  const words = {
    sending: [`Sending the setup file to ${name} over Tailscale. Then run this on it:`],
    sent: [h('b', {}, `The setup file is on ${name}.`), ' Tailscale delivered it. Run this there:'],
    failed: [
      h('b', {}, 'Tailscale could not send the setup file.'),
      ` ${sent?.why ?? ''} Copy it there yourself, then run:`,
    ],
  };
  return words[sent?.state] ?? [h('b', {}, `Put the setup file on ${name}, then run this there:`)];
}

const acts = (...kids) => h('div', { class: 'mc-acts' }, ...kids);

const setupMore = (machine, { act }) => [
  h('p', {}, ...sentWords(machine)),
  commandBox(machine.setup),
  h('p', {}, `The dry run starts by itself when the machine shows up. ${SANDBOX}`),
  acts(
    machine.sent?.state === 'sending' ? null : download(),
    press('Cancel', () => act('remove', { id: machine.id }), { cls: 'ghost' }),
  ),
];

function failMore(machine, { act, draft, command }) {
  const { trial, joined, id, name, known } = machine;
  const lines = trial.files.length > 0 ? trial.files.join('\n') : trial.detail;
  return [
    h('p', {}, h('b', {}, trial.why), joined ? ' It still takes tests, as after its last good dry run.' : ''),
    lines ? h('pre', { class: 'mc-lines' }, lines) : null,
    known ? null : commandBox(machine.setup),
    acts(
      press('Start the dry run again', () => act('trial', { id })),
      agentButton('Ask Delamain about it', askAbout(machine, command), draft),
      known ? null : download(),
      confirmPress(`Remove ${name}`, `Press again to remove ${name}`, () => act('remove', { id })),
    ),
  ].filter(Boolean);
}

const waitsForSetup = ({ state, known }) => state === 'trial' && !known;

function moreOf(machine, tools) {
  if (machine.state === 'fail') {
    return failMore(machine, tools);
  }
  return waitsForSetup(machine) ? setupMore(machine, tools) : [];
}

function menu({ id, name, state }, { act }) {
  const again = press('Start a dry run', () => act('trial', { id }), { cls: 'ghost' });
  return menuOf(
    { kind: 'kit-icon', name: 'mc-menu', title: `More for ${name}` },
    [icon('dots')],
    state === 'trial' ? null : again,
    confirmPress('Remove', 'Press again to remove', () => act('remove', { id })),
  );
}

const nameOf = ({ host, port, name }) => h('span', { class: 'cut', title: `${host}:${port}` }, name);

function whoOf(machine, tools) {
  const { state } = machine;
  const mark = state === 'trial' ? h('span', { class: 'spinner' }) : stateMark(MARKS[state]);
  const plain = state === 'fail' || waitsForSetup(machine);
  return [
    h('b', {}, mark, nameOf(machine)),
    h('small', {}, underText(machine, tools.now)),
    plain ? null : menu(machine, tools),
  ].filter(Boolean);
}

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;

function signsOf(machine, now) {
  const { state, name, host, known, joined, sent, setup, trial, down } = machine;
  const lanes = machine.lanes.map((one) => [one.now, one.past.map((run) => placeOf(run, now))]);
  return {
    who: [state, name, host, known, underText(machine, now)],
    lanes: [state, joined, down?.why, trial, lanes],
    more: [state, known, setup, state === 'fail' ? [trial, joined] : sent],
  };
}

const MAKE = { who: whoOf, lanes: lanesOf, more: moreOf };

export function machineRow(id) {
  const boxes = Object.fromEntries(Object.keys(MAKE).map((name) => [name, h('div', { class: `mc-${name}` })]));
  const el = h('section', { class: 'mc-row', 'data-machine': id }, ...Object.values(boxes));
  const seen = {};
  return {
    el,
    draw(machine, tools) {
      const from = el.isConnected ? el.offsetHeight : 0;
      const old = el.dataset.state;
      el.dataset.state = machine.state;
      for (const [name, sign] of Object.entries(signsOf(machine, tools.now))) {
        const text = JSON.stringify(sign);
        if (seen[name] !== text) {
          seen[name] = text;
          boxes[name].replaceChildren(...MAKE[name](machine, tools));
        }
      }
      const to = el.offsetHeight;
      if (old !== machine.state && from > 0 && from !== to && !still()) {
        el.animate([{ height: `${from}px` }, { height: `${to}px` }], GROW);
      }
    },
    drop() {
      for (let i = 0; i < MOST; i += 1) {
        for (const kind of ['gate', 'quick', 'trial']) {
          dropGateMark(`${id}-${kind}-${i}`);
        }
      }
      el.remove();
    },
  };
}
