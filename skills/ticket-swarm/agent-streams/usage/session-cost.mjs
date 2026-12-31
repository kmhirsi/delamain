import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { swarmDirOf } from './ledger.mjs';

const KEPT_MAX = 500;

const fileOf = (root) => path.join(swarmDirOf(root), 'session-cost.json');

function totalsOf(root) {
  try {
    return new Map(JSON.parse(readFileSync(fileOf(root), 'utf8')));
  } catch {
    return new Map();
  }
}

function keep(root, totals) {
  const file = fileOf(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify([...totals].slice(-KEPT_MAX)));
  renameSync(`${file}.tmp`, file);
}

export const costSince = (before, total) => (total >= before ? total - before : total);

export function turnCost(root, { resumed = null, session = null, total }) {
  if (!root || typeof total !== 'number') {
    return total;
  }
  const totals = totalsOf(root);
  const cost = costSince(totals.get(resumed) ?? 0, total);
  const id = session ?? resumed;
  if (id) {
    totals.delete(id);
    totals.set(id, total);
    try {
      keep(root, totals);
    } catch (error) {
      process.stderr.write(`cost of the session not kept: ${error.message}\n`);
    }
  }
  return cost;
}
