import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SERVER, TOOL } from '../../mcp/agent-mcp.mjs';
import { DEFAULT_PROVIDER, claudeProvider } from '../../providers/index.mjs';
import {
  readLines,
  defErrors,
  isObject,
  pipelineText,
  loadPipeline,
  validatePipeline,
} from '../../runner/interface-files.mjs';
import { EFFORTS, TIERS } from '../../runner/interface-ladder.mjs';
import { definitionErrors, definitionFile, TEXT_MAX } from './webui-agent-file.mjs';
import { ID, readBoardConfig, runTurn, sessionRoute, turnText } from '../plan/webui-plan-turn.mjs';
import { roster } from '../model/webui-roster.mjs';

const TURN_MS = 10 * 60e3;
const MESSAGE_MAX = 20_000;
const KINDS = new Set(['agent', 'unit']);
const UNIT_NAME = /^[a-z][a-z0-9-]*$/u;
const PROPOSE = {
  server: SERVER,
  tool: TOOL,
  command: { command: process.execPath, args: [path.join(import.meta.dirname, '../..', 'mcp', 'agent-mcp.mjs')] },
};
const SELF_CAPPED = new Set(['swarm-optimizer', 'swarm-merger', 'orchestrator']);

export const SETTINGS = {
  provider: '"claude" or "antigravity". The Provider of this agent. Missing: the Provider of the run.',
  autocompact: '"auto" or an integer of 100000 or more. The autocompact window in tokens.',
  budgetUsd: 'A number above 0. The cost cap of one run, in dollars.',
  tokenCap: 'An integer above 0. The token cap of one run.',
  timeoutMin: 'An integer above 0. The timeout of one run, in minutes.',
  attempts: 'An integer from 1 to 5. The attempts of one run.',
  atCap:
    '"optimizer", "climb", "stop" or "ask". What the runner does when a run reaches a cap (budget, tokens or ' +
    'timeout). The default is "optimizer"; for the optimizer, the merger and the orchestrator it is "stop", and ' +
    '"optimizer" is not valid.',
  afterKeep:
    '"raise" or "stop". When the optimizer says keep: raise the cap once to double (the default), or stop the ' +
    'ticket.',
  permissionMode: '"default", "acceptEdits" or "auto". The permission mode of the Claude CLI.',
  tools: 'A list of texts. The tools the agent gets.',
  allow: 'A list of texts. Extra allow rules.',
  deny: 'A list of texts. Extra deny rules. The base deny list of the runner always stays.',
  mcp: 'A list of texts. The MCP servers the agent gets, by name.',
  staticPrompt: 'true or false. Leaves the dynamic sections out of the system prompt, for a better cache.',
};

class AssistError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AssistError';
    this.status = status;
  }
}

const errorLine = (e) => `${e.field}: ${e.message}`;

export function settingsErrors(name, settings) {
  if (!isObject(settings)) {
    return ['settings: must be an object'];
  }
  const { autocompact, budgetUsd, atCap } = settings;
  const own = [];
  if (autocompact !== undefined && autocompact !== 'auto' && !(Number.isInteger(autocompact) && autocompact >= 1e5)) {
    own.push('settings.autocompact: must be "auto" or an integer of 100000 or more');
  }
  if (budgetUsd !== undefined && !(Number.isFinite(budgetUsd) && budgetUsd > 0)) {
    own.push('settings.budgetUsd: must be a number above 0');
  }
  if (atCap === 'optimizer' && SELF_CAPPED.has(name)) {
    own.push(`settings.atCap: "${name}" cannot go to the optimizer: use "climb", "stop" or "ask"`);
  }
  return [...defErrors('agentSettings', settings, 'settings').map(errorLine), ...own];
}

function agentErrors(root, { name, text, settings }, target) {
  const errors = [...definitionErrors(name, text), ...settingsErrors(name, settings)];
  if (target && name !== target) {
    errors.push(`The proposal must keep the name ${target}.`);
  }
  if (!target && typeof name === 'string' && !definitionFile(root, name).error) {
    errors.push(`An agent definition ${name} exists already.`);
  }
  return errors;
}

function unitErrors(root, { name, unit }, target) {
  if (!UNIT_NAME.test(name)) {
    return ['The name of a unit is a small letter, then small letters, digits or "-".'];
  }
  if (target && name !== target) {
    return [`The proposal must keep the name ${target}.`];
  }
  let pipeline;
  try {
    pipeline = loadPipeline(root);
  } catch (error) {
    return [error.message];
  }
  const profiles = isObject(pipeline.profiles) ? pipeline.profiles : {};
  if (!target && Object.hasOwn(profiles, name)) {
    return [`A unit ${name} exists already.`];
  }
  const before = new Set(validatePipeline(pipeline, root).map(errorLine));
  const withUnit = { ...structuredClone(pipeline), profiles: { ...structuredClone(profiles), [name]: unit } };
  return validatePipeline(withUnit, root)
    .map(errorLine)
    .filter((line) => !before.has(line));
}

