import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { MARK_OSC, fromBase64, readMark, readTyped } from './terminal-marks.mjs';
import { branchOf, hostFolder } from './terminal-paths.mjs';
import { familyOf } from './terminal-history.mjs';
import { launchOf, taskLaunchOf } from './terminal-profiles.mjs';
import { screenKeeper } from './terminal-screen.mjs';

const load = createRequire(import.meta.url);
const { Terminal } = load('@xterm/headless');

const SCROLLBACK = 5000;
const COMMANDS_MAX = 400;
const BEHIND_MAX = 1024 * 1024;
const PAUSE_AT = 1024 * 1024;
const RESUME_AT = 128 * 1024;
const SHELL_ASK = '\u001B[24~e';
const SHELL_ASK_MS = 2500;
const INTERRUPT = '\u0003';
const INTERRUPT_MS = 20_000;
const SIZE = { cols: [2, 500], rows: [1, 300] };

const within = (value, [least, most], usual) =>
  Number.isInteger(value) ? Math.min(most, Math.max(least, value)) : usual;

export const sizeOf = ({ cols, rows } = {}) => ({
  cols: within(cols, SIZE.cols, 80),
  rows: within(rows, SIZE.rows, 24),
});

export function loadPty() {
  try {
    return load('@lydell/node-pty');
  } catch {
    return null;
  }
}

function release(child) {
  try {
    child.kill();
  } catch {}
  const { _agent: agent } = child;
  const { _conoutSocketWorker: reader } = agent ?? {};
  reader?.dispose();
}

const told = ({ n, text, code, ms, cwd, began }) => ({ n, text, code, ms, cwd, began });

function lineText(buffer, from, x) {
  const cursor = buffer.baseY + buffer.cursorY;
  let text = '';
  for (let y = from; y <= cursor; y += 1) {
    const line = buffer.getLine(y);
    if (!line) {
      break;
    }
    const start = y === from ? x : 0;
    text += line.translateToString(!buffer.getLine(y + 1)?.isWrapped, start);
  }
  return text.trimEnd();
}

