import { refuseAntigravity } from '../private/guards.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { ASK_SERVER, ASK_SERVER_LAUNCH } from '../agent-streams/ask-server/ask-server.mjs';
import { clip, streamEvents } from '../agent-streams/stream/stream.mjs';
import { planArgs, preparePlan, readPlanCalls } from './antigravity-plan.mjs';
import { remoteRules } from './antigravity-remote.mjs';
import { AGENT_ALLOW, AGENT_DENY, ORCH_DENY, agentsJson } from './shared.mjs';
import { onPath } from './find-bin.mjs';
import { providerOverride } from './overrides.mjs';
import { TIERS, tierKey } from '../../update-gh-board/tiers.mjs';

export const ANTIGRAVITY_ID = 'antigravity';

export const MODEL_MAP = { tier1: 'gemini-4-hydrogen', tier2: 'gemini-4-neon', tier3: 'gemini-4-carbon' };

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const AGY_EFFORTS = EFFORTS;
const MAX_EFFORT = { 'gemini-4-hydrogen': 'xhigh', 'gemini-4-neon': 'xhigh', 'gemini-4-carbon': 'high' };

const PRICE = {
  hydrogen: { input: 1.5, output: 7.5, cacheRead: 0.075 },
  neon: { input: 3, output: 15, cacheRead: 0.15 },
  carbon: { input: 4, output: 20, cacheRead: 0.2 },
};

const AGENTS_DIR = path.join('.agents', 'agents');

function defaultInstall() {
  if (process.platform !== 'win32') {
    return path.join(homedir(), '.local', 'bin', 'agy');
  }
  return process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null;
}

export function findAgy(cfg = {}) {
  const cands = [process.env.AGY_BIN, cfg?.swarm?.agyBin].filter(Boolean);
  cands.push(...onPath('agy'), defaultInstall());
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('agy CLI not found. Set AGY_BIN or swarm.agyBin in board.json to the path of agy.');
  }
  return hit;
}

const escapeRe = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function bashCommand(rule) {
  const m = /^Bash\((?<cmd>.*)\)$/su.exec(rule);
  return m ? m.groups.cmd.replace(/:\*$/u, '') : null;
}

const LOCK_LINE = String.raw`node\s[^;&|]*swarm\.mjs"?\slock\s[^;&|]*$`;

const COMMIT_LINE = String.raw`^(?!git\x20commit(?:\x20+(?:[^\s;&|"'\x60$()<>]|"[^"\x60$\\]*"|'[^']*')+)+$)`;
const honest = (cmd) => (/^(?:git|gh|npm) /u.test(cmd) ? COMMIT_LINE : '');

function denyRule(rule) {
  const cmd = bashCommand(rule);
  if (cmd === null) {
    return rule;
  }
  const re = cmd.split('*').map(escapeRe).join('.*');
  const exempt = cmd.startsWith('npm ') ? `(?!${LOCK_LINE})` : '';
  return `command(regex:${honest(cmd)}${exempt}.*${re}.*)`;
}

const SHELL_FORMS = ['sh -c', 'bash -c', 'bash -lc'];

const wordRe = (word) => word.split('*').map(escapeRe).join('.*');

