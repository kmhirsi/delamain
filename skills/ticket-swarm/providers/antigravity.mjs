// Antigravity CLI (`agy`) provider adapter for ticket-swarm: CLI discovery, worker arguments, per-run
// permission settings, role definitions in the worktree, stream parsing, model mapping and estimated cost.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';
import { clip, streamEvents } from '../runner/stream.mjs';
import { SERVER as ASK_SERVER_NAME } from '../mcp/ask-mcp.mjs';
import { planArgs, preparePlan, readPlanCalls } from './antigravity-plan.mjs';
import { AGENT_ALLOW, AGENT_DENY, ORCH_DENY, agentsJson } from './claude.mjs';
import { providerOverride } from './overrides.mjs';

export const ANTIGRAVITY_ID = 'antigravity';

/** The Gemini model of each ladder model. */
export const MODEL_MAP = { haiku: 'gemini-4-hydrogen', sonnet: 'gemini-4-neon', opus: 'gemini-4-carbon' };

/** Efforts `agy` takes, lowest first, and the highest each model offers. */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MAX_EFFORT = { 'gemini-4-hydrogen': 'xhigh', 'gemini-4-neon': 'xhigh', 'gemini-4-carbon': 'high' };

/** US dollars per million tokens: input, output (thinking included), cached input. */
const PRICE = {
  hydrogen: { input: 1.5, output: 7.5, cacheRead: 0.075 },
  neon: { input: 3, output: 15, cacheRead: 0.15 },
  carbon: { input: 4, output: 20, cacheRead: 0.2 },
};

/** The folder of the role definitions in a worktree; it ignores itself, so no commit takes them. */
const AGENTS_DIR = path.join('.agents', 'agents');

/** Where the official installer puts `agy`: `%LOCALAPPDATA%\agy\bin` on Windows, else `~/.local/bin`. */
function defaultInstall() {
  if (process.platform !== 'win32') {
    return path.join(homedir(), '.local', 'bin', 'agy');
  }
  return process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null;
}

/** Locate `agy`: `AGY_BIN`, `swarm.agyBin`, `PATH`, then the per-user install folder. */
export function findAgy(cfg = {}) {
  const cands = [process.env.AGY_BIN, cfg?.swarm?.agyBin].filter(Boolean);
  try {
    cands.push(run(process.platform === 'win32' ? 'where' : 'which', ['agy']).split(/\r?\n/u)[0]);
  } catch {
    // Not on PATH: the install folder follows.
  }
  cands.push(defaultInstall());
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('agy CLI not found. Set AGY_BIN or swarm.agyBin in board.json to the path of agy.');
  }
  return hit;
}

const escapeRe = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** The command of a Claude `Bash(...)` rule, without its `:*` prefix mark; null for another tool. */
function bashCommand(rule) {
  const m = /^Bash\((?<cmd>.*)\)$/su.exec(rule);
  return m ? m.groups.cmd.replace(/:\*$/u, '') : null;
}

/** A swarm `lock` line with no chaining: `node "<swarm.mjs>" lock -- <command>`. */
const LOCK_LINE = String.raw`node\s[^;&|]*swarm\.mjs"?\slock\s[^;&|]*$`;

/**
 * A deny rule that matches the command anywhere in the line: `*` is any text. A suite entry (`npm ...`) leaves
 * a swarm `lock` line alone: `lock` runs its command for an agent, as it does on Claude.
 */
function denyRule(rule) {
  const cmd = bashCommand(rule);
  if (cmd === null) {
    return rule;
  }
  const re = cmd.split('*').map(escapeRe).join('.*');
  const exempt = cmd.startsWith('npm ') ? `(?!${LOCK_LINE})` : '';
  return `command(regex:${exempt}.*${re}.*)`;
}

/** The shell forms a deny rule also refuses: a shell running the command as its `-c` script. */
const SHELL_FORMS = ['sh -c', 'bash -c', 'bash -lc'];

