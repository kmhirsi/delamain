// The assistant of the Agents view: `POST /agents/assist` runs one read-only Claude turn per message. Claude
// returns an agent definition with its run settings, or a unit, through the `propose` tool. The server checks
// the proposal and gives it back with its errors. It writes nothing: the page keeps a proposal with the routes
// that exist.
import { spawn as nodeSpawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SERVER, TOOL } from '../../mcp/agent-mcp.mjs';
import { DEFAULT_PROVIDER } from '../../providers/overrides.mjs';
import { readLines } from '../../runner/files.mjs';
import { EFFORTS, MODELS } from '../../runner/ladder/ladder.mjs';
import { defErrors, isObject } from '../../runner/pipeline/pipeline-schema.mjs';
import { pipelineText } from '../../runner/pipeline/pipeline-text.mjs';
import { loadPipeline, validatePipeline } from '../../runner/pipeline/pipeline.mjs';
import { definitionErrors, definitionFile, TEXT_MAX } from './webui-agent-file.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { ID, readBoardConfig, runTurn } from '../plan/webui-plan-turn.mjs';
import { roster } from '../model/webui-roster.mjs';

/** The longest an assistant turn may run. */
const TURN_MS = 10 * 60e3;
const MESSAGE_MAX = 20_000;
const KINDS = new Set(['agent', 'unit']);
const UNIT_NAME = /^[a-z][a-z0-9-]*$/u;
/** The `propose` tool of a turn, as `runTurn` takes it. */
const PROPOSE = {
  server: SERVER,
  tool: TOOL,
  command: { command: process.execPath, args: [path.join(import.meta.dirname, '../..', 'mcp', 'agent-mcp.mjs')] },
};
/** The agents whose capped run cannot go to the optimizer. */
const SELF_CAPPED = new Set(['swarm-optimizer', 'swarm-merger', 'orchestrator']);

/** The run settings of an agent (`agents.<definition name>` of the pipeline file), each with its meaning. */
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

/**
 * What is wrong with the run settings `settings` of the agent `name`: an unknown key, or a wrong value. An
 * empty list: they are valid.
 * @param {string} name
 * @param {unknown} settings
 * @returns {string[]}
 */
export function settingsErrors(name, settings) {
  if (!isObject(settings)) {
    return ['settings: must be an object'];
  }
  const { autocompact, budgetUsd, atCap } = settings;
  const own = [];
  // The schema checker does not read these two rules.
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

/** The errors of the proposed agent `{ name, text, settings }`; `target` is the agent it changes, if any. */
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

/** The errors of the proposed unit: those the pipeline has with it and does not have without it. */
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

/**
 * What the checks of the server say about `proposal`: the field rules of a definition file and of the run
 * settings for an agent, the pipeline check with the unit in a copy of the pipeline for a unit.
 * @param {string} root
 * @param {{ kind: 'agent', name: string, text: string, settings: object } |
 *   { kind: 'unit', name: string, unit: object }} proposal
 * @param {{ kind?: string, target?: string }} [asked] the kind and the target of the request
 * @returns {string[]}
 */
export function proposalErrors(root, proposal, { kind = proposal.kind, target } = {}) {
  const wrong = proposal.kind === kind ? [] : [`The proposal is ${proposal.kind === 'unit' ? 'a unit' : 'an agent'}.`];
  const found = proposal.kind === 'unit' ? unitErrors(root, proposal, target) : agentErrors(root, proposal, target);
  return [...wrong, ...found];
}

/** The proposal of the tool input `raw`, with each part of the right type; null when it is none. */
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
  `  " #") and "model" (one of ${MODELS.join(', ')}). The model there fixes nothing: the pipeline entry does.`,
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
  `  ${MODELS.join(', ')}) and "effort" (one of ${EFFORTS.join(', ')}); a model there is fixed.`,
  '- Roles are unique over all stages and are not "base" or "merge". Each agent has a definition file. A unit',
  '  leaves an agent in each work and review stage.',
];

const settingsRules = () => [
  'RUN SETTINGS OF AN AGENT (every key is optional; a missing key is the default of the runner; no other key',
  'is valid; model and effort are not settings, their home is the entry of the agent in a stage):',
  ...Object.entries(SETTINGS).map(([key, meaning]) => `- ${key}: ${meaning}`),
];

