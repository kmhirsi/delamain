import { tierKey } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { perRun } from './agent-settings.mjs';
import { capital, chip, glyph, money, pill, plogo } from './agents-marks.mjs';
import { modelName, orb } from '../../shell/marks.mjs';

const DASH = '–';
const FILES = { coder: 'source and docs', tester: 'test files', merger: 'files in conflict' };
const OWN_MODEL = { optimizer: 'tier2' };
const FULL_CONTEXT = 32_000;

const duration = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);
const kilo = (tokens) => `${(tokens / 1000).toFixed(tokens % 1000 === 0 ? 0 : 1)}k`;
const isNumber = (x) => typeof x === 'number' && Number.isFinite(x);
const list = (v) => (Array.isArray(v) ? v : []);
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

export function jobOf(description) {
  const all = (description ?? '').split(/(?<=\.)\s+/u);
  return all.find((line) => !/^(?:Ticket-swarm|Read-only|Used only)/u.test(line)) ?? description ?? '';
}

export function settingsOf(draft, definition, unit = null) {
  const base = draft?.agents?.[definition];
  const own = unit ? draft?.profiles?.[unit]?.settings?.[definition] : null;
  return { ...(isObject(base) ? base : {}), ...(isObject(own) ? own : {}) };
}

const CHIPS = {
  provider: (v, names) => `on ${names[v] ?? v}`,
  budgetUsd: (v) => `cap ${money(v)}`,
  tokenCap: (v) => `${kilo(v)} tokens`,
  autocompact: (v) => `autocompact ${isNumber(v) ? kilo(v) : v}`,
  timeoutMin: (v) => `${v} min`,
  attempts: (v) => `${v} ${v === 1 ? 'attempt' : 'attempts'}`,
  atCap: (v) => `at a cap: ${v}`,
  afterKeep: (v) => `after keep: ${v}`,
  permissionMode: (v) => `mode ${v}`,
  tools: (v) => `${list(v).length} tools`,
  allow: (v) => `${list(v).length} allowed`,
  deny: (v) => `${list(v).length} denied`,
  mcp: (v) => (list(v).length === 0 ? 'no MCP' : `MCP ${list(v).join(', ')}`),
  staticPrompt: (v) => (v ? 'static prompt' : 'dynamic prompt'),
};

export function ownChips(settings, names = {}) {
  return Object.entries(settings ?? {})
    .filter(([key, value]) => Object.hasOwn(CHIPS, key) && value !== undefined && value !== null)
    .map(([key, value]) => CHIPS[key](value, names));
}

export function unitChanges(profile, models) {
  const added = list(profile?.add).map((e) => `+${e?.stage?.id} after ${e?.after}`);
  const more = Object.entries(profile?.agents ?? {}).flatMap(([id, agents]) =>
    list(agents).map((a) => `+${a?.role} in ${id}`),
  );
  const ladder = list(profile?.ladder?.models);
  return [
    ...list(profile?.remove).map((role) => `−${role}`),
    ...list(profile?.drop).map((id) => `−${id}`),
    ...added,
    ...more,
    ...Object.keys(profile?.stages ?? {}).map((id) => `${id} changed`),
    ...Object.keys(profile?.settings ?? {}).map((name) => `${name.replace(/^swarm-/u, '')} settings`),
    ...(ladder.length > 0 ? [`ladder ${ladder.map((m) => modelName(m, models)).join(', then ')}`] : []),
  ].join(' · ');
}

const row = (...kids) => h('span', { class: 'row' }, ...kids);
const muted = (text) => h('span', { class: 'muted' }, text);

function runsAt({ role, pinned }, provider, models) {
  const logo = plogo(provider);
  if (role === 'orchestrator') {
    return row(logo, muted('session model'));
  }
  const fixed = pinned ?? OWN_MODEL[role];
  if (tierKey(fixed)) {
    return row(logo, pill(tierKey(fixed), models), muted(pinned ? 'pinned' : 'own tier'));
  }
  return row(logo, muted('ladder tier'));
}

function contextCell(tokens, full) {
  if (!isNumber(tokens)) {
    return h('span', { class: 'faint' }, DASH);
  }
  const share = Math.min(100, (100 * tokens) / full);
  return row(
    h('span', { class: 'num ctx' }, kilo(Math.round(tokens / 100) * 100)),
    h('span', { class: 'progress grow', style: `--used:${share.toFixed(1)}%` }, h('i')),
  );
}

function compactCell(value) {
  if (!isNumber(value)) {
    return h('span', { class: 'faint' }, DASH);
  }
  return h('span', { class: value >= 1 ? 'num c-amber' : 'num' }, perRun(value));
}

const numbersOf = ({ runs, meanMs, meanCost }) =>
  runs > 0
    ? h('span', { class: 'num' }, `${runs} · ${duration(meanMs)} · ${money(meanCost)}`)
    : h('span', { class: 'faint' }, 'no run');

function opens(el, open) {
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.addEventListener('click', open);
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
  return el;
}

