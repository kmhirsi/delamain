import { h } from '../../shell/dom.mjs';
import { glyph } from './agents-marks.mjs';
import { button } from './pipeline-fields.mjs';
import { profileOf, unitEdit, unitFlow } from './pipeline-units.mjs';
import { ask } from '../inspector/ticket-actions.mjs';

const NAME = '[A-Za-z][A-Za-z0-9_\\-]*';

const input = (more) => h('input', { spellcheck: 'false', autocomplete: 'off', ...more });
const labelled = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

export const viewOf = ({ draft, unit }) => (unit ? unitFlow(draft, unit) : { stages: draft.stages, marks: null });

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

const aboutOf = (profile) => (typeof profile?.about === 'string' ? profile.about : null);

export function unitPicker(state, actions) {
  if (!state.draft) {
    return [];
  }
  const units = Object.entries(state.draft.profiles ?? {});
  const entry = (name, label, title) => {
    const picked = (state.unit ?? null) === name;
    const el = h(
      'button',
      { type: 'button', 'aria-pressed': String(picked), title, 'data-item': `unit-${name ?? ''}` },
      label,
    );
    el.addEventListener('click', () => actions.pick(name));
    return el;
  };
  const blank = h(
    'button',
    { type: 'button', class: 'new', title: 'Add a unit: its name, about and when', 'aria-label': 'Add a unit' },
    glyph('plus'),
  );
  blank.addEventListener('click', () => newUnit(state, actions));
  return [
    h(
      'span',
      { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': 'Unit' },
      entry(null, 'Default', 'Default: the pipeline as written'),
      ...units.map(([name, profile]) => entry(name, name, aboutOf(profile))),
      blank,
    ),
    state.unit ? button('Unit settings', { click: actions.settings }) : null,
  ].filter(Boolean);
}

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
