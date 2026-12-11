// The commands that need the board config but start no run.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { attemptsOf, backupOf, choiceFile, choiceOf } from '../ladder/backup.mjs';
import { demoCommand } from '../demo/demo.mjs';
import { privateDeps } from '../worktrees/deps.mjs';
import { readJson } from '../files.mjs';
import { gc, staleList } from '../worktrees/gc.mjs';
import { opt, REQUEST_FILE } from './options.mjs';
import { pipelineCommand } from '../pipeline/pipeline.mjs';
import { probeUsage } from '../run-files/proc.mjs';
import { getProvider, providerEnv } from '../../providers/index.mjs';
import { usageLine } from '../../agent-streams/usage/usage.mjs';
import { watch, WATCH_MATCH } from './watch.mjs';

const stateDir = (cfg) => path.join(cfg.root, '.claude', 'swarm');

/** The priority and backup of a run, and a change that its runner has not taken yet. */
function choiceLines(cfg, state) {
  const name = ({ priority, backup }) =>
    `priority ${priority}, backup ${backupOf(backup ?? cfg.swarm?.backup ?? false, priority) ?? 'off'}`;
  const request = readJson(choiceFile(stateDir(cfg), state.key));
  const lines = state.provider ? [`  ${name(choiceOf(state))}`] : [];
  return request ? [...lines, `  next attempt: ${name(choiceOf(state, request))}`] : lines;
}

/** One line for each attempt of a ticket that the swarm switched. */
function switchLines(T) {
  const attempts = attemptsOf(T);
  if (!attempts.some((a) => a.at)) {
    return [];
  }
  return attempts.map(({ provider, from, at, why }, i) => {
    const switched = at ? `: switched from ${from} at ${at} (${why})` : '';
    return `    attempt ${i + 1} on ${provider}${switched}`;
  });
}

function status(cfg, [key]) {
  const dir = stateDir(cfg);
  const files = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith('.json') && !REQUEST_FILE.test(f) && (!key || f === `${key}.json`))
    : [];
  for (const f of files) {
    const s = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    if (!s.tickets) {
      continue; // not a run state
    }
    console.log(`${s.key} (base ${s.base})`);
    for (const line of choiceLines(cfg, s)) {
      console.log(line);
    }
    for (const [n, T] of Object.entries(s.tickets)) {
      console.log(
        `  #${n} ${T.phase} rounds=${T.rounds} failures=${T.failures} cost=$${(T.cost || 0).toFixed(2)}${T.reason ? ` (${T.reason})` : ''}${T.provider ? ` provider=${T.provider}` : ''}`,
      );
      for (const line of switchLines(T)) {
        console.log(line);
      }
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
  await watch(cfg, a[0], {
    match: opt(a, '--match', WATCH_MATCH),
    min: Number(opt(a, '--min', '29')),
  });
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
  demo: demoCommand,
  pipeline: pipelineCommand,
};
