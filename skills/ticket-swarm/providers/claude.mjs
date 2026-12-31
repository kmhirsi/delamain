import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { agentFiles } from '../agent-streams/agent-files/agent-files.mjs';
import { ASK_SERVER, ASK_SERVER_LAUNCH, PROMPT_TOOL } from '../agent-streams/ask-server/ask-server.mjs';
import { costOf as streamCost, readStream, readTranscript, turnState } from '../agent-streams/stream/stream.mjs';
import { LIMIT_PROBE_ARGS, PROBE_ARGS, parseStream } from '../agent-streams/usage/usage.mjs';
import { onPath } from './find-bin.mjs';
import { providerOverride } from './overrides.mjs';
import { isExcused, commandOf } from '../private/command-rules.mjs';
import { ORCHESTRATOR, WORKER } from '../private/guard-kinds.mjs';
import { withAgentGuard } from '../private/guards.mjs';
import { TIERS, tierKey } from '../../update-gh-board/tiers.mjs';
import { AGENT_ALLOW, AGENT_DENY, AGENT_TOOLS, ORCH_DENY, SELF, agentsJson } from './shared.mjs';

export { AGENT_ALLOW, AGENT_DENY, AGENT_TOOLS, ORCH_DENY, SELF, agentsJson };

export function permissionSettings(allow = []) {
  return JSON.stringify({ permissions: { allow: [...AGENT_ALLOW, ...allow], deny: AGENT_DENY } });
}

function extensionBins(exe) {
  const ext = path.join(homedir(), '.vscode', 'extensions');
  if (!existsSync(ext)) {
    return [];
  }
  return readdirSync(ext)
    .filter((d) => d.startsWith('anthropic.claude-code-'))
    .toSorted()
    .toReversed()
    .map((d) => path.join(ext, d, 'resources', 'native-binary', exe));
}

export function findClaude(cfg = {}) {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const cands = [process.env.CLAUDE_BIN, cfg?.swarm?.claudeBin].filter(Boolean);
  cands.push(...onPath('claude'), ...extensionBins(exe), path.join(homedir(), '.local', 'bin', exe));
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('claude CLI not found. Set CLAUDE_BIN or swarm.claudeBin in board.json.');
  }
  return hit;
}

const RATE_LIMIT_RE = /hit your .*limit|usage limit reached|(?:5-hour|session|weekly|opus) limit reached/iu;

export const MODEL_MAP = { tier1: 'haiku', tier2: 'sonnet', tier3: 'opus' };

function mapModel(tierModel, cfg) {
  return providerOverride(cfg, claudeProvider.id, 'modelMap', tierModel) ?? MODEL_MAP[tierKey(tierModel)] ?? tierModel;
}

const costOf = (stream, model, cfg) => streamCost(stream, mapModel(model, cfg));

function isRateLimited(text) {
  return Boolean(text) && RATE_LIMIT_RE.test(String(text));
}

const guarded = (root, settings) => JSON.stringify(withAgentGuard(root, JSON.parse(settings), WORKER));

function definitionOf(roots, role) {
  const found = roots && agentFiles(roots).size > 0 ? JSON.parse(agentsJson(roots)) : {};
  return found[role] ? JSON.stringify({ [role]: found[role] }) : null;
}

