import { h, icon } from './dom.mjs';
import { langName, langOf, lines } from './hl.mjs';

const EMPTY = '\u200B';

export function btn(label, content, run, { cls = 'ghost ck-act', title = label, props = {} } = {}) {
  const el = h('button', { type: 'button', class: cls, 'aria-label': label, title, ...props }, ...[content].flat());
  if (run) {
    el.addEventListener('click', run);
  }
  return el;
}

export function copyButton(text, label = 'Copy') {
  const el = btn(label, icon('copy'), null, { cls: 'ghost kb-btn' });
  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard?.writeText(typeof text === 'function' ? text() : text).catch(() => false);
    el.replaceChildren(icon('check'));
    el.dataset.done = '';
    setTimeout(() => {
      el.replaceChildren(icon('copy'));
      delete el.dataset.done;
    }, 1200);
  });
  return el;
}

const spans = (parts) =>
  parts.length
    ? parts.map((part) => (part.type ? h('span', { class: `tk-${part.type}` }, part.text) : part.text))
    : [EMPTY];

const cell = (name, ...kids) => h('span', { class: name }, ...kids);

export function rowEl(parts, { n = null, sign = null } = {}) {
  return h(
    'div',
    { class: 'cl', 'data-d': sign && sign !== ' ' ? sign : null },
    n === null ? null : cell('cl-n', n === '' ? '' : String(n)),
    sign === null ? null : cell('cl-g', sign === ' ' ? '' : sign),
    cell('cl-t', ...spans(parts)),
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function folder(rest, shut, open = 'Show less') {
  const more = btn(shut, [shut, icon('down')], null, { cls: 'ghost kb-fold' });
  more.addEventListener('click', () => {
    rest.hidden = !rest.hidden;
    more.replaceChildren(rest.hidden ? shut : open, icon(rest.hidden ? 'down' : 'less'));
    more.setAttribute('aria-expanded', String(!rest.hidden));
  });
  more.setAttribute('aria-expanded', 'false');
  return more;
}

export function foldRows(rows, max, tail = []) {
  const end = tail.filter(Boolean);
  if (!max || rows.length <= max + 2) {
    return [h('div', { class: 'kb-rows' }, ...rows), end.length ? h('div', { class: 'kb-more' }, ...end) : null];
  }
  const rest = h('div', { class: 'kb-rest', hidden: true }, ...rows.slice(max));
  const more = folder(rest, plural(rows.length - max, 'more line', 'more lines'));
  return [h('div', { class: 'kb-rows' }, ...rows.slice(0, max), rest), h('div', { class: 'kb-more' }, more, ...end)];
}

const trimmed = (code) => String(code ?? '').replace(/\n$/u, '');

function headOf(el, label, text) {
  const wrap = btn('Wrap long lines', icon('wrap'), () => el.toggleAttribute('data-wrap'), { cls: 'ghost kb-btn' });
  return h(
    'figcaption',
    { class: 'kb-head' },
    h('span', { class: 'kb-lang' }, ...[label].flat()),
    wrap,
    copyButton(text),
  );
}

export function codeBlock(
  code,
  { lang = 'text', numbers = false, start = 1, max = 0, label = null, tail = [], bare = false, mark = null } = {},
) {
  const key = langOf(lang);
  const text = trimmed(code);
  const rows = lines(text, key).map((parts, at) => {
    const row = rowEl(parts, { n: numbers ? start + at : null });
    if (mark?.has(start + at)) {
      row.dataset.mark = '';
    }
    return row;
  });
  const el = h('figure', { class: 'kb', 'data-lang': key });
  el.append(bare ? '' : headOf(el, label ?? langName(lang), text), ...foldRows(rows, max, tail).filter(Boolean));
  return el;
}

function outTone(line) {
  if (/^\s*(?:✔|✓|PASS\b|ok\b)|\bpass(?:ed)? \d/u.test(line)) {
    return 'ok';
  }
  if (/^\s*(?:✖|✗|FAIL\b|Error\b|error\b)|\bfail(?:ed)? [1-9]/u.test(line)) {
    return 'bad';
  }
  return /^\s*(?:ℹ|>|#)/u.test(line) ? 'dim' : null;
}

const outRow = (line) => h('div', { class: 'cl', 'data-out': outTone(line) }, cell('cl-t', line || EMPTY));

const outBox = (...rows) => h('div', { class: 'kb-rows kb-out' }, ...rows);

function outputRows(output, max) {
  const out = trimmed(output).split('\n').map(outRow);
  const shown = max && out.length > max + 2 ? out.slice(-max) : out;
  const before = out.slice(0, out.length - shown.length);
  if (!before.length) {
    return [outBox(...shown)];
  }
  const rest = h('div', { class: 'kb-rest', hidden: true }, ...before);
  const more = folder(rest, plural(before.length, 'earlier line', 'earlier lines'));
  return [h('div', { class: 'kb-more kb-earlier' }, more), outBox(rest, ...shown)];
}

export function termBlock({ shell = 'sh', command = '', output = '', failed = false, max = 6, tail = [] }) {
  const key = langOf(shell) === 'ps' ? 'ps' : 'sh';
  const prompt = key === 'ps' ? 'PS>' : '$';
  const text = trimmed(command);
  const cmd = lines(text, key).map((parts, at) =>
    h('div', { class: 'cl' }, cell('cl-p', at === 0 ? prompt : ''), cell('cl-t', ...spans(parts))),
  );
  const el = h('figure', { class: 'kb', 'data-term': key, 'data-exit': failed ? 'bad' : null });
  el.append(
    headOf(el, [icon('terminal'), key === 'ps' ? 'PowerShell' : 'Bash'], text),
    h('div', { class: 'kb-rows kb-cmd' }, ...cmd),
    ...(trimmed(output) ? outputRows(output, max) : []),
  );
  const end = tail.filter(Boolean);
  if (end.length) {
    el.append(h('div', { class: 'kb-more' }, ...end));
  }
  return el;
}

export function diffRows(hunks, lang) {
  const key = langOf(lang);
  const rows = [];
  for (const [at, hunk] of hunks.entries()) {
    if (at > 0) {
      rows.push(h('div', { class: 'cl cl-gap' }, cell('cl-t', '⋯')));
    }
    const numbered = typeof hunk.new === 'number';
    let now = hunk.new;
    for (const line of hunk.lines) {
      const sign = line.charAt(0) === '+' || line.charAt(0) === '-' ? line.charAt(0) : ' ';
      const n = numbered ? (sign === '-' ? '' : now) : null;
      rows.push(rowEl(lines(line.slice(1), key)[0] ?? [], { n, sign }));
      now += numbered && sign !== '-' ? 1 : 0;
    }
  }
  return rows;
}

export function diffBlock(hunks, { lang = 'text', max = 0, tail = [], bare = false } = {}) {
  const key = langOf(lang);
  const el = h('figure', { class: 'kb', 'data-lang': key, 'data-diff': '' });
  const text = () =>
    hunks
      .flatMap((hunk) => hunk.lines)
      .filter((line) => !line.startsWith('-'))
      .map((line) => line.slice(1))
      .join('\n');
  el.append(bare ? '' : headOf(el, langName(lang), text), ...foldRows(diffRows(hunks, key), max, tail).filter(Boolean));
  return el;
}

export function fencedBlock(code, info = '') {
  const name = /^[\w+#.-]*/u.exec(info.trim())[0];
  const key = langOf(name);
  return key === 'sh' || key === 'ps'
    ? termBlock({ shell: key, command: code, max: 0 })
    : codeBlock(code, { lang: name || 'text', max: 40 });
}
