import { unitEdit, unitFlow } from './pipeline-units.mjs';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

export const SELF_CAPPED = new Set(['optimizer', 'merger', 'orchestrator']);

export const DEFAULT_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Monitor', 'TaskStop'];
export const MORE_TOOLS = ['WebFetch', 'WebSearch', 'NotebookEdit'];

export const PROVIDER_NAMES = { claude: 'Claude Code', antigravity: 'Antigravity' };
export const AT_CAP = {
  optimizer: 'Ask the optimizer',
  climb: 'Climb one step',
  stop: 'Stop the ticket',
  ask: 'Ask me',
};
export const AFTER_KEEP = { raise: 'Double the cap once', stop: 'Stop the ticket' };

export const SETTINGS = [
  { key: 'provider', label: 'Provider', kind: 'choice', values: Object.keys(PROVIDER_NAMES) },
  { key: 'autocompact', label: 'Autocompact at', kind: 'auto', unit: 'tokens' },
  { key: 'budgetUsd', label: 'Budget cap', kind: 'number', unit: 'USD' },
  { key: 'tokenCap', label: 'Token cap', kind: 'tokens', unit: 'tokens' },
  { key: 'timeoutMin', label: 'Timeout', kind: 'tokens', unit: 'min' },
  { key: 'attempts', label: 'Attempts', kind: 'tokens' },
  { key: 'atCap', label: 'At a cap', kind: 'choice', values: Object.keys(AT_CAP) },
  { key: 'afterKeep', label: 'If the optimizer keeps it', kind: 'choice', values: Object.keys(AFTER_KEEP) },
  { key: 'permissionMode', label: 'Permission mode', kind: 'choice', values: ['auto', 'acceptEdits', 'default'] },
  { key: 'tools', label: 'Tools', kind: 'list' },
  { key: 'allow', label: 'Allowed, this agent only', kind: 'list' },
  { key: 'deny', label: 'Denied, this agent only', kind: 'list' },
  { key: 'mcp', label: 'MCP servers', kind: 'list' },
  { key: 'staticPrompt', label: 'Stable prompt prefix', kind: 'flag' },
];

const kindOf = (key) => SETTINGS.find((s) => s.key === key)?.kind;

function count(text) {
  const { digits, scale } = /^(?<digits>\d+(?:\.\d+)?)\s*(?<scale>[km])?$/iu.exec(text)?.groups ?? {};
  if (digits === undefined) {
    return text;
  }
  return scale ? Math.round(Number(digits) * { k: 1e3, m: 1e6 }[scale.toLowerCase()]) : Number(digits);
}

const rules = (text) =>
  text
    .split(/\n|,(?![^()]*\))/u)
    .map((rule) => rule.trim())
    .filter(Boolean);

const PARSE = {
  number: (text) => (Number.isNaN(Number(text)) ? text : Number(text)),
  tokens: count,
  auto: (text) => (text.toLowerCase() === 'auto' ? 'auto' : count(text)),
  choice: (text) => text,
  list: rules,
  flag: (text) => ({ true: true, false: false })[text] ?? text,
};

export function parseSetting(key, text) {
  const typed = String(text ?? '').trim();
  if (typed === '') {
    return undefined;
  }
  const value = (PARSE[kindOf(key)] ?? PARSE.choice)(typed);
  return Array.isArray(value) && value.length === 0 ? undefined : value;
}

export function showSetting(value) {
  if (value === undefined || value === null) {
    return '';
  }
  return Array.isArray(value) ? value.join(', ') : String(value);
}

export const definitionOf = (agent) => agent.definition ?? `swarm-${agent.role}`;

export const settingsPath = (name, unit = null) => (unit ? `profiles.${unit}.settings.${name}` : `agents.${name}`);

export const baseSettings = (draft, name) => (isObject(draft?.agents?.[name]) ? draft.agents[name] : {});

export function ownSettings(draft, name, unit = null) {
  const found = unit ? draft?.profiles?.[unit]?.settings?.[name] : draft?.agents?.[name];
  return isObject(found) ? found : {};
}

function prune(holder, key) {
  if (isObject(holder[key]) && Object.keys(holder[key]).length === 0) {
    delete holder[key];
  }
}

const removes = (key, value) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0 && key !== 'mcp');

export function setSetting(draft, name, key, value, unit = null) {
  if (unit) {
    draft.profiles ??= {};
    draft.profiles[unit] = isObject(draft.profiles[unit]) ? draft.profiles[unit] : {};
  }
  const holder = unit ? draft.profiles[unit] : draft;
  const at = unit ? 'settings' : 'agents';
  holder[at] = isObject(holder[at]) ? holder[at] : {};
  const map = holder[at];
  map[name] = isObject(map[name]) ? map[name] : {};
  if (removes(key, value)) {
    delete map[name][key];
  } else {
    map[name][key] = value;
  }
  prune(map, name);
  prune(holder, at);
  if (unit) {
    prune(draft.profiles, unit);
    prune(draft, 'profiles');
  }
}

export function applySettings(pipeline, name, settings) {
  pipeline.agents = isObject(pipeline.agents) ? pipeline.agents : {};
  pipeline.agents[name] = structuredClone(settings ?? {});
  prune(pipeline.agents, name);
  prune(pipeline, 'agents');
}

export function stageEntries(draft, name, unit = null) {
  const stages = unit ? unitFlow(draft, unit).stages : list(draft?.stages);
  return stages.flatMap((stage, i) =>
    list(stage?.agents).flatMap((agent, k) => {
      const path = unit ? `profiles.${unit}.stages.${stage.id}.agents` : `stages[${i}].agents[${k}]`;
      return agent?.agent === name ? [{ stage, agent, path }] : [];
    }),
  );
}

export function setStageKey(draft, name, key, value, unit = null) {
  const entries = stageEntries(draft, name, unit);
  if (!unit) {
    for (const { agent } of entries) {
      if (value === undefined) {
        delete agent[key];
      } else {
        agent[key] = value;
      }
    }
    return;
  }
  const next = entries.reduce(
    (pipeline, { stage, agent }) =>
      unitEdit(pipeline, unit, { op: 'setAgent', stage: stage.id, role: agent.role, key, value }),
    draft,
  );
  if (next !== draft) {
    for (const old of Object.keys(draft)) {
      delete draft[old];
    }
    Object.assign(draft, next);
  }
}

export function frontmatterOf(text) {
  const block = /^---\r?\n(?<head>[\s\S]*?)\r?\n---/u.exec(text ?? '')?.groups.head ?? '';
  const value = (key) => {
    const found = new RegExp(`^${key}:\\s*(?<value>.*)$`, 'mu').exec(block)?.groups.value.trim() ?? '';
    if (!found.startsWith('"')) {
      return found;
    }
    try {
      return JSON.parse(found);
    } catch {
      return found;
    }
  };
  return { name: value('name'), description: value('description'), model: value('model') };
}

export const perRun = (n) => (Math.round(n * 10) === 0 ? '0' : n.toFixed(1));

export const tokenGuess = (text) => Math.round((text ?? '').length / 4);

export const thousands = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/u, '')}k` : String(Math.round(n)));
