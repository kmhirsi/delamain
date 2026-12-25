import { branchName, viewedBranch } from './branch-menu.mjs';
import { isRemotePage } from './device.mjs';
import { h, icon } from './dom.mjs';
import { remoteState } from './remote-mark.mjs';
import { repoName, statusTexts } from './status.mjs';

export const NARROW = '(width < 900px)';
const TITLE = 'Where you are';
const STATES = { on: ['On', 'blue'], off: ['Off', null], stopped: ['Stopped', 'red'] };

export function withSheet(hash, open) {
  const [route, ...search] = (hash || '#home').split('?');
  const query = new URLSearchParams(search.join('?'));
  if (open) {
    query.set('sheet', 'here');
  } else {
    query.delete('sheet');
  }
  const rest = query.toString();
  return rest ? `${route}?${rest}` : route;
}

export const asksSheet = (hash) =>
  new URLSearchParams(String(hash).split('?').slice(1).join('?')).get('sheet') === 'here';

export function sheetRows(model) {
  const texts = statusTexts(model);
  const head = model.webui?.head;
  const viewed = viewedBranch(head);
  return [
    { id: 'repo', label: 'Repo', value: repoName(model), act: 'repos' },
    {
      id: 'branch',
      label: viewed.checkedOut ? 'Branch, checked out' : 'Branch, not checked out',
      value: branchName(viewed),
      ...(head && typeof head !== 'string' ? { act: 'branches' } : {}),
    },
    { id: 'runs', label: 'Runs', value: texts.live, act: 'runs' },
    { id: 'agents', label: 'Agents', value: texts.agents },
    { id: 'spend', label: 'Spend', value: texts.spend },
    { id: 'last', label: 'Last event', value: texts.last },
    { id: 'log', label: 'Log', value: 'Open the Panel', act: 'panel' },
    { id: 'remote', label: 'Remote control', value: STATES[remoteState(model.webui?.remote)][0], act: 'remote' },
  ];
}

function tunnelOf(model) {
  const remote = model?.webui?.remote;
  return remote?.on && remote.state === 'on' && isRemotePage(globalThis.location, model)
    ? String(remote.machine ?? 'your PC').split('.')[0]
    : null;
}

const address = () => globalThis.location?.hash ?? '';
const mark = () => globalThis.document.querySelector?.('#brand-open');

const fact = ({ id, label, value }, end = null) =>
  h(
    'div',
    { class: 'here-fact', 'data-id': id },
    h('dt', {}, label),
    h('dd', {}, value),
    end ? h('dd', { class: 'here-end' }, end) : null,
  );