export function terminalSession({
  id,
  group,
  profile,
  cwd,
  size,
  prompt,
  history,
  pty,
  tell,
  version,
  first = null,
  task = null,
  name = null,
  now = Date.now,
}) {
  const secret = randomBytes(12).toString('hex');
  const launch = task
    ? taskLaunchOf(profile, { ...task, cwd, version })
    : launchOf(profile, { secret, cwd, history: history.folder(), prompt, version });
  const term = new Terminal({ ...size, scrollback: SCROLLBACK, allowProposedApi: true });
  const screen = screenKeeper(term);
  const child = pty.spawn(launch.file, launch.args, {
    name: 'xterm-256color',
    ...size,
    cwd: launch.cwd,
    env: launch.env,
    ...(process.platform === 'win32' ? { useConpty: true, useConptyDll: true } : {}),
  });
  const viewers = new Map();
  const state = {
    name,
    title: '',
    phase: task ? 'task' : 'starting',
    cwd: { shell: cwd, host: cwd },
    branch: task?.branch ?? branchOf(cwd),
    home: null,
    ended: null,
  };
  const commands = [];
  let runs = 0;
  let prompted = null;
  let historyLine = null;
  let input = null;
  let current = null;
  let lastTyped = null;
  let backlog = 0;
  let paused = false;
  let asking = null;
  let toType = first;
  let interruptedAt = -Infinity;

  const brief = () => ({
    id,
    group,
    profile: profile.id,
    icon: profile.icon,
    kind: profile.kind,
    shell: profile.name,
    name: state.name,
    title: state.title,
    phase: state.phase,
    cwd: state.cwd.shell,
    branch: state.branch,
    ended: state.ended,
    pid: child.pid,
    run: task ? { key: task.key, command: task.command } : null,
    running: current?.text ?? null,
    last: commands.at(-1)?.ms === undefined ? null : told(commands.at(-1)),
  });
  const changed = () => tell({ t: 'state', terminal: brief() });
  const broadcast = (message) => {
    for (const viewer of viewers.keys()) {
      viewer(message);
    }
  };

  const lineNow = () => term.buffer.active.baseY + term.buffer.active.cursorY;
  const readInput = () =>
    input && input.marker.line >= 0 && term.buffer.active.type === 'normal'
      ? lineText(term.buffer.active, input.marker.line, input.x)
      : '';

  const startRun = (text) => {
    runs += 1;
    current = {
      n: runs,
      text,
      cwd: state.cwd.shell,
      began: now(),
      marker: term.registerMarker(profile.kind === 'cmd' ? 1 : 0),
      top: prompted,
    };
    commands.push(current);
    if (commands.length > COMMANDS_MAX) {
      commands.shift().marker?.dispose();
    }
    state.phase = 'running';
    broadcast({ t: 'run', id, command: told(current) });
    changed();
  };
  const endRun = (value) => {
    if (current === null) {
      return;
    }
    if (value === '') {
      commands.pop();
      runs -= 1;
      broadcast({ t: 'cancelled', id, n: current.n });
      current = null;
      return;
    }
    const code = /^-?\d+$/u.test(value) ? Number(value) : null;
    const exact = lastTyped?.text;
    Object.assign(current, { code, ms: now() - current.began, text: exact || current.text });
    if (current.text) {
      const { text, cwd: at, ms, began } = current;
      history.add({ text, cwd: at, code, ms, at: began, shell: profile.name, family: familyOf(profile) });
    }
    broadcast({ t: 'ran', id, command: told(current) });
    current = null;
    lastTyped = null;
  };
  const typeFirst = () => {
    if (toType !== null) {
      const line = toType;
      toType = null;
      write(`${line}\r`);
    }
  };
  const ON = {
    prompt: () => {
      prompted = term.registerMarker(0);
    },
    input: () => {
      input = { marker: term.registerMarker(0), x: term.buffer.active.cursorX };
      state.phase = 'prompt';
      changed();
      typeFirst();
    },
    run: (value) => {
      const text = value ? fromBase64(value) : readInput();
      if (text.trim() !== '') {
        startRun(text);
      }
    },
    done: endRun,
    typed: (value) => {
      const found = readTyped(value);
      if (found && found.n !== historyLine) {
        historyLine = found.n;
        lastTyped = found;
      }
    },
    folder: (value) => {
      const host = hostFolder(value, profile);
      state.cwd = { shell: value.replaceAll(/\p{Cc}/gu, '').slice(0, 1000), host };
      state.branch = host ? branchOf(host) : null;
    },
    home: (value) => {
      state.home = hostFolder(value, profile);
      tell({ t: 'recall', id });
    },
    completions: (value) => asking?.(value),
  };
  term.parser.registerOscHandler(MARK_OSC, (data) => {
    const mark = readMark(data, secret);
    if (mark) {
      ON[mark.kind](mark.value);
    }
    return true;
  });
  term.onTitleChange((title) => {
    state.title = title.slice(0, 200);
    changed();
  });
  term.onData((data) => child.write(data));

  child.onData((data) => {
    task?.said(data);
    backlog += data.length;
    if (!paused && backlog > PAUSE_AT) {
      paused = true;
      child.pause();
    }
    term.write(data, () => {
      backlog -= data.length;
      if (profile.kind === 'plain') {
        typeFirst();
      }
      if (paused && backlog < RESUME_AT) {
        paused = false;
        child.resume();
      }
      for (const [viewer, view] of viewers) {
        if (!view.stale) {
          view.behind += data.length;
          view.stale = view.behind > BEHIND_MAX;
          viewer({ t: 'out', id, d: data });
        }
      }
    });
  });
  child.onExit(({ exitCode }) => {
    if (state.ended !== null) {
      return;
    }
    state.ended = exitCode;
    state.phase = 'ended';
    release(child);
    term.write('', () => {
      endRun('?');
      changed();
      task?.ended(exitCode);
    });
  });

  const snapshot = () => {
    const at = lineNow();
    const up = (marker) => (marker && marker.line >= 0 ? at - marker.line : null);
    return {
      t: 'snapshot',
      id,
      secret,
      cols: term.cols,
      rows: term.rows,
      d: screen.draw(),
      runs,
      commands: commands.map((one) => Object.assign(told(one), { up: up(one.marker), top: up(one.top) })),
      prompt: up(prompted),
      input: input && up(input.marker) !== null ? { up: up(input.marker), x: input.x } : null,
      phase: state.phase,
    };
  };
  const show = (viewer) => {
    viewers.set(viewer, { behind: 0, stale: false });
    viewer(snapshot());
  };
  const ack = (viewer, count) => {
    const view = viewers.get(viewer);
    if (!view || !Number.isInteger(count) || count < 0) {
      return;
    }
    view.behind = Math.max(0, view.behind - count);
    if (view.stale && view.behind === 0) {
      show(viewer);
    }
  };
  const write = (data) => {
    if (state.ended !== null) {
      return;
    }
    if (data === INTERRUPT) {
      interruptedAt = now();
    }
    if (!task && profile.kind === 'cmd' && state.phase === 'prompt' && /[\r\n]/u.test(data)) {
      const text = `${readInput()}${data.split(/[\r\n]/u)[0]}`.trim();
      if (text !== '') {
        startRun(text);
      }
    }
    child.write(data);
  };
  const note = (tone, words) => {
    const data = `\r\n\u001B[${tone}m${words}\u001B[0m\r\n`;
    term.write(data, () => broadcast({ t: 'out', id, d: data }));
  };
  const kill = () => {
    if (state.ended === null) {
      try {
        child.kill();
      } catch {
        state.ended = 1;
      }
    }
  };
  const resize = (wanted, from) => {
    const next = sizeOf(wanted);
    if (state.ended !== null || (next.cols === term.cols && next.rows === term.rows)) {
      return;
    }
    child.resize(next.cols, next.rows);
    term.resize(next.cols, next.rows);
    for (const viewer of viewers.keys()) {
      if (viewer !== from) {
        viewer({ t: 'size', id, ...next });
      }
    }
  };
  const askShell = async () => {
    if (state.phase !== 'prompt' || asking || !['powershell', 'bash', 'wsl'].includes(profile.kind)) {
      return null;
    }
    return new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        asking = null;
        resolve(value);
      };
      const timer = setTimeout(finish, SHELL_ASK_MS, null);
      asking = finish;
      child.write(SHELL_ASK);
    });
  };
  const end = () => {
    kill();
    viewers.clear();
    term.dispose();
  };
  return {
    id,
    profile,
    brief,
    show,
    ack,
    write,
    resize,
    askShell,
    end,
    kill,
    note,
    pid: () => (state.ended === null ? child.pid : null),
    interrupted: () => now() - interruptedAt < INTERRUPT_MS,
    leave: (viewer) => viewers.delete(viewer),
    rename: (words) => {
      state.name = typeof words === 'string' && words.trim() ? words.trim().slice(0, 60) : null;
      changed();
    },
    move: (to) => {
      group = to;
    },
    folder: () => state.cwd,
    recall: () => history.recall(profile, state.home),
    snapshot,
  };
}
