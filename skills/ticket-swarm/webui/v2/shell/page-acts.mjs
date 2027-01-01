import { runsOf } from '../views/map/lanes.mjs';

let host = null;

export function onPageActs(given) {
  host = given;
}

const byTicket = (ticket) => {
  const { runs = [], features = [] } = host.model() ?? {};
  const feature = features.find((one) => one.n === ticket);
  const own = feature ? runsOf({ ...feature, tickets: feature.tickets ?? [] }, runs) : [];
  return own.find((run) => run.live || run.pause);
};

async function onRun(action, { ticket }) {
  const run = byTicket(ticket) ?? null;
  const ready = action === 'pause' ? run?.live && !run.pause : run?.pause;
  if (!ready) {
    throw new Error(`#${ticket} has no run to ${action}.`);
  }
  const args = action === 'resume' ? { all: Boolean(run.pause.all) } : {};
  if (!(await host.post('/action', { key: run.key, action, args }))) {
    throw new Error(`The run of #${ticket} did not ${action}.`);
  }
  return `${action === 'pause' ? 'Paused' : 'Resumed'} the run of #${ticket}.`;
}

const ACTS = {
  open_terminal: () => {
    host.terminal();
    return 'Opened the terminal.';
  },
  choose_app: () => {
    host.chooseApp();
    return 'Opened what Run app can start.';
  },
  run_app: () => {
    host.startApp();
    return 'Started by the Run app button.';
  },
  pause_run: (act) => onRun('pause', act),
  resume_run: (act) => onRun('resume', act),
};

export const actOnPage = async (act) => ACTS[act.action](act);
