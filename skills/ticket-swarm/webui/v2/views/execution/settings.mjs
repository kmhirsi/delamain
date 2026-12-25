import { h, icon } from '../../shell/dom.mjs';
import { kitRow } from '../../shell/canvas-kit.mjs';
import { autoFiles, crowdOf, limitRow } from '../feature/limits.mjs';
import { pickerState, providerPicker } from '../feature/provider-pick.mjs';
import { askedOf, askFor } from './limit-asks.mjs';

function filesRows({ limits }, again) {
  if (!limits?.tests) {
    return [];
  }
  const { gates, files, cpus } = limits.tests;
  const { value, busy, error } = askedOf('files', files);
  const change = (k) =>
    void askFor('files', k, { body: { key: null, action: 'testSlots', args: { files: k } }, again });
  const crowd = crowdOf({ gates: gates.now, files: value, cpus });
  return [
    limitRow('files', { value, max: files.max, auto: autoFiles(cpus), busy }, change),
    error ? h('p', { class: 'ex-refused', role: 'alert' }, error) : null,
    crowd ? h('p', { class: 'ex-refused' }, icon('live'), crowd) : null,
  ];
}

function providerRow({ feature, run, model }, { key, post }) {
  const { providers, defaultProvider, defaultBackup } = model;
  if (!run?.live || !providers) {
    return null;
  }
  const state = pickerState({
    providers,
    defaultProvider,
    selected: feature.lockedProvider ?? run.provider?.id,
    backup: feature.backup,
    defaultBackup,
  });
  const set = (args) => post('/action', { key, action: 'provider', args });
  return providerPicker(
    feature.n,
    state,
    (priority) => void set({ priority }),
    (backup) => set({ backup }),
  );
}

function orchestratorRow({ feature }) {
  const title = 'Its chat, auto merge, the demonstrator and the optimizer';
  const el = h('button', { type: 'button', title, 'data-act': 'orchestrator' }, 'Open');
  el.addEventListener('click', () => {
    el.closest('details').open = false;
    dispatchEvent(new CustomEvent('orch-window', { detail: feature.n }));
  });
  return kitRow('spark', 'Orchestrator', h('span', { class: 'ex-end' }, el));
}

export function settingsRows(context, { post, again }) {
  const { feature, model } = context;
  const key = `p${feature.n}`;
  const run = model.webui?.selected === key ? model.run : null;
  return [
    ...filesRows(model, again),
    providerRow({ ...context, run }, { key, post }),
    orchestratorRow(context),
    kitRow('branch', 'Lands on', h('code', { class: 'ex-end' }, feature.base)),
  ].filter(Boolean);
}
