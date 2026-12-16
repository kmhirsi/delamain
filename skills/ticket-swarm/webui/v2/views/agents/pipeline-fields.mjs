// The settings of one stage or of one unit, in the inspector. Each control has the path of its field in
// `data-field`, so an error of the server can mark it.
import { EFFORTS, MODELS } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { canMove, moveStage } from './pipeline-draft.mjs';
import { baseTarget, unitTarget } from './pipeline-target.mjs';
import { profileOf, unitEdit, unitFlow } from './pipeline-units.mjs';

/**
 * @typedef {{ draft: any, unit: string | null, apply: (draft: any) => void, agents: string[],
 *   changed: () => void, redraw: () => void, select: (i: number | 'unit' | null) => void }} Editing
 * `changed` follows a value, `redraw` a change of the parts of the stage, and `select` shows another stage.
 * With a `unit`, `apply` takes the new draft.
 */

const KIND_NAMES = { work: 'Work', merge: 'Merge', gates: 'Gates', review: 'Review', land: 'Land' };
const WHO = new Set(['roles-in-findings', 'all-workers']);

export function button(name, { click, disabled = false, title = null }) {
  const el = h('button', { type: 'button', disabled, title }, name);
  el.addEventListener('click', click);
  return el;
}

// A small shell field.
const labelled = (label, path, control) =>
  h('label', { class: 'field pipe-field', 'data-size': 'small', 'data-field': path }, h('span', {}, label), control);

/** A text input of `value`; `set` takes each new text. */
function text(value, { set, type = 'text', placeholder = null, disabled = false }) {
  const el = h('input', { type, placeholder, disabled, spellcheck: 'false', autocomplete: 'off' });
  el.value = value ?? '';
  el.addEventListener('input', () => set(el.value));
  return el;
}

function area(list, { set, placeholder = null }) {
  const el = h('textarea', { rows: 4, placeholder, spellcheck: 'false' });
  el.value = (Array.isArray(list) ? list : []).join('\n');
  el.addEventListener('input', () => set(el.value));
  return el;
}

/** A choice of `values`; a value that is not in them stays as a choice. With `blank`, an empty one comes first. */
function choice(value, values, set, blank = null, name = (v) => v) {
  const known = blank === null ? values : ['', ...values];
  const all = known.includes(value) || value === undefined ? known : [value, ...known];
  const el = h('select', {}, ...all.map((v) => h('option', { value: v }, v === '' ? blank : name(v))));
  el.value = value ?? all[0];
  el.addEventListener('change', () => set(el.value));
  return el;
}

/** A name input. When the user leaves it, it shows the name that is held: the edit can refuse a typed one. */
function nameInput(value, { set, read, disabled }) {
  const el = text(value, { set, disabled });
  el.addEventListener('change', () => {
    el.value = read() ?? '';
  });
  return el;
}

const lines = (value) =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const names = (value) =>
  value
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

const blankless = (value) => (value === '' ? undefined : value);

const joined = (value) => (Array.isArray(value) ? value.join(', ') : (value ?? ''));

function ownsField(agent, path, set) {
  const owns = text(agent.owns, { set: (value) => set('owns', value) });
  const skip = text(agent.skipWhen, { set: (value) => set('skipWhen', blankless(value)), placeholder: 'never' });
  return [labelled('Owns the files', `${path}.owns`, owns), labelled('Skipped when', `${path}.skipWhen`, skip)];
}

function agentBox(k, { target, editing }) {
  const stage = target.get();
  const agent = stage.agents[k];
  const at = target.agentPath(k);
  const set = (key, value) => {
    target.setAgent(k, key, value);
    editing.changed();
  };
  const remove = () => {
    target.removeAgent(k);
    editing.redraw();
  };
  const added = target.unit && target.ownAgent(k);
  const role = nameInput(agent.role, {
    set: (value) => set('role', value),
    read: () => target.get().agents[k].role,
    disabled: !target.ownAgent(k),
  });
  const definition = choice(agent.agent, editing.agents, (value) => set('agent', value));
  const model = choice(agent.model ?? '', MODELS, (value) => set('model', blankless(value)), 'ladder', tierName);
  const effort = choice(agent.effort ?? '', EFFORTS, (value) => set('effort', blankless(value)), 'ladder');
  return h(
    'fieldset',
    { 'data-field': at, 'data-mark': added ? 'added' : null },
    h('legend', {}, added ? `Agent ${k + 1} (added)` : `Agent ${k + 1}`),
    labelled('Role', `${at}.role`, role),
    labelled('Agent definition', `${at}.agent`, definition),
    labelled('Model', `${at}.model`, model),
    labelled('Effort', `${at}.effort`, effort),
    ...(stage.kind === 'work' ? ownsField(agent, at, set) : []),
    button('Remove agent', { click: remove }),
  );
}

