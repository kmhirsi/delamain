const KEPT = 'delamain.terminal.dock';
const viewOf = (name) => import(`../views/${name}/${name}.mjs`);

const wasOpen = () => {
  try {
    return JSON.parse(localStorage.getItem(KEPT))?.open === true;
  } catch {
    return false;
  }
};

export function terminalSeat({ dock, button, say, draft }) {
  let loading = null;
  const marked = () => button.setAttribute('aria-expanded', String(!dock.hidden));
  const load = async () => {
    const { terminalDock } = await viewOf('terminal');
    return terminalDock({ dock, say, draft, closed: marked });
  };
  const toggle = async () => {
    loading ??= load();
    const terminal = await loading;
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
  return { toggle };
}
