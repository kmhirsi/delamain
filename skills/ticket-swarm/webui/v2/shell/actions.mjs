import { stepOut as stepOutOfAgents } from '../views/agents/agents.mjs';
import { outOf } from '../views/execution/route.mjs';
import { stepOut } from '../views/codebase/codebase-focus.mjs';
import { routeNow } from '../views/codebase/codebase-seat.mjs';
import { walk } from '../views/design/design.mjs';
import { stepOut as stepOutOfDesign } from '../views/design/design-focus.mjs';
import { matchCommands } from './commands.mjs';
import { moveFocus } from './keys.mjs';
import { seatOf } from './seat.mjs';
import { move, press } from '../views/inbox/inbox.mjs';
import { accept, nextPart } from '../views/plan/plan.mjs';

const byId = (id) => document.querySelector(`#${id}`);

function selected(view, route) {
  const node = document.activeElement?.closest(':is(.mini, .node, .ex-card)[data-n]');
  return Number((node && view.contains(node) ? node.dataset.n : route.query.sel) ?? 0) || null;
}

function viewRun(model, route) {
  const lane = document.activeElement?.closest('.ex-row[data-n]')?.dataset.n;
  const parent = route.view === 'feature' ? route.arg : lane;
  return parent ? `p${parent}` : model?.webui.selected;
}

function runCommand(id, query, { model, app }) {
  const command = matchCommands(query, model).find((c) => c.id === id);
  command?.run(app);
  return Boolean(command);
}

const CANVASES = '.canvas, .cb-canvas, .dz-stage, .ex-canvas';
const CANVAS_OF = { codebase: '.cb-canvas', design: '.dz-stage' };
const OUT_OF = { codebase: () => stepOut(routeNow()), design: () => stepOutOfDesign(seatOf()) };

const outOfSeat = () => OUT_OF[seatOf().view]?.() ?? null;

function close({ route, app }) {
  const inspector = byId('inspector');
  const out = outOfSeat() ?? outOf(route);
  if (!inspector.hidden) {
    inspector.hidden = true;
  } else if (!byId('panel').hidden) {
    app.panel();
  } else if (out) {
    app.go(out);
  } else if (route.view !== 'agents' || !stepOutOfAgents()) {
    document.activeElement?.blur();
  }
  return true;
}

const HANDLERS = {
  accept,
  'next-part': nextPart,
  command: ({ box }) => {
    box.open();
    return true;
  },
  panel: ({ app }) => {
    app.panel();
    return true;
  },
  close,
  open: ({ route }) => {
    const n = selected(byId('view'), route);
    const node = n && byId('view').querySelector(`a:is(.mini, .node, .ex-card)[data-n="${n}"]`);
    node?.click();
    return Boolean(node);
  },
  fit: () => {
    byId('view')
      .querySelector(CANVAS_OF[seatOf().view] ?? CANVASES)
      ?.dispatchEvent(new CustomEvent('fit'));
    byId('view').scrollTo(0, 0);
    return true;
  },
  retry: (context) => {
    const n = selected(byId('view'), context.route);
    return n !== null && runCommand(`retry:${n}`, '', context);
  },
  pause: (context) => {
    const key = viewRun(context.model, context.route);
    return runCommand(`resume:${key}`, '', context) || runCommand(`pause:${key}`, '', context);
  },
};

export function perform(action, context) {
  const [name, arg] = action.split(':');
  if (name === 'view') {
    context.app.go(`#${arg}`);
    return true;
  }
  if (name === 'next' || name === 'previous') {
    return move(name === 'next' ? 1 : -1);
  }
  if (name === 'answer') {
    return press(arg);
  }
  if (name === 'step') {
    return walk(arg === 'next' ? 1 : -1);
  }
  if (name === 'move') {
    return moveFocus(byId('view'), arg);
  }
  return Object.hasOwn(HANDLERS, name) && HANDLERS[name](context);
}
