// The speed of the app on the map of the Design view: for one load of the app (a scene of the Web UI benchmark:
// the small demo repo, a large one), what each place has of it. The numbers are `GET /journeys/perf.json`, which
// `npm run bench:webui -- --scene <name>` writes. Pure: no DOM.

/** The loads in the order the head shows them; one the file has and this list does not comes after. */
const ORDER = ['demo', 'large', 'busy'];

/** Over these a number is slow (`warn`), then too slow (`bad`): a view ready, and one paint of a canvas, in ms. */
export const BUDGET = { ready: [400, 1000], paint: [16, 33] };

/** `ok`, `warn` or `bad` for `ms` against the two bounds of a budget. */
export const stateOf = (ms, [warn, bad]) => (ms > bad ? 'bad' : ms > warn ? 'warn' : 'ok');

/** A label as two sources write it alike: an age or a count in it is no part of what the control is. */
const plain = (label) => String(label).toLowerCase().replaceAll(/\d+/gu, '0').replaceAll(/\s+/gu, ' ').trim();

/** True when two labels are of one control: the same, or one cut short of the other. */
function same(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short === long || (short.length >= 6 && long.startsWith(short));
}

/** The loads `perf` has, in the order of the head, and all the names the head shows. */
export function loadsOf(perf) {
  const have = Object.keys(perf?.loads ?? {});
  const names = [...ORDER, ...have.filter((id) => !ORDER.includes(id))];
  return { have: names.filter((id) => have.includes(id)), names };
}

/** The load `query` names, or the first `perf` has; null with none. */
export function loadOf(query, perf) {
  const { have } = loadsOf(perf);
  return have.includes(query.load) ? query.load : (have[0] ?? null);
}

/** The view of the benchmark that the place `one` is; null for a panel, a dialog, and a view it does not open. */
const viewOf = (one) => (one.kind === 'view' ? (one.id === 'docs' ? 'health/docs' : one.id) : null);

/** The control of the shot of `one` that `label` is of; the bars of every view are left out. */
function controlOf(one, label) {
  const want = plain(label);
  return [...(one.spots ?? []), ...(one.gaps ?? [])].find((c) => !c.shell && same(plain(c.label), want)) ?? null;
}

/**
 * The places a press that did not answer at once is of. A press in a view is of that view. One in a panel, a
 * dialog or a bar is of each panel or dialog whose shot has its control; with none, of the view it was pressed in.
 */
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

/**
 * What each place of `map` has of the load `load` (a scene of `perf.json`): when it was ready, the cost of a paint
 * of its canvas, and the presses that did not answer at once, each with the box of its control on the shot if the
 * shot has it. Presses of one label and one state are one row, with how many. `worst` is the state of the place.
 * @returns {Map<string, { ready: { ms: number, state: string } | null,
 *   paint: { ms: number, state: string, gesture: string, scale: string } | null, pressed: number, instant: number,
 *   problems: { label: string, state: string, count: number, ms: number | null, request: string | null,
 *     via: string | null, box: object | null }[],
 *   counts: Record<string, number>, worst: string | null }>}
 */
export function speedOf(map, load) {
  const out = new Map();
  if (!load) {
    return out;
  }
  for (const one of map.places) {
    const view = load.views[viewOf(one)] ?? {};
    const ready =
      typeof view.readyMs === 'number' ? { ms: view.readyMs, state: stateOf(view.readyMs, BUDGET.ready) } : null;
    // The one canvas the benchmark paints is that of the Codebase view: its slowest paint is the one a person feels.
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
      // A press with nothing on screen is the worst a control does; one that waits or is slow is a warning.
      speed.worst = worse(speed.worst ?? 'ok', problem.state === 'silent' ? 'bad' : 'warn');
    }
  }
  return out;
}

/** What a press that did not answer at once did, in words. */
export function saidOf(problem) {
  const request = problem.request ? `request ${problem.request.split(' ').at(-1).replace(/ms$/u, ' ms')}` : null;
  const what = {
    silent: [request, 'nothing on screen'],
    waits: [request, problem.ms === null ? null : `first change at ${problem.ms} ms`],
    slow: [problem.ms === null ? 'slow' : `first change at ${problem.ms} ms`],
  }[problem.state];
  return what.filter(Boolean).join(', ');
}

/** The chips of a place: its numbers in short, each with its state. */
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

/** Over these a press shows nothing on screen in time: a change in ms that is slow, then too slow. */
export const PRESS = [100, 300];

/** The view that owns the place `id` of `map`: itself when it is a view, else the view it is in. */
function homeOf(map, id) {
  let one = map.places.find((place) => place.id === id);
  for (let hops = 0; one && one.kind !== 'view' && one.in && hops < 8; hops++) {
    one = map.places.find((place) => place.id === one.in);
  }
  return one && one.kind === 'view' ? viewOf(one) : null;
}

/**
 * The time of each way: how long the press that takes it took to show a change on screen, from the presses of the
 * benchmark (`load.presses`). A way with several uses has the slowest; with `story`, that of the story only. A way
 * no press of the benchmark matches (a key, a scroll, a control of a screen the sweep did not reach) has no entry.
 * @returns {Map<string, { ms: number | null, state: string, label: string }>}
 */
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
      // As the chips of a place: `ok`, `warn` (it waited or was slow), `bad` (nothing on screen, or over the bound).
      const state = press.state === 'silent' ? 'bad' : press.state === 'ok' ? stateOf(press.ms, PRESS) : 'warn';
      const old = out.get(edge.key);
      if (!old || (press.ms ?? Infinity) > (old.ms ?? Infinity)) {
        out.set(edge.key, { ms: press.ms, state, label: use.label });
      }
    }
  }
  return out;
}

/** The words of the time of a way, with its state: "12 ms", "nothing on screen". */
export function timeOf(way) {
  return way.ms === null ? 'no change' : `${Math.round(way.ms)} ms`;
}
