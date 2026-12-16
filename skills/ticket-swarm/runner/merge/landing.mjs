import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../files.mjs';

const BEAT_MS = 10e3;

export const landingFile = (root, parent) => path.join(root, '.claude', 'swarm', `p${parent}-landing.json`);

export function readLanding(root, parent) {
  const record = readJson(landingFile(root, parent));
  return record && typeof record === 'object' ? record : null;
}

export function writeLanding(root, parent, patch) {
  const old = readLanding(root, parent);
  const now = new Date().toISOString();
  const moved = ['step', 'state'].some((k) => patch[k] !== undefined && patch[k] !== old?.[k]);
  const record = {
    parent: Number(parent),
    step: null,
    state: null,
    checks: [],
    reason: null,
    ...old,
    ...patch,
    since: moved || !old?.since ? now : old.since,
    beat: now,
  };
  try {
    if (existsSync(root)) {
      const file = landingFile(root, parent);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(record));
      renameSync(`${file}.tmp`, file);
    }
  } catch {}
  return record;
}

export function keepBeat(root, parent) {
  const timer = setInterval(() => writeLanding(root, parent, {}), BEAT_MS);
  return () => clearInterval(timer);
}
