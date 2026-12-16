// The edit form of a draft ticket in the middle column of the Plan view (SPEC 5.5): title, planned model with the
// rubric, blockers, and the text with Write and Preview. `ui.state.edit` keeps the fields over a new draw.
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { markdown } from '../inspector/ticket-markdown.mjs';
import { specNote, switcher } from './plan-ticket.mjs';
import { RUBRIC } from '../../../../runner/ladder/rubric.mjs';
import { TIERS, tierTitle } from '../../../../runner/interface-ladder.mjs';

const CHOICES = TIERS.map(tierTitle);

/** The fields of the form for `ticket`. */
const fieldsOf = (ticket) => ({
  title: ticket.title,
  body: ticket.body,
  model:
    tierTitle(ticket.model) ??
    RUBRIC.find(([m]) => m.toLowerCase() === ticket.model.toLowerCase())?.[0] ??
    ticket.model,
  blockedBy: [...ticket.blockedBy],
});

/** The fields that differ from the ones that the form opened with. */
function changes({ base, ...form }) {
  const differs = (name) => JSON.stringify(form[name]) !== JSON.stringify(base[name]);
  return Object.fromEntries(
    Object.keys(base)
      .filter((name) => differs(name))
      .map((name) => [name, form[name]]),
  );
}

function button(text, mark, click, props = {}) {
  const el = h('button', { type: 'button', 'data-item': mark, ...props }, text);
  el.addEventListener('click', click);
  return el;
}

/** A control that keeps its value in `form[name]`. */
function bound(form, name, control) {
  control.value = form[name];
  control.addEventListener('input', () => {
    form[name] = control.value;
  });
  return control;
}

function modelChoice(ui, form) {
  // A ticket for a person keeps that choice.
  const models = CHOICES.includes(form.model) ? CHOICES : [...CHOICES, form.model].filter(Boolean);
  const radios = models.map((model) => {
    const radio = h('input', {
      type: 'radio',
      name: 'edit-model',
      value: model,
      'data-item': `edit-model:${model}`,
      checked: form.model === model,
    });
    radio.addEventListener('change', () => {
      form.model = model;
    });
    return h('label', {}, radio, ` ${tierName(model)}`);
  });
  const rubric = h(
    'dl',
    { class: 'rubric', 'aria-label': 'Which planned model' },
    ...RUBRIC.filter(([name]) => models.includes(name)).flatMap(([name, when]) => [
      h('dt', {}, name),
      h('dd', {}, when),
    ]),
  );
  return h('div', { class: 'edit-model' }, h('fieldset', {}, h('legend', {}, 'Planned model'), ...radios), rubric);
}

function blockerPills(ui, tickets, form) {
  const titleOf = (id) => tickets.find((t) => t.id === id)?.title ?? id;
  const set = (blockedBy) => {
    form.blockedBy = blockedBy;
    // The view draws again when the count of changes grows.
    form.rev = (form.rev ?? 0) + 1;
    ui.redraw();
  };
  const pills = form.blockedBy.map((id) => {
    const remove = () => set(form.blockedBy.filter((other) => other !== id));
    const props = { 'aria-label': `Remove blocker ${titleOf(id)}` };
    return h('span', { class: 'chip edit-pill' }, titleOf(id), button('×', `unblock:${id}`, remove, props));
  });
  const rest = tickets.filter((t) => t.id !== form.id && !form.blockedBy.includes(t.id));
  const add = h(
    'select',
    { 'aria-label': 'Add a blocker', 'data-item': 'add-blocker', disabled: rest.length === 0 },
    h('option', { value: '' }, '+ Add'),
    ...rest.map((t) => h('option', { value: t.id }, t.title)),
  );
  add.addEventListener('change', () => set([...form.blockedBy, add.value]));
  return h('fieldset', {}, h('legend', {}, 'Blocked by'), h('div', { class: 'edit-blockers' }, ...pills, add));
}

function textField(ui, form) {
  const tab = form.tab ?? 'write';
  const side = (name, text) =>
    button(
      text,
      `edit-tab:${name}`,
      () => {
        form.tab = name;
        ui.redraw();
      },
      { role: 'tab', 'aria-selected': String(tab === name) },
    );
  const area = () => {
    const props = { 'aria-label': 'Text', 'data-item': 'edit-body', rows: 16, maxlength: 20_000 };
    const el = bound(form, 'body', h('textarea', props));
    openAt(form, el);
    return el;
  };
  return h(
    'div',
    {},
    h(
      'div',
      { class: 'tabs', role: 'tablist', 'aria-label': 'Text view' },
      side('write', 'Write'),
      side('preview', 'Preview'),
    ),
    tab === 'write' ? area() : markdown(form.body),
  );
}

/**
 * Puts the cursor in `area` under the heading `## name`; a text with no such heading gets it at the end.
 * Runs once, when the form is on the page.
 */
function openAt(form, area) {
  const name = form.section;
  if (!name) {
    return;
  }
  setTimeout(() => {
    if (!area.isConnected) {
      return;
    }
    delete form.section;
    const heading = new RegExp(`^##[ \\t]+${name}[ \\t]*$`, 'imu');
    if (!heading.test(area.value)) {
      area.value = `${area.value.trimEnd()}\n\n## ${name}\n\n`;
      form.body = area.value;
    }
    const found = heading.exec(area.value);
    const at = Math.min(area.value.length, found.index + found[0].length + 1);
    area.focus();
    area.setSelectionRange(at, at);
    const line = area.value.slice(0, at).split('\n').length - 1;
    area.scrollTop = line * (area.scrollHeight / area.value.split('\n').length);
    area.scrollIntoView({ block: 'nearest' });
  }, 0);
}

/** The element of the middle column with the edit form of draft ticket `ticketId` of `session`. */
export function editForm(ui, session, ticketId) {
  const { tickets } = session.draft;
  const ticket = tickets.find((t) => t.id === ticketId);
  if (ui.state.edit?.id !== ticketId || !ui.state.edit.base) {
    const section = ui.state.edit?.id === ticketId ? ui.state.edit.section : undefined;
    ui.state.edit = { id: ticketId, section, ...fieldsOf(ticket), base: fieldsOf(ticket) };
  }
  const form = ui.state.edit;
  const title = h('input', { type: 'text', id: 'edit-title', 'data-item': 'edit-title', maxlength: 250 });
  const save = h(
    'button',
    { type: 'submit', class: 'primary', 'data-item': 'save', disabled: ui.state.saving },
    'Save',
  );
  const el = h(
    'form',
    { class: 'plan-edit', 'data-ticket': ticketId, 'aria-label': 'Edit ticket' },
    h('label', { for: 'edit-title' }, 'Title'),
    bound(form, 'title', title),
    modelChoice(ui, form),
    blockerPills(ui, tickets, form),
    textField(ui, form),
    specNote(ticket),
    form.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, form.error) : null,
    h(
      'div',
      { class: 'plan-actions' },
      save,
      button('Cancel', 'cancel', () => ui.cancel()),
    ),
  );
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    const edit = changes({
      base: form.base,
      title: form.title,
      body: form.body,
      model: form.model,
      blockedBy: form.blockedBy,
    });
    if (Object.keys(edit).length === 0) {
      ui.cancel();
      return;
    }
    delete form.error;
    void ui.change({ ticket: ticketId, edit });
  });
  return h(
    'section',
    { class: 'plan-ticket', 'aria-label': 'Draft ticket' },
    switcher(ui, session, ticketId, 'ticket'),
    el,
  );
}
