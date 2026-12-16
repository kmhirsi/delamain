// The settings tabs of the agent inspector: Limits, Permissions and Context. Each control edits one key of the
// run settings of the agent in the pipeline draft and has the path of its key in `data-field`.
//
// A tab takes the view `v` of `agent-editor.mjs`: `agent` (the roster entry), `ctx`, `path` (of the settings),
// `own()` (the settings that the draft holds), `base()` (those a unit inherits), `set(key, value)` and `redraw()`.
import { h, icon } from '../../shell/dom.mjs';
import { action, choice, field, only, textBox, toggle } from './agent-form.mjs';
import {
  AFTER_KEEP,
  AT_CAP,
  DEFAULT_TOOLS,
  MORE_TOOLS,
  parseSetting,
  perRun,
  showSetting,
  thousands,
} from './agent-settings.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const money = (usd) => `$${usd.toFixed(2)}`;
const section = (title, ...parts) => h('section', { class: 'ae-sec' }, h('h3', {}, title), ...parts);

/** The text box of the setting `key`. A unit shows the value it inherits as the placeholder. */
function box(v, key, { unit = null, placeholder = null } = {}) {
  const inherited = showSetting(v.base()[key]);
  return textBox(showSetting(v.own()[key]), {
    unit,
    placeholder: inherited || placeholder,
    set: (text) => v.set(key, parseSetting(key, text)),
  });
}

const at = (v, key) => `${v.path}.${key}`;

/** A choice of the setting `key`. Its first entry is no value: the default, or what the unit inherits. */
function pick(v, key, labels, fallback, redraw = false) {
  const inherited = v.base()[key];
  const none = inherited === undefined ? `${fallback} (default)` : `${labels[inherited] ?? inherited} (inherited)`;
  const set = (value) => {
    v.set(key, value === '' ? undefined : value);
    if (redraw) {
      v.redraw();
    }
  };
  return choice(v.own()[key], [['', none], ...Object.entries(labels)], set);
}

const CAP_HINTS = {
  optimizer:
    'The run is cut and its work is committed. The optimizer splits the ticket, changes its model, or keeps it.',
  climb: 'The run is cut and the ticket climbs one step of the ladder.',
  stop: 'The ticket stops and comes to your Inbox with the reason and the spend.',
  ask: 'The ticket waits, and the Inbox asks you what to do.',
};

/** What the runner does at a cap. An agent that cannot go to the optimizer stops the ticket by default. */
function atCap(v) {
  const { own, base } = { own: v.own(), base: v.base() };
  const fallback = v.selfCapped ? 'stop' : 'optimizer';
  const now = own.atCap ?? base.atCap ?? fallback;
  const labels = Object.fromEntries(Object.entries(AT_CAP).filter(([key]) => !(v.selfCapped && key === 'optimizer')));
  const cannot = v.selfCapped ? ' This agent cannot go to the optimizer.' : '';
  const first = field('The runner', pick(v, 'atCap', labels, AT_CAP[fallback], true), {
    hint: `${CAP_HINTS[now] ?? ''}${cannot}`,
    path: at(v, 'atCap'),
  });
  const second =
    now === 'optimizer'
      ? field('If it keeps it', pick(v, 'afterKeep', AFTER_KEEP, AFTER_KEEP.raise), {
          hint: 'The cap goes to double, once. A second hit stops the ticket and comes to your Inbox.',
          path: at(v, 'afterKeep'),
        })
      : null;
  return section('At a cap', first, second);
}

export function limitsTab(v) {
  const { agent } = v;
  const cost = agent.runs > 0 ? `The mean run of the last 30 days cost ${money(agent.meanCost ?? 0)}. ` : '';
  const compactions = Number.isFinite(agent.compactions)
    ? ` Last 30 days: ${perRun(agent.compactions)} compactions per run.`
    : '';
  return [
    section(
      'Model and Provider',
      h(
        'p',
        { class: 'ae-note' },
        'The model, the effort and the Provider of this agent are set on the Prompt tab. ',
        action('Open the Prompt tab', () => v.show?.('prompt')),
      ),
    ),
    section(
      'Caps per run',
      field('Budget cap', box(v, 'budgetUsd', { unit: 'USD', placeholder: 'none' }), {
        hint: [
          `The run stops at this cost. ${cost}`,
          only('claude', 'stops itself', 'Claude Code stops the run itself at this cost.'),
          ' · ',
          only(
            'antigravity',
            'cut by the runner',
            'Antigravity has no budget of its own: the runner cuts the run at this cost.',
          ),
        ],
        path: at(v, 'budgetUsd'),
      }),
      field('Token cap', box(v, 'tokenCap', { unit: 'tokens', placeholder: 'none' }), {
        hint: 'The runner cuts the run. At a cap says what follows.',
        path: at(v, 'tokenCap'),
      }),
      field('Timeout', box(v, 'timeoutMin', { unit: 'min', placeholder: 'default' }), {
        hint: 'Blank: the timeout of the board config.',
        path: at(v, 'timeoutMin'),
      }),
      field('Attempts', box(v, 'attempts', { placeholder: 'default' }), {
        hint: 'From 1 to 5. Blank: the attempts of the runner.',
        path: at(v, 'attempts'),
      }),
    ),
    atCap(v),
    section(
      'Compaction',
      field('Autocompact at', box(v, 'autocompact', { unit: 'tokens', placeholder: 'default' }), {
        hint: [
          only(
            'claude',
            'claude only',
            'Only Claude Code compacts its context at a size you set. Antigravity ignores this.',
          ),
          ` · auto, or at least 100k.${compactions}`,
        ],
        path: at(v, 'autocompact'),
      }),
    ),
  ];
}

