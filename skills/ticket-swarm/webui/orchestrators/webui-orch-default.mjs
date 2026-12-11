// The switch of the default Provider of a repo, which the orchestrator settings make: the runs, orchestrators and
// Plan sessions that ran on the old default keep it.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configPath } from '../../../update-gh-board/board.mjs';
import { DEFAULT_PROVIDER, listProviders } from '../../providers/index.mjs';
import { listFiles, readJson } from '../../runner/interface-files.mjs';
import { pinSessions } from '../plan/webui-plan.mjs';

/** Move the flat `swarm.modelMap` and `swarm.coAuthor` to Provider `old`; its own keys win. */
function scopeOverrides(swarm, old) {
  for (const kind of ['modelMap', 'coAuthor']) {
    if (swarm[kind] !== undefined) {
      const own = Object.entries(swarm.providers?.[old]?.[kind] ?? {}).filter(([, value]) => value !== null);
      const merged = { ...swarm[kind], ...Object.fromEntries(own) };
      swarm.providers = { ...swarm.providers, [old]: { ...swarm.providers?.[old], [kind]: merged } };
      delete swarm[kind];
    }
  }
}

/** A run or Orchestrator record saved with no Provider ran on the default `old`: it keeps it. */
function pinRecords(root, old) {
  const runs = path.join(root, '.claude', 'swarm');
  for (const dir of [runs, path.join(runs, 'orch')]) {
    for (const name of listFiles(dir).filter((f) => /^(?:p\d+(?:-catchup)?|t\d+(?:-\d+)*)\.json$/u.test(f))) {
      const file = path.join(dir, name);
      const record = readJson(file);
      if (record && !record.provider) {
        writeFileSync(file, JSON.stringify({ ...record, provider: old }, null, 2));
      }
    }
  }
}

/** Make `id` the `swarm.provider` of the board config of repo `root`; throws on an unknown id. */
export function setDefaultProvider(root, id, { home } = {}) {
  if (!listProviders().includes(id)) {
    throw new Error(`The provider must be one of ${listProviders().join(', ')}.`);
  }
  const file = configPath(root);
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const swarm = { ...cfg.swarm };
  const old = swarm.provider || DEFAULT_PROVIDER;
  if (old !== id) {
    scopeOverrides(swarm, old);
    pinRecords(root, old);
    pinSessions({ home, root, provider: old });
  }
  writeFileSync(file, `${JSON.stringify({ ...cfg, swarm: { ...swarm, provider: id } }, null, 2)}\n`);
}
