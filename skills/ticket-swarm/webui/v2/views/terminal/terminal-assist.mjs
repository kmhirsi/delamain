import { h } from '../../shell/dom.mjs';
import { itemGlyph } from './terminal-glyphs.mjs';
import { keysFor, lineAt, nextWord, suggestionFor } from './terminal-line.mjs';

const ROWS_SEEN = 9;
const ECHO_MS = 90;
const ASK_LATE_MS = 180;

export function terminalAssist({ term, marks, host, ask, type, history, settings, cwd, active }) {
  const ghost = h('span', { class: 'tm-ghost', 'aria-hidden': 'true', hidden: true });
  const box = h('div', { class: 'tm-pop', role: 'listbox', 'aria-label': 'Completions', hidden: true });
  const screen = term.element.querySelector('.xterm-screen');
  screen.append(ghost);
  host.append(box);
  let rest = '';
  let menu = null;
  let asked = 0;
  let answered = 0;
  let waiting = null;
  let muted = false;
  let keyed = 0;

  const lineNow = () => {
    const at = marks.inputAt();
    if (!active() || !at || term.buffer.active.type !== 'normal') {
      return null;
    }
    return lineAt(term.buffer.active, at);
  };
  const cell = () => ({ w: screen.clientWidth / term.cols, h: screen.clientHeight / term.rows });

  const drawGhost = () => {
    const line = settings().suggest && !muted ? lineNow() : null;
    const { viewportY, baseY, cursorX, cursorY } = term.buffer.active;
    const fits = line && line.after === '' && viewportY === baseY;
    rest = fits ? suggestionFor(line.before, history(), cwd()) : '';
    ghost.hidden = rest === '';
    if (rest !== '') {
      const { w, h: tall } = cell();
      ghost.textContent = rest.slice(0, Math.max(0, term.cols - cursorX));
      ghost.style.left = `${cursorX * w}px`;
      ghost.style.top = `${cursorY * tall}px`;
      ghost.style.lineHeight = `${tall}px`;
      ghost.style.fontSize = `${term.options.fontSize}px`;
    }
  };

  const shut = () => {
    menu = null;
    box.hidden = true;
    box.replaceChildren();
  };
  const shown = () => {
    const low = menu.word.toLowerCase();
    const starts = menu.items.filter(({ text }) => text.replace(/^["']/u, '').toLowerCase().startsWith(low));
    return starts.length > 0 ? starts : menu.items.filter(({ text }) => text.toLowerCase().includes(low));
  };
  const accept = (item) => {
    const { word } = menu;
    shut();
    type(keysFor(word, item.text));
  };
  const rowsOf = (items) =>
    items.map((item, at) => {
      const row = h(
        'div',
        { role: 'option', class: 'tm-item', 'aria-selected': String(at === menu.at), title: item.detail || null },
        itemGlyph(item),
        h('span', { class: 'tm-item-text' }, item.label ?? item.text),
        item.detail && h('small', {}, item.detail),
      );
      row.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        accept(item);
      });
      return row;
    });
  const seat = () => {
    const { w, h: tall } = cell();
    const from = screen.getBoundingClientRect();
    const around = host.getBoundingClientRect();
    const { cursorX, cursorY } = term.buffer.active;
    const left = from.left - around.left + Math.max(0, cursorX - [...menu.word].length) * w;
    const top = from.top - around.top + cursorY * tall;
    const { offsetHeight: height, offsetWidth: width } = box;
    const under = top + tall + height <= around.height;
    box.style.left = `${Math.max(4, Math.min(left, around.width - width - 8))}px`;
    box.style.top = `${under ? top + tall + 2 : top - height - 2}px`;
  };
  const drawMenu = () => {
    const items = shown();
    if (items.length === 0) {
      shut();
      return;
    }
    menu.at = Math.min(menu.at, items.length - 1);
    menu.shown = items;
    const from = Math.max(0, Math.min(menu.at - Math.floor(ROWS_SEEN / 2), items.length - ROWS_SEEN));
    const rows = rowsOf(items).slice(from, from + ROWS_SEEN);
    const foot = h(
      'div',
      { class: 'tm-pop-foot' },
      h('span', {}, `${menu.at + 1} of ${items.length}`),
      h('span', {}, h('kbd', {}, 'Tab'), ' take'),
      h('span', {}, h('kbd', {}, 'Esc'), ' close'),
    );
    box.replaceChildren(...rows, foot);
    box.hidden = false;
    seat();
  };
  const move = (step) => {
    menu.at = (menu.at + step + menu.shown.length) % menu.shown.length;
    drawMenu();
  };
  const refit = () => {
    if (!menu) {
      return;
    }
    const line = lineNow();
    if (!line || !line.before.startsWith(menu.head) || /\s$/u.test(line.before.slice(menu.head.length))) {
      shut();
      return;
    }
    menu.word = line.before.slice(menu.head.length);
    drawMenu();
  };
  const askNow = () => {
    const line = lineNow();
    if (!line) {
      return;
    }
    asked += 1;
    clearTimeout(waiting);
    waiting = setTimeout(() => host.toggleAttribute('data-asking', true), ASK_LATE_MS);
    ask({ line: line.before, ask: asked });
  };
  const open = () => {
    const fresh = Date.now() - keyed < ECHO_MS;
    const line = lineNow();
    if (!line || (!fresh && line.before.trim() === '')) {
      return false;
    }
    if (fresh) {
      setTimeout(askNow, ECHO_MS);
    } else {
      askNow();
    }
    return true;
  };
  const answer = ({ ask: at, line, from, items, more }) => {
    if (!more) {
      clearTimeout(waiting);
      host.removeAttribute('data-asking');
    }
    if (at === answered && !menu) {
      return;
    }
    const now = lineNow();
    if (at !== asked || !now || !now.before.startsWith(line.slice(0, from))) {
      return;
    }
    if (items.length === 0) {
      return;
    }
    const head = line.slice(0, from);
    menu = { head, word: now.before.slice(head.length), items, at: at === answered ? menu.at : 0, shown: [] };
    answered = at;
    if (shown().length === 1 && !more) {
      accept(shown()[0]);
      return;
    }
    drawMenu();
  };

  const onKey = (event) => {
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (menu && plain) {
      const acts = {
        ArrowDown: () => move(1),
        ArrowUp: () => move(-1),
        Tab: () => accept(menu.shown[menu.at]),
        Enter: () => accept(menu.shown[menu.at]),
        Escape: shut,
      };
      if (Object.hasOwn(acts, event.key)) {
        acts[event.key]();
        return true;
      }
    }
    if (event.key === 'Tab' && plain && !event.shiftKey && settings().tab) {
      return open();
    }
    if (rest !== '' && !event.shiftKey && !event.metaKey) {
      const whole = plain && (event.key === 'ArrowRight' || event.key === 'End');
      const word = event.ctrlKey !== event.altKey && event.key === 'ArrowRight';
      if (whole || word) {
        type(whole ? rest : nextWord(rest));
        return true;
      }
      if (plain && event.key === 'Escape') {
        muted = true;
        drawGhost();
        return true;
      }
    }
    if (event.key.length === 1 || event.key === 'Enter') {
      muted = false;
      keyed = event.key === 'Enter' ? 0 : Date.now();
    }
    return false;
  };
  const update = () => {
    drawGhost();
    refit();
  };
  return {
    onKey,
    update,
    answer,
    shut,
    ready: () => lineNow() !== null,
    line: () => lineNow(),
    replace: (text) => {
      const line = lineNow();
      if (line) {
        type(`${line.after === '' ? '' : '\u001B[F'}${keysFor(line.before + line.after, text)}`);
      }
    },
  };
}
