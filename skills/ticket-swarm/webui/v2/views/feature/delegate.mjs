import { h } from '../../shell/dom.mjs';
import { blockingFailOf } from '../map/lanes.mjs';
import { limitsAsked, limitsBlock, limitsField } from './limits.mjs';
import { pickerState, providerPicker } from './provider-pick.mjs';
import { presetTier, providerModels } from '../inspector/ticket-actions.mjs';
import { failureOf } from '../../shell/failure.mjs';

const NOTE_MAX = 8000;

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

function modelField(model, provider, picked) {
  const own = model.providers?.find((p) => p.id === provider?.selected)?.models;
  const models = own?.length ? own : providerModels(model);
  const known = models.some((m) => m.tier === picked.model);
  return {
    selected: known ? picked.model : presetTier(models),
    options: models.map(({ tier, label }) => ({ value: tier, label })),
  };
}

function healthField(model) {
  const checks = (model.health?.checks ?? []).filter((c) => c.blocking);
  const warnings = (model.warnings ?? []).filter((w) => w.blocking);
  return { known: Boolean(model.health), checks, warnings, blocker: blockingFailOf(model) };
}

const GATE_TONES = { pass: 'green', fail: 'red', warn: 'amber' };

export function gateField(gate) {
  if (!gate) {
    return { state: 'reading', checks: [], failed: [] };
  }
  const checks = gate.checks ?? [];
  return { ...gate, checks, failed: checks.filter((c) => c.blocking && c.status === 'fail') };
}

export function delegateModel(parent, viewModel, picked = {}) {
  const model = viewModel ?? {};
  const feature = model.features?.find((f) => f.n === parent);
  const provider = providerField(model, feature, picked);
  const health = healthField(model);
  const gate = gateField(picked.gate);
  const override = Boolean(health.blocker || picked.refused || gate.failed.length > 0);
  return {
    parent,
    title: `Delegate #${parent} to an orchestrator`,
    model: modelField(model, provider, picked),
    provider,
    backup: provider?.backup,
    autoMerge: picked.autoMerge ?? model.webui?.autoMerge === true,
    optimizer: picked.optimizer ?? true,
    limits: limitsField(model, parent, picked.limits ?? {}),
    picks: picked.limits,
    note: picked.note ?? '',
    health,
    gate,
    override,
    confirm: override ? 'Delegate anyway' : 'Delegate',
    canConfirm: provider?.canStart !== false,
  };
}

export function delegateRequest(fields) {
  const note = fields.note.trim();
  const limits = limitsAsked(fields.limits);
  return {
    action: 'start',
    parent: fields.parent,
    model: fields.model.selected,
    ...(fields.provider?.selected && { provider: fields.provider.selected }),
    ...(typeof fields.backup === 'boolean' && { backup: fields.backup }),
    optimizer: fields.optimizer,
    ...(limits && { limits }),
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
  return h('label', { class: 'switch', title }, box, h('span', {}, label));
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

const GATE_HEADS = { reading: 'checking now', read: 'checked just now' };

function gateBlock(gate, again) {
  const head = GATE_HEADS[gate.state] ?? `not checked: ${gate.error}`;
  const button = h('button', { type: 'button', class: 'quiet', disabled: gate.state === 'reading' }, 'Check again');
  button.addEventListener('click', again);
  return h(
    'section',
    { class: 'delegate-gate', 'aria-label': 'Before start' },
    h('h3', { class: 'caps' }, 'Before start ', h('span', { class: 'muted' }, `· ${head}`), button),
    h(
      'ul',
      {},
      ...gate.checks.map((c) =>
        h(
          'li',
          { 'data-check': c.id },
          h('span', { class: 'chip', 'data-tone': GATE_TONES[c.status] ?? 'blue' }, c.status),
          ` ${c.title}`,
          c.detail ? h('span', { class: 'muted' }, ` · ${c.detail}`) : null,
        ),
      ),
    ),
  );
}

async function readGate(parent, provider) {
  const query = new URLSearchParams({ parent: String(parent), ...(provider && { provider }) });
  try {
    const response = await fetch(`/start-check?${query}`);
    const body = await response.json();
    return response.ok
      ? { state: 'read', checks: body.checks ?? [] }
      : { state: 'error', error: body.error, checks: [] };
  } catch (error) {
    return { state: 'error', error: failureOf(error), checks: [] };
  }
}

const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);

function controls(fields, change, keep, again) {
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
  note.addEventListener('input', () => keep({ note: note.value }));
  return [
    field('Orchestrator model', model),
    picker,
    switchRow('Auto merge', fields.autoMerge, (autoMerge) => change({ autoMerge }), 'Merge the finished parent'),
    switchRow('Optimizer', fields.optimizer, (optimizer) => change({ optimizer }), 'Split or replan costly tickets'),
    fields.limits && limitsBlock(fields.limits, (values) => change({ limits: { ...fields.picks, ...values } })),
    field('Note to the orchestrator (optional)', note),
    gateBlock(fields.gate, again),
    healthBlock(fields.health),
  ];
}

export function openDelegate(parent, { model, done = () => {} }) {
  const picked = {};
  let busy = false;
  let error = null;
  const form = h('form', {});
  const dialog = h('dialog', { class: 'dialog ask delegate' }, form);
  const read = () => delegateModel(parent, model(), picked);
  const keep = (values) => Object.assign(picked, values);
  let drawn = null;
  let closed = false;
  const draw = () => {
    const fields = read();
    drawn = fields;
    const change = (values) => {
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
      ...controls(fields, change, keep, again).filter(Boolean),
      ...(error ? [h('p', { class: 'lane-error', role: 'alert' }, error)] : []),
      h('div', { class: 'buttons' }, cancel, main),
    );
  };
  const again = async () => {
    picked.gate = null;
    draw();
    picked.gate = await readGate(parent, picked.provider);
    if (!closed) {
      draw();
    }
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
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
    picked.refused ||= failed.status === 409 && picked.provider === sent.provider && picked.backup === sent.backup;
    draw();
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => {
    closed = true;
    dialog.remove();
  });
  draw();
  document.body.append(dialog);
  dialog.showModal();
  void again();
}
