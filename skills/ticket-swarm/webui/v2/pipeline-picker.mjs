// The unit picker above the round flow, the dialog of a new unit, and the list of what a unit changes. The import has
// no DOM access.
import { h } from './dom.mjs';
import { button } from './pipeline-fields.mjs';
import { profileOf, unitEdit, unitFlow } from './pipeline-units.mjs';
import { ask } from './ticket-actions.mjs';

/** The value of the choice that makes a unit; no unit can have this name. */
const NEW = '+new';
const NAME = '[A-Za-z][A-Za-z0-9_\\-]*';

const input = (more) => h('input', { spellcheck: 'false', autocomplete: 'off', ...more });
const labelled = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
const option = (value, label) => h('option', { value }, label);

/** The stages and marks of what the editor shows: the picked unit, else the draft. */
export const viewOf = ({ draft, unit }) => (unit ? unitFlow(draft, unit) : { stages: draft.stages, marks: null });

/** The field paths whose errors belong to the stage `i` of the view; `'unit'`: to the whole unit. */
export function errorPaths({ draft, unit }, i) {
  if (!unit) {
    return [`stages[${i}]`];
  }
  const field = `profiles.${unit}`;
  if (i === 'unit') {
    return [field];
  }
  const { stages, marks } = unitFlow(draft, unit);
  const id = stages[i]?.id;
  if (marks.stages[id] === 'dropped') {
    return [`${field}.drop`];
  }
  const at = (profileOf(draft, unit).add ?? []).findIndex((e) => e.stage?.id === id);
  return [`${field}.stages.${id}`, `${field}.agents.${id}`, ...(at === -1 ? [] : [`${field}.add[${at}]`])];
}

/** Asks for the name, `about` and `when` of a new unit. */
function newUnit({ draft }, { create }) {
  const name = input({ name: 'name', required: true, pattern: NAME });
  const about = input({ name: 'about' });
  const when = input({ name: 'when', placeholder: 'a label or the start of a line' });
  name.addEventListener('input', () => {
    const taken = Object.hasOwn(draft.profiles ?? {}, name.value);
    name.setCustomValidity(taken ? 'A unit has this name.' : '');
  });
  const body = [labelled('Name', name), labelled('About', about), labelled('When', when)];
  const submit = () => {
    const edit = { op: 'setUnit', about: about.value.trim(), when: when.value.trim() };
    create(unitEdit(draft, name.value, edit), name.value);
  };
  ask('New unit', body, { label: 'Add unit', submit });
}

/** The select of Default, each unit with its `about`, and New unit. */
export function unitPicker(state, actions) {
  if (!state.draft) {
    return [];
  }
  const units = Object.entries(state.draft.profiles ?? {});
  const select = h(
    'select',
    {},
    option('', 'Default'),
    ...units.map(([name, p]) => option(name, p?.about ? `${name}: ${p.about}` : name)),
    option(NEW, 'New unit…'),
  );
  select.value = state.unit ?? '';
  select.addEventListener('change', () => {
    if (select.value === NEW) {
      select.value = state.unit ?? '';
      newUnit(state, actions);
    } else {
      actions.pick(select.value || null);
    }
  });
  const about = state.unit ? profileOf(state.draft, state.unit).about : null;
  return [
    h('label', { class: 'pipe-unit' }, h('span', {}, 'Unit'), select),
    state.unit ? button('Unit settings', { click: actions.settings }) : null,
    about ? h('p', { class: 'pipe-hint' }, about) : null,
  ].filter(Boolean);
}

/** One line for each stage and agent that the unit adds, drops or removes; a dropped or removed one can return. */
export function changeList({ draft, unit }, { changed }) {
  if (!draft || !unit) {
    return [];
  }
  const { marks } = unitFlow(draft, unit);
  const line = (kind, name, mark) => {
    const gone = mark !== 'added';
    const edit = kind === 'stage' ? { op: 'restoreStage', id: name } : { op: 'restoreAgent', role: name };
    const restore = () => changed(unitEdit(draft, unit, edit));
    return h(
      'li',
      { 'data-mark': mark },
      h('span', {}, `${mark} ${kind} `),
      h(gone ? 's' : 'strong', {}, name),
      gone ? button(`Restore ${name}`, { click: restore }) : null,
    );
  };
  return [
    ...Object.entries(marks.stages).map(([name, mark]) => line('stage', name, mark)),
    ...Object.entries(marks.agents).map(([name, mark]) => line('agent', name, mark)),
  ];
}
