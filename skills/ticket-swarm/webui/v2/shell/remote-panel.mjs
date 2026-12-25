import { banner } from './banner.mjs';
import { addWords } from './device.mjs';
import { h, icon } from './dom.mjs';
import { stateMark } from './marks.mjs';
import { qrSvg } from './qr.mjs';
import { tunnelScene } from './tunnel.mjs';

export const EVERY_MS = 3000;
export const GONE = 'delamain:remote-off';

const FUNNEL = /funnel/iu;
const LID = 'Closing the lid or choosing Sleep still puts it to sleep.';
const OFF_AT_PHONE = 'This phone loses Delamain. You can turn it on again only at your PC.';
const FUNNEL_TITLE = 'Remote control was turned off because Funnel was on';
const LINKS = { https: 'Allow HTTPS', phone: 'Get the phone app' };
const STATUS = { done: 'Done', now: 'Your turn', next: 'Not done' };
const STEP_MARKS = { done: 'done', now: 'progress', next: 'todo' };
const SAFE_MARKS = { on: 'green', off: null };
const AFTER = {
  on: 'Then the QR code of this repo shows here.',
  ready: 'You can turn it on now. The QR code of this repo then shows here.',
  waits: 'Then you can turn it on. The QR code of this repo shows here.',
};
const ART = {
  off: 'Remote control is off',
  on: 'Remote control is on: a tunnel joins this PC and your phone',
  connected: 'Your phone is connected: light runs through the tunnel',
};

const pageOf = (state) => {
  if (state.state === 'setup') {
    return 'setup';
  }
  return state.on ? state.state : 'off';
};

function stepsOf(state) {
  const all = state.steps ?? [];
  const now = all.findIndex((step) => step.state !== 'done');
  const list = all.map((step, at) => {
    const status = step.state === 'done' ? 'done' : at === now ? 'now' : 'next';
    return {
      id: step.id,
      title: step.words,
      status,
      label: STATUS[status],
      link: status === 'done' ? null : (step.link ?? null),
      linkLabel: LINKS[step.id] ?? 'Open',
      command: status === 'done' ? null : (step.command ?? null),
    };
  });
  return {
    done: list.filter((step) => step.status === 'done').length,
    total: list.length,
    list,
    after: AFTER[state.on ? 'on' : state.ready ? 'ready' : 'waits'],
  };
}

const row = (id, title, words, tone = null) => ({ id, title, words, tone });

const funnelOf = (state) => (FUNNEL.test(state.error?.words ?? '') ? state.error.words : null);

function internetRow(state, title, words) {
  const funnel = funnelOf(state);
  return funnel ? row('internet', title, funnel, 'red') : row('internet', title, words);
}

function safeOf(state, page) {
  const { login } = state;
  if (page === 'off') {
    return {
      title: 'When it is on',
      rows: [
        login ? row('login', 'Who can enter', `Only devices signed in to Tailscale as ${login}`) : null,
        row('use', 'What they can use', 'Every repo that is open in Delamain on this PC'),
        internetRow(state, 'Public internet', 'Never. Delamain stays inside your Tailscale network'),
        row('restart', 'After a restart', 'It is on again as soon as Delamain runs'),
      ].filter(Boolean),
    };
  }
  if (page === 'setup') {
    return {
      title: 'Who can get in',
      rows: [
        state.on ? null : row('nobody', 'Nobody yet', 'While it is off, Delamain answers only on this PC.'),
        login
          ? row(
              'login',
              'Once it is on, only you',
              `Every request must come from ${login}. Any other login is refused.`,
            )
          : null,
        internetRow(
          state,
          'Never the public internet',
          'If Tailscale Funnel ever opens it to the public, Remote control turns itself off.',
        ),
        row('owner', 'You do each step', 'Delamain never installs Tailscale or signs in for you.'),
      ].filter(Boolean),
    };
  }
  return {
    title: 'Only you can get in',
    rows: [
      login ? row('login', 'Only your login', `The Tailscale login ${login}, and no other`) : null,
      internetRow(state, 'Not on the public internet', 'Funnel is off for every Delamain address'),
      row('encrypted', 'Encrypted all the way', 'From your phone to this PC'),
      row('wifi', 'Closed to your Wi-Fi', 'Delamain answers only on this PC and through Tailscale'),
    ].filter(Boolean),
  };
}

