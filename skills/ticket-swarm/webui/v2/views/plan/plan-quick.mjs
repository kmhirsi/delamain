import { h } from '../../shell/dom.mjs';
import { tierBadge, tierName } from '../../shell/marks.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { pendingModel } from './plan-model.mjs';
import { pipelineUnits, unitPicker } from './plan-ticket.mjs';
import { TICKET_MODELS } from '../../../../runner/ladder/rubric.mjs';

const HINTS = {
  'Tier 1': 'One module, logic or wiring. A test seam exists.',
  'Tier 2': 'Layout, a process or service boundary, a format change.',
  'Tier 3': 'A shared interface, an open design choice, performance.',
  Human: 'Needs you: taste, credentials or a decision.',
};

const BODY_HINT = 'What should change, and why.\n\nAcceptance\n- one check per line';

function quickConfirm(ui) {
  const { title, body, model, unit } = ui.state.quick;
  const lines = (ui.state.quickWarnings ?? []).map((w) =>
    h('p', { class: 'banner draft-warn', 'data-size': 'line' }, w.text),
  );
  ask(
    'Create this ticket?',
    [
      h('p', {}, h('b', {}, title)),
      h('p', { class: 'draft-text' }, body),
      h('p', {}, `Planned model: ${tierName(model)}`),
      unit ? h('p', {}, `Unit: ${unit}`) : null,
      ...lines,
    ],
    { label: 'Create ticket', submit: () => void ui.quick() },
  );
}

const quickWarned = (warnings) =>
  warnings.length > 0
    ? h(
        'ul',
        { class: 'quick-warnings', 'aria-label': 'Warnings' },
        ...warnings.map((w) => h('li', { class: 'banner draft-warn', 'data-size': 'line' }, w.text)),
      )
    : null;

function bound({ quick }, name, control) {
  control.value = quick[name];
  control.addEventListener('input', () => {
    quick[name] = control.value;
  });
  return control;
}

function tiers(ui) {
  const { state } = ui;
  const group = h(
    'fieldset',
    {
      id: 'quick-model',
      class: 'quick-tiers',
      'data-pending': String(state.modelState.pending),
      'aria-busy': String(state.modelState.pending),
    },
    h(
      'legend',
      {},
      'How hard is it for the agents?',
      h('small', {}, 'Sets the first model. The swarm climbs if it fails.'),
    ),
    ...TICKET_MODELS.map((model) => {
      const pick = h('input', {
        type: 'radio',
        name: 'quick-model',
        value: model,
        'data-item': 'quick-model',
        checked: state.modelState.value === model,
      });
      pick.addEventListener('change', () => {
        state.modelState = pendingModel(state.modelState, model);
        state.quick.model = model;
        state.modelError = '';
        group.dataset.pending = 'true';
        group.setAttribute('aria-busy', 'true');
        ui.warnQuick();
      });
      return h('label', {}, pick, tierBadge(null, model), h('span', {}, HINTS[model] ?? ''));
    }),
  );
  return group;
}

function back(ui) {
  const button = h(
    'button',
    { type: 'button', class: 'plan-link', 'data-item': 'quick-close' },
    'Plan it with the planner instead',
  );
  button.addEventListener('click', () => {
    ui.state.quickOpen = false;
    ui.redraw();
  });
  return button;
}

export function quickForm(ui) {
  const { state } = ui;
  const title = h('input', {
    id: 'quick-title',
    'data-item': 'quick-title',
    class: 'quick-title',
    maxlength: 250,
    required: true,
    'aria-label': 'Title',
    placeholder: 'What changes, in a few words',
  });
  const text = h('textarea', {
    id: 'quick-body',
    'data-item': 'quick-body',
    rows: 6,
    maxlength: 20_000,
    'aria-label': 'Text',
    placeholder: BODY_HINT,
  });
  title.addEventListener('input', () => ui.warnQuick());
  text.addEventListener('input', () => ui.warnQuick());
  const unit = unitPicker(pipelineUnits(ui.redraw), state.quick.unit, { item: 'quick-unit' }, (value) => {
    state.quick.unit = value;
    ui.warnQuick();
  });
  const form = h(
    'form',
    { class: 'plan-quick' },
    h('div', { class: 'quick-card' }, bound(state, 'title', title), bound(state, 'body', text)),
    quickWarned(state.quickWarnings ?? []),
    tiers(ui),
    state.modelError ? h('p', { class: 'edit-error', role: 'alert' }, state.modelError) : null,
    h(
      'div',
      { class: 'quick-foot' },
      unit,
      back(ui),
      h(
        'button',
        { type: 'submit', class: 'primary', 'data-item': 'quick', disabled: state.publishing },
        'Create ticket',
      ),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.quick.title.trim() && !state.publishing) {
      quickConfirm(ui);
    }
  });
  const made = state.quickMade ? h('p', { class: 'plan-note', role: 'status' }, state.quickMade) : null;
  return h('section', { class: 'plan-quick-box', 'aria-label': 'Write one ticket' }, form, made);
}