/** The agents of the base stage that the unit removes, each with a button that restores it. */
function removedAgents(target, editing) {
  if (!target.unit) {
    return [];
  }
  const { id } = target.get();
  const removed = new Set(profileOf(editing.draft, target.unit).remove);
  const base = editing.draft.stages.find((s) => s.id === id)?.agents ?? [];
  return base
    .filter((a) => removed.has(a.role))
    .map(({ role }) => {
      const restore = () => {
        editing.apply(unitEdit(editing.draft, target.unit, { op: 'restoreAgent', role }));
        editing.redraw();
      };
      return h(
        'div',
        { class: 'pipe-removed', 'data-field': `profiles.${target.unit}.remove` },
        h('s', {}, role),
        button(`Restore ${role}`, { click: restore }),
      );
    });
}

function agentList(target, editing) {
  const boxes = (target.get().agents ?? []).map((_, k) => agentBox(k, { target, editing }));
  const add = () => {
    target.addAgent();
    editing.redraw();
  };
  return h(
    'div',
    { class: 'pipe-agents', 'data-field': target.path('agents') },
    ...boxes,
    ...removedAgents(target, editing),
    button('Add agent', { click: add }),
  );
}

/** Who works again after a FAIL of a check stage, and which check stages run then. */
function backFields(target, editing) {
  const set = (key, value) => {
    target.set('back', JSON.parse(JSON.stringify({ ...target.get().back, [key]: value })));
    editing.changed();
  };
  const who = (value) => {
    const list = names(value);
    set('who', list.length === 1 && WHO.has(list[0]) ? list[0] : list.length > 0 ? list : undefined);
  };
  const back = target.get().back ?? {};
  const placeholder = 'as the pipeline; or roles';
  const recheck = choice(back.recheck ?? '', ['all', 'from-failed'], (v) => set('recheck', blankless(v)), 'default');
  return [
    labelled(
      'After a failed review, who works',
      `${target.path('back')}.who`,
      text(joined(back.who), { set: who, placeholder }),
    ),
    labelled('Checks that run again', `${target.path('back')}.recheck`, recheck),
  ];
}

function failField(target, editing) {
  const set = (value) => {
    target.set('fail', value);
    editing.changed();
  };
  return labelled(
    'A failed review is',
    target.path('fail'),
    choice(target.get().fail ?? 'soft', ['soft', 'hard'], set),
  );
}

function gateFields(target, editing) {
  const stage = target.get();
  const list = (key, label, placeholder) => {
    const set = (value) => {
      target.set(key, lines(value));
      editing.changed();
    };
    return labelled(label, target.path(key), area(stage[key], { set, placeholder }));
  };
  const omitted = (key) => (stage[key] === undefined ? 'from the board config' : null);
  return [
    list('commands', 'Commands, one per line', omitted('commands')),
    list('rerun', 'Run again once alone', omitted('rerun')),
    failField(target, editing),
    ...backFields(target, editing),
  ];
}

function reviewFields(target, editing) {
  const split = (value) => {
    target.set('splitAbove', value === '' ? undefined : Number(value));
    editing.changed();
  };
  const placeholder = 'from the board config';
  const control = text(target.get().splitAbove, { set: split, type: 'number', placeholder });
  return [
    agentList(target, editing),
    labelled('Split a diff above (lines)', target.path('splitAbove'), control),
    failField(target, editing),
    ...backFields(target, editing),
  ];
}

function mergeFields(target, editing) {
  const stage = target.get();
  const set = (key, value) => {
    target.set(key, value);
    editing.changed();
  };
  const order = text(joined(stage.order), { set: (value) => set('order', names(value)) });
  const resolver = choice(stage.resolver, editing.agents, (value) => set('resolver', value));
  return [
    labelled('Merge order', target.path('order'), order),
    h('p', {}, 'On a conflict the owner of the file wins.'),
    labelled('Agent for the rest', target.path('resolver'), resolver),
  ];
}

const FIELDS = {
  work: (target, editing) => [agentList(target, editing)],
  merge: mergeFields,
  gates: gateFields,
  review: reviewFields,
  land: () => [h('p', {}, 'The runner squashes and closes the ticket. This stage has no settings.')],
};

/** Move and remove, for a `gates` or `review` stage. A unit cannot move a stage. */
function placeButtons(i, { target, editing }) {
  const move = (by, label) => {
    const click = () => {
      moveStage(editing.draft, i, by);
      editing.select(i + by);
    };
    return button(label, { click, disabled: !canMove(editing.draft, i, by) });
  };
  const remove = () => {
    target.removeStage();
    // A stage that a unit drops stays selected, so that it can be restored.
    editing.select(target.unit && !target.added ? i : null);
  };
  const field = target.unit ? `profiles.${target.unit}.drop` : null;
  return h(
    'div',
    { class: 'pipe-buttons', 'data-field': field },
    ...(target.unit ? [] : [move(-1, 'Move earlier'), move(1, 'Move later')]),
    button('Remove stage', { click: remove }),
  );
}