function awakeOf(state) {
  const { wanted = true, held = false, error = null } = state.awake ?? {};
  const missed = wanted && !held && state.on;
  return {
    on: wanted,
    reason: wanted && !held && (error || missed) ? `Not held: ${error ?? 'the PC is not kept awake yet'}` : null,
    note: `A sleeping PC cannot be reached. The screen may still turn off. ${LID}`,
  };
}

function wordsOf(page, state, remote) {
  const connected = (state.devices ?? []).length > 0;
  if (page === 'on') {
    if (remote) {
      return ['This phone is connected', 'Through your own Tailscale network'];
    }
    return connected
      ? ['Your phone is connected', 'Everything you do here works there too, in every repo that runs.']
      : ['Remote control is on', 'Scan the QR code with your phone.'];
  }
  if (page === 'starting') {
    return ['Starting Remote control', 'This takes a few seconds.'];
  }
  if (page === 'setup' && !state.on && state.ready) {
    return [
      'Only this PC can open Delamain',
      'Tailscale is ready here. Add your phone below, before or after you turn it on.',
    ];
  }
  if (page === 'setup') {
    return ['Set up Tailscale first', 'Each step ticks by itself when it is done.'];
  }
  if (page === 'error') {
    return ['Remote control cannot run', 'See what stops it below.'];
  }
  return ['Only this PC can open Delamain', 'Turn on Remote control, then scan the QR code with your phone.'];
}

function switchOf(page, state) {
  const disabled = !state.on && page === 'setup' && !state.ready;
  const word = disabled ? 'Off until the setup is done' : state.on ? 'On' : 'Off';
  return { on: Boolean(state.on), disabled, label: 'Remote control', word };
}

function addressOf({ url, repos = [] }, here, remote) {
  const mine = repos.find((repo) => repo.url === url);
  const own = { name: mine?.name || here?.repo || 'Delamain', url, note: remote ? 'The repo you are in' : 'This repo' };
  const others = repos
    .filter((repo) => repo.url !== url)
    .map((repo) => ({ name: repo.name, url: repo.url, note: 'Running' }));
  return {
    title: remote ? 'Add another phone or tablet' : 'Open it on your phone',
    repos: [own, ...others],
  };
}

export function remoteRows(state, here) {
  const remote = Boolean(here?.remote) || state.here === true;
  const page = pageOf(state);
  const [device] = state.devices ?? [];
  const lit = page === 'on' ? (device ? 'connected' : 'on') : 'off';
  const funnel = page === 'off' || page === 'setup' ? funnelOf(state) : null;
  const [title, line] =
    funnel && page === 'off'
      ? ['Remote control is off', 'See the warning at the top of this page.']
      : wordsOf(page, state, remote);
  const error = page === 'error' || (!state.on && !funnelOf(state)) ? (state.error ?? null) : null;
  return {
    page,
    remote,
    warning: funnel ? { title: FUNNEL_TITLE, words: funnel } : null,
    sub: 'Delamain on your phone, through your own Tailscale network.',
    stage: { art: lit, words: ART[lit], title, line },
    names: [
      [state.machine ?? 'This PC', 'This PC'],
      ['Tailscale', page === 'on' ? 'Encrypted from this PC to your phone' : 'The private tunnel'],
      [device?.name ?? 'Your phone', device ? 'Connected' : 'Not connected'],
    ],
    switch: switchOf(page, state),
    ready:
      !state.on && (page === 'off' || state.ready) && state.login && !funnel
        ? 'Tailscale is connected on this PC'
        : null,
    steps: page === 'setup' ? stepsOf(state) : null,
    error,
    address: page === 'on' && state.url ? addressOf(state, here, remote) : null,
    add: page === 'on' ? addWords({ userAgent: '', ...here, remote }) : [],
    here: page === 'on' && remote ? `You are here, on ${device?.name ?? 'this device'}` : null,
    safe: { ...safeOf(state, page), check: page in SAFE_MARKS ? SAFE_MARKS[page] : 'grey' },
    devices:
      page === 'on' ? (state.devices ?? []).map(({ name, os }) => ({ name, note: os || 'Unknown system' })) : null,
    awake: awakeOf(state),
  };
}