export function proposalErrors(root, proposal, { kind = proposal.kind, target } = {}) {
  const wrong = proposal.kind === kind ? [] : [`The proposal is ${proposal.kind === 'unit' ? 'a unit' : 'an agent'}.`];
  const found = proposal.kind === 'unit' ? unitErrors(root, proposal, target) : agentErrors(root, proposal, target);
  return [...wrong, ...found];
}

function proposalOf(raw) {
  if (!isObject(raw) || typeof raw.name !== 'string') {
    return null;
  }
  const name = raw.name.trim();
  if (raw.kind === 'unit') {
    return { kind: 'unit', name, unit: isObject(raw.unit) ? raw.unit : {} };
  }
  if (raw.kind !== 'agent') {
    return null;
  }
  const text = typeof raw.text === 'string' ? raw.text.replaceAll('\r\n', '\n').slice(0, TEXT_MAX + 1) : '';
  return { kind: 'agent', name, text, settings: raw.settings === undefined ? {} : raw.settings };
}

const AGENT_RULES = [
  'RULES OF AN AGENT DEFINITION FILE (.claude/agents/<name>.md):',
  '- The name is "swarm-", a letter, then small letters, digits or "-".',
  '- The file starts with a frontmatter block between two "---" lines, with one "key: value" per line.',
  '- The frontmatter has "name" (the same name), "description" (one line; in double quotes when it has ": " or',
  `  " #") and "model" (one of ${TIERS.map((t) => claudeProvider.mapModel(t)).join(', ')}, the Claude Code names of the`,
  '  tiers). The model there fixes nothing: the pipeline entry does.',
  '- Below the frontmatter comes the prompt of the agent: what it does, then its rules as a list.',
  '- A read-only agent says "Read-only." in its description.',
  '- Read a definition file of the repo for the form before you write one.',
];

const UNIT_RULES = [
  'RULES OF A UNIT (an entry of "profiles" of the pipeline file; docs/PIPELINE.md, section 3.5):',
  '- The name is a small letter, then small letters, digits or "-". A ticket picks the unit with a line',
  '  "Unit: <name>".',
  '- "about": the hint of the unit picker, one sentence. "when": a ticket label or the start of a line of the',
  '  ticket text that picks the unit; optional.',
  '- "remove": roles the unit removes. "drop": ids of gates or review stages it removes; work, merge and land',
  '  cannot be dropped.',
  '- "add": a list of { "after": <stage id>, "stage": { ... } }, a gates or review stage put after a stage',
  '  between merge and land.',
  '- "agents": { <stage id>: [ ... ] }, agents appended to a work or review stage.',
  '- "stages": { <stage id>: { ... } }, settings that replace those of a stage; not "id" or "kind".',
  '- "ladder": keys of the pipeline ladder the unit replaces (models, efforts, softFailsPerTier, pin).',
  '- "settings": { <agent definition name>: { ... } }, the run settings of an agent in this unit.',
  `- A worker entry is { role, agent, owns }, a reviewer entry { role, agent }. Each can set "model" (one of`,
  `  ${TIERS.join(', ')}) and "effort" (one of ${EFFORTS.join(', ')}); a model there is fixed.`,
  '- Roles are unique over all stages and are not "base" or "merge". Each agent has a definition file. A unit',
  '  leaves an agent in each work and review stage.',
];

const settingsRules = () => [
  'RUN SETTINGS OF AN AGENT (every key is optional; a missing key is the default of the runner; no other key',
  'is valid; model and effort are not settings, their home is the entry of the agent in a stage):',
  ...Object.entries(SETTINGS).map(([key, meaning]) => `- ${key}: ${meaning}`),
];

const minutes = (ms) => `${(ms / 60e3).toFixed(1)} min`;

function agentLine(r) {
  const numbers =
    r.runs > 0
      ? [
          `${r.runs} runs`,
          `mean ${minutes(r.meanMs)}`,
          `mean $${r.meanCost.toFixed(2)}`,
          `${r.compactions.toFixed(1)} compactions per run`,
          r.spawnTokens === null ? null : `${Math.round(r.spawnTokens)} tokens at spawn`,
        ]
          .filter(Boolean)
          .join(', ')
      : 'no run';
  return `- ${r.definition} (${r.access}): ${r.description || 'no description'} [last 30 days: ${numbers}]`;
}

function rolesOf(root, now) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  const provider = readBoardConfig(root)?.swarm?.provider || DEFAULT_PROVIDER;
  return roster({ root, usage, history: [], now, provider }).roles;
}

function pipelineOf(root) {
  try {
    return pipelineText(loadPipeline(root));
  } catch (error) {
    return error.message;
  }
}

