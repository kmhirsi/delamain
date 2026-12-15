// The Delegate dialog: it hands a feature to an orchestrator. `delegateModel` holds its fields and
// `delegateRequest` what its confirm sends; both need no DOM.
import { h } from '../../shell/dom.mjs';
import { blockingFailOf } from '../map/lanes.mjs';
import { pickerState, providerPicker } from './provider-pick.mjs';
import { presetTier, providerModels } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';

const NOTE_MAX = 8000;

/** The Provider picker of `feature`; null with a model that names no Providers. */
function providerField(model, feature, picked) {
  const { providers, defaultProvider, defaultBackup } = model;
  if (!providers) {
    return null;
  }
  return pickerState({
    providers,
    defaultProvider,
    lockedProvider: feature?.lockedProvider,
    selected: picked.provider,
    backup: picked.backup ?? feature?.backup,
    defaultBackup,
  });
}

/** The models of the picked Provider, and the one that is selected. */
function modelField(model, provider, picked) {
  const own = model.providers?.find((p) => p.id === provider?.selected)?.models;
  const models = own?.length ? own : providerModels(model);
  const known = models.some((m) => m.tier === picked.model);
  return {
    selected: known ? picked.model : presetTier(models),
    options: models.map(({ tier, label }) => ({ value: tier, label })),
  };
}

/** The health block: the blocking checks and warnings, and the first one that fails. */
function healthField(model) {
  const checks = (model.health?.checks ?? []).filter((c) => c.blocking);
  const warnings = (model.warnings ?? []).filter((w) => w.blocking);
  return { known: Boolean(model.health), checks, warnings, blocker: blockingFailOf(model) };
}

/**
 * The fields of the dialog of parent `parent`. `picked` holds what the operator changed:
 * `{ model, provider, backup, autoMerge, optimizer, note }`; `refused` is true after the server refused the start.
 * @param {number} parent
 * @param {object | null | undefined} viewModel the view model
 * @param {{ model?: string, provider?: string, backup?: boolean, autoMerge?: boolean, optimizer?: boolean,
 *   note?: string, refused?: boolean }} [picked]
 */
export function delegateModel(parent, viewModel, picked = {}) {
  const model = viewModel ?? {};
  const feature = model.features?.find((f) => f.n === parent);
  const provider = providerField(model, feature, picked);
  const health = healthField(model);
  const override = Boolean(health.blocker || picked.refused);
  return {
    parent,
    title: `Delegate #${parent} to an orchestrator`,
    model: modelField(model, provider, picked),
    provider,
    backup: provider?.backup,
    autoMerge: picked.autoMerge ?? model.webui?.autoMerge === true,
    optimizer: picked.optimizer ?? true,
    note: picked.note ?? '',
    health,
    override,
    confirm: override ? 'Delegate anyway' : 'Delegate',
    canConfirm: provider?.canStart !== false,
  };
}

/** The body of the `POST /action` request of the confirm, from the fields of `delegateModel`. */
export function delegateRequest(fields) {
  const note = fields.note.trim();
  return {
    action: 'start',
    parent: fields.parent,
    model: fields.model.selected,
    ...(fields.provider?.selected && { provider: fields.provider.selected }),
    ...(typeof fields.backup === 'boolean' && { backup: fields.backup }),
    optimizer: fields.optimizer,
    ...(note && { note }),
    ...(fields.override && { override: true }),
  };
}

async function send(path, body) {
  const headers = { 'content-type': 'application/json' };
  const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  if (response.ok) {
    return null;
  }
  const { error } = await response.json();
  return { error, status: response.status };
}

/** Saves Auto merge when `save` is true, then starts. Returns the refusal, or null. */
async function confirmStart(fields, save) {
  try {
    if (save) {
      const failed = await send('/settings', { autoMerge: fields.autoMerge });
      if (failed) {
        return { error: failed.error };
      }
    }
    return await send('/action', delegateRequest(fields));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export function switchRow(label, checked, change, title) {
  const box = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label, checked });
  box.addEventListener('change', () => change(box.checked));
  return h('label', { class: 'delegate-switch', title }, box, ` ${label}`);
}

