import { gateMsOf } from './pick.mjs';
import { listMachines, readRunLog, repoKey, trialOf } from './store.mjs';

const GROWN = 1.5;

export function suiteFit(cwd, home) {
  let repo;
  try {
    repo = repoKey(cwd);
  } catch {
    return [];
  }
  const runs = readRunLog(home);
  return listMachines(home).flatMap((machine) => {
    const own = machine.repos?.[repo];
    const last = runs.findLast((r) => r.machine === machine.id && r.repo === repo && r.kind === 'gate');
    const trial = trialOf(machine.id, home);
    const late = (trial?.late === true && trial.repo === repo) || last?.result === 'timeout';
    if (!own && !late) {
      return [];
    }
    const ms = gateMsOf(machine, repo, runs);
    const grown = Number.isFinite(own?.gateMs) && ms > own.gateMs * GROWN;
    return [{ name: machine.name, ms, joinedMs: own?.gateMs ?? null, late, grown }];
  });
}