const anyCase = (word) => word.replaceAll(/[a-z]/gu, (letter) => `[${letter.toUpperCase()}${letter}]`);
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|\S+)`;
const OPTIONS = {
  git: String.raw`(?:\s+(?:-[Cc]|--git-dir|--work-tree|--namespace|--config-env)\s+${VALUE}|\s+-\S+)*`,
  gh: String.raw`(?:\s+(?:-R|--repo|--hostname)\s+${VALUE}|\s+-\S+)*`,
  npm: String.raw`(?:\s+(?:-C|-w|--prefix|--workspace)\s+${VALUE}|\s+-\S+)*`,
};
const VERBS = { push: '(?:push|send-pack)' };

const ANY = String.raw`[\s\S]*`;
const WORDS = String.raw`(?:[^\s;&|]+\s+)*`;

function spelledRules(cmd) {
  const [program, verb, ...rest] = cmd.split(' ');
  const options = OPTIONS[program];
  if (!options) {
    return [];
  }
  const start = String.raw`${anyCase(program)}(?:\.[Ee][Xx][Ee]|\.[Cc][Mm][Dd])?["']?${options}\s+["']?`;
  const tail = rest.map((word) =>
    word.startsWith('-') ? String.raw`\s+${WORDS}${escapeRe(word)}` : String.raw`${options}\s+["']?${escapeRe(word)}`,
  );
  const exempt = program === 'npm' ? `(?!${LOCK_LINE})` : '';
  const body = [honest(cmd), exempt, ANY, start, VERBS[verb] ?? escapeRe(verb), ...tail, ANY];
  return [`command(regex:${body.join('')})`];
}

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
      rules.push(`command(regex:${honest(cmd)}.*${option} ${rest}.*)`);
    }
  }
  const script = words.join('.+');
  for (const shell of SHELL_FORMS) {
    rules.push(`command(regex:${honest(cmd)}.*${shell} .*${script}.*)`);
  }
  return [...rules, ...spelledRules(cmd)];
}

function denyRules(rule) {
  return [denyRule(rule), ...wrappedRules(rule)];
}

const denyAll = (rules) => [...rules.flatMap(denyRules), ...remoteRules(COMMIT_LINE)];

function allowRule(rule) {
  const cmd = bashCommand(rule);
  return cmd === null ? rule : `command(${cmd})`;
}

const READ_ONLY_ROLES = new Set(['swarm-reviewer', 'swarm-ui-reviewer', 'swarm-design-reviewer', 'swarm-optimizer']);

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

const REFUSED_RE = /Matches user-configured deny rule/u;

export function agyPermissions(role, allow = []) {
  return {
    allow: [...AGENT_ALLOW, ...(allow ?? [])].map(allowRule),
    deny: [...denyAll(AGENT_DENY), ...(READ_ONLY_ROLES.has(role) ? ['write_file(*)'] : [])],
  };
}

function settingsJson(role, allow) {
  return JSON.stringify({
    toolPermission: 'always-proceed',
    permissions: agyPermissions(role, allow),
  });
}

function permissionSettings(allow = []) {
  return settingsJson(undefined, allow);
}

export const orchDeny = () =>
  denyAll(ORCH_DENY).map((rule) => /^command\(regex:(?<body>.*)\)$/su.exec(rule).groups.body);

function orchPermissions(allow = []) {
  return { allow: (allow ?? []).map(allowRule), deny: denyAll(ORCH_DENY) };
}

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

function orchArgs({ prompt, model, cfg }) {
  refuseAntigravity(cfg?.root);
  return ['-p', prompt, '--model', mapModel(model, cfg), ...ORCH_FLAGS(cfg)];
}

function resumeArgs({ sessionId, text, cfg }) {
  refuseAntigravity(cfg?.root);
  return ['--resume', sessionId, '-p', text, ...ORCH_FLAGS(cfg)];
}

function prepareOrch({ root }) {
  preparePlan({ root, name: ASK_SERVER, server: ASK_SERVER_LAUNCH });
}

const terminalArgs = (sessionId) => ['--conversation', sessionId];

const sessionsDir = (home = homedir()) => path.join(home, '.gemini', 'antigravity-cli', 'brain');

const sessionFile = (dir, id) => path.join(dir, id, '.system_generated', 'logs', 'transcript.jsonl');

function mapModel(tierModel, cfg) {
  return providerOverride(cfg, ANTIGRAVITY_ID, 'modelMap', tierModel) ?? MODEL_MAP[tierKey(tierModel)] ?? tierModel;
}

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

const USAGE_LINE_RE = /^Gemini[^\t\n]*\t(?<window>[^\t\n]+)\t(?<left>\d+(?:\.\d+)?)%\t(?<at>[^\t\r\n]+)/gmu;

const SHORT_WINDOW_RE = /five.?hour|\b5.?h|session/iu;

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