function healthBlock({ known, checks, warnings, blocker }) {
  const rows = [
    ...checks.map((c) => ({ title: c.title, failed: c.status === 'fail', word: c.status })),
    ...warnings.map((w) => ({ title: w.title, failed: true, word: 'warning' })),
  ];
  const summary = known ? 'No blocking check fails.' : 'The health checks have not run yet.';
  return h(
    'section',
    { class: 'delegate-health', 'aria-label': 'Health' },
    h('h3', { class: 'caps' }, 'Health'),
    blocker ? null : h('p', {}, summary),
    h(
      'ul',
      {},
      ...rows.map((row) =>
        h('li', {}, h('span', { class: 'chip', 'data-tone': row.failed ? 'red' : 'green' }, row.word), ` ${row.title}`),
      ),
    ),
  );
}

const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

/** The controls of the form; `change(values)` records what the operator picked and draws again. */
function controls(fields, change, keep) {
  const model = h(
    'select',
    { 'aria-label': 'Orchestrator model' },
    ...fields.model.options.map(({ value, label }) => h('option', { value }, label)),
  );
  model.value = fields.model.selected;
  model.addEventListener('change', () => change({ model: model.value }));
  const picker = fields.provider
    ? providerPicker(
        fields.parent,
        fields.provider,
        (provider) => change({ provider }),
        (backup) => change({ backup }),
      )
    : null;
  const note = h('textarea', { rows: 3, maxlength: NOTE_MAX, 'aria-label': 'Note to the orchestrator' });
  note.value = fields.note;
  // No draw here: the box keeps its text cursor.
  note.addEventListener('input', () => keep({ note: note.value }));
  return [
    field('Orchestrator model', model),
    picker,
    switchRow('Auto merge', fields.autoMerge, (autoMerge) => change({ autoMerge }), 'Merge the finished parent'),
    switchRow('Optimizer', fields.optimizer, (optimizer) => change({ optimizer }), 'Split or replan costly tickets'),
    field('Note to the orchestrator (optional)', note),
    healthBlock(fields.health),
  ];
}

/**
 * Opens the dialog of parent `parent`. `model()` gives the current view model; `done` runs after a start.
 * @param {number} parent
 * @param {{ model: () => object | null | undefined, done?: () => void }} options
 */
export function openDelegate(parent, { model, done = () => {} }) {
  const picked = {};
  let busy = false;
  let error = null;
  const form = h('form', {});
  const dialog = h('dialog', { class: 'dialog ask delegate' }, form);
  const read = () => delegateModel(parent, model(), picked);
  const keep = (values) => Object.assign(picked, values);
  let drawn = null;
  const draw = () => {
    const fields = read();
    drawn = fields;
    const change = (values) => {
      // A refusal holds for the Provider and backup that it was about.
      if ('provider' in values || 'backup' in values) {
        delete picked.refused;
      }
      keep(values);
      error = null;
      draw();
    };
    const cancel = h('button', { type: 'button' }, 'Cancel');
    cancel.addEventListener('click', () => dialog.close());
    const main = h(
      'button',
      { type: 'submit', class: 'primary', disabled: busy || !fields.canConfirm },
      fields.confirm,
    );
    form.replaceChildren(
      h('h2', {}, fields.title),
      ...controls(fields, change, keep).filter(Boolean),
      ...(error ? [h('p', { class: 'lane-error', role: 'alert' }, error)] : []),
      h('div', { class: 'buttons' }, cancel, main),
    );
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    // Send what the operator sees: the model can change with no new draw. The note box never draws.
    const fields = { ...drawn, note: picked.note ?? '' };
    const sent = { ...picked };
    const save = sent.autoMerge !== undefined && sent.autoMerge !== (model()?.webui?.autoMerge === true);
    busy = true;
    error = null;
    draw();
    const failed = await confirmStart(fields, save);
    busy = false;
    if (!failed) {
      dialog.close();
      done();
      return;
    }
    error = failed.error;
    // A refused start is one of the checks of the Provider, too: the next confirm of the same choice overrides it.
    picked.refused ||= failed.status === 409 && picked.provider === sent.provider && picked.backup === sent.backup;
    draw();
  });
  // `Esc` closes the dialog only, not the inspector below it.
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove());
  draw();
  document.body.append(dialog);
  dialog.showModal();
}
