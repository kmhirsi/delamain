import { h } from '../../shell/dom.mjs';

const EVERYWHERE = '';
const ORDER = ['open', 'accepted', 'left'];

const kept = { shown: false, reasons: new Map() };

const nameOf = ({ rule, level }) => (level === 'off' ? rule : `${rule} (${level})`);

function reasonBox(key, label) {
  const box = h('input', { type: 'text', placeholder: 'Why is it off?', 'aria-label': label, 'data-reason': key });
  box.value = kept.reasons.get(key) ?? '';
  box.addEventListener('input', () => kept.reasons.set(key, box.value));
  return box;
}

function accepting(key, ids, words, label, { button, send }) {
  const box = reasonBox(key, label);
  const accept = async () => {
    const reason = box.value.trim();
    if (!reason) {
      box.focus?.();
      return;
    }
    if (await send(`lint:${key}`, { act: 'accept', ids, reason })) {
      kept.reasons.delete(key);
    }
  };
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      void accept();
    }
  });
  return [
    h('label', { class: 'field', 'data-size': 'small' }, box),
    button(words, `lint:${key}`, { click: () => void accept() }),
  ];
}

function ruleRow(one, tools) {
  const { button, send, locked } = tools;
  const name = h('code', {}, nameOf(one));
  if (one.state === 'left') {
    return h(
      'li',
      { 'data-rule': one.id },
      name,
      h('span', {}, `Cannot be on with ${one.opposite}`),
      h('em', {}, 'Left out'),
    );
  }
  if (one.state === 'accepted') {
    const back = button('Take back', `lint-back:${one.id}`, {
      click: () => void send(`lint-back:${one.id}`, { act: 'reopen', ids: [one.id] }),
    });
    return h(
      'li',
      { 'data-rule': one.id },
      name,
      h('span', {}, one.reason),
      h('em', {}, 'Accepted'),
      locked ? null : back,
    );
  }
  if (locked) {
    return h('li', { 'data-rule': one.id }, name, h('span', {}, 'No reason yet'));
  }
  const on = button('Turn it on', `lint-on:${one.id}`, {
    click: () => void send(`lint-on:${one.id}`, { act: 'on', ids: [one.id] }),
  });
  return h(
    'li',
    { 'data-rule': one.id, 'data-open': '' },
    name,
    ...accepting(one.id, [one.id], 'Accept', `Why ${one.rule} is off`, tools),
    on,
  );
}

function scopeGroup(scope, rules, tools) {
  const open = rules.filter((one) => one.state === 'open');
  const where = scope === EVERYWHERE ? 'In the whole repo' : `Only in ${scope}`;
  const key = `all:${scope}`;
  const ids = open.map((one) => one.id);
  const all =
    open.length > 1 && !tools.locked
      ? accepting(key, ids, `Accept all ${open.length}`, `One reason for the ${open.length} rules left`, tools)
      : [];
  const sorted = rules.toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return h(
    'section',
    { 'data-scope': scope },
    h('header', {}, h('b', {}, where), ...all),
    h('ul', {}, ...sorted.map((one) => ruleRow(one, tools))),
  );
}

export function lintList(rules, tools) {
  if (!rules?.length) {
    return null;
  }
  const open = rules.filter((one) => one.state === 'open').length;
  const words = open > 0 ? `Give a reason or turn it on: ${open} left` : `See the ${rules.length} rules`;
  const groups = [...Map.groupBy(rules, (one) => one.scope)];
  const el = h(
    'details',
    { class: 'lint-rules' },
    h('summary', {}, words),
    h(
      'p',
      {},
      'A reason is saved in docs/agents/accepted-lint-rules.json, with the repo. A rule you turn on can make the lint gate fail until the code follows it.',
    ),
    ...groups.map(([scope, own]) => scopeGroup(scope, own, tools)),
  );
  if (kept.shown || tools.open) {
    el.setAttribute('open', '');
  }
  el.addEventListener('toggle', () => {
    kept.shown = el.open;
  });
  return el;
}