const minutes = (ms) => `${(ms / 60e3).toFixed(1)} min`;

/** One line of the agent list: the name, the description and the numbers of the last 30 days. */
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

/** The roles of the repo with their numbers of the 30 days up to `now`, for the active Provider. */
function rolesOf(root, now) {
  const usage = readLines(path.join(root, '.claude', 'swarm', 'usage.jsonl'));
  const provider = readBoardConfig(root)?.swarm?.provider || DEFAULT_PROVIDER;
  return roster({ root, usage, history: [], now, provider }).roles;
}

/** The pipeline in use as the text of the file; the error text when it cannot be read. */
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

/** The text of the target: the whole definition file with its run settings, or the unit object. */
function targetText(root, kind, target) {
  if (kind === 'unit') {
    return [`THE UNIT ${target} NOW:`, JSON.stringify(loadPipeline(root).profiles[target], null, 2)];
  }
  const { file, full } = definitionFile(root, target);
  let settings = {};
  try {
    settings = loadPipeline(root).agents?.[target] ?? {};
  } catch {
    // The pipeline text above says what is wrong with the file.
  }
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

/**
 * The message of one turn. The first turn of a session (`first`) gets the task, the rules, the pipeline, the
 * agents with their numbers and the target; a later turn has them in its session.
 * @param {{ root: string, kind: 'agent' | 'unit', target?: string, message: string, draft?: object, first: boolean,
 *   now?: Date }} options
 */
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

/** The request body with each field checked; throws a refusal for a wrong one. */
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

/** A refusal when the pipeline in use at `root` has no unit `name`. */
function unitFound(root, name) {
  const { profiles } = loadPipeline(root);
  return isObject(profiles) && isObject(profiles[name]) ? {} : { error: `No unit has the name ${name}.`, status: 404 };
}

/** The answer text of a turn; throws when the turn failed. */
function replyOf({ result, timedOut }) {
  const failed = !result || result.is_error || result.status === 'error' || result.status === 'failed' || result.error;
  const text = typeof result?.result === 'string' ? result.result.trim() : '';
  if (failed && timedOut) {
    throw new AssistError(502, 'The turn took too long and was stopped.');
  }
  if (failed) {
    const detail = text || result?.error?.message || (typeof result?.error === 'string' ? result.error : '');
    throw new AssistError(502, `The turn failed${detail ? `: ${detail.slice(0, 300)}` : ''}.`);
  }
  return text;
}

/**
 * One turn of the assistant. `id` of the answer is the session, to send with the next message. `proposal` is
 * the last one of the turn, or null when the turn only asks or answers; `errors` is what the checks say about
 * it; `cost` is the cost of the turn in dollars. Nothing is written to the repo.
 * @param {{ root: string, spawn?: Function, ms?: number, now?: Date }} context
 * @param {{ id?: string, kind: 'agent' | 'unit', target?: string, message: string, draft?: object }} body
 * @returns {Promise<{ id: string | null, reply: string, proposal: object | null, errors: string[], cost: number }>}
 */
export async function assist({ root, spawn = nodeSpawn, ms = TURN_MS, now }, body) {
  const { id, kind, target, message, draft } = requestOf(root, body);
  const text = assistMessage({ root, kind, target, message, draft, first: id === undefined, now });
  const turn = await runTurn({ root, spawn, ms, provider: 'claude', tool: PROPOSE }, id ?? null, text);
  const answer = replyOf(turn);
  const proposal = turn.rounds.map((raw) => proposalOf(raw)).findLast(Boolean) ?? null;
  return {
    id: turn.sessionId ?? id ?? null,
    reply: answer,
    proposal,
    errors: proposal ? proposalErrors(root, proposal, { kind, target }) : [],
    cost: Number(turn.result?.total_cost_usd) || 0,
  };
}

/** The handler of `POST /agents/assist`. One turn runs at a time for each session. */
export function assistRoute({ root, spawn }) {
  /** The sessions whose turn runs now. */
  const running = new Set();
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const body = await readBody(req);
      const session = typeof body?.id === 'string' ? body.id : null;
      if (session && running.has(session)) {
        reply(res, 409, { error: 'A turn of this session still runs.' });
        return;
      }
      if (session) {
        running.add(session);
      }
      try {
        reply(res, 200, await assist({ root, spawn }, body));
      } finally {
        running.delete(session);
      }
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
