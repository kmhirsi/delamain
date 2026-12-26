import { agentButton } from '../../shell/agent-button.mjs';
import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { acts, commandBox, download, nowBox, press, slot, stepsOf } from './machine-parts.mjs';
import { askAboutSetup } from './machine-words.mjs';

const HOST_STEPS = ['Sign in', 'Docker', 'Build', 'Start'];
const SHOWN_LINES = 6;
const SANDBOX =
  'The tests run in a container. It gets the code of this repo and can use the internet. It cannot reach the files of its host, your other Tailscale devices or your accounts.';
const TURN_ON = {
  windows: [
    'Windows has one, but it is off until you turn it on.',
    (name) => ` open PowerShell as administrator on ${name} and run:`,
    'Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0; Start-Service sshd',
  ],
  macOS: [
    'macOS has one, but it is off until you turn it on.',
    (name) => ` open System Settings on ${name}, then General, Sharing, and switch on Remote Login.`,
  ],
  linux: [
    'Most servers have one. This computer is off, or it has none.',
    (name) => ` run this on ${name}:`,
    'sudo apt install openssh-server',
  ],
};
const MARKS = { off: 'waiting', fail: 'failed' };

export const waitsForSetup = ({ state, known }) => state === 'trial' && !known;

export const setupMark = ({ setting }) => (setting ? MARKS[setting.state] : 'todo');

const p = (...kids) => h('p', {}, ...kids);
const b = (text) => h('b', {}, text);

const cancel = ({ id }, act) => press('Cancel', () => act('remove', { id }), { cls: 'ghost' });

function loginForm(machine, act, { field, body, go }) {
  const { type, label, value = '', after } = field;
  const input = h('input', { type, 'aria-label': label, placeholder: label, autocomplete: 'off', spellcheck: 'false' });
  input.value = value;
  const send = h('button', { type: 'submit', class: 'primary' }, go);
  const box = h('label', {}, input, after ? h('span', {}, after) : null);
  const form = h('form', { class: 'mc-login' }, box, send, cancel(machine, act));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!input.value) {
      return;
    }
    send.disabled = true;
    await act('login', { id: machine.id, ...body(input.value) });
    send.disabled = false;
  });
  return form;
}

const userForm = (machine, act) => [
  p(b(`Sign in to ${machine.name}, and Delamain sets it up.`), ' It uses the SSH login you already have.'),
  loginForm(machine, act, {
    field: { type: 'text', label: 'User', value: machine.user, after: `@${machine.name}` },
    body: (user) => ({ user: user.trim() }),
    go: 'Set it up',
  }),
];

const ASKS = {
  login: ({ name, setting }) => [
    `${name} asks for the password of ${setting.user}.`,
    'None of your SSH keys opened it.',
  ],
  sudo: ({ name, setting }) => [
    `${name} asks for the password of ${setting.user} again.`,
    'Docker on it needs the rights of an administrator (sudo).',
  ],
  wsl: ({ name }) => [
    `Ubuntu on ${name} asks for a password.`,
    'It is the one of your user in Ubuntu, not of Windows.',
  ],
};

function passwordForm(machine, act) {
  const { user, ask, wrong } = machine.setting;
  const [title, why] = ASKS[ask](machine);
  return [
    p(b(title), ` ${wrong ? 'The last one was not accepted.' : why}`),
    loginForm(machine, act, {
      field: { type: 'password', label: 'Password' },
      body: (password) => ({ user, password }),
      go: ask === 'login' ? 'Sign in' : 'Go on',
    }),
  ];
}

function stepsLane({ setting }) {
  const { state, step, pct, what, end = '' } = setting;
  const at = (i) => {
    if (i < step || state === 'done') {
      return 'done';
    }
    return i === step ? state : 'todo';
  };
  const mark = state === 'fail' ? stateMark('failed') : h('span', { class: 'spinner' });
  const words = state === 'done' ? 'Waiting for the container' : what;
  const now = nowBox(mark, state === 'fail' ? `Stopped at ${HOST_STEPS[step]}` : words, state === 'run' ? end : '');
  if (state === 'fail') {
    now.dataset.bad = 'true';
  }
  return slot(stepsOf(HOST_STEPS, at, pct), now);
}

const LANES = {
  new: userForm,
  ask: passwordForm,
  run: (machine) => [stepsLane(machine)],
  done: (machine) => [stepsLane(machine)],
  fail: (machine) => [stepsLane(machine), p(b(machine.setting.why))],
  off: (machine, act) => [
    p(b(`${machine.name} takes no SSH login.`), ` ${(TURN_ON[machine.os] ?? TURN_ON.linux)[0]}`),
    h(
      'div',
      { class: 'mc-login' },
      press('Try again', () => act('login', { id: machine.id, user: machine.setting.user }), { cls: 'primary' }),
      cancel(machine, act),
    ),
  ],
};

export const setupLanes = (machine, act) => LANES[machine.setting?.state ?? 'new'](machine, act);

function sentWords({ sent }) {
  const words = {
    sending: ' Tailscale is sending the setup file there.',
    sent: ' Tailscale put the setup file there already.',
    failed: ` Tailscale could not send the setup file${sent?.why ? ` (${sent.why})` : ''}. Copy it there yourself.`,
  };
  return words[sent?.state] ?? ' Copy the setup file there.';
}

const byHand = (machine) => [
  h('div', { class: 'mc-or' }, 'or'),
  p(b(`Run it on ${machine.name} yourself.`), sentWords(machine)),
  commandBox(machine.setup),
  machine.sent?.state === 'sent' ? null : acts(download()),
];

const lastLines = ({ setting }) =>
  setting.lines.length > 0 ? h('pre', { class: 'mc-lines' }, setting.lines.slice(-SHOWN_LINES).join('\n')) : null;

const running = (machine, { act }) => [
  lastLines(machine),
  p('You can leave this page. The dry run starts by itself.'),
  acts(cancel(machine, act)),
];

const MORE = {
  new: (machine) => [
    p(`Delamain signs in for the setup only. After that it reaches the container, never the computer. ${SANDBOX}`),
    ...byHand(machine),
  ],
  ask: () => [p('It is used for this setup only, also to install Docker if that is missing. It is never saved.')],
  run: running,
  done: running,
  off(machine) {
    const [, how, command] = TURN_ON[machine.os] ?? TURN_ON.linux;
    return [p(b('To turn it on,'), how(machine.name)), command ? commandBox(command) : null, ...byHand(machine)];
  },
  fail: (machine, { act, draft }) => [
    lastLines(machine),
    acts(
      press('Go on', () => act('login', { id: machine.id, user: machine.setting.user }), { cls: 'primary' }),
      agentButton('Ask Delamain about it', askAboutSetup(machine), draft),
      press(`Remove ${machine.name}`, () => act('remove', { id: machine.id }), { cls: 'ghost' }),
    ),
    ...byHand(machine),
  ],
};

export const setupMore = (machine, tools) => MORE[machine.setting?.state ?? 'new'](machine, tools).filter(Boolean);
