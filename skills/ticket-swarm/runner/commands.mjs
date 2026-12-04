// The commands that need the board config but start no run.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { privateDeps } from './deps.mjs';
import { gc, staleList } from './gc.mjs';
import { opt, REQUEST_FILE } from './options.mjs';
import { pipelineCommand } from './pipeline.mjs';
import { probeUsage } from './proc.mjs';
import { getProvider, providerEnv } from '../providers/index.mjs';
import { usageLine } from './usage.mjs';
import { watch, WATCH_MATCH } from './watch.mjs';

const stateDir = (cfg) => path.join(cfg.root, '.claude', 'swarm');

function status(cfg, [key]) {
  const dir = stateDir(cfg);
  const files = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith('.json') && !REQUEST_FILE.test(f) && (!key || f === `${key}.json`))
    : [];
  for (const f of files) {
    const s = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    console.log(`${s.key} (base ${s.base})`);
    for (const [n, T] of Object.entries(s.tickets)) {
      console.log(
        `  #${n} ${T.phase} rounds=${T.rounds} failures=${T.failures} cost=$${(T.cost || 0).toFixed(2)}${T.reason ? ` (${T.reason})` : ''}`,
      );
    }
  }
}

async function usage(cfg) {
  const provider = getProvider(cfg);
  if (!provider.capabilities?.proactiveUsage || !provider.probeArgs) {
    console.log(`Provider "${provider.displayName}" does not support proactive usage checks.`);
    return;
  }
  const bin = provider.findBin(cfg);
  console.log(usageLine(await probeUsage(bin, provider.probeArgs, provider.parseUsage, providerEnv(provider))));
}

async function watchRun(cfg, a) {
  if (!a[0]) {
    throw new Error('watch needs a run key, like p115');
  }
  await watch(cfg, a[0], { match: opt(a, '--match', WATCH_MATCH), min: Number(opt(a, '--min', '29')) });
}

function collect(cfg, a) {
  if (a.includes('--json')) {
    // The Web UI reads the items: a JSON list removes nothing.
    console.log(JSON.stringify(staleList(cfg)));
    return;
  }
  for (const line of gc(cfg, { dry: a.includes('--dry'), only: opt(a, '--only') })) {
    console.log(line);
  }
}

export const COMMANDS = {
  status,
  usage,
  watch: watchRun,
  gc: collect,
  deps: privateDeps,
  pipeline: pipelineCommand,
};