export function hereSheet({ app }) {
  const sheet = { dialog: null, body: null, model: null, drawn: '', shown: false, pushed: false };
  const narrow = () => globalThis.matchMedia?.(NARROW)?.matches ?? true;

  const hide = () => {
    if (!sheet.shown) {
      return;
    }
    sheet.shown = false;
    if (sheet.dialog.close) {
      sheet.dialog.close();
    } else {
      sheet.dialog.removeAttribute('open');
    }
    mark()?.setAttribute('aria-expanded', 'false');
    mark()?.focus?.();
  };

  const unaddress = () => {
    globalThis.history?.replaceState(null, '', withSheet(address(), false));
  };

  const close = () => {
    const addressed = asksSheet(address());
    hide();
    if (addressed && sheet.pushed) {
      globalThis.history?.back();
    } else if (addressed) {
      unaddress();
    }
    sheet.pushed = false;
  };

  const leaveFor = (hash) => {
    hide();
    sheet.pushed = false;
    if (asksSheet(address())) {
      unaddress();
    }
    app.go(hash);
  };

  const after = (act) => () => {
    close();
    act();
  };

  const ACTS = {
    repos: after(() => app.repos()),
    branches: after(() => app.branches()),
    panel: after(() => (app.log ? app.log() : app.panel())),
    runs: () => leaveFor('#map'),
    remote: () => leaveFor('#remote'),
  };

  const press = (el, act) => {
    el.addEventListener('click', (event) => {
      event?.preventDefault?.();
      ACTS[act]();
    });
    return el;
  };

  const placeRow = ({ id, label, value, act }, name) => {
    const el = h(
      'button',
      {
        type: 'button',
        class: 'here-row',
        'data-id': id,
        'data-key': id,
        'aria-disabled': act ? null : 'true',
      },
      icon(name),
      h('span', { class: 'here-words' }, h('small', {}, label), h('strong', {}, value)),
      act ? icon('next') : null,
    );
    return act ? press(el, act) : el;
  };

  const remoteRow = ({ id, label, value, act }, tunnel) => {
    const state = remoteState(sheet.model.webui?.remote);
    const el = h(
      'a',
      { class: 'here-row here-remote', href: '#remote', 'data-id': id, 'data-key': id, 'data-state': state },
      icon('remote'),
      h(
        'span',
        { class: 'here-name' },
        `${label} `,
        h('span', { class: 'chip', 'data-tone': STATES[state][1] }, value),
      ),
      icon('next'),
      tunnel
        ? h(
            'span',
            { class: 'here-tunnel' },
            icon('desktop'),
            tunnel,
            h('i', { class: 'here-tube', 'aria-hidden': 'true' }),
            'this phone',
            icon('phone'),
          )
        : null,
    );
    return press(el, act);
  };

  const draw = () => {
    if (!sheet.shown || !sheet.model?.status) {
      return;
    }
    const rows = sheetRows(sheet.model);
    const tunnel = tunnelOf(sheet.model);
    const key = JSON.stringify([rows, tunnel]);
    if (key === sheet.drawn) {
      return;
    }
    sheet.drawn = key;
    const { repo, branch, runs, agents, spend, last, log, remote } = Object.fromEntries(rows.map((r) => [r.id, r]));
    const execution = press(h('a', { class: 'here-act', href: '#map', 'data-key': 'runs' }, 'Execution'), runs.act);
    const panel = press(
      h('button', { type: 'button', class: 'here-act', 'data-id': log.id, 'data-key': log.id }, log.label),
      log.act,
    );
    const held = globalThis.document.activeElement?.getAttribute?.('data-key');
    sheet.body.replaceChildren(
      h('div', { class: 'here-place' }, placeRow(repo, 'folder'), placeRow(branch, 'branch')),
      h(
        'div',
        { class: 'here-now' },
        h('h3', {}, 'Now'),
        h('dl', {}, fact(runs, execution), fact(agents), fact(spend), fact(last, panel)),
      ),
      remoteRow(remote, tunnel),
    );
    if (held) {
      sheet.body.querySelector?.(`[data-key="${held}"]`)?.focus();
    }
  };

  const build = () => {
    const shut = h('button', { type: 'button', class: 'ghost here-close', 'aria-label': 'Close' }, icon('close'));
    shut.addEventListener('click', close);
    sheet.body = h('div', { class: 'here-body' });
    sheet.dialog = h(
      'dialog',
      { class: 'here-sheet', 'aria-label': TITLE },
      h(
        'div',
        { class: 'here-card' },
        h('div', { class: 'here-grab', 'aria-hidden': 'true' }),
        h('header', {}, h('h2', {}, TITLE), shut),
        sheet.body,
      ),
    );
    sheet.dialog.addEventListener('click', (event) => {
      if (event.target === sheet.dialog) {
        close();
      }
    });
    sheet.dialog.addEventListener('cancel', (event) => {
      event.preventDefault?.();
      close();
    });
    sheet.dialog.addEventListener('close', () => {
      if (sheet.shown && !sheet.dialog.open) {
        close();
      }
    });
    globalThis.document.body.append(sheet.dialog);
  };

  const show = () => {
    if (sheet.shown) {
      return;
    }
    if (!sheet.dialog) {
      build();
    }
    sheet.shown = true;
    sheet.drawn = '';
    draw();
    if (sheet.dialog.showModal) {
      sheet.dialog.showModal();
    } else {
      sheet.dialog.setAttribute('open', '');
    }
    mark()?.setAttribute('aria-expanded', 'true');
  };

  const follow = () => {
    if (asksSheet(address()) && narrow()) {
      show();
    } else {
      sheet.pushed = false;
      hide();
    }
  };

  globalThis.addEventListener?.('hashchange', follow);
  globalThis.matchMedia?.(NARROW)?.addEventListener?.('change', follow);
  if (asksSheet(address()) && narrow()) {
    show();
  }

  return {
    open() {
      if (!narrow()) {
        return;
      }
      if (!asksSheet(address())) {
        sheet.pushed = true;
        app.go(withSheet(address(), true));
      }
      show();
    },
    close,
    update(model) {
      sheet.model = model;
      draw();
    },
  };
}
