import { isRemotePage } from '../../shell/device.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { fileAct, openFileViewer } from '../../shell/file-viewer.mjs';
import { action } from './agent-form.mjs';
import { loadPrompt, promptTab } from './agent-prompt.mjs';
import { glyph } from './agents-marks.mjs';
import {
  baseSettings,
  definitionOf,
  ownSettings,
  perRun,
  SELF_CAPPED,
  setSetting,
  settingsPath,
  thousands,
} from './agent-settings.mjs';
import { contextTab, limitsTab, permissionsTab } from './agent-tabs.mjs';
import { orb } from '../../shell/marks.mjs';
import { within } from './pipeline-draft.mjs';

const TABS = { prompt: promptTab, limits: limitsTab, permissions: permissionsTab, context: contextTab };
const SETTINGS_NOTE = 'Saved in pipeline.json. The runner applies it when it supports the setting.';

const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;
const duration = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

function numbersOf({ runs, meanMs, meanCost, spawnTokens, compactions }) {
  if (!(runs > 0)) {
    return 'No run in the last 30 days';
  }
  return [
    `${runs} ${runs === 1 ? 'run' : 'runs'}`,
    duration(meanMs ?? 0),
    money(meanCost),
    Number.isFinite(spawnTokens) ? `${thousands(spawnTokens)} at spawn` : null,
    Number.isFinite(compactions) ? `${perRun(compactions)} compactions` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function head(v) {
  const { agent, ctx } = v;
  const close = action('✕', () => ctx.close?.(), { kind: 'ghost', label: 'Close' });
  const ask = ctx.assist ? action([glyph('spark'), 'Ask an agent…'], () => ctx.assist(v.name)) : null;
  const file = ctx.root && agent.file ? fileLink(ctx.root, agent.file) : null;
  const copy =
    ctx.duplicate && v.name.startsWith('swarm-')
      ? action('Duplicate', () => ctx.duplicate(v.name), { title: `A new agent that starts as a copy of ${v.name}` })
      : null;
  const actions = [ask, file, copy].filter(Boolean);
  return h(
    'header',
    { class: 'ae-head' },
    h(
      'div',
      { class: 'ae-row' },
      orb({ role: agent.role, size: 32, still: true, plain: true }),
      h('h2', {}, capital(agent.role)),
      h('code', {}, v.name),
      close,
    ),
    agent.description ? h('p', {}, agent.description) : null,
    h(
      'div',
      { class: 'ae-row' },
      agent.access ? h('span', { class: 'chip' }, agent.access) : null,
      v.unit ? h('span', { class: 'chip', 'data-tone': 'blue' }, `Unit ${v.unit}`) : null,
    ),
    h('p', { class: 'ae-numbers' }, numbersOf(agent)),
    actions.length > 0 ? h('div', { class: 'ae-row ae-actions' }, ...actions) : null,
  );
}

function footer(v) {
  const { ctx } = v;
  const dirty = typeof ctx.dirty === 'function' ? ctx.dirty() : Boolean(ctx.dirty);
  const bar =
    ctx.save || ctx.discard
      ? h(
          'div',
          { class: 'ae-row' },
          h('span', { class: 'ae-status', role: 'status' }, ...(dirty ? [icon('need'), 'Changes not saved'] : [])),
          ctx.discard ? action('Discard', () => ctx.discard(), { disabled: !dirty }) : null,
          ctx.save ? action('Save…', () => ctx.save(), { kind: 'primary', disabled: !dirty }) : null,
        )
      : null;
  v.footDirty = dirty;
  return h('footer', { class: 'ae-foot' }, h('small', {}, SETTINGS_NOTE), bar);
}

const feet = new WeakMap();

function tabParts(v) {
  if (!v.draft && v.tab !== 'prompt') {
    return [
      h(
        'section',
        { class: 'ae-sec' },
        h('p', {}, 'The pipeline is not read yet, so its settings cannot change here.'),
      ),
    ];
  }
  return [...TABS[v.tab](v), h('ul', { class: 'ae-errors ae-field-errors', 'aria-live': 'polite' })];
}

const notes = new WeakMap();

export function markAgentFields(el, errors = []) {
  feet.get(el)?.();
  const controls = [...el.querySelectorAll('[data-field]')];
  const mine = [];
  for (const control of controls) {
    const own = errors.filter((e) => {
      const hits = controls.filter((c) => within(e.field, c.dataset.field));
      return hits.toSorted((a, b) => b.dataset.field.length - a.dataset.field.length)[0] === control;
    });
    control.toggleAttribute('data-invalid', own.length > 0);
    control.title = own.map((e) => e.message).join('; ');
    notes.get(control)?.remove();
    notes.delete(control);
    if (own.length > 0) {
      const note = h('small', { class: 'ae-field-error', role: 'alert' }, own.map((e) => e.message).join('; '));
      notes.set(control, note);
      control.append(note);
    }
    mine.push(...own);
  }
  const lines = [...new Set(mine)].map((e) => h('li', {}, h('code', {}, e.field), ` ${e.message}`));
  el.querySelector('.ae-field-errors')?.replaceChildren(...lines);
}

function fileLink(root, file) {
  const act = fileAct({ root, file, remote: isRemotePage(globalThis.location) });
  const props = { class: 'button ae-link', 'data-size': 'small', title: file };
  const link = h('a', act.open ? { ...props, href: '#' } : { ...props, href: act.href }, icon('file'), 'Open file');
  if (act.open) {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      openFileViewer(act.open, { root });
    });
  }
  return link;
}

