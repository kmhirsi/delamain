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

export function terminalSeat({ dock, button, say, draft }) {
  let loading = null;
  const marked = () => button.setAttribute('aria-expanded', String(!dock.hidden));
  const load = async () => {
    const { terminalDock } = await viewOf('terminal');
    return terminalDock({ dock, say, draft, closed: marked });
  };
  const loaded = () => {
    loading ??= load();
    return loading;
  };
  const start = async (agent) => {
    (await loaded()).start(agent);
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
  button.addEventListener('click', () => void toggle());
  addEventListener('keydown', (event) => {
    if (event.ctrlKey && !event.altKey && event.code === 'Backquote' && !event.defaultPrevented) {
      event.preventDefault();
      void toggle();
    }
  });
  if (wasOpen()) {
    void toggle();
  }
  return { toggle, start };
}
