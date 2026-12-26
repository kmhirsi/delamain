import { isRemotePage, isStandalone } from '../../shell/device.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { remotePanel } from '../../shell/remote-panel.mjs';
import { remoteContext } from './remote-context.mjs';

const panels = new WeakMap();
let turnedOff = null;

function panelFor(el, model, nav) {
  const drawn = panels.get(el);
  if (drawn && drawn.panel.el.parentElement === el) {
    return drawn;
  }
  drawn?.panel.close();
  const here = {
    remote: false,
    repo: '',
    userAgent: globalThis.navigator?.userAgent ?? '',
    standalone: isStandalone(),
  };
  const made = { here, panel: null, state: null };
  made.panel = remotePanel({
    ask: async (path) => {
      const answer = await fetch(path);
      if (!answer.ok) {
        return null;
      }
      const state = await answer.json();
      if (path !== '/remote') {
        return state;
      }
      made.state = state;
      petSees('remote', remoteContext(state));
      return state;
    },
    post: async (path, body) => {
      const ok = await nav.post(path, body);
      if (ok !== false && body.on === false && (here.remote || made.state?.here === true)) {
        turnedOff = made;
      }
      return ok;
    },
    here,
  });
  panels.set(el, made);
  return made;
}

export function render(el, model, nav) {
  const made = turnedOff ?? panelFor(el, model, nav);
  if (made.panel.el.parentElement !== el) {
    el.replaceChildren(made.panel.el);
  }
  if (turnedOff) {
    return;
  }
  made.here.remote = isRemotePage(globalThis.location, model);
  made.here.repo = model?.webui?.repo ?? '';
  petSees('remote', remoteContext(made.state ?? model));
  made.panel.update(model);
}
