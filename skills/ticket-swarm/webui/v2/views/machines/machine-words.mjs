const TEST_FILE = /[\w./\\-]+\.test\.[cm]?[jt]sx?/gu;
const RESULT = {
  ok: 'passed',
  fail: 'failed',
  timeout: 'took too long',
  lost: 'was lost: the machine stopped answering',
};

export const SYSTEMS = { windows: 'Windows', macOS: 'Mac', linux: 'Linux' };
const SETTING = { run: 'setting up', ask: 'signing in', off: 'new machine', fail: 'not set up', done: 'setting up' };

const HOUR = 3600e3;

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

const upper = (text) => text[0].toUpperCase() + text.slice(1);

export function lengthText(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
  return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
}

const roughText = (ms) => (ms < 60e3 ? lengthText(ms) : lengthText(Math.floor(ms / 60e3) * 60e3));

export function leftText(gate) {
  if (gate.mode === 'unknown') {
    return `for ${lengthText(gate.elapsedMs)}`;
  }
  if (!Number.isFinite(gate.eta)) {
    return '';
  }
  return gate.eta < 60e3 ? `${Math.round(gate.eta / 1000)} s left` : `${Math.round(gate.eta / 60e3)} min left`;
}

function filesText(cmd) {
  const files = cmd.match(TEST_FILE) ?? [];
  if (files.length === 1) {
    return files[0].split(/[/\\]/u).at(-1);
  }
  return files.length > 1 ? `${files.length} files` : 'a test run';
}

export function runText(kind, { ticket, role, cmd = '', repo = null }) {
  const place = [ticket ? `of #${ticket}` : '', repo ? `in ${repo}` : ''].filter(Boolean).join(' ');
  if (kind === 'gate') {
    return `Gate ${place}`.trim();
  }
  return `${`${upper(role || 'agent')} ${place}`.trim()}, ${filesText(cmd)}`;
}

export const pastText = (kind, run) =>
  `${runText(kind, run)} ${RESULT[run.result] ?? run.result} after ${lengthText(run.ms)}`;

export function placeOf({ at, ms }, now) {
  const half = (time) => Math.round(Math.min(1, Math.max(0, 1 - (now - time) / HOUR)) * 200) / 2;
  const left = half(at);
  return { left, width: Math.max(0.5, half(at + ms) - left) };
}

export function headText({ places, busy, waits }) {
  const waiting = [
    waits.gates ? plural(waits.gates, 'gate') : null,
    waits.files ? plural(waits.files, 'test file run') : null,
  ].filter(Boolean);
  const verb = waits.gates + waits.files === 1 ? 'waits' : 'wait';
  return {
    count: places > 0 ? `${busy} of ${plural(places, 'place')} busy` : '',
    waits: waiting.length > 0 ? `${waiting.join(' and ')} ${verb}` : '',
  };
}

export function underText(machine, now) {
  const { state, known, joined, down, gateMs, cpus, host, trial, os, setting } = machine;
  if (state === 'trial' && !known) {
    return [SYSTEMS[os], SETTING[setting?.state] ?? 'new machine'].filter(Boolean).join(' · ');
  }
  const out = trial?.aside ? 'set aside' : 'cannot join yet';
  const said = {
    ready: gateMs ? `a gate in ${lengthText(gateMs)}` : '',
    trial: 'dry run',
    fail: joined ? 'the last dry run failed' : out,
    down: down ? `no answer for ${roughText(now - down.since)}` : 'no answer',
    new: 'not used in this repo yet',
  }[state];
  return upper([cpus ? plural(cpus, 'core') : '', said].filter(Boolean).join(' · ') || host);
}

export function trialText({ step, gates, tries }) {
  const total = gates[0]?.total;
  return [
    { what: 'Connecting' },
    { what: 'Installing the tools of this repo' },
    { what: 'A failing command must come back as failed' },
    { what: total ? `All tests, ${plural(total, 'file')}` : 'All tests' },
    {
      what: gates.length > 1 ? `${gates.length} gates at once` : 'Several gates at once',
      end: tries.length > 0 ? `one alone took ${lengthText(tries[0].ms)}` : '',
    },
  ][step];
}

export const askAbout = ({ name, cpus, memoryGb, trial }, command) =>
  [
    `The dry run of the test machine "${name}" failed.`,
    cpus ? `It has ${plural(cpus, 'CPU core')} and ${memoryGb} GB of memory.` : '',
    `Why: ${trial.why}`,
    trial.files.length > 0 ? `Test files that fail there: ${trial.files.join(', ')}` : '',
    trial.detail ? `Output:\n${trial.detail}` : '',
    command ? `The gate command is: ${command}` : '',
    'The tests run in a container with Linux, Node and Chrome.',
    'Find the cause, and tell me what to change on the machine or in the repo.',
  ]
    .filter(Boolean)
    .join('\n');

export const askAboutSetup = ({ name, os, setting }) =>
  [
    `Delamain signed in to my computer "${name}" (${SYSTEMS[os] ?? 'unknown system'}) over SSH to set it up as a test machine, and the setup stopped.`,
    `Step: ${setting.what}. Why: ${setting.why}`,
    setting.lines.length > 0 ? `Last lines:\n${setting.lines.slice(-40).join('\n')}` : '',
    'The setup file is skills/ticket-swarm/runner/machines/worker/setup.sh of Delamain. It installs Docker if it is missing, builds a container and starts it.',
    'Find the cause, and tell me what to change on that computer.',
  ]
    .filter(Boolean)
    .join('\n');