const external = (href, label, primary) =>
  h(
    'a',
    { class: primary ? 'button primary' : 'button', href, target: '_blank', rel: 'noreferrer' },
    icon('external'),
    label,
  );

function copyButton(text, name) {
  const button = h('button', { type: 'button', 'aria-label': name }, 'Copy');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Not copied';
    }
  });
  return button;
}

const commandRow = (command) =>
  h('div', { class: 'remote-copy' }, h('code', { class: 'mono' }, command), copyButton(command, 'Copy the command'));

const cardHead = (title, ...more) => h('header', {}, h('h2', {}, title), ...more);

function markOf(state, tone = null) {
  const mark = stateMark(state);
  mark.setAttribute('aria-hidden', 'true');
  if (tone) {
    mark.setAttribute('data-tone', tone);
  }
  return mark;
}

function stepItem({ title, status, label, link, linkLabel, command }) {
  return h(
    'li',
    { class: status, 'aria-current': status === 'now' ? 'step' : null },
    markOf(STEP_MARKS[status]),
    h('h3', {}, title),
    h('span', { class: 'remote-status' }, label),
    link ? external(link, linkLabel, status === 'now') : null,
    command ? commandRow(command) : null,
  );
}

function stepsCard({ done, total, list, after }) {
  return h(
    'section',
    { class: 'card remote-setup' },
    cardHead(
      'Set it up once',
      h('span', {}, `${done} of ${total} done`),
      h('span', { role: 'status' }, 'Ticks each step by itself'),
    ),
    h('ol', {}, ...list.map(stepItem)),
    h('p', {}, after),
  );
}

function errorCard({ words, link, command }) {
  return h(
    'section',
    { class: 'card remote-error', role: 'alert' },
    h('p', {}, words),
    link ? external(link, 'Open', true) : null,
    command ? commandRow(command) : null,
  );
}

function repoRow({ name, url, note }, checked, pick) {
  const input = h('input', { type: 'radio', name: 'remote-repo', value: url, checked });
  input.checked = checked;
  input.addEventListener('change', pick);
  return h('label', {}, input, h('b', {}, name), h('small', {}, note));
}

function openCard({ address, add }, choice) {
  const { title, repos } = address;
  const code = h('div', { class: 'remote-code' });
  const line = h('div', { class: 'remote-copy' });
  const show = ({ name, url }) => {
    code.replaceChildren(qrSvg(url, `QR code that opens ${name}`));
    line.replaceChildren(
      h('output', { class: 'mono', 'aria-label': 'Address' }, url),
      copyButton(url, 'Copy the address'),
    );
  };
  const picked = repos.find((repo) => repo.url === choice.url) ?? repos[0];
  show(picked);
  const rows = repos.map((repo) =>
    repoRow(repo, repo === picked, () => {
      choice.url = repo.url;
      show(repo);
    }),
  );
  return h(
    'section',
    { class: 'card remote-open' },
    cardHead(title),
    code,
    h(
      'fieldset',
      {},
      h('legend', {}, 'The code opens'),
      ...rows,
      h('p', {}, 'Open any other repo from the repo menu, on the phone too.'),
    ),
    line,
    ...add.map((words) => h('p', {}, words)),
  );
}

const mainCards = (rows, choice) =>
  [
    rows.error ? errorCard(rows.error) : null,
    rows.steps ? stepsCard(rows.steps) : null,
    rows.here ? h('p', { class: 'card remote-here' }, rows.here) : null,
    rows.address ? openCard(rows, choice) : null,
  ].filter(Boolean);

const facts = (title, words) => [h('b', {}, title), h('p', {}, words)];

function safeItem({ id, title, words, tone }, check) {
  const mark = tone === 'red' ? markOf('failed') : check ? markOf('done', check) : null;
  const place = { 'data-tone': tone, 'data-row': id };
  return mark
    ? h('li', { class: 'marked', ...place }, mark, ...facts(title, words))
    : h('li', place, ...facts(title, words));
}

const safeList = ({ title, rows, check }) => [cardHead(title), h('ul', {}, ...rows.map((one) => safeItem(one, check)))];