/** One word of a Bash rule's command as a regex: `*` is any text, every other character is literal. */
const wordRe = (word) => word.split('*').map(escapeRe).join('.*');

/**
 * The rules a deny entry adds to `denyRule`, found by a real `agy` to match word by word:
 * - a git entry also refuses one option before its subcommand: `git -C . push`, `git -c a=b push`, `git --x push`;
 * - every shell command entry also refuses a shell wrapper: `sh -c "git push"`, `bash -c ...`, `bash -lc ...`.
 * Not covered: two options of different kinds (`git -C . -c a=b push`), and other indirections
 * (a script file, a variable). The list is a guard against mistakes, not a sandbox.
 */
function wrappedRules(rule) {
  const cmd = bashCommand(rule);
  if (cmd === null) {
    return [];
  }
  const words = cmd.replace(/:\*$/u, '').split(' ').map(wordRe);
  const rules = [];
  if (words[0] === 'git') {
    const rest = words.slice(1).join(' ');
    for (const option of ['git -C .*', 'git -c .*', 'git --.*']) {
      rules.push(`command(regex:.*${option} ${rest}.*)`);
    }
  }
  // A quoted script is one word for `agy`, so its words are joined with `.+`, never with a space.
  const script = words.join('.+');
  for (const shell of SHELL_FORMS) {
    rules.push(`command(regex:.*${shell} .*${script}.*)`);
  }
  return rules;
}

/** The deny rules of one swarm entry: its `denyRule`, and the rules that reword it. */
function denyRules(rule) {
  return [denyRule(rule), ...wrappedRules(rule)];
}

function allowRule(rule) {
  const cmd = bashCommand(rule);
  return cmd === null ? rule : `command(${cmd})`;
}

/** The roles that only read: `agy` refuses them its file-writing tool. */
const READ_ONLY_ROLES = new Set(['swarm-reviewer', 'swarm-ui-reviewer', 'swarm-optimizer']);

/**
 * The `tools:` list of the definition of `role`: without one, `agy` gives a custom agent no tool at all.
 * It exits 3 on a name it does not know.
 */
function agentTools(role) {
  const writeTools = READ_ONLY_ROLES.has(role)
    ? []
    : ['write_to_file', 'replace_file_content', 'multi_replace_file_content'];
  return [
    'view_file',
    'list_dir',
    'grep_search',
    'find_by_name',
    ...writeTools,
    'run_command',
    'command_status',
    'send_command_input',
    'finish',
  ];
}

/** The message of a tool step that a deny rule refused; other tool errors are not refusals. */
const REFUSED_RE = /Matches user-configured deny rule/u;

/** The `agy` allow and deny rules of agent `role`: the swarm rules, and the repo's own `swarm.allow`. */
export function agyPermissions(role, allow = []) {
  return {
    allow: [...AGENT_ALLOW, ...(allow ?? [])].map(allowRule),
    deny: [...AGENT_DENY.flatMap(denyRules), ...(READ_ONLY_ROLES.has(role) ? ['write_file(*)'] : [])],
  };
}

/** The `--settings` JSON of one run: turbo (sandbox left off), the role's rules. Never written to a file. */
function settingsJson(role, allow) {
  return JSON.stringify({
    toolPermission: 'always-proceed',
    permissions: agyPermissions(role, allow),
  });
}

function permissionSettings(allow = []) {
  return settingsJson(undefined, allow);
}

/** The `agy` rules of the Orchestrator: the repo's own `swarm.allow`, and `ORCH_DENY`. */
export function orchPermissions(allow = []) {
  return { allow: (allow ?? []).map(allowRule), deny: ORCH_DENY.flatMap(denyRules) };
}

/** The `--settings` JSON of an Orchestrator turn: turbo (sandbox left off) and its deny list. */
function orchSettings(cfg) {
  return JSON.stringify({ toolPermission: 'always-proceed', permissions: orchPermissions(cfg?.swarm?.allow) });
}

