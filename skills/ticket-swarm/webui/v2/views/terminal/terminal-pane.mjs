import { FitAddon } from '/v2/vendor/addon-fit.mjs';
import { ImageAddon } from '/v2/vendor/addon-image.mjs';
import { SearchAddon } from '/v2/vendor/addon-search.mjs';
import { UnicodeGraphemesAddon } from '/v2/vendor/addon-unicode-graphemes.mjs';
import { WebLinksAddon } from '/v2/vendor/addon-web-links.mjs';
import { WebglAddon } from '/v2/vendor/addon-webgl.mjs';
import { Terminal } from '/v2/vendor/xterm.mjs';
import { MARK_OSC, readMark } from '/v2/vendor/terminal-marks.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { terminalAssist } from './terminal-assist.mjs';
import { commandMarks, heldLine } from './terminal-commands.mjs';
import { shellGlyph } from './terminal-glyphs.mjs';
import { tookWords } from './terminal-line.mjs';
import { themeOf } from './terminal-theme.mjs';
import { touchScroll } from './terminal-touch.mjs';

const FONT =
  "'Cascadia Code', 'Cascadia Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace, 'Delamain Symbols'";
const CLIP_MAX = 200_000;
const TEXT_LINES = 200;
const swallow = () => true;
const button = (name, title, act) => {
  const el = h('button', { type: 'button', class: 'ghost tm-tool', title, 'aria-label': title }, icon(name));
  el.addEventListener('click', act);
  return el;
};

export const fontReady = () =>
  Promise.all([document.fonts.load("16px 'Delamain Symbols'", '\uf07c'), document.fonts.ready]).catch(() => null);

function openLink(uri) {
  if (/^https?:\/\//iu.test(uri)) {
    window.open(uri, '_blank', 'noopener,noreferrer');
  }
}

function followLink(event, uri) {
  if (event.ctrlKey || event.metaKey || matchMedia('(pointer: coarse)').matches) {
    openLink(uri);
  }
}

function linkHandler(hint) {
  return {
    activate: followLink,
    hover: (event, uri) => hint(`${uri}  ·  Ctrl+click to open`),
    leave: () => hint(null),
    allowNonHttpProtocols: false,
  };
}

function drawWithGpu(term) {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch (error) {
    console.info('The terminal is drawn without the graphics card.', error);
  }
}

