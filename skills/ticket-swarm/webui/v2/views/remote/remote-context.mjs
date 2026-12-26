const PAGES = {
  off: 'Remote control is off.',
  setup: 'Remote control waits for the Tailscale setup.',
  starting: 'Remote control is starting.',
  on: 'Remote control is on.',
  error: 'Remote control is on but cannot run.',
};

export function remoteContext(model) {
  const state = (model?.webui ? model.webui.remote : model) ?? { on: false, state: 'off' };
  const page = state.state === 'setup' ? 'setup' : state.on ? state.state : 'off';
  const open = (state.steps ?? []).filter((step) => step.state !== 'done').map((step) => `Open step: ${step.words}`);
  const devices = (state.devices ?? []).length;
  const lines = [
    PAGES[page] ?? PAGES.off,
    ...open,
    state.error?.words ? `The page says: ${state.error.words}` : null,
    page === 'on' ? `${devices} connected device${devices === 1 ? '' : 's'}.` : null,
    state.awake ? `Keep the PC awake is ${state.awake.wanted ? 'on' : 'off'}.` : null,
  ].filter(Boolean);
  return {
    title: 'Remote control',
    items: [{ id: 'remote', icon: 'phone', label: 'Remote control', detail: page, lines }],
  };
}