const ORCH_FLAGS = (cfg) => [
  '--output-format',
  'stream-json',
  '--dangerously-skip-permissions',
  '--settings',
  orchSettings(cfg),
];

/** The CLI arguments of the first Orchestrator turn, in turbo with `ORCH_DENY`; `model` is a ladder model. */
function orchArgs({ prompt, model, cfg }) {
  return ['-p', prompt, '--model', mapModel(model, cfg), ...ORCH_FLAGS(cfg)];
}

/** The CLI arguments of an Orchestrator turn that sends `text` to conversation `sessionId`; it keeps its model. */
function resumeArgs({ sessionId, text, cfg }) {
  // `-p` takes the next argument as its prompt, so the text follows it directly.
  return ['--resume', sessionId, '-p', text, ...ORCH_FLAGS(cfg)];
}

const ASK_SERVER = { command: process.execPath, args: [path.join(import.meta.dirname, '..', 'mcp', 'ask-mcp.mjs')] };

/**
 * Ready an Orchestrator or chat turn: `agy` skips its own question tool in headless mode, so the workspace gets the
 * question tool of `ask-mcp.mjs`. The server reads the key and mode of the turn from its environment.
 */
function prepareOrch({ root }) {
  preparePlan({ root, name: ASK_SERVER_NAME, server: ASK_SERVER });
}

/** The CLI arguments that open conversation `sessionId` in a terminal. */
const terminalArgs = (sessionId) => ['--conversation', sessionId];

/** The folder of the `agy` conversations: one folder per conversation id. */
const sessionsDir = (home = homedir()) => path.join(home, '.gemini', 'antigravity-cli', 'brain');

/** The transcript of conversation `id` in `dir`. */
const sessionFile = (dir, id) => path.join(dir, id, '.system_generated', 'logs', 'transcript.jsonl');

/** Map a ladder model to the Gemini model passed to `agy`. */
function mapModel(tierModel, cfg) {
  return providerOverride(cfg, ANTIGRAVITY_ID, 'modelMap', tierModel) ?? MODEL_MAP[tierModel] ?? tierModel;
}

/** `effort` lowered to the highest `model` offers. */
export function capEffort(effort, model) {
  const max = MAX_EFFORT[model];
  if (!effort || !max) {
    return effort;
  }
  return EFFORTS.indexOf(effort) > EFFORTS.indexOf(max) ? max : effort;
}

const RATE_LIMIT_RE = /quota|resource.?exhausted|rate limit|too many requests|\b429\b/iu;

function isRateLimited(text) {
  return Boolean(text) && RATE_LIMIT_RE.test(String(text));
}

/** A line of `agy usage`: model group, window, percent remaining, reset time, tab-separated. */
const USAGE_LINE_RE = /^Gemini[^\t\n]*\t(?<window>[^\t\n]+)\t(?<left>\d+(?:\.\d+)?)%\t(?<at>[^\t\r\n]+)/gmu;

/** The names `agy` may give its 5-hour window. */
const SHORT_WINDOW_RE = /five.?hour|\b5.?h|session/iu;

/**
 * The `agy usage` text as rate-limit info: each window of the Gemini group; null when it has none.
 * The 5-hour window is named `five_hour`, so it pauses at the configured percent like the Claude one.
 * @returns {import('../runner/usage.mjs').RateLimitInfo | null}
 */
function parseUsage(text) {
  const unifiedWindows = {};
  for (const { groups: g } of String(text).matchAll(USAGE_LINE_RE)) {
    const name = g.window.replace(/(?:limit )?remaining$/iu, '').trim();
    const ms = Date.parse(g.at.trim());
    unifiedWindows[SHORT_WINDOW_RE.test(name) ? 'five_hour' : name.toLowerCase()] = {
      utilization: (100 - Number(g.left)) / 100,
      resetsAt: Number.isNaN(ms) ? undefined : ms / 1000,
    };
  }
  return Object.keys(unifiedWindows).length > 0 ? { unifiedWindows } : null;
}