function agentRow(entry, look, open) {
  const { role, description, access } = entry;
  const at = look.live[role];
  const settings = settingsOf(look.draft, entry.definition ?? `swarm-${role}`, look.unit);
  const provider = look.providers.find((p) => p.id === (settings.provider ?? look.active)) ?? look.providers[0];
  const names = Object.fromEntries(look.providers.map((p) => [p.id, p.displayName]));
  const chips = ownChips(settings, names);
  const [place, rest] = access.split(/,\s*/u);
  const files = rest ?? (access === 'own worktree' ? FILES[role] : null) ?? '';
  const name = h('b', {}, capital(role));
  if (at) {
    name.append(' ', h('span', { class: 'at-work' }, `${at.count} at work`));
  }
  const el = h(
    'div',
    { class: role === look.selected ? 'on' : null, 'data-agent': role, 'data-item': `agent-${role}` },
    at
      ? orb({ role, model: at.model, models: look.models, size: 28 })
      : orb({ role, size: 28, still: true, plain: true }),
    h('span', { class: 'who' }, name, h('span', { class: 'muted cut' }, jobOf(description))),
    runsAt(entry, provider, look.models),
    h('span', { class: 'who' }, h('span', {}, place), h('span', { class: 'muted cut' }, files)),
    contextCell(entry.spawnTokens, look.full),
    compactCell(entry.compactions),
    numbersOf(entry),
    h(
      'span',
      { class: 'row own' },
      ...(chips.length > 0 ? chips.map((text) => chip(text)) : [h('span', { class: 'faint' }, 'defaults')]),
    ),
    glyph('chev', 'faint'),
  );
  el.setAttribute('aria-label', `${capital(role)}: open its settings`);
  return opens(el, () => open(role));
}

const HEAD = ['', 'Agent', 'Runs at', 'Access', 'Context at spawn', 'Compact.', 'Runs · time · cost', 'Own settings'];

export function agentsCard(roles, look, open) {
  const most = Math.max(FULL_CONTEXT, ...roles.map((r) => (isNumber(r.spawnTokens) ? r.spawnTokens : 0)));
  const head = h(
    'div',
    { class: 'head caps' },
    ...HEAD.map((text) => h('span', { title: text === 'Compact.' ? 'Compactions per run' : null }, text)),
    h('span', {}),
  );
  return h(
    'section',
    { class: 'card' },
    h(
      'header',
      {},
      h('h2', {}, 'Agents'),
      h('span', { class: 'muted num plain' }, String(roles.length)),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted plain small' }, 'Numbers of the last 30 days'),
    ),
    h('div', { class: 'ag-rows' }, head, ...roles.map((entry) => agentRow(entry, { ...look, full: most }, open))),
  );
}

const cell = (text, more = 'cut') => h('span', { class: more, title: text }, text);

function unitNumbers(stat) {
  if (!stat || !(stat.tickets > 0)) {
    return h('span', { class: 'faint' }, DASH);
  }
  return h('span', { class: 'num' }, `${stat.tickets} tickets · ${money(stat.meanCost)} each`);
}

export function unitsCard({ draft, picked, models, stats = {} }, pick) {
  const units = Object.entries(draft?.profiles ?? {}).filter(([, profile]) => isObject(profile));
  const line = (name, cells, key) => {
    const el = h(
      'div',
      { class: (picked ?? null) === name ? 'on' : null, 'data-unit': name ?? 'default' },
      ...cells,
      unitNumbers(stats[key]),
      glyph('chev', 'faint'),
    );
    el.setAttribute('aria-label', `Show the unit ${key} in the pipeline`);
    return opens(el, () => pick(name));
  };
  const rows = [
    line(
      null,
      [
        h('b', { class: 'mono' }, 'default'),
        cell(
          list(draft?.stages)
            .map((s) => s?.id)
            .join(' → '),
          'muted cut',
        ),
        cell('the fallback', 'mono cut'),
        cell('the pipeline as written'),
      ],
      'default',
    ),
    ...units.map(([name, profile]) =>
      line(
        name,
        [
          h('b', { class: 'mono cut' }, name),
          cell(typeof profile.about === 'string' ? profile.about : '', 'muted cut'),
          cell(typeof profile.when === 'string' ? profile.when : `Unit: ${name}`, 'mono cut'),
          cell(unitChanges(profile, models)),
        ],
        name,
      ),
    ),
  ];
  const head = h(
    'div',
    { class: 'head caps' },
    ...['Unit', 'About', 'Picked by', 'Changes', 'Last 30 d', ''].map((text) => h('span', {}, text)),
  );
  return h(
    'section',
    { class: 'card' },
    h(
      'header',
      {},
      h('h2', {}, 'Units'),
      h('span', { class: 'muted num plain' }, String(rows.length)),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted plain small' }, 'A ticket runs with one unit'),
    ),
    h('div', { class: 'ag-rows units' }, head, ...rows),
  );
}
