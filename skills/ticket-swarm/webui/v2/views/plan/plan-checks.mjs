// The checks of a mockup under the cards (SPEC 5.12): one row for each check (kind, text, selector, relation), with
// edit, add and remove. `actions.save(screenId, checks)` saves the list; `actions.dropped` lists ids of dropped edits.
import { h } from '../../shell/dom.mjs';

const KINDS = ['present', 'absent', 'layout', 'look'];
const RELATIONS = ['same-row', 'above', 'inside', 'no-overflow', 'no-overlap', 'min-size'];

/** What a list of checks covers, for the card: `3 checks: 1 present, 2 layout`. */
export function coverage(checks) {
  const list = checks ?? [];
  if (list.length === 0) {
    return 'no checks';
  }
  const by = KINDS.map((k) => [k, list.filter((c) => c.kind === k).length]).filter(([, n]) => n > 0);
  return `${list.length} ${list.length === 1 ? 'check' : 'checks'}: ${by.map(([k, n]) => `${n} ${k}`).join(', ')}`;
}

function field(name, label, value, kind = 'text') {
  return h('input', { type: kind, 'data-field': name, 'aria-label': label, value: value ?? '', placeholder: label });
}

function select(name, label, options, value) {
  const el = h(
    'select',
    { 'data-field': name, 'aria-label': label },
    ...options.map((o) => h('option', { value: o, selected: o === value }, o)),
  );
  el.value = value ?? options[0];
  return el;
}

function row(check) {
  const a = check.a ?? {};
  const b = check.b ?? {};
  const el = h(
    'li',
    { class: 'check-row', 'data-check': check.id ?? '' },
    field('id', 'Id', check.id),
    select('kind', 'Kind', KINDS, check.kind),
    field('text', 'Text', check.text),
    field('a-role', 'Role', a.role),
    field('a-name', 'Name', a.name),
    field('a-within', 'Within role', a.within?.role),
    select('relation', 'Relation', ['', ...RELATIONS], check.relation ?? ''),
    field('b-role', 'B role', b.role),
    field('b-name', 'B name', b.name),
    field('min-width', 'Min width', check.min?.width, 'number'),
    field('min-height', 'Min height', check.min?.height, 'number'),
  );
  const remove = h('button', { type: 'button', 'data-item': 'remove-check' }, 'Remove');
  remove.addEventListener('click', () => el.remove());
  el.append(remove);
  return el;
}

const val = (el, name) => el.querySelector(`[data-field="${name}"]`)?.value.trim() ?? '';

function selectorOf(el, prefix) {
  const role = val(el, `${prefix}-role`);
  const name = val(el, `${prefix}-name`);
  const within = prefix === 'a' ? val(el, 'a-within') : '';
  return { role, ...(name ? { name } : {}), ...(within ? { within: { role: within } } : {}) };
}

/** The check that a row holds. */
function checkOf(el) {
  const kind = val(el, 'kind');
  const check = { id: val(el, 'id'), kind, text: val(el, 'text') };
  if (kind !== 'look') {
    check.a = selectorOf(el, 'a');
  }
  const relation = val(el, 'relation');
  if (kind === 'layout') {
    check.relation = relation;
    if (['above', 'inside', 'no-overlap'].includes(relation)) {
      check.b = selectorOf(el, 'b');
    }
    if (relation === 'min-size') {
      check.min = { width: Number(val(el, 'min-width')), height: Number(val(el, 'min-height')) };
    }
  }
  return check;
}

/** The list of the checks of one screen, editable. */
export function checksList(screen, checks, actions = {}) {
  const rows = h('ul', { class: 'check-rows' }, ...(checks ?? []).map(row));
  const gather = () => [...rows.querySelectorAll('.check-row')].map(checkOf);
  const add = h('button', { type: 'button', 'data-item': 'add-check' }, 'Add a check');
  add.addEventListener('click', () => rows.append(row({ id: `check-${rows.children.length + 1}`, kind: 'present' })));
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