/** The CLI arguments of one `agy` swarm agent run; the prompt goes on stdin as stream-json. */
function workerArgs(ctx = {}) {
  const { role, model, effort, schema, allow, cfg, agent = role } = ctx;
  const resolved = model ? mapModel(model, cfg) : undefined;
  const capped = capEffort(effort, resolved);
  return [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    ...(agent ? ['--agent', agent] : []),
    ...(resolved ? ['--model', resolved] : []),
    ...(capped ? ['--effort', capped] : []),
    ...(schema === undefined ? [] : ['--json-schema', typeof schema === 'string' ? schema : JSON.stringify(schema)]),
    '--dangerously-skip-permissions',
    '--settings',
    settingsJson(role, allow),
    '--disable-slash-commands',
  ];
}

/** Write the definition of `role` into the worktree `cwd`; false when the repo has none. */
function writeAgent(root, cwd, role, roots = root) {
  if (!root || !cwd || !role || !existsSync(path.join(root, '.claude', 'agents'))) {
    return false;
  }
  const def = JSON.parse(agentsJson(roots))[role];
  if (!def) {
    return false;
  }
  const dir = path.join(cwd, AGENTS_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '.gitignore'), '*\n');
  const tools = agentTools(role)
    .map((tool) => `  - ${tool}\n`)
    .join('');
  const head = `---\nname: ${role}\ndescription: ${JSON.stringify(def.description)}\ntools:\n${tools}---\n`;
  writeFileSync(path.join(dir, `${role}.md`), `${head}\n${def.prompt}\n`);
  return true;
}

/** What `agy` requires of the definition `text` of `role`: the reasons it breaks that, none for a good one. */
function schemaProblems(text, role) {
  const m = /^---\r?\n(?<head>[\s\S]*?)\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(text);
  if (!m) {
    return ['no frontmatter'];
  }
  const { head, body } = m.groups;
  const list = /^tools:[ \t]*\r?\n(?<items>(?:[ \t]+-[^\n]*(?:\n|$))+)/mu.exec(head)?.groups.items ?? '';
  const tools = [...list.matchAll(/-[ \t]+(?<tool>\S+)/gu)].map((hit) => hit.groups.tool);
  const known = new Set(agentTools('swarm-coder'));
  const unknown = tools.filter((tool) => !known.has(tool));
  return [
    /^name:[ \t]*(?<name>\S+)[ \t]*$/mu.exec(head)?.groups.name !== role && `name is not ${role}`,
    !/^description:[ \t]*(?!""\s*$)\S/mu.test(head) && 'no description',
    tools.length === 0 && 'no tools',
    unknown.length > 0 && `unknown tools: ${unknown.join(', ')}`,
    !body.trim() && 'no prompt',
  ].filter(Boolean);
}

/** The errors and warnings of a failed `agy plugin validate --json`; else what the failure says. */
function validationReason(error) {
  try {
    const found = JSON.parse(String(error.stdout)).findings.filter((f) => f.severity !== 'note');
    if (found.length > 0) {
      return found.map((f) => f.message).join(', ');
    }
  } catch {
    // No report: the error text follows.
  }
  return String(error.stderr || error.message).trim();
}

/** Why the definition of `role`, generated into the empty folder `dir`, is not usable; null when it is. */
function definitionProblem(role, dir, { root, generate, validate }) {
  try {
    if (!generate(root, dir, role)) {
      return `no source definition .claude/agents/${role}.md`;
    }
    const plugin = path.join(dir, '.agents');
    const problems = schemaProblems(readFileSync(path.join(plugin, 'agents', `${role}.md`), 'utf8'), role);
    if (problems.length > 0) {
      return problems.join(', ');
    }
    // A version, so `--strict` does not fail on the manifest itself.
    writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ name: role, version: '1.0.0' }));
    validate(plugin);
    return null;
  } catch (error) {
    return validationReason(error);
  }
}