export function agentEditor(agent, ctx) {
  const name = definitionOf(agent);
  const unit = ctx.unit ?? null;
  const resolver = (ctx.draft?.stages ?? []).some((s) => s?.kind === 'merge' && s.resolver === name);
  const body = h('div', { class: 'ae-body' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const foot = h('div', { class: 'ae-foot-place' });
  const el = h('div', { class: 'ae', 'data-agent': name }, null, tabs, body, foot);
  const v = {
    agent,
    ctx,
    name,
    unit,
    draft: ctx.draft ?? null,
    path: settingsPath(name, unit),
    tab: Object.hasOwn(TABS, ctx.tab) ? ctx.tab : 'limits',
    selfCapped: SELF_CAPPED.has(agent.role) || resolver,
    own: () => ownSettings(ctx.draft, name, unit),
    base: () => (unit ? baseSettings(ctx.draft, name) : {}),
    changed: () => {
      ctx.onChange?.();
      foot.replaceChildren(footer(v));
    },
    set: (key, value) => {
      setSetting(ctx.draft, name, key, value, unit);
      v.changed();
    },
    show: (tab) => show(tab),
    redraw: () => {
      const buttons = Object.keys(TABS).map((tab) => {
        const button = action(capital(tab), () => show(tab), { kind: null, size: null });
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(tab === v.tab));
        return button;
      });
      tabs.replaceChildren(...buttons);
      body.replaceChildren(...tabParts(v));
      foot.replaceChildren(footer(v));
      markAgentFields(el, ctx.errors ?? []);
    },
  };
  const show = (tab) => {
    v.tab = tab;
    v.redraw();
    if (tab === 'prompt') {
      void loadPrompt(v);
    }
    ctx.onTab?.(tab);
  };
  el.replaceChildren(...[head(v), ctx.work ?? null, tabs, body, foot].filter(Boolean));
  feet.set(el, () => {
    const dirty = typeof ctx.dirty === 'function' ? ctx.dirty() : Boolean(ctx.dirty);
    if (dirty !== v.footDirty) {
      foot.replaceChildren(footer(v));
    }
  });
  v.redraw();
  if (v.tab === 'prompt') {
    void loadPrompt(v);
  }
  return el;
}