export function terminalPane({ terminal, send, settings, history, acts, say, seat }) {
  let brief = terminal;
  let live = false;
  let colours = null;
  let find = null;
  let secret = null;
  const { id } = terminal;
  const holder = h('div', { class: 'tm-screen' });
  const head = h('header', { class: 'tm-head' });
  const held = h('div', { class: 'tm-held-seat' });
  const hint = h('div', { class: 'tm-hint', role: 'status', hidden: true });
  const progress = h('div', { class: 'tm-progress', hidden: true });
  const body = h('div', { class: 'tm-body' }, holder, held, hint);
  const el = h('section', { class: 'tm-pane', 'data-id': id, 'aria-label': terminal.shell }, head, progress, body);

  seat(el);

  const hinted = (text) => {
    hint.hidden = !text;
    hint.textContent = text ?? '';
  };
  const links = linkHandler(hinted);
  const term = new Terminal({
    allowProposedApi: true,
    cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    cursorStyle: 'bar',
    cursorInactiveStyle: 'outline',
    cursorWidth: 2,
    customGlyphs: true,
    fontFamily: FONT,
    fontSize: settings().size,
    lineHeight: 1.2,
    linkHandler: links,
    macOptionIsMeta: true,
    minimumContrastRatio: 4.5,
    overviewRuler: { width: 10 },
    rescaleOverlappingGlyphs: true,
    scrollback: 5000,
    smoothScrollDuration: 80,
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new UnicodeGraphemesAddon());
  term.loadAddon(new ImageAddon({ sixelSupport: true, iipSupport: true, storageLimit: 32 }));
  term.loadAddon(new WebLinksAddon(links.activate, { hover: links.hover, leave: links.leave }));

  const type = (data) => send({ t: 'in', id, d: data });
  const marks = commandMarks({ term, colours: () => colours, pick: (one, at) => acts.command(pane, one, at) });

  const paint = () => {
    const { theme, marks: tones } = themeOf(el);
    colours = tones;
    term.options.theme = theme;
    marks.redraw();
  };

  const answersOnlyInFront = (data) => data === '?' && !el.contains(document.activeElement);
  const { parser } = term;
  for (const query of [
    { final: 'c' },
    { prefix: '>', final: 'c' },
    { prefix: '=', final: 'c' },
    { final: 'n' },
    { prefix: '?', final: 'n' },
    { prefix: '>', final: 'q' },
    { intermediates: '$', final: 'p' },
    { prefix: '?', intermediates: '$', final: 'p' },
  ]) {
    parser.registerCsiHandler(query, swallow);
  }
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, swallow);
  for (const colour of [10, 11, 12]) {
    parser.registerOscHandler(colour, answersOnlyInFront);
  }
  parser.registerOscHandler(MARK_OSC, (data) => {
    const mark = live ? readMark(data, secret) : null;
    const act = { prompt: marks.onPrompt, input: marks.onInput, run: marks.onOutput }[mark?.kind];
    act?.();
    return true;
  });
  parser.registerOscHandler(52, (data) => {
    const text = data.slice(data.indexOf(';') + 1);
    if (live && text !== '?' && text.length < CLIP_MAX && el.contains(document.activeElement)) {
      try {
        const plain = new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.codePointAt(0)));
        void navigator.clipboard.writeText(plain).then(
          () => say('A program in the terminal copied text to the clipboard.'),
          () => null,
        );
      } catch {
        return true;
      }
    }
    return true;
  });
  parser.registerOscHandler(9, (data) => {
    const [kind, state, share] = data.split(';').map(Number);
    if (kind === 4) {
      progress.hidden = !(state > 0);
      progress.dataset.state = String(state);
      progress.style.setProperty('--share', String(Math.min(100, share || 0) / 100));
    }
    return true;
  });

  term.open(holder);
  if (matchMedia('(pointer: coarse)').matches) {
    touchScroll({ holder, term, type });
  } else {
    drawWithGpu(term);
  }
  paint();

  const assist = terminalAssist({
    term,
    marks,
    host: body,
    type,
    ask: (message) => send({ t: 'complete', id, ...message }),
    history: () => history(id),
    settings,
    cwd: () => brief.cwd,
    active: () => brief.phase === 'prompt' && live,
  });

  const drawHead = () => {
    const last = brief.phase === 'running' ? null : brief.last;
    const failed = last && last.code;
    const chip =
      last && (failed || last.ms > 1000)
        ? h(
            'span',
            { class: 'tm-last', 'data-tone': failed ? 'red' : 'green' },
            icon(failed ? 'died' : 'pass'),
            [failed ? `exit ${last.code}` : null, tookWords(last.ms)].filter(Boolean).join(' · '),
          )
        : null;
    head.replaceChildren(
      ...[
        h('span', { class: 'tm-who' }, shellGlyph(brief.icon), h('b', {}, brief.name ?? brief.shell)),
        h('span', { class: 'tm-where', title: brief.cwd }, icon('folder'), h('span', {}, h('bdi', {}, brief.cwd))),
        brief.branch && h('span', { class: 'tm-branch' }, icon('branch'), brief.branch),
        brief.phase === 'running' && h('span', { class: 'tm-running' }, h('i', { class: 'spinner' }), brief.running),
        brief.run &&
          h('span', { class: 'tm-running' }, icon('play'), h('code', { title: brief.run.command }, brief.run.command)),
        brief.ended !== null &&
          h('span', { class: 'tm-last', 'data-tone': 'grey' }, brief.run ? 'Ended' : 'The shell has ended'),
        chip,
        h('span', { class: 'tm-gap' }),
        button('search', 'Find (Ctrl F)', () => openFind()),
        button('dock', 'Split (Ctrl Shift D)', () => acts.split(pane)),
        button('trash', 'End this terminal', () => acts.close(pane)),
      ].filter(Boolean),
    );
  };

  const refit = () => {
    const wanted = el.offsetParent === null ? null : fit.proposeDimensions();
    if (!wanted || !Number.isFinite(wanted.cols) || !Number.isFinite(wanted.rows)) {
      return null;
    }
    const size = { cols: Math.max(2, wanted.cols), rows: Math.max(1, wanted.rows) };
    if (size.cols !== term.cols || size.rows !== term.rows) {
      term.resize(size.cols, size.rows);
      send({ t: 'size', id, size });
    }
    return size;
  };

  const drawHeld = () => {
    const one = marks.held();
    held.replaceChildren(...(one ? [heldLine(one, () => term.scrollToLine(one.top.line))] : []));
  };

  function closeFind() {
    search.clearDecorations();
    find?.remove();
    find = null;
    term.focus();
  }
  function openFind() {
    if (find) {
      find.querySelector('input').select();
      return;
    }
    const field = h('input', { type: 'search', 'aria-label': 'Find in this terminal', placeholder: 'Find' });
    const count = h('small', { class: 'tm-find-count', 'aria-live': 'polite' });
    const look = (back = false, incremental = false) => {
      const options = {
        incremental,
        decorations: {
          matchBackground: undefined,
          matchBorder: colours.found,
          matchOverviewRuler: colours.found,
          activeMatchBorder: colours.at,
          activeMatchBackground: undefined,
          activeMatchColorOverviewRuler: colours.at,
        },
      };
      if (back) {
        search.findPrevious(field.value, options);
      } else {
        search.findNext(field.value, options);
      }
    };
    field.addEventListener('input', () => look(false, true));
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        look(!event.shiftKey);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        closeFind();
      }
    });
    find = h(
      'div',
      { class: 'tm-find', role: 'search' },
      field,
      count,
      button('back', 'Previous (Enter)', () => look(true)),
      button('next', 'Next (Shift Enter)', () => look()),
      button('close', 'Close', closeFind),
    );
    find.count = count;
    body.append(find);
    field.focus();
  }
  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    if (find) {
      find.count.textContent = resultCount === 0 ? 'None' : `${resultIndex + 1} of ${resultCount}`;
    }
  });

  const copy = async () => {
    const text = term.getSelection();
    if (text) {
      await navigator.clipboard.writeText(text);
      term.clearSelection();
    }
  };
  const put = (raw) => {
    const text = raw.replaceAll('\u001B', '');
    const lines = text.trimEnd().split(/\r\n|\r|\n/u);
    if (lines.length < 2 || term.modes.bracketedPasteMode) {
      term.paste(text);
      return;
    }
    const answer = (value) => {
      ask.remove();
      term.focus();
      if (value !== null) {
        term.paste(value);
      }
    };
    const choice = (words, value, kind = 'ghost') => {
      const one = h('button', { type: 'button', class: kind }, words);
      one.addEventListener('click', () => answer(value));
      return one;
    };
    const ask = h(
      'div',
      { class: 'tm-paste', role: 'alertdialog', 'aria-label': 'Paste several lines' },
      h('b', {}, `Paste ${lines.length} lines?`),
      h('p', {}, 'This shell runs each line as soon as it is pasted.'),
      h('pre', {}, lines.slice(0, 5).join('\n') + (lines.length > 5 ? '\n…' : '')),
      h(
        'div',
        { class: 'tm-paste-acts' },
        choice('Cancel', null),
        choice('Paste as one line', lines.map((line) => line.trim()).join(' ')),
        choice('Paste and run', text, 'primary'),
      ),
    );
    body.append(ask);
    ask.querySelector('.primary').focus();
  };
  const paste = async () => {
    try {
      put(await navigator.clipboard.readText());
    } catch {
      say('The browser did not allow the paste. Use Ctrl+V.');
    }
  };
  holder.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      put(event.clipboardData.getData('text/plain'));
    },
    true,
  );

  const onKey = (event) => {
    if (event.type !== 'keydown') {
      return true;
    }
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    const taken = () => {
      event.preventDefault();
      return false;
    };
    if (acts.key(pane, event)) {
      return taken();
    }
    if (ctrl && key === 'c' && (event.shiftKey || term.hasSelection())) {
      void copy();
      return taken();
    }
    if (ctrl && key === 'v') {
      if (event.shiftKey) {
        void paste();
        return taken();
      }
      return false;
    }
    if (ctrl && !event.shiftKey && key === 'f') {
      openFind();
      return taken();
    }
    if (ctrl && key === 'backspace') {
      type('\u0017');
      return taken();
    }
    if (ctrl && (key === 'arrowup' || key === 'arrowdown') && term.buffer.active.type === 'normal') {
      marks.jump(key === 'arrowup' ? -1 : 1);
      return taken();
    }
    if (assist.ready() && ctrl && !event.shiftKey && key === 'r') {
      acts.recall(pane);
      return taken();
    }
    return assist.onKey(event) ? taken() : true;
  };
  term.attachCustomKeyEventHandler(onKey);
  term.onData((data) => {
    if (live) {
      type(acts.typed(data));
    }
  });
  term.onBinary((data) => live && type(data));
  term.onWriteParsed(assist.update);
  term.onScroll(drawHeld);
  term.onRender(() => drawHeld());
  term.onBell(() => acts.bell(pane));
  holder.addEventListener('contextmenu', (event) => {
    if (term.modes.mouseTrackingMode === 'none' || event.shiftKey) {
      event.preventDefault();
      acts.menu(pane, { left: event.clientX, top: event.clientY, bottom: event.clientY });
    }
  });
  el.addEventListener('focusin', () => acts.focus(pane));
  const watcher = new ResizeObserver(() => requestAnimationFrame(refit));
  watcher.observe(holder);
  drawHead();

  const after = (act) => term.write('', act);
  const pane = {
    id,
    el,
    term,
    marks,
    assist,
    type,
    copy,
    paste,
    paint,
    openFind,
    brief: () => brief,
    focus: () => term.focus(),
    show: () => send({ t: 'show', id, size: refit() ?? { cols: term.cols, rows: term.rows } }),
    refit,
    text: () => {
      const { active } = term.buffer;
      const from = Math.max(0, active.length - TEXT_LINES);
      return Array.from({ length: active.length - from }, (_, at) => active.getLine(from + at)?.translateToString(true))
        .join('\n')
        .trim();
    },
    clear: () => {
      term.clear();
      type('\u000C');
    },
    take: (message) => {
      if (message.t === 'out') {
        term.write(message.d, () => send({ t: 'ack', id, n: message.d.length }));
      } else if (message.t === 'snapshot') {
        live = false;
        secret = message.secret;
        term.reset();
        term.resize(message.cols, message.rows);
        term.write(message.d, () => {
          marks.restore(message);
          live = true;
          assist.update();
          refit();
        });
      } else if (message.t === 'run') {
        after(() => marks.run(message.command, brief.kind === 'cmd'));
      } else if (message.t === 'ran') {
        after(() => marks.ran(message.command));
      } else if (message.t === 'cancelled') {
        after(() => marks.cancelled(message.n));
      } else if (message.t === 'size') {
        term.resize(message.cols, message.rows);
      } else if (message.t === 'completions') {
        after(() => assist.answer(message));
      } else if (message.t === 'state') {
        brief = message.terminal;
        after(() => {
          drawHead();
          assist.update();
        });
      }
    },
    styled: () => {
      term.options.fontSize = settings().size;
      refit();
      assist.update();
    },
    end: () => {
      watcher.disconnect();
      term.dispose();
      el.remove();
    },
  };
  return pane;
}