/**
 * A list of the runner for the roster entry `agent`: `value` is the list, or a map of lists by the kind of the
 * agent (`worker`, or `reviewer` for a read-only one). Null when the roster has none, and for the orchestrator.
 */
export function byKind(value, agent) {
  // The lists are those of the swarm agents: the orchestrator, a skill, has its own.
  if (agent?.role === 'orchestrator') {
    return null;
  }
  if (Array.isArray(value)) {
    return value;
  }
  const kind = /read-only/iu.test(agent?.access ?? '') ? 'reviewer' : 'worker';
  return Array.isArray(value?.[kind]) ? value[kind] : null;
}

/** The tools as chips. With no `tools` setting, the chips show what the runner gives. */
function toolChips(v) {
  const own = v.own().tools;
  const defaults = byKind(v.ctx.baseTools, v.agent) ?? DEFAULT_TOOLS;
  const on = new Set(own ?? v.base().tools ?? defaults);
  const all = [...new Set([...defaults, ...DEFAULT_TOOLS, ...MORE_TOOLS, ...on])];
  const chips = all.map((tool) => {
    const flip = () => {
      v.set(
        'tools',
        all.filter((t) => (t === tool ? !on.has(t) : on.has(t))),
      );
      v.redraw();
    };
    return action(tool, flip, { kind: 'ae-tool toggle', size: null });
  });
  for (const [i, chip] of chips.entries()) {
    chip.setAttribute('aria-pressed', String(on.has(all[i])));
  }
  const reset = () => {
    v.set('tools', undefined);
    v.redraw();
  };
  // The way back is always there; it works once a list is set.
  const state = [
    action('Use the default', reset, { disabled: !own }),
    own ? null : h('small', {}, v.base().tools ? 'Inherited from the pipeline.' : 'The default of the runner.'),
  ];
  return h(
    'div',
    { class: 'ae-tools', 'data-field': at(v, 'tools'), role: 'group', 'aria-label': 'Tools' },
    ...chips,
    ...state,
  );
}

/** The rule `rule` with each absolute path cut to its file name, so that it fits its row. */
export const shortRule = (rule) =>
  rule.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s\\/"'()]+[\\/])+(?<file>[^\s\\/"'()]+)/gu, '$<file>');

/** The rules `rules` that nobody can remove, each with a lock. The whole rule is the title of its row. */
const locked = (rules) =>
  h(
    'div',
    { class: 'ae-rules' },
    ...rules.map((rule) => h('div', { title: rule }, icon('lock'), h('span', {}, shortRule(rule)))),
  );

/** The extra rules of the key `key`: each with its remove button, and a box that adds one. */
function ruleList(v, key, title) {
  const rules = list(v.own()[key]);
  const change = (next) => {
    v.set(key, next);
    v.redraw();
  };
  const rows = rules.map((rule) =>
    h(
      'div',
      {},
      h('span', {}, rule),
      action('✕', () => change(rules.filter((r) => r !== rule)), { kind: 'ghost', label: `Remove ${rule}` }),
    ),
  );
  const input = h('input', {
    placeholder: 'Bash(npm run test:*)',
    spellcheck: 'false',
    'aria-label': `New rule: ${title}`,
  });
  const add = () => {
    const rule = input.value.trim();
    if (rule && !rules.includes(rule)) {
      change([...rules, rule]);
    }
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  });
  const inherited = list(v.base()[key]);
  const note = rules.length === 0 && inherited.length > 0 ? h('small', {}, `Inherited: ${inherited.join(', ')}`) : null;
  return h(
    'section',
    { class: 'ae-sec', 'data-field': at(v, key) },
    h('h3', {}, title),
    rules.length > 0 ? h('div', { class: 'ae-rules' }, ...rows) : null,
    note,
    h('div', { class: 'ae-add' }, h('span', { class: 'ae-inp' }, input), action('Add rule', add)),
  );
}

