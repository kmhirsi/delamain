import { h, icon } from '../../shell/dom.mjs';
import { PHONE } from '../../shell/device.mjs';
import { draggable } from '../../shell/drag.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { shellGlyph } from './terminal-glyphs.mjs';
import { agoWords, searchHistory, tookWords } from './terminal-line.mjs';
import { openMenu } from './terminal-menu.mjs';
import { fontReady, terminalPane } from './terminal-pane.mjs';
import { runCrash, runTabDot, runTools } from './terminal-run.mjs';
import { onThemeChange } from './terminal-theme.mjs';
import { sendCode, turnOn } from './terminal-wire.mjs';

const KEPT = 'delamain.terminal.dock';
const LEAST = 140;
const ABOVE = 120;
const SLOW_MS = 10_000;

const kept = () => {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? '{}') ?? {};
  } catch {
    return {};
  }
};
const keep = (change) => localStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...change }));

const tool = (name, title, act, props = {}) => {
  const el = h('button', { type: 'button', class: 'ghost tm-tool', title, 'aria-label': title, ...props }, icon(name));
  el.addEventListener('click', () => act(el));
  return el;
};

const groupOf = (pane) => pane.brief().group;

const TOUCH_KEYS = [
  ['Esc', '\u001B'],
  ['Tab', '\t'],
  ['Ctrl', null],
  ['↑', '\u001B[A'],
  ['↓', '\u001B[B'],
  ['←', '\u001B[D'],
  ['→', '\u001B[C'],
  ['^C', '\u0003'],
  ['|', '|'],
  ['~', '~'],
  ['/', '/'],
  ['-', '-'],
];

const setHeight = (px) => {
  const most = innerHeight - ABOVE;
  const height = Math.round(Math.min(most, Math.max(LEAST, px)));
  document.documentElement.style.setProperty('--tm-height', `${height}px`);
  return height;
};

