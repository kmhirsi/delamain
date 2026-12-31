import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { usageRecord } from '../stream/stream.mjs';

export const swarmDirOf = (root) => path.join(root, '.claude', 'swarm');

export function appendUsage(dir, record) {
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, 'usage.jsonl'), `${JSON.stringify(record)}\n`);
  return record;
}

export function runRecord({ provider, cfg, stream, role, key = role, ticket = null, model, effort = null, at, wait }) {
  const ctx = { t: (at ?? new Date()).toISOString(), key, ticket, role, model, effort, limitWaitMs: wait ?? 0 };
  return {
    ...usageRecord(stream, ctx, (read, name) => provider.costOf(read, name, cfg)),
    provider: provider.id,
  };
}

export function recordRun(root, { out, stream, usd, dir = swarmDirOf(root), ...run }) {
  const read = stream ?? run.provider.readStream(out ?? '');
  const record = runRecord({ ...run, stream: read });
  return appendUsage(dir, typeof usd === 'number' ? { ...record, costUsd: usd } : record);
}

export function recordQuietly(root, run) {
  if (!root && !run.dir) {
    return null;
  }
  try {
    return recordRun(root, run);
  } catch (error) {
    process.stderr.write(`usage of the ${run.role} run not recorded: ${error.message}\n`);
    return null;
  }
}

const COUNTS = {
  input: 'input_tokens',
  output: 'output_tokens',
  cacheRead: 'cache_read_input_tokens',
  cacheWrite: 'cache_creation_input_tokens',
};

export function usageSince(before, raw) {
  const total = Object.fromEntries(Object.entries(COUNTS).map(([name, field]) => [name, Number(raw?.[field]) || 0]));
  const grew = before && Object.keys(COUNTS).every((name) => total[name] >= before[name]);
  const usage = grew
    ? Object.fromEntries(Object.keys(COUNTS).map((name) => [name, total[name] - before[name]]))
    : total;
  return { total, usage };
}

export function recordTurn(
  root,
  { provider, role, key = role, model = null, effort = null, usd, usage, durationMs, at },
) {
  if (!root) {
    return null;
  }
  try {
    return appendUsage(swarmDirOf(root), {
      t: (at ?? new Date()).toISOString(),
      key,
      ticket: null,
      role,
      model,
      effort,
      costUsd: usd,
      costEstimate: false,
      usage,
      durationMs: durationMs ?? null,
      limitWaitMs: 0,
      rateLimit: null,
      compactions: 0,
      provider,
    });
  } catch (error) {
    process.stderr.write(`usage of the ${role} turn not recorded: ${error.message}\n`);
    return null;
  }
}