function workerArgs(ctx = {}) {
  refuseAntigravity(ctx.root ?? ctx.cfg?.root);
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

function writeAgent(root, cwd, role, roots = root) {
  if (!root || !cwd || !role) {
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

function validationReason(error) {
  try {
    const found = JSON.parse(String(error.stdout)).findings.filter((f) => f.severity !== 'note');
    if (found.length > 0) {
      return found.map((f) => f.message).join(', ');
    }
  } catch {}
  return String(error.stderr || error.message).trim();
}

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
    writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ name: role, version: '1.0.0' }));
    validate(plugin);
    return null;
  } catch (error) {
    return validationReason(error);
  }
}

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

export function stdinLine(text) {
  return `${JSON.stringify({ event: 'user', message: { content: text } })}\n`;
}

function prepareRun(ctx = {}) {
  const agent = writeAgent(ctx.root, ctx.cwd, ctx.role, ctx.agentRoots) ? ctx.role : null;
  return { args: workerArgs({ ...ctx, agent }), prompt: ctx.prompt, input: stdinLine };
}

function tokens(usage) {
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_tokens ?? 0,
    cacheWrite: 0,
  };
}

function resultOf(e) {
  return e.result && typeof e.result === 'object' ? e.result : e;
}

function stepOf(e) {
  return e.step_update && typeof e.step_update === 'object' ? e.step_update : e;
}

function parseStream(out) {
  let result = null;
  for (const e of streamEvents(out)) {
    if (e.event === 'result') {
      result = resultOf(e);
    }
  }
  return { result, limit: null };
}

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

function callName(step) {
  const { ServerName: server, ToolName: tool } = step.tool_info?.parameters ?? {};
  return step.tool_name === 'call_mcp_tool' && server && tool ? `mcp__${server}__${tool}` : step.tool_name;
}

function countCalls(calls) {
  const tools = new Map();
  for (const name of calls.values()) {
    tools.set(name, (tools.get(name) ?? 0) + 1);
  }
  return Object.fromEntries(tools);
}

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

function costOf(stream, model, cfg) {
  const id = mapModel(model, cfg);
  const price = PRICE[/hydrogen|neon|carbon/u.exec(id)?.[0] ?? 'neon'];
  const hasResult = Boolean(stream.result?.usage);
  const t = hasResult ? stream.usage : stream.turn;
  const usd = (t.input * price.input + t.output * price.output + t.cacheRead * price.cacheRead) / 1e6;
  return { usd, estimate: true };
}

function requestOf(content) {
  const text = String(content ?? '');
  return /<USER_REQUEST>(?<request>.*?)<\/USER_REQUEST>/su.exec(text)?.groups.request.trim() ?? text;
}

const said = (t, kind, text) => ({ t, kind, text: clip(String(text)) });
const used = (t, name, input) => ({ t, kind: 'tool', text: name, tool: { name, input } });

const DISK_LINES = {
  USER_INPUT: (e, t) => ({ busy: true, messages: [said(t, 'user', requestOf(e.content))] }),
  PLANNER_RESPONSE: (e, t) => {
    const calls = e.tool_calls ?? [];
    const text = e.content ? [said(t, 'assistant', e.content)] : [];
    return { busy: calls.length > 0, messages: [...text, ...calls.map((c) => used(t, c.name, c.args))] };
  },
  GENERIC: (e, t) => ({ busy: true, messages: [said(t, 'result', e.content ?? e.error ?? '')] }),
};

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

function readTranscript(text) {
  let sessionId = null;
  const messages = [];
  const steps = new Map();
  let busy = false;
  for (const e of streamEvents(text)) {
    sessionId = e.conversation_id ?? e.step_update?.conversation_id ?? e.result?.conversation_id ?? sessionId;
    if (e.type === 'user' && typeof e.message?.content === 'string') {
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

const isListed = (model, list) => {
  const ids = new Set([model, ...EFFORTS.map((effort) => `${model}-${effort}`)]);
  return list.some((entry) => ids.has(entry.id));
};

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
  models: TIERS,
  capabilities: {
    proactiveUsage: true,
    interactivePermissions: false,
    nativeJsonSchema: true,
  },
  findBin: findAgy,
  env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  workerArgs,
  prepareRun,
  mcpFile: '.agents/mcp_config.json',
  checkDefinitions,
  parseStream,
  readStream,
  readTranscript,
  costOf,
  mapModel,
  listModels,
  isListed,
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