export function terminalDock({ dock, say, draft, wire, runs, closed }) {
  const panes = new Map();
  const lists = new Map();
  const news = new Map();
  let profiles = [];
  let config = { suggest: true, tab: true, size: 13, prompt: 'delamain', profile: null, remote: false };
  let onPc = true;
  let browsers = 0;
  let group = kept().group ?? null;
  let front = null;
  let started = false;
  let restored = false;
  let wanted = null;
  let quiet = false;
  let awaited = null;
  let held = false;
  let asked = 0;

  const tabs = h('div', { class: 'tm-tabs', role: 'tablist', 'aria-label': 'Terminals' });
  const stage = h('div', { class: 'tm-stage' });
  const notice = h('div', { class: 'tm-notice', hidden: true });
  const crash = h('div', { class: 'tm-crash', role: 'alert', hidden: true });
  const runBar = h('span', { class: 'tm-new' });
  const keys = h('div', { class: 'tm-keys', role: 'toolbar', 'aria-label': 'Keys' });
  const grip = h('div', {
    class: 'tm-grip',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'horizontal',
    'aria-label': 'Height of the terminal',
    title: 'Drag, or use the arrow keys. Double-click for the whole page.',
  });

  const { send } = wire;

  const inGroup = (name) => [...panes.values()].filter((pane) => groupOf(pane) === name);
  const groups = () => [...new Set(Array.from(panes.values(), groupOf))];
  const profileOf = (id) => profiles.find((one) => one.id === id) ?? null;
  const usual = () => profileOf(config.profile) ?? profiles[0] ?? null;

  const open = (profile = null, from = front) => {
    asked += 1;
    send({ t: 'open', profile: profile ?? usual()?.id, beside: from?.id, ask: asked });
  };
  function openWanted() {
    if (wanted === null || !restored) {
      return false;
    }
    asked += 1;
    send({ t: 'open', agent: wanted, profile: usual()?.id, ask: asked });
    wanted = null;
    return true;
  }
  const split = (pane = front, profile = null) => {
    asked += 1;
    send({
      t: 'open',
      profile: profile ?? pane?.brief().profile,
      beside: pane?.id,
      group: pane?.id,
      ask: asked,
    });
  };

  const runOf = (pane) => {
    const key = pane?.brief().run?.key;
    return key ? runs.runOf(key) : null;
  };
  function drawRun() {
    const run = runOf(front);
    runBar.replaceChildren(...runTools({ run, runs, tool }));
    const told = runCrash({ run, panes: inGroup(group), draft });
    crash.replaceChildren(...told);
    crash.hidden = told.length === 0;
  }

  function drawTabs() {
    const list = groups().map((name) => {
      const mine = inGroup(name);
      const lead = mine.includes(front) ? front : mine[0];
      const { icon: face, shell, phase, running, ended, cwd } = lead.brief();
      const own = [lead, ...mine].map((pane) => pane.brief().name).find(Boolean);
      const fresh = name === group ? null : news.get(name);
      const words = own ?? shell;
      const run = runOf(lead);
      const tab = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          class: 'tm-tab',
          'aria-selected': String(name === group),
          title: [words, cwd, running && `Runs ${running}`, 'Double-click to rename'].filter(Boolean).join('\n'),
          'data-news': fresh ?? null,
        },
        run ? runTabDot(run) : shellGlyph(face),
        h('span', { class: 'tm-tab-name' }, words),
        mine.length > 1 && h('small', {}, `${mine.length}`),
        phase === 'running' && ended === null && h('i', { class: 'spinner' }),
      );
      tab.addEventListener('click', ({ detail }) => (detail === 2 ? rename(lead, tab) : show(name)));
      tab.addEventListener('auxclick', ({ button }) => button === 1 && mine.forEach(end));
      const shut = tool('close', `End ${words}`, () => mine.forEach(end));
      return h('div', { class: 'tm-tab-seat', 'data-on': name === group }, tab, shut);
    });
    tabs.replaceChildren(...list);
    drawRun();
  }

  function rename(pane, tab) {
    const field = h('input', {
      class: 'tm-rename',
      'aria-label': 'Name of the terminal',
      value: pane.brief().name ?? '',
      placeholder: pane.brief().shell,
      maxlength: 60,
    });
    let over = false;
    const done = (save) => {
      if (over) {
        return;
      }
      over = true;
      if (save) {
        send({ t: 'rename', id: pane.id, name: field.value });
      }
      drawTabs();
      pane.focus();
    };
    field.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter' || event.key === 'Escape') {
        done(event.key === 'Enter');
      }
    });
    field.addEventListener('blur', () => done(true));
    tab.replaceWith(field);
    field.select();
  }

  function layOut() {
    const mine = inGroup(group);
    for (const pane of panes.values()) {
      pane.el.hidden = !mine.includes(pane);
    }
    for (const old of stage.querySelectorAll('.tm-split')) {
      old.remove();
    }
    mine.slice(1).forEach((pane, at) => {
      const bar = h('div', {
        class: 'tm-split',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-hidden': 'true',
      });
      const before = mine[at].el;
      let from = null;
      draggable(bar, {
        onMove: (dx) => {
          from ??= [before.offsetWidth, pane.el.offsetWidth];
          const total = from[0] + from[1];
          const left = Math.min(total - 80, Math.max(80, from[0] + dx));
          const weight = Number(before.style.flexGrow || 1) + Number(pane.el.style.flexGrow || 1);
          before.style.flexGrow = String((weight * left) / total);
          pane.el.style.flexGrow = String((weight * (total - left)) / total);
        },
        onEnd: () => {
          from = null;
        },
      });
      pane.el.before(bar);
    });
    dock.toggleAttribute('data-split', mine.length > 1);
  }

  function show(name, focus = true) {
    group = name;
    keep({ group });
    news.delete(name);
    const mine = inGroup(name);
    front = mine.includes(front) ? front : (mine[0] ?? null);
    layOut();
    drawTabs();
    tabs.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    markFront();
    for (const pane of mine) {
      pane.refit();
    }
    if (focus) {
      front?.focus();
    }
  }
  function markFront() {
    for (const pane of panes.values()) {
      pane.el.toggleAttribute('data-front', pane === front);
    }
  }
  function end(pane) {
    send({ t: 'close', id: pane.id });
  }

  const shellRows = (act) =>
    profiles.map((profile) => ({
      mark: shellGlyph(profile.icon),
      words: profile.name,
      detail: profile.detail,
      act: () => act(profile.id),
      end: (close) => {
        const on = usual()?.id === profile.id;
        const star = h(
          'button',
          {
            type: 'button',
            class: 'ghost tm-star',
            'aria-pressed': String(on),
            title: on ? 'The usual shell' : 'Make it the usual shell',
            'aria-label': on ? `${profile.name} is the usual shell` : `Make ${profile.name} the usual shell`,
          },
          icon('star'),
        );
        star.addEventListener('click', () => {
          close();
          send({ t: 'set', change: { profile: profile.id } });
          say(`${profile.name} is now the usual shell.`);
        });
        return star;
      },
    }));
  const chooseShell = (anchor) =>
    openMenu({
      host: dock,
      anchor,
      label: 'Shells',
      rows: [
        { head: 'New terminal' },
        ...shellRows((id) => open(id)),
        { head: 'Beside this one' },
        { mark: 'dock', words: 'Split with the same shell', keys: 'Ctrl Shift D', act: () => split() },
      ],
    });

  const toggle = (name, words, detail) => ({
    mark: null,
    words,
    detail,
    pressed: config[name] === true,
    act: () => send({ t: 'set', change: { [name]: !config[name] } }),
  });
  function sizeRow() {
    const step = (by) => {
      const el = h(
        'button',
        { type: 'button', class: 'ghost tm-tool', 'aria-label': by > 0 ? 'Larger text' : 'Smaller text' },
        icon(by > 0 ? 'more' : 'less'),
      );
      el.addEventListener('click', () => {
        const size = Math.min(24, Math.max(9, config.size + by));
        send({ t: 'set', change: { size } });
        el.parentElement.querySelector('output').value = `${size}`;
        config = { ...config, size };
      });
      return el;
    };
    return h(
      'div',
      { class: 'tm-size' },
      h('span', {}, 'Text size'),
      step(-1),
      h('output', {}, `${config.size}`),
      step(1),
    );
  }
  const settings = (anchor) =>
    openMenu({
      host: dock,
      anchor,
      label: 'Terminal settings',
      rows: [
        { head: 'Terminal settings' },
        toggle('suggest', 'Suggest from history', 'Grey text after the cursor. Right arrow takes it.'),
        toggle('tab', 'Tab opens the list of Delamain', 'Off: Tab goes to the shell.'),
        {
          mark: null,
          words: 'Delamain prompt',
          detail: 'Folder, branch, time and exit code. For new terminals. Off: your own prompt.',
          pressed: config.prompt === 'delamain',
          act: () => send({ t: 'set', change: { prompt: config.prompt === 'delamain' ? 'own' : 'delamain' } }),
        },
        sizeRow(),
        {
          mark: 'trash',
          words: 'Clear the history of Delamain',
          detail: 'The history files of your shells stay.',
          act: () => send({ t: 'forget' }),
        },
        { head: 'Who may use it' },
        onPc
          ? {
              ...toggle(
                'remote',
                'Allow it on your phone',
                'Through Remote control. Whoever holds an unlocked device can then run commands on this PC.',
              ),
              mark: 'phone',
            }
          : { mark: 'phone', words: 'Your PC decides who may use it', act: () => null },
        onPc && {
          mark: 'lock',
          words: `Forget all browsers (${browsers})`,
          detail: 'Each one needs a new code, this one too.',
          act: () => send({ t: 'unpair' }),
        },
        onPc && {
          mark: 'stop',
          words: 'Turn the terminal off',
          detail: 'Open terminals keep running until Delamain ends.',
          act: () => send({ t: 'set', change: { on: false } }),
        },
      ],
    });

  function recall(pane) {
    const field = h('input', { type: 'search', placeholder: 'Search the history', 'aria-label': 'Search the history' });
    const list = h('div', { class: 'tm-recall-list', role: 'listbox', 'aria-label': 'Commands' });
    const box = h(
      'dialog',
      { class: 'tm-recall', 'aria-label': 'History' },
      field,
      list,
      h(
        'p',
        { class: 'tm-recall-foot' },
        h('span', {}, h('kbd', {}, 'Enter'), ' put it on the line'),
        h('span', {}, h('kbd', {}, 'Ctrl Enter'), ' run it'),
        h('span', {}, h('kbd', {}, 'Esc'), ' close'),
      ),
    );
    let at = 0;
    let found = [];
    const choose = (one, run) => {
      box.close();
      pane.assist.replace(one.text);
      if (run) {
        pane.type('\r');
      }
    };
    const draw = () => {
      found = searchHistory(lists.get(pane.id) ?? [], field.value);
      at = Math.min(at, Math.max(0, found.length - 1));
      list.replaceChildren(
        ...found.map((one, n) => {
          const row = h(
            'div',
            { role: 'option', class: 'tm-item', 'aria-selected': String(n === at), 'data-bad': one.code ? '' : null },
            h('span', { class: 'tm-item-text' }, one.text),
            h(
              'small',
              {},
              [one.code ? `exit ${one.code}` : null, tookWords(one.ms), agoWords(one.at)].filter(Boolean).join(' · '),
            ),
          );
          row.addEventListener('click', () => choose(one, false));
          return row;
        }),
      );
      if (found.length === 0) {
        list.append(h('p', { class: 'tm-none' }, 'No command like this.'));
      }
      list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    field.addEventListener('input', () => {
      at = 0;
      draw();
    });
    box.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        box.close();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        at = (at + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length);
        draw();
      } else if (event.key === 'Enter' && found[at]) {
        event.preventDefault();
        choose(found[at], event.ctrlKey);
      }
    });
    box.addEventListener('click', (event) => event.target === box && box.close());
    box.addEventListener('close', () => {
      box.remove();
      pane.focus();
    });
    const line = pane.assist.line();
    field.value = line?.before.trim() ?? '';
    dock.append(box);
    box.showModal();
    field.select();
    draw();
  }

  const copyText = async (text, words) => {
    await navigator.clipboard.writeText(text);
    say(words);
  };
  function commandMenu(pane, one, anchor) {
    openMenu({
      host: dock,
      anchor,
      label: 'Command',
      rows: [
        { head: one.text },
        {
          mark: 'play',
          words: 'Run it again',
          act: () => pane.assist.ready() && (pane.assist.replace(one.text), pane.type('\r')),
        },
        { mark: 'copy', words: 'Copy the command', act: () => void copyText(one.text, 'Command copied.') },
        {
          mark: 'report',
          words: 'Copy the output',
          act: () => void copyText(pane.marks.outputOf(one), 'Output copied.'),
        },
        one.code
          ? {
              mark: 'spark',
              words: 'Ask Delamain why it failed',
              detail: 'Opens a chat with the command and its output. You send it.',
              act: () =>
                draft(
                  `This command failed with exit code ${one.code} in ${one.cwd} (${pane.brief().shell}). Find out why, and say how to put it right.\n\n${one.text}\n\n${pane.marks.outputOf(one).slice(-6000)}`,
                ),
            }
          : null,
      ],
    });
  }
  const paneMenu = (pane, anchor) =>
    openMenu({
      host: dock,
      anchor,
      label: 'Terminal',
      rows: [
        pane.term.hasSelection() && { mark: 'copy', words: 'Copy', keys: 'Ctrl Shift C', act: () => void pane.copy() },
        { mark: 'paste', words: 'Paste', keys: 'Ctrl V', act: () => void pane.paste() },
        { mark: 'search', words: 'Find', keys: 'Ctrl F', act: pane.openFind },
        { mark: 'clock', words: 'History', keys: 'Ctrl R', act: () => recall(pane) },
        { mark: 'dock', words: 'Split', keys: 'Ctrl Shift D', act: () => split(pane) },
        { mark: 'slash', words: 'Clear', act: pane.clear },
        { mark: 'trash', words: 'End this terminal', act: () => end(pane) },
      ],
    });

  const step = (by) => {
    const mine = inGroup(group);
    mine[(mine.indexOf(front) + by + mine.length) % mine.length]?.focus();
  };
  const acts = {
    split,
    close: end,
    recall,
    command: commandMenu,
    menu: paneMenu,
    focus: (pane) => {
      if (front !== pane) {
        front = pane;
        markFront();
        drawTabs();
      }
    },
    bell: (pane) => {
      if (groupOf(pane) !== group) {
        news.set(groupOf(pane), 'bell');
        drawTabs();
      }
    },
    key: (pane, event) => {
      const wide = event.ctrlKey && event.shiftKey && !event.altKey;
      if (event.ctrlKey && event.code === 'Backquote') {
        if (event.shiftKey) {
          open();
        } else {
          hide();
        }
        return true;
      }
      if (wide && event.code === 'KeyD') {
        split(pane);
        return true;
      }
      if (
        event.altKey &&
        !event.ctrlKey &&
        ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
        inGroup(group).length > 1
      ) {
        step(event.key === 'ArrowLeft' ? -1 : 1);
        return true;
      }
      return false;
    },
    typed: (data) => {
      if (!held || !/^[a-z@[\\\]^_]$/iu.test(data)) {
        return data;
      }
      hold(false);
      return String.fromCodePoint(data.toUpperCase().codePointAt(0) % 32);
    },
  };

  function hold(on) {
    held = on;
    keys.querySelector('[data-hold]')?.setAttribute('aria-pressed', String(on));
  }
  keys.append(
    ...TOUCH_KEYS.map(([words, data]) => {
      const key = h('button', { type: 'button', class: 'ghost', 'data-hold': data === null, tabindex: '-1' }, words);
      key.addEventListener('pointerdown', (event) => event.preventDefault());
      key.addEventListener('click', () => {
        if (data === null) {
          hold(!held);
        } else if (words !== 'Tab' || !front?.assist.onKey(new KeyboardEvent('keydown', { key: 'Tab' }))) {
          front?.type(data);
        }
        front?.focus();
      });
      return key;
    }),
  );

  function tell(...kids) {
    notice.replaceChildren(...kids);
    notice.hidden = kids.length === 0;
  }
  function onState(state, status = {}) {
    dock.dataset.state = state;
    restored = false;
    if (state === 'open') {
      send({ t: 'hello' });
      tell();
    } else if (state === 'lost') {
      tell(
        h('p', {}, h('i', { class: 'spinner' }), 'Delamain does not answer. The terminal connects again by itself.'),
      );
    } else if (state === 'off') {
      const on = h('button', { type: 'button', class: 'primary' }, 'Turn it on');
      on.addEventListener('click', () => void turnOn().then(wire.connect));
      tell(
        ...[
          h('h2', {}, icon('lock'), 'The terminal is off'),
          h('p', {}, status.words),
          status.here && status.words === 'The terminal is off.' && on,
        ].filter(Boolean),
      );
    } else {
      askCode(status);
    }
  }
  function askCode({ codeFile }) {
    const field = h('input', {
      'aria-label': 'Code',
      placeholder: 'ABCD-EFGH',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: 12,
    });
    const wrong = h('p', { class: 'tm-wrong', role: 'alert' });
    const form = h('form', {}, field, h('button', { class: 'primary' }, 'Allow this browser'));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      sendCode(field.value).then(wire.connect, (error) => {
        wrong.textContent = failureOf(error);
        field.select();
      });
    });
    tell(
      h('h2', {}, icon('lock'), 'Allow this browser once'),
      h(
        'p',
        {},
        'A terminal can do all that you can do on this PC, so Delamain asks for a code that only you can read.',
      ),
      h(
        'p',
        {},
        codeFile
          ? 'Open this file on the PC and type its code: '
          : 'On the PC, open the terminal here in Delamain. It names the file with the code.',
        codeFile && h('code', {}, codeFile),
      ),
      form,
      wrong,
    );
    field.focus();
  }

  function addPane(terminal, old = null) {
    const last = inGroup(terminal.group).at(-1)?.el;
    const pane = terminalPane({
      terminal,
      send,
      settings: () => config,
      history: (id) => lists.get(id) ?? [],
      acts,
      say,
      seat: (el) => (last ? last.after(el) : stage.append(el)),
    });
    const order = [...panes];
    const place = old ? order.findIndex(([, one]) => one === old) : order.length;
    order.splice(place, old ? 1 : 0, [terminal.id, pane]);
    panes.clear();
    for (const [id, one] of order) {
      panes.set(id, one);
    }
    if (old) {
      old.end();
      lists.delete(old.id);
      front = front === old ? pane : front;
    }
    return pane;
  }

  function take(message) {
    if (message.t === 'hello') {
      profiles = message.profiles;
    } else if (message.t === 'settings') {
      config = message.settings;
      onPc = message.pc;
      ({ browsers } = message);
      for (const pane of panes.values()) {
        pane.styled();
      }
    } else if (message.t === 'terminals') {
      void fontReady().then(() => restore(message.terminals));
    } else if (message.t === 'opened') {
      void fontReady().then(() => {
        const old = panes.get(message.replaces);
        const here = old && groupOf(old) === group;
        const pane = addPane(message.terminal, old);
        if (here && group !== message.terminal.group) {
          show(message.terminal.group, false);
        } else if (message.ask === asked) {
          front = pane;
          show(message.terminal.group);
        } else {
          pane.el.hidden = groupOf(pane) !== group;
          layOut();
          drawTabs();
        }
        pane.show();
        showAwaited();
      });
    } else if (message.t === 'closed') {
      drop(message.id);
    } else if (message.t === 'history') {
      lists.set(message.id, message.items);
    } else if (message.t === 'error' && !String(message.ask).startsWith('run:')) {
      say(message.text, 'red');
    } else {
      relay(message);
    }
  }
  function relay(message) {
    const pane = panes.get(message.id ?? message.terminal?.id);
    if (!pane) {
      return;
    }
    pane.take(message);
    if (message.t === 'ran') {
      const { command } = message;
      const list = lists.get(message.id) ?? [];
      if (command.text && !command.text.startsWith(' ')) {
        lists.set(message.id, [{ ...command, at: command.began }, ...list.filter(({ text }) => text !== command.text)]);
      }
      const away = groupOf(pane) !== group || dock.hidden || document.hidden;
      if (away && command.ms > SLOW_MS) {
        news.set(groupOf(pane), command.code ? 'bad' : 'good');
        say(
          `${command.text.slice(0, 80)} ${command.code ? `failed with ${command.code}` : 'is done'} after ${tookWords(command.ms)}.`,
          command.code ? 'red' : 'green',
        );
      }
      drawTabs();
    } else if (message.t === 'state') {
      drawTabs();
    }
  }
  function restore(terminals) {
    for (const id of panes.keys()) {
      if (!terminals.some((one) => one.id === id)) {
        drop(id);
      }
    }
    for (const terminal of terminals) {
      (panes.get(terminal.id) ?? addPane(terminal)).show();
    }
    restored = true;
    if (openWanted()) {
      return;
    }
    if (panes.size === 0) {
      if (awaited === null) {
        startEmpty();
      }
      return;
    }
    show(groups().includes(group) ? group : groups()[0], !dock.hidden && !quiet);
    showAwaited();
  }
  function startEmpty() {
    if (quiet) {
      hide();
    } else {
      open();
    }
  }
  function showAwaited() {
    const pane = [...panes.values()].findLast((one) => one.brief().run?.key === awaited);
    if (awaited !== null && pane) {
      awaited = null;
      front = pane;
      show(groupOf(pane), false);
    }
  }
  function drop(id) {
    const pane = panes.get(id);
    if (!pane) {
      return;
    }
    const mine = groupOf(pane);
    pane.end();
    panes.delete(id);
    lists.delete(id);
    if (front === pane) {
      front = null;
    }
    if (panes.size === 0) {
      drawTabs();
      hide();
      return;
    }
    show(groups().includes(mine) ? mine : groups().at(-1));
  }

  const whole = (on = !dock.hasAttribute('data-whole')) => {
    dock.toggleAttribute('data-whole', on);
    keep({ whole: on });
    front?.focus();
  };
  let fromHeight = null;
  draggable(grip, {
    onMove: (dx, dy) => {
      fromHeight ??= dock.offsetHeight;
      dock.removeAttribute('data-whole');
      keep({ height: setHeight(fromHeight - dy), whole: false });
    },
    onEnd: () => {
      fromHeight = null;
    },
  });
  grip.addEventListener('dblclick', () => whole());
  grip.addEventListener('keydown', (event) => {
    const by = { ArrowUp: 24, ArrowDown: -24 }[event.key];
    if (by) {
      event.preventDefault();
      keep({ height: setHeight(dock.offsetHeight + by) });
    }
  });

  const plus = tool('plus', 'New terminal (Ctrl Shift `)', () => open());
  const more = tool('down', 'Choose a shell', chooseShell, {
    'aria-haspopup': 'menu',
    class: 'ghost tm-tool tm-choose',
  });
  dock.replaceChildren(
    grip,
    h(
      'div',
      { class: 'tm-bar' },
      tabs,
      h('span', { class: 'tm-new' }, plus, more),
      h('span', { class: 'tm-gap' }),
      runBar,
      tool('clock', 'History (Ctrl R)', () => front?.assist.ready() && recall(front)),
      tool('steer', 'Terminal settings', settings),
      tool('fit', 'Whole page, or back', () => whole()),
      tool('close', 'Hide (Ctrl `). Terminals keep running.', () => hide()),
    ),
    notice,
    stage,
    crash,
    keys,
  );
  runs.on(drawTabs);
  onThemeChange(() => {
    for (const pane of panes.values()) {
      pane.paint();
    }
  });

  function reveal({ quiet: still = false } = {}) {
    quiet = still;
    dock.hidden = false;
    keep({ open: true });
    if (kept().height) {
      setHeight(kept().height);
    }
    dock.toggleAttribute('data-whole', kept().whole ?? matchMedia(PHONE).matches);
    if (!started) {
      started = true;
      wire.join({ onMessage: take, onState });
      void wire.connect();
      return;
    }
    if (openWanted()) {
      return;
    }
    if (panes.size === 0 && restored) {
      if (!still) {
        open();
      }
    } else if (group) {
      show(group, !still);
    }
  }
  function startAgent(agent) {
    wanted = agent;
    reveal();
  }
  function showRun(key) {
    awaited = key;
    if (dock.hidden || !started) {
      reveal({ quiet: true });
    }
    showAwaited();
  }
  function hide() {
    dock.hidden = true;
    wanted = null;
    keep({ open: false });
    closed();
  }
  return { reveal, hide, showRun, startAgent };
}
