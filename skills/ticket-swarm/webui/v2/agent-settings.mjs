// The run settings of one agent in the pipeline draft: `agents.<definition>`, or `profiles.<unit>.settings.
// <definition>` for a unit, and the model and effort of its entry in a stage. No DOM and no Node, so a test can
// import it.
import { unitEdit, unitFlow } from './pipeline-units.mjs';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

/** The agents that cannot hand a capped run to the optimizer. */
export const SELF_CAPPED = new Set(['optimizer', 'merger', 'orchestrator']);

/** The tools an agent gets with no `tools` setting (`AGENT_TOOLS` of `providers/claude.mjs`), then the others. */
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

/**
 * The settings of Contract 1, in the order a form shows them. `kind` says how a typed text becomes the value:
 * `number`, `tokens` (a whole number, `400k` is 400000), `auto` (`auto` or tokens), `choice`, `list` and `flag`.
 */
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

/** A typed count: `400k` and `1.2m` are numbers. A text that is no number stays, so the check can refuse it. */
function count(text) {
  const { digits, scale } = /^(?<digits>\d+(?:\.\d+)?)\s*(?<scale>[km])?$/iu.exec(text)?.groups ?? {};
  if (digits === undefined) {
    return text;
  }
  return scale ? Math.round(Number(digits) * { k: 1e3, m: 1e6 }[scale.toLowerCase()]) : Number(digits);
}

/** The rules of a typed list: one per line or comma. A comma inside brackets is part of its rule. */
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

/** The value of the setting `key` from the typed `text`; undefined for an empty text. */
export function parseSetting(key, text) {
  const typed = String(text ?? '').trim();
  if (typed === '') {
    return undefined;
  }
  const value = (PARSE[kindOf(key)] ?? PARSE.choice)(typed);
  return Array.isArray(value) && value.length === 0 ? undefined : value;
}

/** The text of the value of a setting, as `parseSetting` reads it; empty with no value. */
export function showSetting(value) {
  if (value === undefined || value === null) {
    return '';
  }
  return Array.isArray(value) ? value.join(', ') : String(value);
}

/** The name of the definition of the roster entry `agent`: the key of its settings. */
export const definitionOf = (agent) => agent.definition ?? `swarm-${agent.role}`;

/** The path of the settings of `name` in the pipeline file, as the errors of the check name it. */
export const settingsPath = (name, unit = null) => (unit ? `profiles.${unit}.settings.${name}` : `agents.${name}`);

/** The settings of `name` for all units; an empty object with none. */
export const baseSettings = (draft, name) => (isObject(draft?.agents?.[name]) ? draft.agents[name] : {});

/** The settings of `name` that the draft holds: those of the unit `unit` when one is given. */
export function ownSettings(draft, name, unit = null) {
  const found = unit ? draft?.profiles?.[unit]?.settings?.[name] : draft?.agents?.[name];
  return isObject(found) ? found : {};
}

/** Drops `key` of `holder` when it holds an empty object. */
function prune(holder, key) {
  if (isObject(holder[key]) && Object.keys(holder[key]).length === 0) {
    delete holder[key];
  }
}

/** True for a value that removes its key. An empty `mcp` list stays: it means no server. */
const removes = (key, value) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0 && key !== 'mcp');

/**
 * Sets the setting `key` of the agent `name` in `draft`, in place; with a `unit`, in the settings of that unit.
 * An empty value removes the key, an empty settings object removes the entry of the agent, and an empty map is
 * removed.
 */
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

/** Puts the whole `settings` of the agent `name` in `pipeline`, in place; empty ones remove its entry. */
export function applySettings(pipeline, name, settings) {
  pipeline.agents = isObject(pipeline.agents) ? pipeline.agents : {};
  pipeline.agents[name] = structuredClone(settings ?? {});
  prune(pipeline.agents, name);
  prune(pipeline, 'agents');
}

/**
 * The entries of the agent `name` in the stages, each `{ stage, agent, path }`; `path` is that of the entry in
 * the file. With a `unit`, the entries of the flow of that unit.
 */
export function stageEntries(draft, name, unit = null) {
  const stages = unit ? unitFlow(draft, unit).stages : list(draft?.stages);
  return stages.flatMap((stage, i) =>
    list(stage?.agents).flatMap((agent, k) => {
      const path = unit ? `profiles.${unit}.stages.${stage.id}.agents` : `stages[${i}].agents[${k}]`;
      return agent?.agent === name ? [{ stage, agent, path }] : [];
    }),
  );
}

/**
 * Sets `key` (`model` or `effort`) of each entry of the agent `name` in the stages of `draft`, in place. An
 * undefined value removes the key: the agent then runs at the tier of the ticket. With a `unit`, the change is
 * one of that unit.
 */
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

/** The `name`, `description` and `model` of the frontmatter of a definition text. */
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

/** A mean count per run as a text: `0` for none, else one decimal (`0.4`, `1.0`). */
export const perRun = (n) => (Math.round(n * 10) === 0 ? '0' : n.toFixed(1));

/** An honest guess of the tokens of `text`: one token per 4 characters. */
export const tokenGuess = (text) => Math.round((text ?? '').length / 4);

/** `18200` as `18.2k`; a small count as it is. */
export const thousands = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/u, '')}k` : String(Math.round(n)));
