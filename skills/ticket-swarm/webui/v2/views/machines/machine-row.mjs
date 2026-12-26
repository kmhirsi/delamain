import { agentButton } from '../../shell/agent-button.mjs';
import { h, icon, menuOf } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { dropGateMark, keptGateMark } from '../feature/gate-mark.mjs';
import { acts, commandBox, confirmPress, download, nowBox, press, slot, stepsOf } from './machine-parts.mjs';
import { setupLanes, setupMark, setupMore, waitsForSetup } from './machine-setup.mjs';
import { askAbout, leftText, pastText, placeOf, runText, trialText, underText } from './machine-words.mjs';

const STEP_NAMES = ['Connect', 'Set up', 'Failures show', 'All tests', 'How many at once'];
const MARKS = { ready: 'done', fail: 'failed', down: 'waiting', new: 'todo' };
const MOST = 16;
const GROW = { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };

function strip(kind, past, now) {
  const bars = past.map((run) => {
    const { left, width } = placeOf(run, now);
    const style = `left:${left}%;width:${width}%`;
    return h('i', { 'data-kind': kind, 'data-s': run.result, title: pastText(kind, run), style });
  });
  return h('div', { class: 'mc-strip', role: 'img', 'aria-label': `${past.length} runs in the last hour` }, ...bars);
}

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
  return stepsOf(STEP_NAMES, (i) => stepState(i, trial), pct);
}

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
  if (waitsForSetup(machine)) {
    return setupLanes(machine, act);
  }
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
  const isNew = waitsForSetup(machine);
  const own = isNew ? setupMark(machine) : MARKS[state];
  const mark = own ? stateMark(own) : h('span', { class: 'spinner' });
  const plain = state === 'fail' || isNew;
  return [
    h('b', {}, mark, nameOf(machine)),
    h('small', {}, underText(machine, tools.now)),
    plain ? null : menu(machine, tools),
  ].filter(Boolean);
}

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;

function signsOf(machine, now) {
  const { state, name, host, known, joined, sent, setup, setting, trial, down } = machine;
  const lanes = machine.lanes.map((one) => [one.now, one.past.map((run) => placeOf(run, now))]);
  return {
    who: [state, name, host, known, setting?.state, underText(machine, now)],
    lanes: [state, known, joined, down?.why, trial, lanes, setting],
    more: [state, known, setup, setting, state === 'fail' ? [trial, joined] : sent],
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
