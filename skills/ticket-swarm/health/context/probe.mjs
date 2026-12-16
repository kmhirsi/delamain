// A cheap read-only agent run for the health checks: the Provider's cheapest model, no edit tools, a JSON verdict,
// one `usage.jsonl` record, and a verdict cache keyed by what was judged.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider, providerEnv, stdinLine } from '../../providers/index.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { usageRecord } from '../../agent-streams/stream/stream.mjs';
import { configOf } from '../registry/shared.mjs';
import { TIERS } from '../../../update-gh-board/tiers.mjs';

/** The tools of a Claude-like probe run: it reads, it never edits. */
export const READ_TOOLS = 'Read,Grep,Glob';
const DENIED = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit', 'Bash', 'WebFetch', 'WebSearch', 'Task'];
/** The `agy` role whose rules refuse every write. */
const READ_ONLY_ROLE = 'swarm-reviewer';
/** A probe run that takes longer than this is cut. */
const PROBE_TIMEOUT_MS = 5 * 60e3;

const swarmDir = (root) => path.join(root, '.claude', 'swarm');
export const cachePath = (root) => path.join(swarmDir(root), 'health-cache.json');

/** The cheapest model of `provider`: the first of its ladder tiers (`tier1`). */
export function cheapestModel(provider) {
  return provider.models?.[0] ?? TIERS[0];
}

/** The provider adapter of `provider`: an adapter as it is, else the one registered under that id or the config's. */
function adapterOf(provider, cfg) {
  return provider && typeof provider === 'object' ? provider : getProvider(cfg, provider);
}

/** The skills that come with Delamain, for a repo with no copy of its own. */
const BUNDLED = path.join(import.meta.dirname, '..', '..', '..');

/** The text of the skill `skill` of the repo `root`, else of the one that comes with Delamain, or ''. */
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

/** The CLI arguments and the stdin framing of a read-only run of `provider` on `model`. */
export function probeArgs({ provider, root, model, schema, mcp, allow = [], cfg }) {
  if (provider.prepareRun) {
    // `agy`: the reviewer rules refuse each write; no agent definition is written.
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

/** The required keys of `schema` missing in `value`, as an error; null when it matches. */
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

/** The answer of a stream: its structured output, else its result text read as JSON. Throws on no JSON. */
function answerOf(stream) {
  if (stream.structured) {
    return stream.structured;
  }
  const text = stream.resultText.trim();
  const fenced = /^```(?:json)?\s*(?<body>[\s\S]*?)\s*```$/u.exec(text)?.groups.body ?? text;
  return JSON.parse(fenced);
}

/** The verdict of a run: `{ status, detail, findings[] }` from the answer, or a fail with the parse error. */
function verdictOf(r, stream, schema) {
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

/**
 * One cheap read-only run, cached: with `kind`, `id` and `hash` it returns the cached verdict of
 * `<kind>:<id>:<hash>` with no run, else runs and caches the verdict. Without them it always runs. `fresh` runs
 * also with a cached verdict. `allow` names the tools a Claude-like run may call besides the read tools, and `judge`
 * turns the verdict of a run into the one that counts.
 * @param {{ root: string, provider?: unknown, prompt: string, skill?: string, mcp?: string, schema: unknown,
 *   model?: string, timeoutMs?: number, kind?: string, id?: string, hash?: string, cfg?: object, exec?: Function, allow?: string[], fresh?: boolean,
 *   judge?: (ran: { run: any, stream: any, verdict: any }) => any }} options
 * @returns {Promise<{ status: string, detail: string, findings: unknown[], costUsd: number, at: string }>}
 */
export async function cheapRun({ kind, id, hash, ...options }) {
  if (kind === undefined || id === undefined || hash === undefined) {
    return runOnce(options);
  }
  return entryOf(await cachedRun({ kind, id, hash, ...options }));
}

/**
 * One uncached cheap read-only run: `provider` (an adapter or an id; else the config's) on `model` (a ladder tier; the
 * cheapest model by default), with `prompt` (after the text of `skill`) and the JSON `schema`. Appends one
 * `usage.jsonl` record with `role: 'health'` and the model that ran.
 * @returns {Promise<{ status: string, detail: string, findings: unknown[], costUsd: number, at: string }>}
 */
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
  return { ...verdict, costUsd: record.costUsd ?? 0, at };
}

/** The cache key of a verdict: `<kind>:<id>:<content hash>`. */
export const cacheKey = (kind, id, hash) => `${kind}:${id}:${hash}`;

/** The verdict cache of the repo `root`: `{ [key]: { status, detail, findings, costUsd, at } }`. */
export function readCache(root) {
  try {
    const parsed = JSON.parse(readFileSync(cachePath(root), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Store `entry` under `key`; an entry of the same kind and id with another hash goes. */
export function writeCache(root, key, entry) {
  const prefix = key.slice(0, key.lastIndexOf(':') + 1);
  const cache = Object.fromEntries(Object.entries(readCache(root)).filter(([k]) => !k.startsWith(prefix)));
  cache[key] = entry;
  mkdirSync(swarmDir(root), { recursive: true });
  const file = cachePath(root);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(cache, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The verdict entry of a run: only the fields the cache keeps. `read` is there when a `judge` names the files read. */
const entryOf = ({ status, detail, findings, costUsd, at, read }) => ({
  status,
  detail,
  findings,
  costUsd,
  at,
  ...(read && { read }),
});

/**
 * The cached verdict of `<kind>:<id>:<hash>`, else a `cheapRun` whose verdict is cached. `cached` says which.
 * @param {Parameters<typeof cheapRun>[0] & { kind: string, id: string, hash: string }} options
 */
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

/**
 * A `cachedRun` that joins one already running for the same key: one run per key at a time.
 * @returns {(options: Parameters<typeof cachedRun>[0]) => ReturnType<typeof cachedRun>}
 */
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
