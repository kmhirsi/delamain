// What a key action of `commands.mjs` does in the shell.
import { dismissChat } from '../views/inspector/chat.mjs';
import { stepOut } from '../views/codebase/codebase-focus.mjs';
import { walk } from '../views/design/design.mjs';
import { stepOut as stepOutOfDesign } from '../views/design/design-focus.mjs';
import { matchCommands } from './commands.mjs';
import { moveFocus } from './keys.mjs';
import { move, press } from '../views/inbox/inbox.mjs';
import { accept, nextPart } from '../views/plan/plan.mjs';

const byId = (id) => document.querySelector(`#${id}`);

/** The ticket in focus, else the one of the route. */
function selected(view, route) {
  const node = document.activeElement?.closest(':is(.mini, .node)[data-n]');
  return Number((node && view.contains(node) ? node.dataset.n : route.query.sel) ?? 0) || null;
}

/** The run of the view: that of the feature, of the lane in focus, else the selected run. */
function viewRun(model, route) {
  const lane = document.activeElement?.closest('.lane[data-n]')?.dataset.n;
  const parent = route.view === 'feature' ? route.arg : lane;
  return parent ? `p${parent}` : model?.webui.selected;
}

/** Runs the command `id` when the model has it. */
function runCommand(id, query, { model, app }) {
  const command = matchCommands(query, model).find((c) => c.id === id);
  command?.run(app);
  return Boolean(command);
}

/** Closes the inspector and its selection, else the panel, else it goes a step out or drops the focus. */
function close({ route, app }) {
  const inspector = byId('inspector');
  if (!inspector.hidden || route.query.sel) {
    dismissChat(inspector);
    inspector.hidden = true;
    if (route.query.sel || route.query.tab) {
      app.go(`#${[route.view, route.arg].filter(Boolean).join('/')}`);
    }
  } else if (!byId('panel').hidden) {
    app.panel();
  } else if (route.view === 'codebase' && stepOut(route)) {
    app.go(stepOut(route));
  } else if (route.view === 'design' && stepOutOfDesign(route)) {
    app.go(stepOutOfDesign(route));
  } else {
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
    const node = n && byId('view').querySelector(`a:is(.mini, .node)[data-n="${n}"]`);
    node?.click();
    return Boolean(node);
  },
  // A graph with a zoom fits itself; the Map shows its start.
  fit: () => {
    byId('view').querySelector('.canvas, .cb-canvas, .dz-stage')?.dispatchEvent(new CustomEvent('fit'));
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

/**
 * Does `action`; false when nothing happened.
 * @param {string} action
 * @param {{ model: object | null, route: import('./router.mjs').Route,
 *   app: import('./commands.mjs').App, box: { open: () => void } }} context
 */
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
