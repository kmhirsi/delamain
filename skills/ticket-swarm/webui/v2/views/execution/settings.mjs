import { h, icon } from '../../shell/dom.mjs';
import { kitRow } from '../../shell/canvas-kit.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { autoFiles, crowdOf, limitRow } from '../feature/limits.mjs';
import { pickerState, providerPicker } from '../feature/provider-pick.mjs';

const REFUSED_MS = 8000;
const REASON_MAX = 110;

const asks = {
  slots: { k: null, busy: false, error: null },
  gates: { k: null, busy: false, error: null },
  files: { k: null, busy: false, error: null },
};

export const askedNow = () => JSON.stringify(asks);

export function refusalOf(message) {
  if (/still runs/u.test(message)) {
    return 'Not changed: the last change is still being applied. Press again in a moment.';
  }
  const text = String(message ?? '').trim();
  return `Not changed: ${text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text}`;
}

const autoOf = (run) => autoFiles(run.tests.cpus);

const SETTINGS = {
  slots: {
    of: (run) => run.slots,
    off: (run) => !run.live,
    body: (key, k) => ({ key, action: 'slots', args: { k } }),
  },
  gates: {
    of: (run) => run.tests?.gates,
    body: (key, gates) => ({ key: null, action: 'testSlots', args: { gates } }),
  },
  files: {
    of: (run) => run.tests?.files,
    auto: autoOf,
    body: (key, files) => ({ key: null, action: 'testSlots', args: { files } }),
  },
};

async function send(body) {
  const response = await fetch('/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
}

async function change(id, k, { key, again }) {
  const ask = asks[id];
  Object.assign(ask, { k, busy: true, error: null });
  again();
  try {
    await send(SETTINGS[id].body(key, k));
  } catch (error) {
    const text = refusalOf(failureOf(error));
    Object.assign(ask, { k: null, error: text });
    setTimeout(() => {
      if (ask.error === text) {
        ask.error = null;
        again();
      }
    }, REFUSED_MS);
  }
  ask.busy = false;
  again();
}

export function valueOf(id, run) {
  const { now, pending } = SETTINGS[id].of(run);
  const have = pending ?? now;
  const ask = asks[id];
  if (ask.k === (have ?? 'default')) {
    ask.k = null;
  }
  const k = ask.k ?? have;
  return k === 'default' ? null : k;
}

function stepRow(id, run, at) {
  const { of, off, auto } = SETTINGS[id];
  const { max, now } = of(run);
  const { busy, error } = asks[id];
  const value = valueOf(id, run);
  const still = busy || Boolean(off?.(run));
  const waits = !still && value !== now ? h('small', {}, `${now ?? 'auto'} → ${value ?? 'auto'}`) : null;
  const state = { value, max, auto: auto?.(run) ?? null, still, busy, note: waits };
  return [
    limitRow(id, state, (k) => void change(id, k, at)),
    error ? h('p', { class: 'ex-refused', role: 'alert' }, error) : null,
  ];
}

export const crowdText = (run) =>
  crowdOf({ gates: valueOf('gates', run), files: valueOf('files', run), cpus: run.tests.cpus });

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
  const at = { key, again, post };
  const steps = run ? Object.keys(SETTINGS).filter((id) => SETTINGS[id].of(run)) : [];
  const crowd = run?.tests ? crowdText(run) : null;
  return [
    ...steps.flatMap((id) => stepRow(id, run, at)),
    crowd ? h('p', { class: 'ex-refused' }, icon('live'), crowd) : null,
    providerRow(context, at),
    orchestratorRow(context),
    kitRow('branch', 'Lands on', h('code', { class: 'ex-end' }, feature.base)),
  ].filter(Boolean);
}