/**
 * Generate the definitions of `roles` of the repo `root` into a temp folder and check each one; no agent runs.
 * `agy agents` only lists, but `agy plugin validate` checks a plugin folder the way the loader reads it, so each
 * definition is validated as a one-agent plugin. It does not check the tool names, so `schemaProblems` does.
 * `run` is `agy` with the given arguments; `generate` takes what `writeAgent` takes.
 * @returns {string[]} `<role>: <reason>` of each bad definition
 */
function checkDefinitions({ root, roles, run: agy, generate = writeAgent }) {
  const temp = mkdtempSync(path.join(tmpdir(), 'delamain-agents-'));
  const validate = (plugin) => agy(['plugin', 'validate', plugin, '--strict', '--json']);
  try {
    return roles.flatMap((role) => {
      const problem = definitionProblem(role, path.join(temp, role), { root, generate, validate });
      return problem ? [`${role}: ${problem}`] : [];
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** One stdin line of `--input-format stream-json`. */
export function stdinLine(text) {
  return `${JSON.stringify({ event: 'user', message: { content: text } })}\n`;
}

/** Ready one agent run: its role definition in the worktree, its arguments, and its stdin. */
function prepareRun(ctx = {}) {
  const agent = writeAgent(ctx.root, ctx.cwd, ctx.role, ctx.agentRoots) ? ctx.role : null;
  return { args: workerArgs({ ...ctx, agent }), prompt: ctx.prompt, input: stdinLine };
}

/** The token counts of an `agy` usage object; cached input comes apart from `input_tokens`. */
function tokens(usage) {
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0, // thinking tokens are part of it
    cacheRead: usage?.cache_read_tokens ?? 0,
    cacheWrite: 0,
  };
}

/** The result fields of a `result` event: nested under `result`, or flat on the event. */
function resultOf(e) {
  return e.result && typeof e.result === 'object' ? e.result : e;
}

/** The step fields of a `step_update` event: nested under `step_update`, or flat on the event. */
function stepOf(e) {
  return e.step_update && typeof e.step_update === 'object' ? e.step_update : e;
}

/** The `result` object of a stream and its last rate-limit info; `agy` streams carry none. */
function parseStream(out) {
  let result = null;
  for (const e of streamEvents(out)) {
    if (e.event === 'result') {
      result = resultOf(e);
    }
  }
  return { result, limit: null };
}

/**
 * What a step says was refused, as `<tool>: <action>`, followed by `(<command line>)` when the action does
 * not already name the whole command; null when no deny rule refused it.
 */
function refusalOf(step) {
  const message = String(step.tool_info?.error?.message ?? '');
  if (step.state !== 'ERROR' || !REFUSED_RE.test(message)) {
    return null;
  }
  const action = /Permission denied for (?<action>.*)\. Matches/su.exec(message)?.groups.action ?? message;
  const command = String(step.tool_info.parameters?.CommandLine ?? '');
  const full = action.includes(command) ? action : `${action} (${command})`;
  return `${step.tool_name}: ${full.replaceAll(/\s*\n\s*/gu, ' ')}`;
}

/** The name a tool step is counted under: an MCP call gets the name Claude gives it, when `agy` says which it is. */
function callName(step) {
  const { ServerName: server, ToolName: tool } = step.tool_info?.parameters ?? {};
  return step.tool_name === 'call_mcp_tool' && server && tool ? `mcp__${server}__${tool}` : step.tool_name;
}

/** The tool calls by name. `calls` holds the name of each call: `agy` sends a tool step again as it goes on. */
function countCalls(calls) {
  const tools = new Map();
  for (const name of calls.values()) {
    tools.set(name, (tools.get(name) ?? 0) + 1);
  }
  return Object.fromEntries(tools);
}

/** What an `agy` stream says so far, in the shape of the Claude `readStream`, and what was refused. */
function readStream(text) {
  let result = null;
  let lastTool = null;
  const refusals = [];
  const calls = new Map();
  const turn = tokens(null);
  for (const e of streamEvents(text)) {
    if (e.event === 'result') {
      result = resultOf(e);
    } else if (e.event === 'step_update') {
      const step = stepOf(e);
      if (step.tool_name) {
        // A step without an index cannot be matched, so each of its lines counts.
        const id = step.step_index === undefined ? calls.size : `${step.step_index}|${step.tool_name}`;
        calls.set(id, callName(step));
        const info = typeof step.tool_info === 'string' ? step.tool_info : JSON.stringify(step.tool_info ?? '');
        lastTool = { name: step.tool_name, target: info.replaceAll(/\s*\n\s*/gu, ' ').slice(0, 100) };
      }
      const refused = refusalOf(step);
      if (refused) {
        refusals.push(refused);
      }
      if (step.usage) {
        const t = tokens(step.usage);
        turn.input += t.input;
        turn.output += t.output;
        turn.cacheRead += t.cacheRead;
      }
    }
  }
  return {
    result,
    structured: result?.structured_output ?? null,
    isError: Boolean(result) && result.status !== 'SUCCESS',
    resultText: String(result?.error ?? result?.response ?? ''),
    costUsd: 0,
    usage: tokens(result?.usage),
    durationMs: typeof result?.duration_seconds === 'number' ? Math.round(result.duration_seconds * 1000) : null,
    denials: [],
    refusals,
    lastTool,
    tools: countCalls(calls),
    rateLimit: null,
    compactions: 0,
    turn,
  };
}

/** The estimated cost of a run in US dollars, from its token counts at the price of the mapped model. */
function costOf(stream, model, cfg) {
  const id = mapModel(model, cfg);
  const price = PRICE[/hydrogen|neon|carbon/u.exec(id)?.[0] ?? 'neon'];
  const hasResult = Boolean(stream.result?.usage);
  const t = hasResult ? stream.usage : stream.turn;
  const usd = (t.input * price.input + t.output * price.output + t.cacheRead * price.cacheRead) / 1e6;
  return { usd, estimate: true };
}

/** The owner's words in a `USER_INPUT` line of a conversation transcript, without what `agy` adds around them. */
function requestOf(content) {
  const text = String(content ?? '');
  return /<USER_REQUEST>(?<request>.*?)<\/USER_REQUEST>/su.exec(text)?.groups.request.trim() ?? text;
}

const said = (t, kind, text) => ({ t, kind, text: clip(String(text)) });
const used = (t, name, input) => ({ t, kind: 'tool', text: name, tool: { name, input } });

/** The lines of `~/.gemini/.../transcript.jsonl`, by their `type`: their messages and whether the turn still runs. */
const DISK_LINES = {
  USER_INPUT: (e, t) => ({ busy: true, messages: [said(t, 'user', requestOf(e.content))] }),
  PLANNER_RESPONSE: (e, t) => {
    const calls = e.tool_calls ?? [];
    const text = e.content ? [said(t, 'assistant', e.content)] : [];
    return { busy: calls.length > 0, messages: [...text, ...calls.map((c) => used(t, c.name, c.args))] };
  },
  GENERIC: (e, t) => ({ busy: true, messages: [said(t, 'result', e.content ?? e.error ?? '')] }),
};

/**
 * Add a `step_update` to `messages`: the text deltas of one step make one message, and a tool step that is
 * sent again replaces itself. `steps` holds the message of each step of the turn.
 */
function addStep(messages, steps, step) {
  const key = `${step.step_index}|${step.tool_name ?? ''}`;
  if (step.tool_name) {
    const message = used(null, step.tool_name, step.tool_info);
    const at = step.step_index === undefined ? undefined : steps.get(key);
    if (at === undefined) {
      steps.set(key, messages.push(message) - 1);
    } else {
      messages[at] = message;
    }
  } else if (step.text_delta) {
    const last = messages.at(-1);
    if (last?.kind === 'assistant' && steps.get('text') === step.step_index) {
      last.text += String(step.text_delta);
    } else {
      messages.push({ t: null, kind: 'assistant', text: String(step.text_delta) });
      steps.set('text', step.step_index);
    }
  }
}

/** The messages of an `agy` stream or of a conversation transcript on disk, for a transcript view. */
function readTranscript(text) {
  let sessionId = null;
  const messages = [];
  const steps = new Map();
  let busy = false;
  for (const e of streamEvents(text)) {
    sessionId = e.conversation_id ?? e.step_update?.conversation_id ?? e.result?.conversation_id ?? sessionId;
    if (e.type === 'user' && typeof e.message?.content === 'string') {
      // The owner's message, as the Web UI writes it into the stream before a turn.
      steps.clear();
      messages.push({ t: e.timestamp ?? null, kind: 'user', text: e.message.content });
    } else if (Object.hasOwn(DISK_LINES, e.type)) {
      const line = DISK_LINES[e.type](e, e.created_at ?? null);
      busy = line.busy;
      messages.push(...line.messages);
    } else if (e.event === 'init') {
      busy = true;
    } else if (e.event === 'step_update') {
      busy = true;
      addStep(messages, steps, stepOf(e));
    } else if (e.event === 'result') {
      busy = false;
      messages.push({ t: null, kind: 'result', text: String(resultOf(e).response ?? resultOf(e).error ?? '') });
    }
  }
  return { sessionId, busy, messages };
}

/** A plan turn's stream, with its result in the shape of the Claude `result` line. */
function readPlanStream(text, { server, tool, model, cfg }) {
  const stream = readStream(text);
  const { result } = stream;
  return {
    ...readPlanCalls(text, server, tool),
    result: result && {
      is_error: stream.isError,
      result: stream.resultText,
      total_cost_usd: costOf(stream, model, cfg).usd,
    },
  };
}

function coAuthor(tier, cfg) {
  const name = providerOverride(cfg, ANTIGRAVITY_ID, 'coAuthor', tier) ?? `Antigravity (${mapModel(tier, cfg)})`;
  return `Co-Authored-By: ${name} <noreply@google.com>`;
}

/** The `{ id, name }` models in the output of `agy models`: lines of an ID, a tab, a name. Null if none. */
export function parseModelList(text) {
  const models = [];
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    if (!line.includes('\t')) {
      continue;
    }
    const [id, ...rest] = line.split('\t');
    const name = rest.join('\t').trim();
    if (id.trim() && name) {
      models.push({ id: id.trim(), name });
    }
  }
  return models.length > 0 ? models : null;
}

/** The models `agy` offers, from `agy models`; null on a non-zero exit, a timeout or output it cannot parse. */
async function listModels({ bin, exec }) {
  try {
    const res = await exec(bin, ['models'], {
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
      timeoutMs: 20_000,
    });
    if (!res || res.timedOut || res.code !== 0) {
      return null;
    }
    return parseModelList(res.out);
  } catch {
    return null;
  }
}

export const antigravityProvider = {
  id: ANTIGRAVITY_ID,
  displayName: 'Antigravity',
  mode: 'turbo',
  models: ['haiku', 'sonnet', 'opus'],
  capabilities: {
    proactiveUsage: true,
    interactivePermissions: false,
    nativeJsonSchema: true,
  },
  findBin: findAgy,
  // Its background updater opens a window, also under `windowsHide`.
  env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  workerArgs,
  prepareRun,
  // The MCP servers of a workspace come from this file only.
  mcpFile: '.agents/mcp_config.json',
  checkDefinitions,
  parseStream,
  readStream,
  readTranscript,
  costOf,
  mapModel,
  listModels,
  isRateLimited,
  probeArgs: ['usage'],
  parseUsage,
  limitProbeArgs: null,
  permissionSettings,
  coAuthor,
  orchArgs,
  resumeArgs,
  prepareOrch,
  terminalArgs,
  sessionsDir,
  sessionFile,
  planArgs,
  planInput: stdinLine,
  preparePlan,
  readPlanStream,
  planTool: (server, tool) => `"${tool}" of the MCP server "${server}"`,
  planShell: false,
};
