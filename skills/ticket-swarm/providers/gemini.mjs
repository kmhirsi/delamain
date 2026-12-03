// Gemini CLI provider adapter for ticket-swarm: CLI discovery, model mapping, Policy Engine TOML
// generation, role prompt & MCP result-server wiring, worker arguments, stream parsing, and pricing.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run } from '../../update-gh-board/board.mjs';
import { SERVER, TOOL } from '../mcp/report-result-mcp.mjs';
import { AGENT_ALLOW, AGENT_DENY } from './claude.mjs';
import { geminiCostOf, readGeminiStream, readGeminiTranscript } from './gemini-stream.mjs';
import { providerOverride } from './overrides.mjs';

const REPORT_RESULT_MCP = path.resolve(import.meta.dirname, '..', 'mcp', 'report-result-mcp.mjs');

/** Default logical board tier to Gemini CLI model ID mapping. */
export const DEFAULT_GEMINI_MODELS = Object.freeze({
  haiku: 'gemini-2.5-flash-lite',
  sonnet: 'gemini-2.5-flash',
  opus: 'gemini-2.5-pro',
});

/** Nobody reads an agent's text: the runner takes the structured result, and the tool calls show the work. */
const SILENT_RULE = `Output: write no text between or after tool calls. No plans, progress notes, explanations or recaps. Your only output is tool calls and the structured result. Keep each result field short and actionable.`;

const RATE_LIMIT_RE = /\b429\b|RESOURCE_EXHAUSTED|quota|rate[\s_-]?limit|too many requests/iu;

const CLAUDE_TO_GEMINI_TOOL = Object.freeze({
  Bash: 'run_shell_command',
  Read: 'read_file',
  Edit: 'replace',
  Write: 'write_file',
  Grep: 'grep_search',
  Glob: 'glob',
});

const GEMINI_READ_TOOLS = ['read_file', 'list_directory', 'glob', 'grep_search'];
const GEMINI_WRITE_TOOLS = ['write_file', 'replace'];
const KNOWN_GEMINI_TOOLS = new Set([...GEMINI_READ_TOOLS, ...GEMINI_WRITE_TOOLS, 'run_shell_command', TOOL]);
const READ_ONLY_ROLES = new Set(['swarm-reviewer', 'reviewer', 'swarm-optimizer', 'optimizer']);

/** Locate the Gemini CLI binary via `GEMINI_BIN`, `cfg.swarm.geminiBin`, or `PATH`. */
export function findGemini(cfg = {}) {
  const cands = [process.env.GEMINI_BIN, cfg?.swarm?.geminiBin].filter(Boolean);
  try {
    const found = run(process.platform === 'win32' ? 'where' : 'which', ['gemini'])
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    cands.push(...found);
  } catch {
    // Not on PATH: fall through to explicit error.
  }
  const hit = cands.find((c) => c && existsSync(c));
  if (!hit) {
    throw new Error('gemini CLI not found. Set GEMINI_BIN or swarm.geminiBin in board.json.');
  }
  return hit;
}

/** Map a logical ladder tier model name to the Gemini CLI model ID. */
function mapModel(tierModel, cfg) {
  if (!tierModel) {
    return tierModel;
  }
  const override = providerOverride(cfg, geminiProvider.id, 'modelMap', tierModel);
  return override ?? DEFAULT_GEMINI_MODELS[tierModel] ?? tierModel;
}

/** True when `text` reports a Gemini HTTP 429 / RESOURCE_EXHAUSTED / quota / rate-limit error. */
function isRateLimited(text) {
  return Boolean(text) && RATE_LIMIT_RE.test(String(text));
}

/** Commit Co-Authored-By trailer for Gemini CLI runs. */
function coAuthor(tierModel, cfg) {
  const custom = providerOverride(cfg, geminiProvider.id, 'coAuthor', tierModel);
  if (custom) {
    return custom.includes('<') ? `Co-Authored-By: ${custom}` : `Co-Authored-By: ${custom} <noreply@google.com>`;
  }
  const mapped = mapModel(tierModel, cfg);
  return `Co-Authored-By: Gemini (${mapped}) <noreply@google.com>`;
}

/** Parse one Claude-style permission rule (`Bash(git push:*)`, `Read`, or raw command prefix) into a Gemini rule target. */
function parsePermissionRule(entry) {
  if (typeof entry !== 'string') {
    return null;
  }
  const trimmed = entry.trim();
  if (!trimmed) {
    return null;
  }
  const bash = /^Bash\((?<cmd>[\s\S]+)\)$/u.exec(trimmed);
  if (bash) {
    const prefix = bash.groups.cmd.replace(/:\*$/u, '').trim();
    if (!prefix || prefix === '*') {
      return { toolName: 'run_shell_command' };
    }
    return { toolName: 'run_shell_command', commandPrefix: prefix };
  }
  const wrapped = /^(?<tool>[A-Za-z0-9_:-]+)\((?<spec>[\s\S]+)\)$/u.exec(trimmed);
  if (wrapped) {
    const toolName = CLAUDE_TO_GEMINI_TOOL[wrapped.groups.tool] ?? wrapped.groups.tool;
    const spec = wrapped.groups.spec.replace(/:\*$/u, '').trim();
    if (toolName === 'run_shell_command' && spec && spec !== '*') {
      return { toolName, commandPrefix: spec };
    }
    return { toolName };
  }
  if (Object.hasOwn(CLAUDE_TO_GEMINI_TOOL, trimmed)) {
    return { toolName: CLAUDE_TO_GEMINI_TOOL[trimmed] };
  }
  if (KNOWN_GEMINI_TOOLS.has(trimmed) || trimmed.startsWith('mcp__')) {
    return { toolName: trimmed };
  }
  const prefix = trimmed.replace(/:\*$/u, '').trim();
  return prefix ? { toolName: 'run_shell_command', commandPrefix: prefix } : null;
}

