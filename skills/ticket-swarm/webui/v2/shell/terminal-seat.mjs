import { keptKey, terminalWire } from '../views/terminal/terminal-wire.mjs';

const KEPT = 'delamain.terminal.dock';
const viewOf = (name) => import(`../views/${name}/${name}.mjs`);

const wasOpen = () => {
  try {
    return JSON.parse(localStorage.getItem(KEPT))?.open === true;
  } catch {
    return false;
  }
};

export async function terminalRefusal() {
  try {
    const response = await fetch('/terminal');
    const { open, words, missing, error } = await response.json();
    return open ? missing : (words ?? error);
  } catch {
    return 'Delamain does not answer.';
  }
}

export function terminalSeat({ dock, button, say, draft, runs }) {
  const wire = terminalWire();
  let loading = null;
  const marked = () => button.setAttribute('aria-expanded', String(!dock.hidden));
  const load = async () => {
    const { terminalDock } = await viewOf('terminal');
    return terminalDock({ dock, say, draft, wire, runs: runs(), closed: marked });
  };
  const loaded = () => {
    loading ??= load();
    return loading;
  };
  const startAgent = async (agent) => {
    (await loaded()).startAgent(agent);
    marked();
  };
  const toggle = async () => {
    const terminal = await loaded();
    if (dock.hidden) {
      terminal.reveal();
    } else {
      terminal.hide();
    }
    marked();
  };
  const reveal = async () => {
    const terminal = await loaded();
    terminal.reveal({ quiet: true });
    marked();
  };
  const showRun = async (key) => {
    const terminal = await loaded();
    terminal.showRun(key);
    marked();
  };
  const start = () => {
    button.addEventListener('click', () => void toggle());
    addEventListener('keydown', (event) => {
      if (event.ctrlKey && !event.altKey && event.code === 'Backquote' && !event.defaultPrevented) {
        event.preventDefault();
        void toggle();
      }
    });
    if (wasOpen()) {
      void toggle();
    } else if (keptKey()) {
      void wire.connect();
    }
  };
  return { toggle, reveal, showRun, wire, start, startAgent };
}
