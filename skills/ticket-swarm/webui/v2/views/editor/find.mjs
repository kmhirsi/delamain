import { h, icon } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { call, wordsOf } from './api.mjs';
import { docAt, isDirty } from './docs.mjs';

const WAIT_MS = 90;
const LIST_MAX = 60;
const LINE = /^(?<file>.*?):(?<line>\d+)?(?::\d*)?$/u;

const baseOf = (file) => file.split('/').at(-1);
const dirOf = (file) => file.split('/').slice(0, -1).join('/');

export function quickOpen({ start, recent, open, run }) {
  const field = h('input', {
    type: 'text',
    class: 'ed-quick-field',
    placeholder: 'File name, :line, or @symbol',
    'aria-label': 'Open a file',
    'aria-controls': 'ed-quick-list',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  const list = h('div', { class: 'ed-quick-list', id: 'ed-quick-list', role: 'listbox', 'aria-label': 'Files' });
  const dialog = h(
    'dialog',
    { class: 'ed-quick', 'aria-label': 'Open a file' },
    h('label', {}, icon('search'), field),
    list,
  );
  let at = 0;
  let turn = 0;
  let timer = 0;
  const pick = (file, keep) => {
    const line = Number(LINE.exec(field.value)?.groups.line) || null;
    dialog.close();
    open(file, { line, peek: !keep });
  };
  const mark = (next) => {
    const rows = [...list.children].filter((row) => row.matches('button'));
    at = rows.length === 0 ? 0 : (next + rows.length) % rows.length;
    for (const [i, row] of rows.entries()) {
      row.setAttribute('aria-selected', String(i === at));
    }
    rows[at]?.scrollIntoView({ block: 'nearest' });
  };
  const show = (files, words) => {
    list.replaceChildren(
      ...files.slice(0, LIST_MAX).map((file) => {
        const row = h(
          'button',
          { type: 'button', class: 'ghost', role: 'option', title: file, tabindex: -1 },
          icon('file'),
          h('b', {}, baseOf(file)),
          h('small', {}, dirOf(file)),
        );
        row.addEventListener('click', () => pick(file, true));
        return row;
      }),
      ...(files.length === 0 ? [h('p', {}, words)] : []),
    );
    mark(0);
  };
  const look = async () => {
    turn += 1;
    const mine = turn;
    const asked = field.value.trim();
    const name = LINE.exec(asked)?.groups.file ?? asked;
    if (!name) {
      show(recent, 'Type the name of a file.');
      return;
    }
    try {
      const { files } = await (await fetch(`/pet/files?${new URLSearchParams({ q: name })}`)).json();
      if (mine === turn) {
        show(files, 'No file has this name.');
      }
    } catch (error) {
      show([], failureOf(error));
    }
  };
  field.addEventListener('input', () => {
    if (field.value.startsWith('@')) {
      dialog.close();
      run('symbol');
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => void look(), WAIT_MS);
  });
  field.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      mark(at + step);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = list.querySelector('[aria-selected="true"]');
      if (row) {
        pick(row.title, true);
      } else if (/^:\d+$/u.test(field.value.trim())) {
        dialog.close();
        run('line', Number(field.value.trim().slice(1)));
      }
    }
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  field.value = start;
  void look();
  return dialog;
}

const lineWith = (text, spans) => {
  const lead = text.length - text.trimStart().length;
  const kids = [];
  let from = lead;
  for (const [start, end] of spans) {
    if (start >= from) {
      kids.push(text.slice(from, start), h('mark', {}, text.slice(start, end)));
      from = end;
    }
  }
  return [...kids, text.slice(from)];
};

const input = (placeholder, label) =>
  h('input', { type: 'text', placeholder, 'aria-label': label, spellcheck: 'false', autocomplete: 'off' });

export function findPanel({ open, close, away }) {
  const text = input('Find in the repo', 'Find');
  const into = input('Replace with', 'Replace with');
  const only = input('Only in files named… (test.mjs, src)', 'Only in files');
  const note = h('p', { class: 'ed-find-note', role: 'status' });
  const list = h('div', { class: 'ed-find-list' });
  const flags = { matchCase: false, word: false, regex: false };
  const state = { files: [], armed: false, turn: 0, timer: 0 };
  const flag = (name, face, words) => {
    const el = h('button', { type: 'button', class: 'ghost toggle', title: words, 'aria-pressed': 'false' }, face);
    el.addEventListener('click', () => {
      flags[name] = !flags[name];
      el.setAttribute('aria-pressed', String(flags[name]));
      soon();
    });
    return el;
  };
  const asked = () => ({ text: text.value, only: only.value, ...flags });
  const all = h('button', { type: 'button', 'data-size': 'small', disabled: true }, 'Replace all');
  const total = () => state.files.reduce((sum, { rows }) => sum + rows.reduce((n, row) => n + row.spans.length, 0), 0);
  const disarm = () => {
    state.armed = false;
    all.textContent = 'Replace all';
    all.classList.remove('primary');
    all.disabled = away || state.files.length === 0;
  };

  const replace = async (files) => {
    const held = files.filter((file) => docAt(file) && isDirty(docAt(file)));
    if (held.length > 0) {
      note.textContent = `Save ${baseOf(held[0])} first: it has unsaved changes.`;
      return;
    }
    try {
      const done = await call('replace', { ...asked(), into: into.value, files });
      const bad = done.files.filter((one) => one.error);
      const count = done.files.reduce((sum, one) => sum + (one.count ?? 0), 0);
      await look();
      note.textContent =
        bad.length > 0
          ? `Replaced ${count}. Not changed: ${bad.map((one) => `${baseOf(one.file)} (${one.error})`).join(', ')}`
          : `Replaced ${count} in ${done.files.length} ${done.files.length === 1 ? 'file' : 'files'}.`;
    } catch (error) {
      note.textContent = wordsOf(error);
    }
  };

  const draw = () => {
    list.replaceChildren(
      ...state.files.map(({ file, rows }) => {
        const one = h(
          'button',
          { type: 'button', class: 'ghost', title: `Replace in ${file}`, 'aria-label': `Replace in ${file}` },
          icon('pencil'),
        );
        one.disabled = away;
        one.addEventListener('click', (e) => {
          e.preventDefault();
          void replace([file]);
        });
        return h(
          'details',
          { open: true },
          h(
            'summary',
            { title: file },
            h('b', {}, baseOf(file)),
            h('small', {}, dirOf(file)),
            h('span', { class: 'kit-count' }, String(rows.length)),
            one,
          ),
          ...rows.map((row) => {
            const el = h('button', { type: 'button', class: 'ghost ed-hit' }, h('i', {}, String(row.line)));
            el.append(h('code', {}, ...lineWith(row.text, row.spans)));
            el.addEventListener('click', () => open(file, { line: row.line, peek: true, focus: false }));
            el.addEventListener('dblclick', () => open(file, { line: row.line, peek: false }));
            return el;
          }),
        );
      }),
    );
    disarm();
  };

  async function look() {
    state.turn += 1;
    const mine = state.turn;
    if (!text.value) {
      state.files = [];
      note.textContent = '';
      draw();
      return;
    }
    note.textContent = 'Looking…';
    try {
      const found = await call('find', asked());
      if (mine !== state.turn) {
        return;
      }
      state.files = found.files;
      const files = found.files.length;
      note.textContent =
        found.total === 0
          ? 'Nothing found.'
          : `${found.cut ? 'The first ' : ''}${found.total} in ${files} ${files === 1 ? 'file' : 'files'}`;
      draw();
    } catch (error) {
      state.files = [];
      draw();
      note.textContent = wordsOf(error);
    }
  }

  function soon() {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => void look(), WAIT_MS * 2);
  }

  for (const field of [text, only]) {
    field.addEventListener('input', soon);
  }
  into.addEventListener('input', disarm);
  all.addEventListener('click', () => {
    if (state.armed) {
      void replace(state.files.map(({ file }) => file));
      return;
    }
    state.armed = true;
    all.textContent = `Replace ${total()} in ${state.files.length} ${state.files.length === 1 ? 'file' : 'files'}`;
    all.classList.add('primary');
  });
  const shut = h('button', { type: 'button', class: 'ghost', title: 'Close', 'aria-label': 'Close' }, icon('close'));
  shut.addEventListener('click', close);
  const el = h(
    'aside',
    { class: 'ed-find', 'aria-label': 'Find in the repo' },
    h('header', {}, h('b', {}, 'Find in the repo'), shut),
    h(
      'div',
      { class: 'ed-find-field' },
      text,
      flag('matchCase', 'Aa', 'Match case'),
      flag('word', 'ab', 'Whole words'),
      flag('regex', '.*', 'Regular expression'),
    ),
    h('div', { class: 'ed-find-field' }, into, all),
    only,
    note,
    list,
  );
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
    }
  });
  return {
    el,
    focus: (words) => {
      if (words) {
        text.value = words;
        soon();
      }
      text.focus();
      text.select();
    },
  };
}
