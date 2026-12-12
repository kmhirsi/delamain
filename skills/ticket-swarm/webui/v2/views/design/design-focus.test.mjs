import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHash } from '../../shell/router.mjs';
import { MAP } from './design-map.fixture.mjs';
import {
  categoryOf,
  findStories,
  focusOf,
  hashOf,
  litOf,
  pathPlaces,
  spotHash,
  startOf,
  stepHash,
  stepOut,
  stepPlaces,
  wordsOf,
} from './design-focus.mjs';

const at = (hash) => focusOf(parseHash(hash), MAP);

test('the address says what is singled out: nothing, a place, or a story at one of its steps', () => {
  assert.deepEqual(at('#design'), { story: null, step: 0, place: null, shell: true, spots: false });
  assert.deepEqual(at('#design?place=plan&shell=off'), {
    story: null,
    step: 0,
    place: 'plan',
    shell: false,
    spots: false,
  });
  assert.deepEqual(at('#design/loop'), { story: 'loop', step: 0, place: null, shell: true, spots: false });
  assert.deepEqual(at('#design/loop?step=grill'), { story: 'loop', step: 2, place: null, shell: true, spots: false });
});

test('the boxes of the controls are drawn only when the address asks', () => {
  assert.equal(at('#design?spots=on').spots, true);
  assert.equal(hashOf(at('#design/loop?step=grill&spots=on'), MAP), '#design/loop?step=grill&spots=on');
});

test('a way has the category of most of its uses; a way with no use of a story has none', () => {
  assert.equal(categoryOf(MAP.edges[1], MAP), 'build');
  assert.equal(categoryOf(MAP.edges[3], MAP), 'around');
  assert.equal(categoryOf({ uses: [] }, MAP), null);
});

test('the way of the next step starts at what that step presses, on the shot of the step before', () => {
  const trigger = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };
  const stories = MAP.stories.map((story) => ({
    ...story,
    steps: story.steps.map((step) => (step.id === 'grill' ? { ...step, trigger } : step)),
  }));
  const map = { ...MAP, stories };
  const focus = (hash) => focusOf(parseHash(hash), map);
  assert.deepEqual(startOf(MAP.edges[1], map, focus('#design/loop?step=idea')), trigger);
  // Another step, another way, no story: the way starts where the layout put it.
  assert.equal(startOf(MAP.edges[1], map, focus('#design/loop')), null);
  assert.equal(startOf(MAP.edges[2], map, focus('#design/loop?step=idea')), null);
  assert.equal(startOf(MAP.edges[1], map, focus('#design')), null);
});

test('a story, a place or a step the map does not have singles nothing out', () => {
  assert.equal(at('#design/gone').story, null);
  assert.equal(at('#design?place=gone').place, null);
  assert.equal(at('#design/loop?step=gone').step, 0);
});

test('the hash of a focus reads back as the same focus', () => {
  for (const hash of ['#design', '#design?place=plan', '#design/loop', '#design/loop?step=grill&shell=off']) {
    assert.deepEqual(at(hashOf(at(hash), MAP)), at(hash), hash);
  }
  assert.equal(hashOf(at('#design/loop?step=start'), MAP), '#design/loop');
});

test('a step out of a story or a place is the whole app, and keeps the shell ways off', () => {
  assert.equal(stepOut(parseHash('#design/loop?step=grill')), '#design');
  assert.equal(stepOut(parseHash('#design?place=plan&shell=off')), '#design?shell=off');
  assert.equal(stepOut(parseHash('#design')), null);
  assert.equal(stepOut(parseHash('#design/loop?spots=on&shell=off')), '#design?shell=off&spots=on');
});

test('the next step of a story stops at its ends; no story has no step', () => {
  assert.equal(stepHash(at('#design/loop'), MAP, 1), '#design/loop?step=idea');
  assert.equal(stepHash(at('#design/loop?step=idea'), MAP, -1), '#design/loop');
  assert.equal(stepHash(at('#design/loop'), MAP, -1), null);
  assert.equal(stepHash(at('#design/loop?step=done'), MAP, 1), null);
  assert.equal(stepHash(at('#design'), MAP, 1), null);
});

test('the places of a path are those of all its steps; those of a step are both ends of its ways', () => {
  const [loop] = MAP.stories;
  assert.deepEqual(pathPlaces(loop, MAP).toSorted(), ['map', 'plan', 'session']);
  assert.deepEqual(stepPlaces(loop, 2, MAP).toSorted(), ['plan', 'session']);
});

test('a story lights its loop: each way with its step, the way of the step it is at, and the place it is in', () => {
  const lit = litOf(MAP, at('#design/loop?step=done'));
  assert.deepEqual([...lit.edges], ['map>plan', 'plan>session', 'session>map']);
  assert.deepEqual([...lit.live], ['session>map']);
  assert.equal(lit.at, 'map');
  assert.deepEqual(lit.numbers.get('map'), [
    { n: 1, now: false },
    { n: 4, now: true },
  ]);
  assert.deepEqual(lit.marks.get('plan>session'), [3]);
  assert.equal(lit.words.get('map>plan'), 'New feature');
  assert.equal(lit.places.has('ticket'), false);
});

test('a place lights its ways in and out; those of the shell only when they are on', () => {
  assert.deepEqual([...litOf(MAP, at('#design?place=map')).edges].toSorted(), [
    'map>plan',
    'map>ticket',
    'session>map',
  ]);
  const off = litOf(MAP, at('#design?place=map&shell=off'));
  assert.deepEqual([...off.edges].toSorted(), ['map>ticket', 'session>map']);
  assert.deepEqual([...off.places].toSorted(), ['map', 'session', 'ticket']);
});

test('nothing singled out lights nothing', () => {
  const lit = litOf(MAP, at('#design'));
  assert.equal(lit.places.size + lit.edges.size, 0);
  assert.equal(lit.at, null);
});

test('the words of a way are those of its first use, with how many others', () => {
  assert.equal(wordsOf(MAP.edges[0]), 'New feature +1');
  assert.equal(wordsOf(MAP.edges[1]), 'Start');
});

const found = (text) => findStories(MAP, text).map((story) => story.id);

test('the search finds a story by its name, a step, an action or a place of its path', () => {
  assert.deepEqual(found(''), ['loop', 'peek']);
  assert.deepEqual(found('DRAFT'), ['loop']);
  assert.deepEqual(found('retry'), ['peek']);
  assert.deepEqual(found('plan session'), ['loop']);
  assert.deepEqual(found('ticket inspector'), ['peek']);
  assert.deepEqual(found('nothing like it'), []);
});

test('a click on a spot does what its control does: the step of the story that takes its way, or the place it leads to', () => {
  const start = { to: 'session', way: 'plan>session' };
  assert.equal(spotHash(at('#design/loop'), MAP, 'plan', start), '#design/loop?step=grill');
  assert.equal(spotHash(at('#design/peek'), MAP, 'plan', start), '#design?place=session');
  assert.equal(spotHash(at('#design?shell=off'), MAP, 'plan', start), '#design?place=session&shell=off');
});

test('a spot that stays in its place singles the place out', () => {
  assert.equal(spotHash(at('#design'), MAP, 'plan', { to: null, way: null }), '#design?place=plan');
});
