import { h, icon, labelled } from './dom.mjs';
import { place } from './drag.mjs';
import { failureOf } from './failure.mjs';
import { SETUP_PROMPT, faceOf, fromWords, isLive, keyOf, runWords, toneOf } from './run-app-model.mjs';
import { onOffer } from './run-app-offer.mjs';

const MAIN = 'main';
const EDGE = 8;
const FRESH_MS = 300_000;

const button = (props, act, ...kids) => {
  const el = h('button', { type: 'button', ...props }, ...kids);
  el.addEventListener('click', act);
  return el;
};

const head = (words) => h('div', { class: 'run-label' }, words);

const field = (tag, props, value = '') => {
  const el = h(tag, { autocomplete: 'off', spellcheck: 'false', ...props });
  el.value = value;
  return el;
};

export const runDot = (run, name) =>
  h('i', {
    class: 'run-dot',
    'data-tone': toneOf(run),
    'data-beats': run?.state === 'start' || run?.state === 'stopping',
    role: 'img',
    'aria-label': `${name} ${runWords(run)}`,
  });

export function runApp({ host, menu, wire, dock, draft, say, away }) {
  const state = { runs: [], pick: null, tree: MAIN, listed: null, page: 'list', check: null, form: null };
  const listeners = new Set();
  const waiting = new Map();
  let asked = 0;
  let wanted = null;
  let after = null;
  let askedAt = 0;
  let drawn = '';

  const open = () => wire.state() === 'open';
  const runOf = (key) => state.runs.find((run) => run.key === key) ?? null;
  const send = (message) => {
    asked += 1;
    const ask = `run:${asked}`;
    return new Promise((resolve, reject) => {
      waiting.set(ask, { resolve, reject });
      if (!wire.send({ ...message, ask })) {
        waiting.delete(ask);
        reject(new Error('Delamain does not answer. Try again in a moment.'));
      }
    });
  };
  const tell = (message) => void send(message).catch((error) => say(failureOf(error), 'red'));
  const allowed = (act) => {
    if (open()) {
      act();
      return;
    }
    if (wire.state() === 'lost') {
      say('Delamain does not answer. Try again in a moment.', 'red');
      return;
    }
    after = act;
    askedAt = Date.now();
    void dock.reveal();
  };

  const showMenu = (page) => {
    state.page = page;
    if (menu.matches(':popover-open')) {
      drawMenu();
    } else {
      menu.showPopover();
    }
  };
  const start = (at, seen = null) => {
    wanted = keyOf(at);
    tell({ t: 'run-start', app: at.app, tree: at.tree, seen });
  };
  const stop = (key) => tell({ t: 'run-stop', key });
  const again = (key) => {
    const run = runOf(key);
    if (run) {
      start({ app: run.app, tree: run.tree });
    }
  };
  const go = () =>
    allowed(() => {
      const { run } = faceOf({ open: true, pick: state.pick, runs: state.runs });
      if (!state.pick) {
        showMenu('list');
      } else if (isLive(run)) {
        stop(run.key);
      } else {
        start(state.pick);
      }
    });
  const choose = () => allowed(() => showMenu('list'));
  const startPicked = () =>
    allowed(() => {
      if (!state.pick) {
        showMenu('list');
      } else if (!isLive(runOf(keyOf(state.pick)))) {
        start(state.pick);
      }
    });

  function drawFace() {
    const face = faceOf({ open: open(), pick: state.pick, runs: state.runs });
    const address = away() ? null : face.run?.address;
    const sig = JSON.stringify([face, address]);
    if (sig === drawn) {
      return;
    }
    drawn = sig;
    const held = host.contains(document.activeElement) ? document.activeElement.dataset.part : null;
    const mark = () => h('span', { class: 'run-mark', 'data-tone': face.tone }, icon(face.icon));
    const more = button(
      {
        class: 'run-more',
        'data-part': 'more',
        'aria-label': `What to run: ${face.name}${face.run ? ` ${runWords(face.run)}` : ''}`,
        title: 'What to run',
        'aria-haspopup': 'dialog',
        popovertarget: menu.id,
      },
      (event) => {
        if (!open()) {
          event.preventDefault();
          choose();
        }
        state.page = 'list';
      },
      mark(),
      face.run && runDot(face.run, face.name),
      icon('down'),
    );
    host.replaceChildren(
      ...[
        button(
          { class: 'run-go', 'data-part': 'go', title: face.title, 'aria-label': face.title },
          go,
          mark(),
          h('span', { class: 'run-name' }, face.name),
          face.run && runDot(face.run, face.name),
        ),
        address &&
          h(
            'a',
            { class: 'run-at', href: address.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open the app' },
            address.at,
          ),
        more,
      ].filter(Boolean),
    );
    if (held) {
      host.querySelector(`[data-part="${held}"]`)?.focus();
    }
  }

  const askApps = () => tell({ t: 'run-apps', tree: state.tree });

  function treeRows() {
    const { trees } = state.listed;
    const others = trees.filter(({ id }) => id !== MAIN);
    const here = trees.find(({ id }) => id === state.tree);
    const pick = (id) => () => {
      state.tree = id;
      askApps();
    };
    const choice = (mark, words, id, on) =>
      button({ class: 'run-tree', 'aria-pressed': String(on) }, pick(id), icon(mark), words);
    const other = state.tree !== MAIN;
    const select = h(
      'select',
      { class: 'run-branches', 'aria-label': 'Worktree' },
      ...others.map(({ id, branch }) => h('option', { value: id, selected: id === state.tree }, branch)),
    );
    select.addEventListener('change', () => pick(select.value)());
    return [
      others.length > 0 &&
        h(
          'div',
          { class: 'run-trees', role: 'group', 'aria-label': 'Run app from' },
          choice('folder', 'Your checkout', MAIN, !other),
          choice(
            'user',
            others.length > 1 ? "An agent's worktree" : "The agent's worktree",
            other ? state.tree : others[0].id,
            other,
          ),
        ),
      h(
        'div',
        { class: 'run-branch' },
        icon('branch'),
        other && others.length > 1 ? select : (here?.branch ?? 'No branch'),
        other && h('span', {}, 'on its own port beside yours'),
      ),
    ].filter(Boolean);
  }

  function appRow(app) {
    const at = { app: app.id, tree: state.tree };
    const run = runOf(keyOf(at));
    const live = isLive(run);
    const picked = state.pick && keyOf(state.pick) === keyOf(at);
    return h(
      'div',
      { class: 'run-row', 'data-app': app.id },
      button(
        { class: 'run-pick', 'aria-current': picked ? 'true' : null, title: `Put ${app.name} in the title bar` },
        () => {
          tell({ t: 'run-pick', ...at });
          menu.hidePopover();
        },
        runDot(run, app.name),
        h(
          'span',
          { class: 'run-words' },
          h('b', {}, app.name, ' ', h('span', { class: 'chip' }, fromWords(app))),
          h(
            'small',
            { class: 'mono' },
            [app.command.replaceAll('\n', '  +  '), run?.address?.at].filter(Boolean).join(' · '),
          ),
        ),
      ),
      app.from !== 'repo' &&
        button(
          { class: 'ghost run-act', title: `Change ${app.name}`, 'aria-label': `Change ${app.name}` },
          () => {
            state.form = app;
            showMenu('form');
          },
          icon('pencil'),
        ),
      button(
        {
          class: 'ghost run-act',
          'data-tone': live ? 'red' : 'green',
          title: `${live ? 'Stop' : 'Start'} ${app.name}`,
          'aria-label': `${live ? 'Stop' : 'Start'} ${app.name}`,
        },
        () => {
          menu.hidePopover();
          if (live) {
            stop(run.key);
          } else {
            start(at);
          }
        },
        icon(live ? 'stop' : 'play'),
      ),
    );
  }

  function drawList() {
    const { listed } = state;
    if (!listed) {
      return [head('Run app from'), h('p', { class: 'run-none' }, h('i', { class: 'spinner' }), ' Reading the repo')];
    }
    return [
      head('Run app from'),
      ...treeRows(),
      h('hr'),
      ...listed.apps.map(appRow),
      listed.apps.length === 0 &&
        h('p', { class: 'run-none' }, 'No command was found in this repo. Add it by hand, or ask Delamain.'),
      h('hr'),
      button(
        { class: 'run-line' },
        () => {
          state.form = null;
          showMenu('form');
        },
        icon('plus'),
        'Add by hand',
      ),
      button(
        { class: 'run-line' },
        () => {
          menu.hidePopover();
          draft(SETUP_PROMPT);
        },
        icon('spark'),
        'Ask Delamain to set it up',
      ),
    ].filter(Boolean);
  }

  function drawForm() {
    const old = state.form;
    const name = field('input', { maxlength: 40, placeholder: 'Docs site', required: true }, old?.name);
    const command = field('textarea', { rows: 1, placeholder: 'npx serve docs', required: true }, old?.command);
    const folder = field('input', { placeholder: '.' }, old?.folder ?? '.');
    const address = field('input', { placeholder: 'localhost:3000' }, old?.address ?? '');
    const shell = h(
      'select',
      {},
      h('option', { value: '' }, 'Usual one'),
      ...(state.listed?.shells ?? []).map((one) =>
        h('option', { value: one.id, selected: one.id === old?.shell }, one.name),
      ),
    );
    const variables = field('textarea', { rows: 1, placeholder: 'KEY=value' }, old?.variables);
    const wrong = h('p', { class: 'run-wrong', role: 'alert' });
    const form = h(
      'form',
      { class: 'run-form', 'data-form': '' },
      h('h3', {}, old ? `Change ${old.name}` : 'Add by hand'),
      labelled('Name', name),
      labelled('Command', command),
      h('small', {}, 'Several at once: one on each line. Each gets a terminal of its own.'),
      h('div', { class: 'run-two' }, labelled('Folder', folder), labelled('Address', address)),
      h('div', { class: 'run-two' }, labelled('Terminal', shell), labelled('Variables, kept on this PC', variables)),
      wrong,
      h(
        'div',
        { class: 'run-foot' },
        old &&
          button(
            { class: 'ghost run-remove' },
            () => {
              showMenu('list');
              send({ t: 'run-remove', id: old.id }).then(askApps, (error) => say(failureOf(error), 'red'));
            },
            'Remove',
          ),
        button({}, () => showMenu('list'), 'Cancel'),
        h('button', { class: 'primary' }, 'Save'),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const app = {
        id: old?.id,
        name: name.value,
        command: command.value,
        folder: folder.value,
        address: address.value,
        shell: shell.value || null,
        variables: variables.value,
      };
      send({ t: 'run-save', app }).then(
        () => {
          state.tree = MAIN;
          showMenu('list');
          askApps();
        },
        (error) => {
          wrong.textContent = failureOf(error);
        },
      );
    });
    return [form];
  }

  function drawCheck() {
    const { app, tree, digest } = state.check;
    const yes = () => {
      menu.hidePopover();
      start({ app: app.id, tree }, digest);
    };
    return [
      h(
        'div',
        { class: 'run-form' },
        h('h3', {}, 'Run this command?'),
        h('p', {}, 'It came with the repo, so check it the first time, and when it changes.'),
        h('code', { class: 'run-command' }, app.command),
        app.runs && h('small', {}, 'Which runs'),
        app.runs && h('code', { class: 'run-command' }, app.runs),
        h(
          'div',
          { class: 'run-foot' },
          button({ 'data-first': '' }, () => menu.hidePopover(), 'Not now'),
          button({ class: 'primary' }, yes, 'Run it'),
        ),
      ),
    ];
  }

  const PAGES = { list: drawList, form: drawForm, check: drawCheck };
  function drawMenu() {
    menu.replaceChildren(...PAGES[state.page]());
    menu.dataset.page = state.page;
    (menu.querySelector('[data-form] input, [data-first]') ?? menu).focus();
  }
  addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && menu.matches(':popover-open')) {
        event.preventDefault();
        event.stopPropagation();
        menu.hidePopover();
      }
    },
    true,
  );
  menu.addEventListener('toggle', ({ newState }) => {
    if (newState !== 'open') {
      state.page = 'list';
      return;
    }
    const at = host.getBoundingClientRect();
    place(menu, { x: Math.max(EDGE, Math.min(at.left, innerWidth - menu.offsetWidth - EDGE)) });
    if (state.page === 'list') {
      state.tree = state.pick?.tree ?? MAIN;
      askApps();
    }
    drawMenu();
  });

  const told = (message) => {
    const one = waiting.get(message.ask);
    waiting.delete(message.ask);
    return one;
  };
  const TAKES = {
    runs: (message) => {
      Object.assign(state, { runs: message.runs, pick: message.pick });
      if (wanted && isLive(runOf(wanted)) && runOf(wanted).terminals.length > 0) {
        void dock.showRun(wanted);
        wanted = null;
      }
      drawFace();
      if (menu.matches(':popover-open') && state.page === 'list') {
        drawMenu();
      }
      for (const act of listeners) {
        act();
      }
    },
    'run-apps': (message) => {
      if (message.tree === state.tree || !state.listed) {
        state.listed = message;
      }
      if (menu.matches(':popover-open') && state.page === 'list') {
        drawMenu();
      }
    },
    'run-check': (message) => {
      wanted = null;
      state.check = message;
      showMenu('check');
    },
    'run-saved': (message) => told(message)?.resolve(message),
    'run-removed': (message) => told(message)?.resolve(message),
    error: (message) => told(message)?.reject(new Error(message.text)),
  };

  const listen = () =>
    wire.join({
      onMessage: (message) => {
        if (Object.hasOwn(TAKES, message.t)) {
          TAKES[message.t](message);
        }
      },
      onState: (now) => {
        if (now === 'open') {
          wire.send({ t: 'runs' });
          const act = after;
          after = null;
          if (act && Date.now() - askedAt < FRESH_MS) {
            setTimeout(act, 0);
          }
        }
        drawFace();
      },
    });

  onOffer(async (app) => {
    if (!open()) {
      void dock.reveal();
      throw new Error('Allow this browser to use the terminal first, then press Add it again.');
    }
    await send({ t: 'run-save', app, from: 'delamain' });
  });
  drawFace();
  listen();
  return {
    go,
    choose,
    startPicked,
    stop,
    again,
    runOf,
    on: (act) => listeners.add(act),
  };
}
