import { h } from '../../shell/dom.mjs';

const KINDS = ['present', 'absent', 'layout', 'look'];
const RELATIONS = ['same-row', 'above', 'inside', 'no-overflow', 'no-overlap', 'min-size'];

export function coverage(checks) {
  const list = checks ?? [];
  if (list.length === 0) {
    return 'no checks';
  }
  const by = KINDS.map((k) => [k, list.filter((c) => c.kind === k).length]).filter(([, n]) => n > 0);
  return `${list.length} ${list.length === 1 ? 'check' : 'checks'}: ${by.map(([k, n]) => `${n} ${k}`).join(', ')}`;
}

const KIND_WORDS = { present: 'Is there', absent: 'Is not there', layout: 'Layout', look: 'Look' };
const KIND_TONES = { present: 'green', absent: 'red', layout: 'blue', look: 'purple' };
const RELATION_WORDS = {
  '': 'Choose one',
  'same-row': 'In the same row',
  above: 'Above the other part',
  inside: 'Inside the other part',
  'no-overflow': 'Nothing runs over its edge',
  'no-overlap': 'Does not cover the other part',
  'min-size': 'At least this size',
};
const WITH_B = new Set(['above', 'inside', 'no-overlap']);

const labelled = (label, input) => h('label', { class: 'field', 'data-size': 'small' }, label, input);

const field = (name, label, value, kind = 'text') =>
  labelled(label, h('input', { type: kind, 'data-field': name, value: value ?? '' }));

function select(name, label, options, value) {
  const el = h(
    'select',
    { 'data-field': name },
    ...options.map(([id, words]) => h('option', { value: id, selected: id === value }, words)),
  );
  el.value = value ?? options[0][0];
  return labelled(label, el);
}

const partOf = (...fields) => h('div', { class: 'check-fields' }, ...fields);

function row(check, open = false) {
  const a = check.a ?? {};
  const b = check.b ?? {};
  const says = h('b', {});
  const kind = h('span', { class: 'chip' });
  const relation = select(
    'relation',
    'Rule',
    ['', ...RELATIONS].map((id) => [id, RELATION_WORDS[id]]),
    check.relation ?? '',
  );
  const first = partOf(
    field('a-role', 'Role of the part', a.role),
    field('a-name', 'Its name', a.name),
    field('a-within', 'Inside the role', a.within?.role),
  );
  const other = partOf(field('b-role', 'Role of the other part', b.role), field('b-name', 'Its name', b.name));
  const size = partOf(
    field('min-width', 'Least width, px', check.min?.width, 'number'),
    field('min-height', 'Least height, px', check.min?.height, 'number'),
  );
  const remove = h('button', { type: 'button', class: 'ghost', 'data-item': 'remove-check' }, 'Remove this check');
  const el = h(
    'li',
    { class: 'check-row', 'data-check': check.id ?? '' },
    says,
    kind,
    h(
      'details',
      { class: 'check-edit', open },
      h('summary', {}, 'Edit'),
      h(
        'div',
        {},
        field('text', 'What it says', check.text),
        partOf(
          field('id', 'Id', check.id),
          select(
            'kind',
            'Kind',
            KINDS.map((id) => [id, KIND_WORDS[id]]),
            check.kind,
          ),
          relation,
        ),
        first,
        other,
        size,
        remove,
      ),
    ),
  );
  const sync = (now) => {
    const rule = now.kind === 'layout' ? now.relation : null;
    says.replaceChildren(now.text || 'A new check');
    kind.replaceChildren(KIND_WORDS[now.kind] ?? now.kind);
    kind.setAttribute('data-tone', KIND_TONES[now.kind] ?? 'grey');
    relation.hidden = now.kind !== 'layout';
    first.hidden = now.kind === 'look';
    other.hidden = !WITH_B.has(rule);
    size.hidden = rule !== 'min-size';
  };
  for (const type of ['input', 'change']) {
    el.addEventListener(type, () =>
      sync({ kind: val(el, 'kind'), relation: val(el, 'relation'), text: val(el, 'text') }),
    );
  }
  sync({ ...check, kind: check.kind ?? KINDS[0] });
  remove.addEventListener('click', () => el.remove());
  return el;
}

const val = (el, name) => el.querySelector(`[data-field="${name}"]`)?.value.trim() ?? '';

function selectorOf(el, prefix) {
  const role = val(el, `${prefix}-role`);
  const name = val(el, `${prefix}-name`);
  const within = prefix === 'a' ? val(el, 'a-within') : '';
  return { role, ...(name ? { name } : {}), ...(within ? { within: { role: within } } : {}) };
}

function checkOf(el) {
  const kind = val(el, 'kind');
  const check = { id: val(el, 'id'), kind, text: val(el, 'text') };
  if (kind !== 'look') {
    check.a = selectorOf(el, 'a');
  }
  const relation = val(el, 'relation');
  if (kind === 'layout') {
    check.relation = relation;
    if (WITH_B.has(relation)) {
      check.b = selectorOf(el, 'b');
    }
    if (relation === 'min-size') {
      check.min = { width: Number(val(el, 'min-width')), height: Number(val(el, 'min-height')) };
    }
  }
  return check;
}

export function checksList(screen, checks, actions = {}) {
  const rows = h('ul', { class: 'check-rows' }, ...(checks ?? []).map((check) => row(check)));
  const gather = () => [...rows.querySelectorAll('.check-row')].map(checkOf);
  const add = h('button', { type: 'button', 'data-item': 'add-check' }, 'Add a check');
  add.addEventListener('click', () =>
    rows.append(row({ id: `check-${rows.children.length + 1}`, kind: 'present' }, true)),
  );
  const save = h('button', { type: 'button', class: 'primary', 'data-item': 'save-checks' }, 'Save checks');
  save.addEventListener('click', () => actions.save?.(screen.id, gather()));
  const dropped = actions.dropped ?? [];
  return h(
    'section',
    { class: 'mockup-checks', 'aria-label': `Checks of ${screen.title}`, 'data-screen': screen.id },
    h('h2', {}, `Checks of ${screen.title}`),
    dropped.length > 0
      ? h(
          'p',
          { class: 'check-dropped', role: 'status' },
          `Dropped, their selector no longer applies: ${dropped.join(', ')}`,
        )
      : null,
    actions.errors?.length > 0
      ? h('ul', { class: 'check-errors', role: 'alert' }, ...actions.errors.map((e) => h('li', {}, e)))
      : null,
    rows,
    h('div', { class: 'check-actions' }, add, save),
  );
}
