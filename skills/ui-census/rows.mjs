#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { VERDICTS } from './shard.mjs';

export function linesOf(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) {
      continue;
    }
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      out.push({ invalid: trimmed });
    }
  }
  return out;
}

export function checkRows(one, lines) {
  const wanted = new Set(one.items);
  const rows = new Map();
  const unknown = [];
  const invalid = [];
  const missed = [];
  for (const line of lines) {
    if (line.missed) {
      missed.push(line);
    } else if (line.invalid || !line.id) {
      invalid.push(line);
    } else if (!wanted.has(line.id)) {
      unknown.push(line.id);
    } else if (!VERDICTS.includes(line.verdict) || !line.what || (line.verdict === 'duplicate' && !line.sameAs)) {
      invalid.push(line);
    } else {
      rows.set(line.id, line);
    }
  }
  const missing = one.items.filter((id) => !rows.has(id));
  return { rows: [...rows.values()], missing, unknown, invalid, missed };
}

export function checkAll(dir) {
  const { shards } = JSON.parse(readFileSync(path.join(dir, 'shards.json'), 'utf8'));
  const labels = [];
  const retry = [];
  const missed = [];
  let withMisses = 0;
  let answered = 0;
  for (const one of shards) {
    const file = path.join(dir, `${one.id}.rows.jsonl`);
    if (!existsSync(file)) {
      retry.push({ shard: one.id, items: one.items, why: 'no answer' });
      continue;
    }
    answered += 1;
    const result = checkRows(one, linesOf(readFileSync(file, 'utf8')));
    labels.push(...result.rows);
    missed.push(...result.missed.map((line) => ({ shard: one.id, ...line })));
    withMisses += result.missed.length > 0 ? 1 : 0;
    if (result.missing.length > 0) {
      retry.push({
        shard: one.id,
        items: result.missing,
        why: `${result.invalid.length} invalid, ${result.unknown.length} unknown`,
      });
    }
  }
  return { labels, retry, missed, missRate: answered ? withMisses / answered : 0, answered, shards: shards.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = process.argv[2];
  const result = checkAll(dir);
  writeFileSync(path.join(dir, 'labels.json'), `${JSON.stringify(result.labels, null, 2)}\n`);
  writeFileSync(
    path.join(dir, 'retry.json'),
    `${JSON.stringify({ retry: result.retry, missed: result.missed }, null, 2)}\n`,
  );
  console.log(
    JSON.stringify({
      answered: `${result.answered}/${result.shards}`,
      labelled: result.labels.length,
      toRetry: result.retry.reduce((sum, one) => sum + one.items.length, 0),
      missed: result.missed.length,
      missRate: Math.round(result.missRate * 100) / 100,
    }),
  );
  process.exitCode = result.retry.length > 0 ? 1 : 0;
}
