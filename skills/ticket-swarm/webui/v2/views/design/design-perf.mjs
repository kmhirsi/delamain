const ORDER = ['demo', 'large', 'busy'];

export const BUDGET = { ready: [400, 1000], paint: [16, 33] };

export const stateOf = (ms, [warn, bad]) => (ms > bad ? 'bad' : ms > warn ? 'warn' : 'ok');

const plain = (label) => String(label).toLowerCase().replaceAll(/\d+/gu, '0').replaceAll(/\s+/gu, ' ').trim();

function same(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short === long || (short.length >= 6 && long.startsWith(short));
}

export function loadsOf(perf) {
  const have = Object.keys(perf?.loads ?? {});
  const names = [...ORDER, ...have.filter((id) => !ORDER.includes(id))];
  return { have: names.filter((id) => have.includes(id)), names };
}

export function loadOf(query, perf) {
  const { have } = loadsOf(perf);
  return have.includes(query.load) ? query.load : (have[0] ?? null);
}

const viewOf = (one) => (one.kind === 'view' ? (one.id === 'docs' ? 'health/docs' : one.id) : null);

function controlOf(one, label) {
  const want = plain(label);
  return [...(one.spots ?? []), ...(one.gaps ?? [])].find((c) => !c.shell && same(plain(c.label), want)) ?? null;
}

function ownersOf(problem, map) {
  const home = map.places.find((one) => viewOf(one) === problem.view);
  if (problem.zone !== 'view') {
    const over = map.places.filter((one) => one.kind !== 'view' && controlOf(one, problem.label));
    if (over.length > 0) {
      return over;
    }
  }
  return home ? [home] : [];
}

const WORST = ['ok', 'warn', 'bad'];
const worse = (a, b) => (WORST.indexOf(b) > WORST.indexOf(a) ? b : a);

export function speedOf(map, load) {
  const out = new Map();
  if (!load) {
    return out;
  }
  for (const one of map.places) {
    const view = load.views[viewOf(one)] ?? {};
    const ready =
      typeof view.readyMs === 'number' ? { ms: view.readyMs, state: stateOf(view.readyMs, BUDGET.ready) } : null;
    const slowest = one.id === 'codebase' ? (load.frames ?? []).toSorted((a, b) => b.paintMs - a.paintMs)[0] : null;
    const paint = slowest
      ? {
          ms: slowest.paintMs,
          state: stateOf(slowest.paintMs, BUDGET.paint),
          gesture: slowest.gesture,
          scale: slowest.scale,
        }
      : null;
    out.set(one.id, {
      ready,
      paint,
      pressed: view.pressed ?? 0,
      instant: view.instant ?? 0,
      problems: [],
      counts: {},
      worst: ready || paint ? worse(ready?.state ?? 'ok', paint?.state ?? 'ok') : null,
    });
  }
  for (const problem of load.problems ?? []) {
    for (const one of ownersOf(problem, map)) {
      const speed = out.get(one.id);
      const row = speed.problems.find((p) => plain(p.label) === plain(problem.label) && p.state === problem.state);
      if (row) {
        row.count += 1;
      } else {
        const { label, state, ms, request, via } = problem;
        speed.problems.push({ label, state, count: 1, ms, request, via, box: controlOf(one, label)?.box ?? null });
      }
      speed.counts[problem.state] = (speed.counts[problem.state] ?? 0) + 1;
      speed.worst = worse(speed.worst ?? 'ok', problem.state === 'silent' ? 'bad' : 'warn');
    }
  }
  return out;
}

export function saidOf(problem) {
  const request = problem.request ? `request ${problem.request.split(' ').at(-1).replace(/ms$/u, ' ms')}` : null;
  const what = {
    silent: [request, 'nothing on screen'],
    waits: [request, problem.ms === null ? null : `first change at ${problem.ms} ms`],
    slow: [problem.ms === null ? 'slow' : `first change at ${problem.ms} ms`],
  }[problem.state];
  return what.filter(Boolean).join(', ');
}

export function chipsOf(speed) {
  const { ready, paint, counts } = speed;
  return [
    ready ? { text: `ready ${ready.ms} ms`, state: ready.state } : null,
    paint ? { text: `${Math.round(paint.ms)} ms a paint`, state: paint.state } : null,
    counts.silent ? { text: `${counts.silent} silent`, state: 'bad' } : null,
    counts.waits ? { text: `${counts.waits} ${counts.waits === 1 ? 'waits' : 'wait'}`, state: 'warn' } : null,
    counts.slow ? { text: `${counts.slow} slow`, state: 'warn' } : null,
  ].filter(Boolean);
}

export const PRESS = [100, 300];

function homeOf(map, id) {
  let one = map.places.find((place) => place.id === id);
  for (let hops = 0; one && one.kind !== 'view' && one.in && hops < 8; hops++) {
    one = map.places.find((place) => place.id === one.in);
  }
  return one && one.kind === 'view' ? viewOf(one) : null;
}

export function waysOf(map, load, story = null) {
  const out = new Map();
  for (const edge of map.edges) {
    const view = homeOf(map, edge.from);
    for (const use of edge.uses) {
      if (story && use.story !== story) {
        continue;
      }
      const want = plain(use.label);
      const press = (load?.presses ?? []).find(
        (one) => (one.view === view || one.zone !== 'view') && same(plain(one.label ?? ''), want),
      );
      if (!press) {
        continue;
      }
      const state = press.state === 'silent' ? 'bad' : press.state === 'ok' ? stateOf(press.ms, PRESS) : 'warn';
      const old = out.get(edge.key);
      if (!old || (press.ms ?? Infinity) > (old.ms ?? Infinity)) {
        out.set(edge.key, { ms: press.ms, state, label: use.label });
      }
    }
  }
  return out;
}

export function timeOf(way) {
  return way.ms === null ? 'no change' : `${Math.round(way.ms)} ms`;
}