function deviceItems(devices) {
  if (!devices.length) {
    return [h('li', {}, ...facts('No device is connected', 'Open the address on your phone.'))];
  }
  return devices.map(({ name, note }) =>
    h('li', {}, ...facts(name, note), h('span', { class: 'chip', 'data-tone': 'blue' }, 'Connected')),
  );
}

function toggle(label, className) {
  const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label });
  const word = h('span', {});
  const el = h('label', { class: `switch ${className}` }, h('b', {}, label), word, input);
  return { el, input, word };
}

function setToggle({ input, word }, on, text, disabled = false) {
  input.checked = on;
  input.disabled = disabled;
  input.setAttribute('aria-checked', String(on));
  word.textContent = text;
}

function pressed(control, on) {
  for (const el of [control.el, control.input]) {
    if (on) {
      el.setAttribute('data-sent', '');
      el.setAttribute('aria-busy', 'true');
    } else {
      el.removeAttribute('data-sent');
      el.removeAttribute('aria-busy');
    }
  }
}

function confirmDialog({ accept, refuse }) {
  const yes = h('button', { type: 'button', class: 'remote-yes' }, 'Turn it off');
  const no = h('button', { type: 'button', class: 'remote-no' }, 'Keep it on');
  const dialog = h(
    'dialog',
    { class: 'dialog ask remote-ask', role: 'alertdialog', 'aria-labelledby': 'remote-ask-title' },
    h('h2', { id: 'remote-ask-title' }, 'Turn off Remote control?'),
    h('p', {}, OFF_AT_PHONE),
    h('p', { class: 'remote-muted' }, 'Runs go on.'),
    yes,
    no,
  );
  const shut = () => {
    if (dialog.close) {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  };
  yes.addEventListener('click', () => {
    shut();
    accept();
  });
  no.addEventListener('click', () => {
    shut();
    refuse();
  });
  dialog.addEventListener('cancel', refuse);
  return {
    el: dialog,
    open: () => (dialog.showModal && dialog.isConnected ? dialog.showModal() : dialog.setAttribute('open', '')),
  };
}

const stateIn = async (answer) => {
  if (typeof answer?.json !== 'function') {
    return answer ?? null;
  }
  return answer.ok === false ? null : answer.json();
};

export function remotePanel({ ask, post, here }) {
  let state = null;
  let timer = null;
  let gone = false;
  let busy = false;
  let drawn = {};
  let warned = null;
  let warning = null;
  const choice = { url: null };

  const scene = tunnelScene();
  const sub = h('p', {});
  const heading = h('h2', {});
  const line = h('p', {});
  const names = h('div', { class: 'remote-names' });
  const ready = h('p', { class: 'remote-ready' });
  const main = toggle('Remote control', 'remote-main');
  const awake = toggle('Keep this PC awake', 'remote-awake');
  const awakeNote = h('p', { class: 'remote-muted' });
  const awakeReason = h('p', { class: 'remote-reason', role: 'status' });
  const cards = h('div', { class: 'remote-first' });
  const safe = h('section', { class: 'card remote-safe' });
  const devices = h('ul', {});
  const stage = h(
    'section',
    { class: 'card remote-stage' },
    scene.el,
    names,
    h('div', { class: 'remote-state' }, heading, line, main.el, ready),
  );
  const keep = h(
    'section',
    { class: 'card remote-keep' },
    cardHead('While it is on'),
    devices,
    awake.el,
    awakeReason,
    awakeNote,
  );
  const body = h('div', { class: 'remote-body' }, cards, safe, keep);
  const dialog = confirmDialog({ accept: () => turn(false), refuse: () => draw(true) });
  const head = h('div', { class: 'remote-head' }, h('h1', {}, 'Remote control'), sub);
  const el = h('div', { class: 'remote' }, head, stage, body, dialog.el);

  const redraw = (part, value, fill) => {
    const key = JSON.stringify(value);
    if (drawn[part] !== key) {
      drawn[part] = key;
      fill();
    }
  };

  function warn(next) {
    const key = JSON.stringify(next);
    if (warned === key) {
      return;
    }
    warned = key;
    warning?.remove();
    warning = next ? banner('red', next.title, next.words) : null;
    if (warning) {
      head.after(warning);
    }
  }

  function draw(force = false) {
    if (!state || gone) {
      return;
    }
    if (force) {
      drawn = {};
    }
    const rows = remoteRows(state, here);
    el.dataset.page = rows.page;
    el.dataset.remote = String(rows.remote);
    sub.textContent = rows.sub;
    warn(rows.warning);
    heading.textContent = rows.stage.title;
    line.textContent = rows.stage.line;
    redraw('ready', rows.ready, () => ready.replaceChildren(...(rows.ready ? [markOf('done'), rows.ready] : [])));
    ready.hidden = !rows.ready;
    redraw('art', rows.stage.art, () => scene.set(rows.stage.art, rows.stage.words));
    redraw('names', rows.names, () =>
      names.replaceChildren(...rows.names.map(([name, note]) => h('div', {}, h('b', {}, name), h('span', {}, note)))),
    );
    if (!busy) {
      setToggle(main, rows.switch.on, rows.switch.word, rows.switch.disabled);
      setToggle(awake, rows.awake.on, rows.awake.on ? 'On' : 'Off');
    }
    redraw('cards', [rows.error, rows.steps, rows.address, rows.add, rows.here], () =>
      cards.replaceChildren(...mainCards(rows, choice)),
    );
    redraw('safe', rows.safe, () => safe.replaceChildren(...safeList(rows.safe)));
    redraw('devices', rows.devices, () => devices.replaceChildren(...(rows.devices ? deviceItems(rows.devices) : [])));
    devices.hidden = !rows.devices;
    awakeReason.textContent = rows.awake.reason ?? '';
    awakeReason.hidden = !rows.awake.reason;
    awakeNote.textContent = rows.awake.note;
  }

  function close() {
    clearInterval(timer);
    timer = null;
  }

  function leave() {
    gone = true;
    close();
    scene.set('off', ART.off);
    el.dataset.page = 'off';
    el.replaceChildren(
      h('div', { class: 'remote-head' }, h('h1', {}, 'Remote control')),
      h(
        'section',
        { class: 'card remote-stage', role: 'status' },
        scene.el,
        h(
          'div',
          { class: 'remote-state' },
          h('h2', {}, 'Remote control is off'),
          h('p', {}, 'You can turn it on again at your PC.'),
        ),
      ),
    );
    if (globalThis.Event) {
      globalThis.document.dispatchEvent?.(new Event(GONE));
    }
  }

  async function read() {
    if (gone) {
      return;
    }
    try {
      const next = await stateIn(await ask('/remote'));
      if (next && !gone) {
        state = next;
        draw();
      }
    } catch {
      return;
    }
  }

  async function send(control, path, payload) {
    busy = true;
    pressed(control, true);
    let ok = false;
    try {
      const answer = await post(path, payload);
      ok = answer !== false && answer?.ok !== false;
    } catch {
      ok = false;
    }
    busy = false;
    pressed(control, false);
    return ok;
  }

  async function turn(on) {
    if (busy) {
      main.input.checked = !on;
      return;
    }
    const remote = Boolean(here?.remote) || state?.here === true;
    setToggle(main, on, on ? 'Turning on…' : 'Turning off…');
    const ok = await send(main, '/remote', !on && remote ? { on, confirm: true } : { on });
    if (ok && !on && remote) {
      leave();
      return;
    }
    await read();
    draw(true);
  }

  main.input.addEventListener('change', () => {
    const on = main.input.checked;
    if (!on && (Boolean(here?.remote) || state?.here === true)) {
      main.input.checked = true;
      dialog.open();
      return;
    }
    void turn(on);
  });

  awake.input.addEventListener('change', async () => {
    const wanted = awake.input.checked;
    awake.input.setAttribute('aria-checked', String(wanted));
    await send(awake, '/remote/awake', { awake: wanted });
    await read();
    draw(true);
  });

  timer = setInterval(() => {
    if (!el.isConnected) {
      close();
      return;
    }
    void read();
  }, EVERY_MS);
  void read();

  return {
    el,
    update(model) {
      const next = model?.webui ? model.webui.remote : model;
      if (!next || gone) {
        return;
      }
      if (next.steps) {
        state = next;
        draw();
      } else if (state && (next.on !== state.on || next.state !== state.state)) {
        void read();
      }
    },
    close,
  };
}
