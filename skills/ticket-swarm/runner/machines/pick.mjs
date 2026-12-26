const KEEP = 5;
const EQUAL = 1.1;

function middle(numbers) {
  const sorted = numbers.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function gateMsOf(machine, repo, runs) {
  const own = machine.repos?.[repo];
  const recent = runs
    .filter((r) => r.machine === machine.id && r.repo === repo && r.cmd === own?.cmd && r.result === 'ok')
    .slice(-KEEP)
    .map((r) => r.ms);
  return recent.length > 0 ? middle(recent) : (own?.gateMs ?? Infinity);
}

export function pickMachine(free, { repo, runs }) {
  if (free.length === 0) {
    return null;
  }
  const timed = free.map((machine) => ({ machine, ms: gateMsOf(machine, repo, runs) }));
  const best = Math.min(...timed.map((t) => t.ms));
  const lastOf = (id) => runs.findLast((r) => r.machine === id)?.at ?? 0;
  const equal = timed.filter((t) => t.ms <= best * EQUAL).map((t) => t.machine);
  return equal.toSorted((a, b) => lastOf(a.id) - lastOf(b.id))[0];
}

export function expectedMs({ machine, repo, cmd }, runs) {
  const same = runs.filter((r) => r.machine === machine && r.repo === repo && r.cmd === cmd && r.result === 'ok');
  return same.length > 0 ? middle(same.slice(-KEEP).map((r) => r.ms)) : null;
}