const TASKS = {
  agent: (target) =>
    target
      ? `Change the agent definition ${target}. Propose the whole file again, with its run settings.`
      : 'Make a new agent definition, with its run settings when it needs one that is not the default.',
  unit: (target) => (target ? `Change the unit ${target}. Propose the whole unit again.` : 'Make a new unit.'),
};

function targetText(root, kind, target) {
  if (kind === 'unit') {
    return [`THE UNIT ${target} NOW:`, JSON.stringify(loadPipeline(root).profiles[target], null, 2)];
  }
  const { file, full } = definitionFile(root, target);
  let settings = {};
  try {
    settings = loadPipeline(root).agents?.[target] ?? {};
  } catch {}
  return [
    `THE FILE ${file} NOW:`,
    readFileSync(full, 'utf8').slice(0, TEXT_MAX),
    '',
    `THE RUN SETTINGS OF ${target} NOW:`,
    JSON.stringify(settings, null, 2),
  ];
}

const draftText = (draft) => [
  'THE DRAFT (the last proposal, as the owner edited it; start from it and keep the edits):',
  JSON.stringify(draft, null, 2),
  '',
];

export function assistMessage({ root, kind, target, message, draft, first, now = new Date() }) {
  const tail = [...(draft ? draftText(draft) : []), 'MESSAGE OF THE OWNER:', message];
  if (!first) {
    return tail.join('\n');
  }
  return [
    'You help the owner of this repo set up the agents of its ticket swarm, from the Agents view of the Web UI.',
    'You are read-only: you can read the repo, and you change nothing.',
    `Give each proposal with the tool mcp__${SERVER}__${TOOL}, never as text: the Web UI shows it in a canvas,`,
    'checks it, and the owner keeps it or asks for a change. Always propose the whole thing, not a part.',
    'Answer in text, with no tool call, only when you cannot propose without an answer of the owner.',
    'After the call, say in one or two short plain sentences what you propose and why. Use no em dash.',
    '',
    `TASK: ${TASKS[kind](target)}`,
    '',
    ...AGENT_RULES,
    '',
    ...settingsRules(),
    '',
    ...UNIT_RULES,
    '',
    'THE PIPELINE NOW (docs/agents/pipeline.json as the runner reads it; with no file, the default):',
    pipelineOf(root),
    'THE AGENTS NOW:',
    ...rolesOf(root, now).map((r) => agentLine(r)),
    '',
    ...(target ? [...targetText(root, kind, target), ''] : []),
    ...tail,
  ].join('\n');
}

function requestOf(root, body) {
  const { id, kind, target, message, draft } = isObject(body) ? body : {};
  if (!KINDS.has(kind)) {
    throw new AssistError(400, 'The kind is agent or unit.');
  }
  if (typeof message !== 'string' || !message.trim() || message.length > MESSAGE_MAX) {
    throw new AssistError(400, `Send a message of at most ${MESSAGE_MAX} characters.`);
  }
  if (id !== undefined && (typeof id !== 'string' || !ID.test(id))) {
    throw new AssistError(400, 'The id is not the id of a session.');
  }
  if (draft !== undefined && !isObject(draft)) {
    throw new AssistError(400, 'The draft is a proposal object.');
  }
  if (target !== undefined) {
    if (typeof target !== 'string' || !target) {
      throw new AssistError(400, 'The target is the name of an agent or a unit.');
    }
    const found = kind === 'agent' ? definitionFile(root, target) : unitFound(root, target);
    if (found.error) {
      throw new AssistError(found.status, found.error);
    }
  }
  return { id, kind, target, message: message.trim(), draft };
}

function unitFound(root, name) {
  const { profiles } = loadPipeline(root);
  return isObject(profiles) && isObject(profiles[name]) ? {} : { error: `No unit has the name ${name}.`, status: 404 };
}

export async function assist({ root, spawn = nodeSpawn, ms = TURN_MS, now }, body) {
  const { id, kind, target, message, draft } = requestOf(root, body);
  const text = assistMessage({ root, kind, target, message, draft, first: id === undefined, now });
  const turn = await runTurn(
    { root, spawn, ms, provider: 'claude', tool: PROPOSE, role: 'agent-editor' },
    id ?? null,
    text,
  );
  const answer = turnText(turn);
  const proposal = turn.rounds.map((raw) => proposalOf(raw)).findLast(Boolean) ?? null;
  return {
    id: turn.sessionId ?? id ?? null,
    reply: answer,
    proposal,
    errors: proposal ? proposalErrors(root, proposal, { kind, target }) : [],
    cost: Number(turn.result?.total_cost_usd) || 0,
  };
}

export const assistRoute = ({ root, spawn }) => sessionRoute(async (body) => assist({ root, spawn }, body));
