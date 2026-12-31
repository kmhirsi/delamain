import { h, icon } from '../../shell/dom.mjs';
import { agoWords, tookWords } from './terminal-line.mjs';

const alive = (marker) => Boolean(marker) && !marker.isDisposed && marker.line >= 0;

const toneOf = ({ code, ms }) => {
  if (ms === undefined) {
    return 'running';
  }
  if (code === null) {
    return 'unknown';
  }
  return code === 0 ? 'good' : 'bad';
};

const titleOf = (one) => {
  const tone = toneOf(one);
  const how = { running: 'Runs now', unknown: 'Ended', good: 'Done', bad: `Failed with ${one.code}` }[tone];
  return [one.text, [how, tookWords(one.ms), agoWords(one.began)].filter(Boolean).join(' · ')].join('\n');
};

const paint = (one) => {
  if (one.el) {
    one.el.dataset.tone = toneOf(one);
    one.el.title = titleOf(one);
  }
};

export function commandMarks({ term, colours, pick }) {
  const records = new Map();
  let prompt = null;
  let input = null;
  let count = 0;

  const back = (lines) => (lines === null ? null : term.registerMarker(-lines));
  const draw = (one) => {
    one.decoration?.dispose();
    one.el = null;
    if (!alive(one.top)) {
      return;
    }
    const tone = toneOf(one);
    const ruler = tone === 'bad' ? { overviewRulerOptions: { color: colours().bad, position: 'left' } } : {};
    one.decoration = term.registerDecoration({ marker: one.top, x: 0, width: 1, ...ruler });
    one.decoration?.onRender((el) => {
      if (one.el !== el) {
        one.el = el;
        el.classList.add('tm-mark');
        el.replaceChildren(h('button', { type: 'button', tabindex: '-1', 'aria-label': `Command: ${one.text}` }));
        el.firstChild.addEventListener('click', () => pick(one, el));
      }
      paint(one);
    });
  };
  const start = (command, out) => {
    const one = { ...command, top: prompt, out, decoration: null, el: null };
    records.set(command.n, one);
    draw(one);
    return one;
  };
  return {
    onPrompt: () => {
      prompt = term.registerMarker(0);
    },
    onInput: () => {
      input = { marker: term.registerMarker(0), x: term.buffer.active.cursorX };
    },
    onOutput: () => {
      const last = records.get(count);
      if (last) {
        last.out = term.registerMarker(0);
      }
    },
    run: (command, next) => {
      count = command.n;
      start(command, next ? term.registerMarker(1) : null);
    },
    ran: (command) => {
      const one = records.get(command.n);
      if (one) {
        Object.assign(one, command);
        draw(one);
      }
    },
    cancelled: (n) => {
      records.get(n)?.decoration?.dispose();
      records.delete(n);
      count = n - 1;
    },
    restore: ({ commands, prompt: up, input: at, runs }) => {
      for (const one of records.values()) {
        one.decoration?.dispose();
      }
      records.clear();
      for (const { up: outUp, top, ...command } of commands) {
        prompt = back(top);
        start(command, back(outUp));
      }
      count = runs;
      prompt = back(up);
      input = at ? { marker: back(at.up), x: at.x } : null;
    },
    inputAt: () => (input && alive(input.marker) ? { line: input.marker.line, x: input.x } : null),
    list: () => [...records.values()].filter(({ top }) => alive(top)),
    outputOf: (one) => {
      if (!alive(one.out)) {
        return '';
      }
      const next = records.get(one.n + 1)?.top ?? prompt;
      const end = alive(next) && next.line > one.out.line ? next.line : term.buffer.active.length;
      let text = '';
      for (let y = one.out.line; y < end; y += 1) {
        const line = term.buffer.active.getLine(y);
        text += `${line.isWrapped || y === one.out.line ? '' : '\n'}${line.translateToString(!term.buffer.active.getLine(y + 1)?.isWrapped)}`;
      }
      return text.trimEnd();
    },
    jump: (step) => {
      const at = term.buffer.active.viewportY;
      const lines = [...records.values()].filter(({ top }) => alive(top)).map(({ top }) => top.line);
      const to = step < 0 ? lines.findLast((line) => line < at) : lines.find((line) => line > at);
      if (to === undefined && step > 0) {
        term.scrollToBottom();
      } else if (to !== undefined) {
        term.scrollToLine(to);
      }
    },
    held: () => {
      const { viewportY, baseY, type } = term.buffer.active;
      if (type !== 'normal' || viewportY === baseY) {
        return null;
      }
      const above = [...records.values()].findLast(({ top }) => alive(top) && top.line < viewportY);
      return above && alive(above.out) && above.out.line - 1 < viewportY ? above : null;
    },
    redraw: () => {
      for (const one of records.values()) {
        draw(one);
      }
    },
  };
}

export const heldLine = (one, go) => {
  const line = h(
    'button',
    { type: 'button', class: 'tm-held', title: 'Go to this command' },
    icon('next'),
    h('code', { class: 'tm-held-text' }, one.text),
    h('small', {}, one.ms === undefined ? 'runs now' : tookWords(one.ms)),
  );
  line.dataset.tone = one.code ? 'bad' : 'good';
  line.addEventListener('click', go);
  return line;
};