/** Format one Gemini Policy Engine `[[rule]]` TOML entry. */
function formatTomlRule({ toolName, commandPrefix, decision, priority }) {
  const lines = ['[[rule]]', `toolName = ${JSON.stringify(toolName)}`];
  if (commandPrefix !== undefined) {
    lines.push(`commandPrefix = ${JSON.stringify(commandPrefix)}`);
  }
  lines.push(`decision = ${JSON.stringify(decision)}`, `priority = ${priority}`);
  return lines.join('\n');
}

/**
 * Translate `AGENT_ALLOW`, `AGENT_DENY`, and repo `swarm.allow` rules into a Gemini Policy Engine TOML ruleset.
 * @param {{ allow?: string[], deny?: string[], readOnly?: boolean }} [options]
 * @returns {string}
 */
export function buildGeminiPolicyToml({ allow = AGENT_ALLOW, deny = AGENT_DENY, readOnly = false } = {}) {
  const rules = [];
  const seen = new Set();

  const pushRule = (rule) => {
    const key = `${rule.decision}|${rule.toolName}|${rule.commandPrefix ?? ''}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    rules.push(rule);
  };

  for (const entry of deny ?? []) {
    const target = parsePermissionRule(entry);
    if (target) {
      pushRule({ ...target, decision: 'deny', priority: 200 });
    }
  }

  if (readOnly) {
    for (const toolName of GEMINI_WRITE_TOOLS) {
      pushRule({ toolName, decision: 'deny', priority: 200 });
    }
  }

  for (const entry of allow ?? []) {
    const target = parsePermissionRule(entry);
    if (target) {
      if (readOnly && GEMINI_WRITE_TOOLS.includes(target.toolName)) {
        continue;
      }
      pushRule({ ...target, decision: 'allow', priority: 100 });
    }
  }

  for (const toolName of GEMINI_READ_TOOLS) {
    pushRule({ toolName, decision: 'allow', priority: 100 });
  }

  if (!readOnly) {
    for (const toolName of GEMINI_WRITE_TOOLS) {
      pushRule({ toolName, decision: 'allow', priority: 100 });
    }
  }

  pushRule({ toolName: TOOL, decision: 'allow', priority: 150 });

  return ['# Generated by delamain ticket-swarm Gemini provider', '', ...rules.map(formatTomlRule), ''].join('\n\n');
}

/** Read the markdown body (without YAML frontmatter) of a role file from `agents/` or `.claude/agents/`. */
function readRolePrompt(root, role) {
  if (!root || !role) {
    return '';
  }
  const names = role.startsWith('swarm-') ? [`${role}.md`] : [`${role}.md`, `swarm-${role}.md`];
  const dirs = [path.join(root, 'agents'), path.join(root, '.claude', 'agents')];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (existsSync(file)) {
        const txt = readFileSync(file, 'utf8');
        const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?<body>[\s\S]*)$/u.exec(txt);
        return (m?.groups.body ?? txt).trim();
      }
    }
  }
  return '';
}

/** Instructions telling the Gemini agent to report its structured result via `report_result`. */
function resultInstruction(schema) {
  const schemaJson = typeof schema === 'string' ? schema : JSON.stringify(schema);
  return [
    `Final step: when your work is complete, you MUST call the \`${TOOL}\` tool (from the \`${SERVER}\` MCP server) with a JSON object matching this schema:`,
    '```json',
    schemaJson,
    '```',
    `If \`${TOOL}\` is unavailable, end your final message with a single \`\`\`json ... \`\`\` block matching the schema.`,
  ].join('\n');
}

/** Combine the role definition, silent-output rule, `report_result` schema instructions, and task prompt. */
export function buildGeminiPrompt({ root, role, prompt, schema } = {}) {
  const parts = [];
  const roleBody = readRolePrompt(root, role);
  if (roleBody) {
    parts.push(roleBody);
  }
  parts.push(SILENT_RULE);
  if (schema !== undefined && schema !== null) {
    parts.push(resultInstruction(schema));
  }
  if (prompt) {
    parts.push(prompt);
  }
  return parts.join('\n\n');
}