function header(title, editing) {
  const close = button('✕', { click: () => editing.select(null), title: 'Close' });
  close.setAttribute('aria-label', 'Close');
  return h('header', {}, h('h2', {}, title), close);
}

const errorList = () => h('ul', { class: 'pipe-errors', 'aria-live': 'polite' });

/** A stage that the unit drops: only the way back. */
function droppedSettings(i, stage, editing) {
  const restore = () => {
    editing.apply(unitEdit(editing.draft, editing.unit, { op: 'restoreStage', id: stage.id }));
    editing.select(i);
  };
  return [
    header(`${stage.id} stage`, editing),
    h(
      'div',
      { class: 'pipe-buttons', 'data-field': `profiles.${editing.unit}.drop` },
      h('p', {}, 'This unit drops the stage.'),
      button('Restore stage', { click: restore }),
    ),
    errorList(),
  ];
}

/** The elements of the settings of stage `i` of the draft, or of the unit that is picked. */
export function stageSettings(i, editing) {
  const view = editing.unit ? unitFlow(editing.draft, editing.unit) : null;
  const stage = (view?.stages ?? editing.draft.stages)[i];
  if (view?.marks.stages[stage.id] === 'dropped') {
    return droppedSettings(i, stage, editing);
  }
  const target = view ? unitTarget(stage, editing) : baseTarget(i, editing);
  const rename = (value) => {
    target.rename(value);
    editing.changed();
  };
  const added = view?.marks.stages[stage.id] === 'added';
  const kind = KIND_NAMES[stage.kind] ?? stage.kind;
  const locked = Boolean(view) && !added;
  const id = nameInput(stage.id, { set: rename, read: () => target.get().id, disabled: locked });
  const name = stage.kind === 'land' ? null : labelled('Stage id', target.path('id'), id);
  const fields = Object.hasOwn(FIELDS, stage.kind) ? FIELDS[stage.kind](target, editing) : [];
  const movable = stage.kind === 'gates' || stage.kind === 'review';
  return [
    header(added ? `${kind} stage (added)` : `${kind} stage`, editing),
    name,
    ...fields,
    movable ? placeButtons(i, { target, editing }) : null,
    errorList(),
  ].filter(Boolean);
}

/** `role=model` lines as the `pin` object. */
const pins = (value) =>
  Object.fromEntries(
    lines(value).map((line) => {
      const [role, ...model] = line.split('=');
      return [role.trim(), model.join('=').trim()];
    }),
  );

/** The ladder keys that the unit replaces; a blank one is that of the pipeline. */
function ladderFields(profile, editing) {
  const field = `profiles.${editing.unit}.ladder`;
  const ladder = profile.ladder ?? {};
  const base = editing.draft.ladder ?? {};
  const apply = (edit) => {
    editing.apply(unitEdit(editing.draft, editing.unit, edit));
    editing.changed();
  };
  const set = (key, value) => apply({ op: 'setLadder', key, value });
  const list = (key, label) => {
    const change = (value) => set(key, names(value).length > 0 ? names(value) : undefined);
    const placeholder = joined(base[key]) || 'as the pipeline';
    return labelled(label, `${field}.${key}`, text(joined(ladder[key]), { set: change, placeholder }));
  };
  const soft = text(ladder.softFailsPerTier, {
    set: (value) => set('softFailsPerTier', value === '' ? undefined : Number(value)),
    type: 'number',
    placeholder: String(base.softFailsPerTier ?? 'as the pipeline'),
  });
  const pinned = Object.entries(ladder.pin ?? {}).map(([role, model]) => `${role}=${model}`);
  const pin = area(pinned, { set: (value) => set('pin', pins(value)), placeholder: 'role=model' });
  return h(
    'fieldset',
    { 'data-field': field },
    h('legend', {}, 'Ladder'),
    list('models', 'Models'),
    list('efforts', 'Efforts'),
    labelled('Soft fails per tier', `${field}.softFailsPerTier`, soft),
    labelled('Pinned models, one per line', `${field}.pin`, pin),
  );
}

/** The elements of the settings of the unit that is picked. */
export function unitSettings(editing) {
  const profile = profileOf(editing.draft, editing.unit);
  const field = `profiles.${editing.unit}`;
  const own = (key, label, placeholder) => {
    const set = (value) => {
      editing.apply(unitEdit(editing.draft, editing.unit, { op: 'setUnit', [key]: value }));
      editing.changed();
    };
    return labelled(label, `${field}.${key}`, text(profile[key], { set, placeholder }));
  };
  return [
    header(`Unit ${editing.unit}`, editing),
    own('about', 'About', 'what it is for'),
    own('when', 'When', 'a label or the start of a line'),
    ladderFields(profile, editing),
    errorList(),
  ];
}
