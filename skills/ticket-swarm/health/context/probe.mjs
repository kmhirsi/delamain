import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider, providerEnv, stdinLine } from '../../providers/index.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { configOf } from '../registry/shared.mjs';
import { TIERS } from '../../../update-gh-board/tiers.mjs';

export const READ_TOOLS = 'Read,Grep,Glob';
const DENIED = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit', 'Bash', 'WebFetch', 'WebSearch', 'Task'];
const READ_ONLY_ROLE = 'swarm-reviewer';
const PROBE_TIMEOUT_MS = 5 * 60e3;

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
export const cachePath = (root) => path.join(swarmDir(root), 'health-cache.json');

export function cheapestModel(provider) {
  return provider.models?.[0] ?? TIERS[0];
}

function adapterOf(provider, cfg) {
  return provider && typeof provider === 'object' ? provider : getProvider(cfg, provider);
}

const BUNDLED = path.join(import.meta.dirname, '..', '..', '..');

export function skillText(root, skill) {
  if (!skill) {
    return '';
  }
  for (const file of [
    path.join(root, 'skills', skill, 'SKILL.md'),
    path.join(root, '.claude', 'skills', skill, 'SKILL.md'),
    path.join(BUNDLED, skill, 'SKILL.md'),
  ]) {
    if (existsSync(file)) {
      return readFileSync(file, 'utf8');
    }
  }
  return '';
}

export function probeArgs({ provider, root, model, schema, mcp, allow = [], cfg }) {
  if (provider.prepareRun) {
    return {
      args: provider.workerArgs({ root, role: READ_ONLY_ROLE, agent: null, model, schema, cfg }),
      input: stdinLine,
    };
  }
  const settings = JSON.stringify({ permissions: { allow, deny: DENIED } });
  return {
    args: provider.workerArgs({
      root,
      model,
      schema,
      permissionMode: 'default',
      settings,
      tools: READ_TOOLS,
      agents: '',
      mcpConfig: mcp ?? '',
      cfg,
    }),
    input: (text) => text,
  };
}

function schemaError(value, schema) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'The answer is no JSON object.';
  }
  const s = typeof schema === 'string' ? JSON.parse(schema) : (schema ?? {});
  const missing = (s.required ?? []).filter((k) => !Object.hasOwn(value, k));
  if (missing.length > 0) {
    return `The answer lacks ${missing.join(', ')}.`;
  }
  for (const [k, prop] of Object.entries(s.properties ?? {})) {
    if (Object.hasOwn(value, k) && Array.isArray(prop?.enum) && !prop.enum.includes(value[k])) {
      return `The answer's ${k} "${value[k]}" is none of ${prop.enum.join(', ')}.`;
    }
  }
  return null;
}

function answerOf(stream) {
  if (stream.structured) {
    return stream.structured;
  }
  const text = stream.resultText.trim();
  const fenced = /^```(?:json)?\s*(?<body>[\s\S]*?)\s*```$/u.exec(text)?.groups.body ?? text;
  return JSON.parse(fenced);
}

function verdictOf(r, stream, schema) {
  if (r.stopped) {
    return { status: 'fail', detail: 'The run was stopped.', findings: [] };
  }
  if (r.timedOut) {
    return { status: 'fail', detail: 'The probe run timed out.', findings: [] };
  }
  let answer;
  try {
    answer = answerOf(stream);
  } catch (error) {
    return { status: 'fail', detail: error.message, findings: [] };
  }
  const bad = schemaError(answer, schema);
  if (bad) {
    return { status: 'fail', detail: bad, findings: [] };
  }
  return {
    ...answer,
    status: answer.status ?? (stream.isError ? 'fail' : 'pass'),
    detail: answer.detail ?? '',
    findings: Array.isArray(answer.findings) ? answer.findings : [],
  };
}

export async function cheapRun({ kind, id, hash, ...options }) {
  if (kind === undefined || id === undefined || hash === undefined) {
    return runOnce(options);
  }
  return entryOf(await cachedRun({ kind, id, hash, ...options }));
}

async function runOnce(options) {
  const { root, provider, prompt, skill, mcp, schema, allow, judge, cfg = configOf(root), exec = sh } = options;
  const adapter = adapterOf(provider, cfg);
  const model = options.model ?? cheapestModel(adapter);
  const { args, input } = probeArgs({ provider: adapter, root, model, schema, mcp, allow, cfg });
  const text = [skillText(root, skill), prompt].filter(Boolean).join('\n\n');
  const bin = adapter.findBin(cfg);
  const r = await exec(bin, args, {
    cwd: root,
    input: input(text),
    timeoutMs: options.timeoutMs ?? PROBE_TIMEOUT_MS,
    env: providerEnv(adapter, undefined),
    onOut: options.onOut,
    signal: options.signal,
  });
  const stream = adapter.readStream(r.out ?? '');
  const at = new Date().toISOString();
  const record = {
    ...usageRecord(
      stream,
      { t: at, key: 'health', ticket: null, role: 'health', model, effort: null, limitWaitMs: 0 },
      (s, m) => adapter.costOf(s, m, cfg),
    ),
    provider: adapter.id,
  };
  mkdirSync(swarmDir(root), { recursive: true });
  appendFileSync(path.join(swarmDir(root), 'usage.jsonl'), `${JSON.stringify(record)}\n`);
  const read = verdictOf(r, stream, schema);
  const verdict = judge ? judge({ run: r, stream, verdict: read }) : read;
  const { usage, durationMs, tools } = record;
  return {
    ...verdict,
    costUsd: record.costUsd ?? 0,
    at,
    usage,
    durationMs,
    tools: tools ?? {},
    stopped: Boolean(r.stopped),
  };
}

export const cacheKey = (kind, id, hash) => `${kind}:${id}:${hash}`;

export function readCache(root) {
  try {
    const parsed = JSON.parse(readFileSync(cachePath(root), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeCache(root, key, entry) {
  const prefix = key.slice(0, key.lastIndexOf(':') + 1);
  const cache = Object.fromEntries(Object.entries(readCache(root)).filter(([k]) => !k.startsWith(prefix)));
  cache[key] = entry;
  mkdirSync(swarmDir(root), { recursive: true });
  const file = cachePath(root);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(cache, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

const entryOf = ({ status, detail, findings, costUsd, at, read }) => ({
  status,
  detail,
  findings,
  costUsd,
  at,
  ...(read && { read }),
});

export async function cachedRun({ kind, id, hash, fresh = false, ...options }) {
  const key = cacheKey(kind, id, hash);
  const hit = fresh ? null : readCache(options.root)[key];
  if (hit) {
    return { ...hit, key, cached: true };
  }
  const entry = entryOf(await runOnce(options));
  writeCache(options.root, key, entry);
  return { ...entry, key, cached: false };
}

export function probeRunner(run = cachedRun) {
  const running = new Map();
  return (options) => {
    const key = `${path.resolve(options.root)}|${cacheKey(options.kind, options.id, options.hash)}`;
    if (!running.has(key)) {
      running.set(
        key,
        run(options).finally(() => running.delete(key)),
      );
    }
    return running.get(key);
  };
}
