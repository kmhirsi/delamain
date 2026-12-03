// One turn of a plan session (SPEC 5.5): the provider CLI arguments, the run, the read of its stream, and the
// decisions with their status. The session can read the code, but it cannot change the repo or the tracker.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { PLAN_TOOL, SERVER, TOOL } from '../mcp/plan-mcp.mjs';
import { AGENT_DENY } from '../providers/claude.mjs';
import { buildGeminiPolicyToml } from '../providers/gemini.mjs';
import { getProvider } from '../providers/index.mjs';
import { readJson } from '../runner/files.mjs';

const PLAN_MODEL = 'opus';
/** The longest a turn may run. */
const TURN_MS = 30 * 60e3;
export const ID = /^[\w-]{1,64}$/u;
const PLAN_SERVER = { command: process.execPath, args: [path.join(import.meta.dirname, '..', 'mcp', 'plan-mcp.mjs')] };
/** Read-only tools: the code, and the text of an issue. */
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'Bash'];
const ALLOWED = [PLAN_TOOL, 'Read', 'Grep', 'Glob', 'Bash(gh issue view:*)'];
const DENIED = ['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'];
const GEMINI_DENIED = ['Edit', 'Write', ...AGENT_DENY];

/** Load board config for `root`, falling back to raw JSON or `{}` when `board.json` is absent or minimal. */
export function readBoardConfig(root) {
  if (!root) {
    return {};
  }
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

function isPlanTool(name) {
  if (typeof name !== 'string' || !name) {
    return false;
  }
  return name === PLAN_TOOL || name === TOOL || name === `${SERVER}__${TOOL}` || name.endsWith(`__${TOOL}`);
}

/** Each decision gets its status from its answer and the answers of the decisions it depends on. */
export function withStatus(decisions) {
  const settled = new Set(decisions.filter((d) => d.answer !== null).map((d) => d.id));
  const known = new Set(decisions.map((d) => d.id));
  return decisions.map((d) => {
    if (d.answer !== null) {
      return { ...d, status: 'settled' };
    }
    if (d.lookup) {
      return { ...d, status: 'lookup' };
    }
    const open = d.after.some((p) => known.has(p) && !settled.has(p));
    return { ...d, status: open ? 'locked' : 'asking' };
  });
}

/** The ids of the decisions after `ids`: each one that depends on them, also through other decisions. */
export function after(decisions, ids) {
  const found = new Set();
  let next = [...ids];
  while (next.length > 0) {
    const from = new Set(next);
    next = decisions.filter((d) => !found.has(d.id) && d.after.some((p) => from.has(p))).map((d) => d.id);
    for (const id of next) {
      found.add(id);
    }
  }
  return found;
}

export const clear = (decisions, ids) => decisions.map((d) => (ids.has(d.id) ? { ...d, answer: null } : d));
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/** The decision of one question or lookup of the tool input. */
function decisionOf(raw, lookup, round) {
  const found = lookup && typeof raw.answer === 'string' ? raw.answer : null;
  return {
    id: String(raw.id),
    question: String(raw.question ?? raw.text ?? ''),
    recommended: typeof raw.recommended === 'string' ? raw.recommended : null,
    options: strings(raw.options),
    answer: found,
    after: strings(raw.after ?? raw.parents),
    status: 'asking',
    round,
    ...(lookup && { lookup: true }),
  };
}

const asText = (value) => (typeof value === 'string' ? value : '');

/** The ticket draft of the tool input, with each field of the right type; the publish checks its values. */
function draftOf(raw) {
  const tickets = (Array.isArray(raw.tickets) ? raw.tickets : []).map((t) => ({
    id: String(t?.id ?? ''),
    title: asText(t?.title),
    body: asText(t?.body),
    model: asText(t?.model),
    why: asText(t?.why),
    blockedBy: strings(t?.blockedBy),
  }));
  return { title: asText(raw.title), body: asText(raw.body), tickets };
}

/**
 * The session with the rounds of one turn: a question asked again loses its answer. Each decision gets the number
 * of the round that asked it last. The newest draft of a round replaces the one of the session.
 */
export function merge(session, rounds) {
  let { decisions, outline, draft = null } = session;
  for (const round of rounds) {
    const number = Math.max(0, ...decisions.map((d) => d.round ?? 1)) + 1;
    const raws = [
      ...(Array.isArray(round?.questions) ? round.questions : []).map((q) => decisionOf(q, false, number)),
      ...(Array.isArray(round?.lookups) ? round.lookups : []).map((q) => decisionOf(q, true, number)),
    ].filter((d) => ID.test(d.id) && d.question);
    for (const d of raws) {
      const at = decisions.findIndex((old) => old.id === d.id);
      decisions = at === -1 ? [...decisions, d] : decisions.with(at, d);
    }
    if (Array.isArray(round?.outline)) {
      ({ outline } = round);
    }
    if (round?.draft && typeof round.draft === 'object') {
      draft = draftOf(round.draft);
    }
  }
  return { ...session, decisions: withStatus(decisions), outline, draft };
}

/** The tool calls, the provider session id and the result of the stream-json text of a turn. */
export function readStream(text, providerId) {
  const rounds = [];
  let sessionId = null;
  let result = null;
  const allowClaude = !providerId || providerId === 'claude';
  const allowGemini = !providerId || providerId === 'gemini';
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    let value = null;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const sid =
      typeof value?.session_id === 'string'
        ? value.session_id
        : typeof value?.sessionId === 'string'
          ? value.sessionId
          : null;
    if (sid) {
      sessionId = sid;
    }
    if (allowClaude && value?.type === 'assistant') {
      const calls = (value.message?.content ?? []).filter((c) => c?.type === 'tool_use' && isPlanTool(c.name));
      rounds.push(...calls.map((c) => c.input));
    } else if (allowGemini && value?.type === 'tool_use') {
      const name = value.tool_name ?? value.name;
      const input = value.parameters ?? value.input ?? value.args;
      if (isPlanTool(name) && input && typeof input === 'object') {
        rounds.push(input);
      }
    } else if (value?.type === 'result') {
      result = value;
    }
  }
  return { rounds, sessionId, result };
}