/** Load any MCP servers defined in the repo's `.mcp.json` (or explicit `mcpConfig`). */
function readRepoMcpServers(root, mcpConfig) {
  const file = mcpConfig ?? (root ? path.join(root, '.mcp.json') : null);
  if (!file || !existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    const servers = parsed?.mcpServers;
    return servers && typeof servers === 'object' && !Array.isArray(servers) ? servers : {};
  } catch {
    return {};
  }
}

/** Build the Gemini settings object registering repo `.mcp.json` servers and `report-result-mcp.mjs`. */
function buildGeminiSettings({ root, mcpConfig, schemaPath, resultOutPath }) {
  const repoServers = readRepoMcpServers(root, mcpConfig);
  const resultArgs = [REPORT_RESULT_MCP];
  if (schemaPath) {
    resultArgs.push('--schema', schemaPath);
  }
  if (resultOutPath) {
    resultArgs.push('--out', resultOutPath);
  }
  return {
    mcpServers: {
      ...repoServers,
      [SERVER]: {
        command: process.execPath,
        args: resultArgs,
      },
    },
  };
}

/** Build the CLI arguments for a Gemini CLI swarm worker run. */
function workerArgs(ctx = {}) {
  const { root, model, prompt, policyPath, mcpConfig, allowedMcpServers, cfg } = ctx;
  const resolvedModel = model ? mapModel(model, cfg) : undefined;
  const servers = allowedMcpServers ?? [...new Set([...Object.keys(readRepoMcpServers(root, mcpConfig)), SERVER])];
  return [
    '-p',
    prompt ?? '',
    '--output-format',
    'stream-json',
    ...(resolvedModel ? ['--model', resolvedModel] : []),
    ...(policyPath ? ['--policy', policyPath] : []),
    ...(servers.length > 0 ? ['--allowed-mcp-server-names', ...servers] : []),
  ];
}

/** Prepare policy TOML, MCP settings JSON, schema file, result output path, and combined prompt for one Gemini run. */
function prepareRun(ctx = {}) {
  const { root, dir, key, n, role, part, model, prompt, schema, allow, mcpConfig, cfg } = ctx;
  const runDir = path.join(dir, key);
  mkdirSync(runDir, { recursive: true });
  const baseName = [n, String(role ?? 'agent').replace(/^swarm-/u, ''), part].filter(Boolean).join('-');

  const policyPath = path.join(runDir, `${baseName}.policy.toml`);
  const readOnly = READ_ONLY_ROLES.has(role);
  writeFileSync(
    policyPath,
    buildGeminiPolicyToml({ allow: [...AGENT_ALLOW, ...(allow ?? [])], deny: AGENT_DENY, readOnly }),
    'utf8',
  );

  const resultOutPath = path.join(runDir, `${baseName}.result.json`);
  rmSync(resultOutPath, { force: true });

  let schemaPath = null;
  if (schema !== undefined && schema !== null) {
    schemaPath = path.join(runDir, `${baseName}.schema.json`);
    const raw = typeof schema === 'string' ? schema : JSON.stringify(schema, null, 2);
    writeFileSync(schemaPath, raw, 'utf8');
  }

  const settingsObj = buildGeminiSettings({ root, mcpConfig, schemaPath, resultOutPath });
  const settingsPath = path.join(runDir, `${baseName}.gemini-settings.json`);
  writeFileSync(settingsPath, `${JSON.stringify(settingsObj, null, 2)}\n`, 'utf8');

  const allowedMcpServers = Object.keys(settingsObj.mcpServers);
  const args = workerArgs({ root, model, policyPath, mcpConfig, allowedMcpServers, cfg });
  const combinedPrompt = buildGeminiPrompt({ root, role, prompt, schema });

  return {
    args,
    prompt: combinedPrompt,
    env: {
      ...process.env,
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath,
      SWARM_RESULT_OUT: resultOutPath,
    },
    resultOutPath,
  };
}

/** Extract the final `result` event from Gemini CLI stream-json output (`limit` is null: no proactive usage windows). */
function parseStream(text) {
  const { result } = readGeminiStream(text);
  return { result, limit: null };
}

/** Estimate or read the USD cost of a Gemini CLI run, mapping logical board tiers to Gemini model IDs. */
function costOf(stream, model, cfg) {
  return geminiCostOf(stream, mapModel(model, cfg));
}

/** Policy Engine TOML rules for every Gemini agent: the swarm rules plus repo `swarm.allow`. */
function permissionSettings(allow = []) {
  return buildGeminiPolicyToml({ allow: [...AGENT_ALLOW, ...(allow ?? [])], deny: AGENT_DENY });
}

export const geminiProvider = {
  id: 'gemini',
  displayName: 'Gemini CLI',
  models: { ...DEFAULT_GEMINI_MODELS },
  capabilities: {
    proactiveUsage: false,
    interactivePermissions: false,
    nativeJsonSchema: false,
  },
  findBin: findGemini,
  workerArgs,
  prepareRun,
  parseStream,
  readStream: readGeminiStream,
  readTranscript: readGeminiTranscript,
  costOf,
  mapModel,
  isRateLimited,
  coAuthor,
  permissionSettings,
};