function workerArgs(ctx = {}) {
  const {
    root,
    role,
    model,
    effort,
    schema,
    permissionMode = 'auto',
    settings,
    agentSettings,
    allow,
    tools = AGENT_TOOLS,
    agents,
    mcpConfig,
    cfg,
    agentRoots = root,
  } = ctx;
  const resolvedModel = model ? mapModel(model, cfg) : undefined;
  const agentsArg = agents ?? definitionOf(agentRoots, role);
  const settingsArg = guarded(root, settings ?? agentSettings ?? permissionSettings(allow));
  const mcp = mcpConfig ?? (root ? path.join(root, '.mcp.json') : null);
  return [
    '-p',
    ...(agentsArg ? ['--agents', agentsArg] : []),
    ...(role ? ['--agent', role] : []),
    ...(resolvedModel ? ['--model', resolvedModel] : []),
    ...(effort ? ['--effort', effort] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    ...(schema === undefined ? [] : ['--json-schema', typeof schema === 'string' ? schema : JSON.stringify(schema)]),
    '--permission-mode',
    permissionMode,
    '--permission-prompts',
    'none',
    '--settings',
    settingsArg,
    '--tools',
    tools,
    '--disable-slash-commands',
    '--strict-mcp-config',
    ...(mcp && existsSync(mcp) ? ['--mcp-config', mcp] : []),
  ];
}

const STREAM_FLAGS = ['--output-format', 'stream-json', '--verbose'];
const ASK_FLAGS = [
  '--permission-prompt-tool',
  PROMPT_TOOL,
  '--mcp-config',
  JSON.stringify({ mcpServers: { [ASK_SERVER]: ASK_SERVER_LAUNCH } }),
];
export const ORCH_MODES = ['default', 'acceptEdits', 'auto'];

export function permissionModeOf(cfg) {
  const wanted = cfg?.swarm?.autoMode === true ? 'auto' : (cfg?.swarm?.permissionMode ?? 'auto');
  return ORCH_MODES.includes(wanted) ? wanted : 'default';
}

const ORCH_LIST = ORCH_DENY.filter((entry) => !isExcused(commandOf(entry)));

const sizeFlags = (window) => (Number.isInteger(window) ? ['--autocompact', String(window)] : []);

function permissionFlags(cfg) {
  const own = { permissions: { allow: cfg?.swarm?.allow ?? [], deny: ORCH_LIST } };
  const settings = JSON.stringify(withAgentGuard(cfg?.root, own, ORCHESTRATOR));
  return ['--permission-mode', permissionModeOf(cfg), '--settings', settings, ...sizeFlags(cfg?.chatSize)];
}

function orchArgs({ prompt, model, cfg }) {
  const resolved = (this?.mapModel ?? mapModel)(model, cfg);
  return ['-p', prompt, ...STREAM_FLAGS, '--model', resolved, ...permissionFlags(cfg), ...ASK_FLAGS];
}

function resumeArgs({ sessionId, text, cfg }) {
  return ['-p', '--resume', sessionId, text, ...STREAM_FLAGS, ...permissionFlags(cfg), ...ASK_FLAGS];
}

function liveArgs({ sessionId, model, cfg }) {
  const resolved = model ? (this?.mapModel ?? mapModel)(model, cfg) : null;
  return [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--replay-user-messages',
    ...(resolved ? ['--model', resolved] : []),
    ...permissionFlags(cfg),
    ...ASK_FLAGS,
  ];
}

export function inputLine(text, images = []) {
  const content = [
    { type: 'text', text },
    ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })),
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

export function controlLine(request, id = randomUUID()) {
  return `${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`;
}

export const interruptLine = () => controlLine({ subtype: 'interrupt' });

export function modeLine(mode) {
  if (![...ORCH_MODES, 'plan'].includes(mode)) {
    throw new Error(`Unknown permission mode: ${mode}`);
  }
  return controlLine({ subtype: 'set_permission_mode', mode });
}

export const modelLine = (model) => controlLine({ subtype: 'set_model', model });

export const closeLine = '{"swarm":"close"}\n';

export { turnState };

export function projectDir(home, root) {
  return path.join(home, '.claude', 'projects', root.replaceAll(/[^a-zA-Z0-9]/gu, '-'));
}

const sessionsDir = (home, root) => projectDir(home, root);

const sessionFile = (dir, id) => path.join(dir, `${id}.jsonl`);

const PLAN_READ_TOOLS = ['Read', 'Grep', 'Glob', 'Bash'];
const PLAN_ALLOWED = ['Read', 'Grep', 'Glob', 'Bash(gh issue view:*)'];
const PLAN_DENIED = ['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'];

function planArgs({ sessionId, model, effort, planTool, moreTools = [], mcpServers, window }) {
  return [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    ...(effort ? ['--effort', effort] : []),
    ...sizeFlags(window),
    '--tools',
    PLAN_READ_TOOLS.join(','),
    '--allowedTools',
    planTool,
    ...moreTools,
    ...PLAN_ALLOWED,
    '--disallowedTools',
    ...PLAN_DENIED,
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--mcp-config',
    JSON.stringify({ mcpServers }),
  ];
}

export const claudeProvider = {
  id: 'claude',
  displayName: 'Claude Code',
  models: TIERS,
  capabilities: {
    proactiveUsage: true,
    interactivePermissions: true,
    nativeJsonSchema: true,
    liveInput: true,
    runningCost: true,
  },
  findBin: findClaude,
  env: {},
  workerArgs,
  parseStream,
  readStream,
  readTranscript,
  costOf,
  mapModel,
  isRateLimited,
  probeArgs: PROBE_ARGS,
  limitProbeArgs: LIMIT_PROBE_ARGS,
  permissionSettings,
  orchArgs,
  resumeArgs,
  liveArgs,
  sessionsDir,
  sessionFile,
  planArgs,
  planTool: (server, tool) => `mcp__${server}__${tool}`,
  planShell: true,
};