export function permissionsTab(v) {
  const modes = { auto: 'auto', acceptEdits: 'acceptEdits', default: 'default' };
  const deny = byKind(v.ctx.baseDeny, v.agent) ?? [];
  return [
    section(
      'Mode and tools',
      field('Permission mode', pick(v, 'permissionMode', modes, 'Runner mode'), {
        hint: [
          'No one answers a prompt in a run: a call that would ask is refused. ',
          only('antigravity', 'has no modes: only the rules count'),
        ],
        path: at(v, 'permissionMode'),
      }),
      toolChips(v),
      h('small', {}, 'Each tool that is on adds its schema to the context at spawn.'),
    ),
    ruleList(v, 'allow', 'Allowed, this agent only'),
    ruleList(v, 'deny', 'Denied, this agent only'),
    section(
      'Always denied by the runner',
      deny.length > 0 ? locked(deny) : null,
      h('small', {}, 'The base deny list of the runner always stays. No setting takes a rule out of it.'),
    ),
  ];
}

/** The tokens of the first turn, with the bar of its parts when the entry has them. */
function spawnSection(v) {
  const { spawnTokens, spawnParts, runs } = v.agent;
  const known = Number.isFinite(spawnTokens);
  const parts = known && Array.isArray(spawnParts) ? spawnParts : [];
  const bar = h(
    'div',
    { class: 'ae-ctxbar', 'aria-hidden': 'true' },
    ...parts.map(([, tokens]) => h('i', { style: `width:${(tokens / spawnTokens) * 100}%` })),
  );
  const rows = parts.flatMap(([name, tokens]) => [h('span', {}, name), h('b', {}, thousands(tokens))]);
  const note = known
    ? `Mean of the first turn over ${runs} runs. Each turn of the run pays for it again, at the cache price.`
    : 'Not measured yet: no run record has the tokens of its first turn.';
  return h(
    'section',
    { class: 'ae-sec' },
    h(
      'div',
      { class: 'ae-row' },
      h('h3', {}, 'Context at spawn'),
      known ? h('b', {}, `${thousands(spawnTokens)} tokens`) : null,
    ),
    parts.length > 0 ? bar : null,
    parts.length > 0 ? h('div', { class: 'ae-parts' }, ...rows) : null,
    h('small', {}, note),
    Number.isFinite(v.agent.compactions)
      ? field('Compactions per run', h('b', {}, perRun(v.agent.compactions)), {
          hint: 'Mean of the last 30 days.',
          tag: 'div',
        })
      : null,
  );
}

/** The switch list of the MCP servers. With no list, the agent gets the servers of the run. */
function mcpSection(v) {
  const own = v.own().mcp;
  const held = own ?? v.base().mcp;
  const known = [...new Set([...list(v.ctx.mcpServers), ...list(v.base().mcp), ...list(own)])];
  const on = new Set(held ?? known);
  const change = (next) => {
    v.set('mcp', next);
    v.redraw();
  };
  const switches = known.map((name) =>
    toggle(on.has(name), name, {
      hint: 'MCP server',
      set: (state) => change(known.filter((n) => (n === name ? state : on.has(n)))),
    }),
  );
  const input = h('input', { placeholder: 'Name of a server', spellcheck: 'false', 'aria-label': 'New MCP server' });
  const add = () => {
    const name = input.value.trim();
    if (name && !list(own).includes(name)) {
      change([...known.filter((n) => on.has(n)), name]);
    }
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  });
  const note = own
    ? own.length === 0
      ? 'The agent gets no MCP server.'
      : 'The agent gets only these servers.'
    : held
      ? 'Inherited from the pipeline.'
      : 'No list: the agent gets the MCP servers of the run.';
  // The way back is always there; it works once a list is set.
  const state = h(
    'div',
    { class: 'ae-row' },
    h('small', {}, note),
    action('Use the default', () => change(undefined), { disabled: !own }),
  );
  return h(
    'section',
    { class: 'ae-sec', 'data-field': at(v, 'mcp') },
    h('h3', {}, 'MCP servers'),
    ...switches,
    state,
    h('div', { class: 'ae-add' }, h('span', { class: 'ae-inp' }, input), action('Add server', add)),
  );
}

/** The switch of `staticPrompt`. Off removes the key; a unit holds a state that differs from the one it inherits. */
function cacheSection(v) {
  const inherited = v.base().staticPrompt;
  const on = v.own().staticPrompt ?? inherited ?? false;
  const set = (state) => v.set('staticPrompt', state === (inherited ?? false) ? undefined : state);
  return section(
    'Cache',
    toggle(on === true, 'Stable prompt prefix', {
      hint: [
        'Moves the worktree path and git status out of the system prompt, so agents in other worktrees reuse the cache. ',
        only('claude'),
      ],
      set,
      path: at(v, 'staticPrompt'),
    }),
  );
}

export function contextTab(v) {
  return [spawnSection(v), mcpSection(v), cacheSection(v)];
}