/** Write the read-only Gemini Policy Engine TOML and `plan-mcp` settings JSON for a plan turn. */
function prepareGeminiPlan(root) {
  const dir = root ? path.join(root, '.claude', 'swarm', 'plan') : path.join(tmpdir(), 'delamain-swarm-plan');
  mkdirSync(dir, { recursive: true });
  const policyPath = path.join(dir, 'plan.policy.toml');
  writeFileSync(policyPath, buildGeminiPolicyToml({ allow: ALLOWED, deny: GEMINI_DENIED, readOnly: true }), 'utf8');
  const settingsPath = path.join(dir, 'plan.gemini-settings.json');
  writeFileSync(settingsPath, `${JSON.stringify({ mcpServers: { [SERVER]: PLAN_SERVER } }, null, 2)}\n`, 'utf8');
  return { policyPath, settingsPath };
}

/**
 * The CLI arguments of a plan turn for the configured provider. The message goes in on stdin. Only read tools and the
 * `ask` tool run; with no permission prompt, each other call is refused.
 * @param {string | null} sessionId the provider session to resume, or null for a new one
 * @param {object} [cfg] board config selecting the provider and model mapping
 * @param {{ policyPath?: string, provider?: string }} [opts] `provider` is that of the session
 */
export function planArgv(sessionId, cfg, opts) {
  const provider = getProvider(cfg, opts?.provider);
  const model = provider.mapModel(PLAN_MODEL, cfg);
  if (provider.id === 'gemini') {
    const policyPath = opts?.policyPath ?? prepareGeminiPlan(cfg?.root).policyPath;
    return [
      '-p',
      '',
      ...(sessionId ? ['--resume', sessionId] : []),
      '--output-format',
      'stream-json',
      '--model',
      model,
      '--policy',
      policyPath,
      '--allowed-mcp-server-names',
      SERVER,
    ];
  }
  return [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    '--tools',
    READ_TOOLS.join(','),
    '--allowedTools',
    ...ALLOWED,
    '--disallowedTools',
    ...DENIED,
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--mcp-config',
    JSON.stringify({ mcpServers: { [SERVER]: PLAN_SERVER } }),
  ];
}

function providerBin(provider, cfg) {
  try {
    return provider.findBin(cfg);
  } catch {
    // The start then fails with the error of the system (or uses a fake spawn in tests).
    return provider.id;
  }
}

function planEnv(extra = {}) {
  const env = { ...process.env, SWARM_HEADLESS: '1', ...extra };
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

/** Run one provider turn with `message` on stdin; resolves to `{ rounds, sessionId, result }`. */
export async function runTurn({ root, spawn, cfg, provider: asked }, sessionId, message) {
  const resolvedCfg = cfg ?? readBoardConfig(root);
  const provider = getProvider(resolvedCfg, asked);
  const bin = providerBin(provider, resolvedCfg);
  let argv;
  let env;
  if (provider.id === 'gemini') {
    const { policyPath, settingsPath } = prepareGeminiPlan(root);
    argv = planArgv(sessionId, resolvedCfg, { policyPath, provider: provider.id });
    env = planEnv({ GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath });
  } else {
    argv = planArgv(sessionId, resolvedCfg, { provider: provider.id });
    env = planEnv();
  }
  return new Promise((resolve) => {
    let out = '';
    let ended = 0;
    let timer = null;
    const end = () => {
      ended += 1;
      if (ended === 2) {
        clearTimeout(timer);
        resolve(readStream(out, provider.id));
      }
    };
    const options = { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env };
    const child = spawn(bin, argv, options);
    timer = setTimeout(() => {
      child.kill?.();
      resolve(readStream(out, provider.id));
    }, TURN_MS);
    timer.unref?.();
    child.stdout?.on?.('data', (chunk) => {
      out += String(chunk);
    });
    child.stdout?.on?.('end', end);
    child.stderr?.resume?.();
    child.once?.('close', end);
    child.once?.('error', (error) => {
      clearTimeout(timer);
      const errLine = JSON.stringify({ type: 'result', is_error: true, result: error.message });
      resolve(readStream(`${out}\n${errLine}`, provider.id));
    });
    child.stdin?.on?.('error', () => {
      // Provider CLI ended before it read the message: the result tells why.
    });
    child.stdin?.end?.(message);
  });
}
