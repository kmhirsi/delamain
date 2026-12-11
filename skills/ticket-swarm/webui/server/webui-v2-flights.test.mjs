// Flights and stamps of the actions of an orchestrator or optimizer. SPEC section 5.9.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { flightPlan } from '../v2/views/map/changes.mjs';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const WIDE = 1280;
const NARROW = 800;

/** An action on `ticket` at `at`, in ms. */
const action = (ticket, at = NOW, type = 'change') => {
  const text = `${type} #${ticket}`;
  return { ticket, at, t: new Date(at).toISOString(), type, kind: type, read: type === 'read', text };
};

const plan = (actions, over = {}) => flightPlan(actions, { now: NOW, reducedMotion: false, width: WIDE, ...over });

const startOf = (entry) => entry.start ?? entry.at;
const lasts = (entry) => entry.duration ?? entry.ms ?? entry.end - startOf(entry);
const ticketsOf = (entries) => entries.map((e) => e.ticket).toSorted((a, b) => a - b);

function assertOneAtATime(flights) {
  const ordered = flights.toSorted((a, b) => startOf(a) - startOf(b));
  for (const [i, flight] of ordered.entries()) {
    assert.ok(lasts(flight) > 0 && lasts(flight) <= 600, `a flight lasts ${lasts(flight)} ms`);
    if (i > 0) {
      const before = ordered[i - 1];
      assert.ok(startOf(flight) >= startOf(before) + lasts(before), 'two flights are in the air at once');
    }
  }
}

function assertStamps(stamps, tickets) {
  assert.deepEqual(ticketsOf(stamps), tickets);
  for (const stamp of stamps) {
    assert.equal(lasts(stamp), 4000);
  }
}

test('an action gives one flight of at most 600 ms that lands as a stamp of 4 s', () => {
  const { flights, stamps } = plan([action(5)]);
  assert.equal(flights.length, 1);
  assertOneAtATime(flights);
  assertStamps(stamps, [5]);
  assert.ok(startOf(stamps[0]) >= startOf(flights[0]), 'the stamp comes before its flight');
});

test('up to 3 actions at once fly one after the other', () => {
  const { flights, stamps } = plan([action(1), action(2), action(3)]);
  assert.equal(flights.length, 3);
  assertOneAtATime(flights);
  assertStamps(stamps, [1, 2, 3]);
});

test('actions more than 5 s apart do not collapse', () => {
  const { flights, stamps } = plan([1, 2, 3, 4].map((n) => action(n, NOW + (n - 1) * 6000)));
  assert.equal(flights.length, 4);
  assertOneAtATime(flights);
  assertStamps(stamps, [1, 2, 3, 4]);
});

test('more than 3 actions within 5 s give one flight and a stamp on each ticket', () => {
  // The plan leaves out what is over at `now`, so the actions are not in the past.
  const { flights, stamps } = plan([1, 2, 3, 4].map((n) => action(n, NOW + (n - 1) * 1000)));
  assert.equal(flights.length, 1);
  assertOneAtATime(flights);
  assertStamps(stamps, [1, 2, 3, 4]);
});

test('a collapsed batch has one stamp per ticket, not one per action', () => {
  const { flights, stamps } = plan([1, 2, 1, 2, 3].map((n) => action(n)));
  assert.equal(flights.length, 1);
  assertStamps(stamps, [1, 2, 3]);
});

test('a read gives an eye tag and no flight', () => {
  const { flights, tags } = plan([action(7, NOW, 'read')]);
  assert.deepEqual(flights, []);
  assert.deepEqual(ticketsOf(tags), [7]);
});

test('with reduced motion there are highlights of 1 s and stamps, and no flights', () => {
  const { flights, stamps, highlights } = plan([action(1), action(2)], { reducedMotion: true });
  assert.deepEqual(flights, []);
  assertStamps(stamps, [1, 2]);
  assert.deepEqual(ticketsOf(highlights), [1, 2]);
  for (const highlight of highlights) {
    assert.equal(lasts(highlight), 1000);
  }
});

test('below 900 px there are stamps and no flights', () => {
  for (const width of [NARROW, 899]) {
    const { flights, stamps } = plan([action(1), action(2)], { width });
    assert.deepEqual(flights, [], `at ${width} px`);
    assertStamps(stamps, [1, 2]);
  }
});

test('at 900 px an action still flies', () => {
  assert.equal(plan([action(1)], { width: 900 }).flights.length, 1);
});

test('with no actions the plan is empty', () => {
  for (const over of [{}, { reducedMotion: true }, { width: NARROW }]) {
    assert.deepEqual(plan([], over), { flights: [], stamps: [], highlights: [], tags: [] });
  }
});

test('a stamp text that overflows ends in an ellipsis', () => {
  const dir = new URL('../v2/', import.meta.url);
  const css = readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .join('\n')
    .replaceAll(/\/\*[\s\S]*?\*\//gu, '');
  const styles = [...css.matchAll(/(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu)]
    .filter((rule) => /stamp/iu.test(rule.groups.selector))
    .map((rule) => rule.groups.body)
    .join(';');
  assert.match(styles, /text-overflow:\s*ellipsis/u);
  assert.match(styles, /overflow(?:-x)?:\s*(?:hidden|clip)/u);
  assert.match(styles, /white-space:\s*nowrap/u);
});
