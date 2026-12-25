import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHash } from '../../shell/router.mjs';
import { seatOf } from '../../shell/seat.mjs';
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
  variantOf,
  walkOf,
  wordsOf,
} from './design-focus.mjs';

const at = (hash) => focusOf(parseHash(hash), MAP);

test('the address says what is singled out: nothing, a place, or a story at one of its steps', () => {
  const plain = { shell: false, spots: false, target: null, scheme: null, load: null };
  assert.deepEqual(at('#design'), { story: null, step: 0, place: null, ...plain });
  assert.deepEqual(at('#design?place=plan&shell=on'), { story: null, step: 0, place: 'plan', ...plain, shell: true });
  assert.deepEqual(at('#design/loop'), { story: 'loop', step: 0, place: null, ...plain });
  assert.deepEqual(at('#design/loop?step=grill'), { story: 'loop', step: 2, place: null, ...plain });
});

test('the address keeps the target and the scheme of the map, through a step and a step out', () => {
  const focus = at('#design/loop?step=grill&target=web-mobile&scheme=light');
  assert.equal(focus.target, 'web-mobile');
  assert.equal(focus.scheme, 'light');
  assert.equal(hashOf(focus, MAP), '#design/loop?step=grill&target=web-mobile&scheme=light');
  assert.equal(stepHash(focus, MAP, 1), '#design/loop?step=done&target=web-mobile&scheme=light');
  assert.equal(stepOut(parseHash('#design/loop?target=web-mobile')), '#design?target=web-mobile');
});

test('the address keeps the load whose speed is on the map', () => {
  const focus = at('#design?place=plan&load=large');
  assert.equal(focus.load, 'large');
  assert.equal(hashOf(focus, MAP), '#design?place=plan&load=large');
  assert.equal(stepOut(parseHash('#design/loop?load=large')), '#design?load=large');
});

const DATA = {
  kinds: [
    { id: 'desktop', name: 'Desktop app', target: false },
    { id: 'web-pc', name: 'PC web', target: true },
    { id: 'web-mobile', name: 'Mobile web', target: true },
  ],
  schemes: ['dark', 'light'],
  maps: { 'web-pc-dark': MAP, 'web-mobile-dark': MAP },
};

test('the variant is the target and the scheme the address names, or the first of each', () => {
  assert.equal(variantOf({}, DATA).key, 'web-pc-dark');
  assert.deepEqual(variantOf({ target: 'web-mobile' }, DATA), {
    key: 'web-mobile-dark',
    target: 'web-mobile',
    scheme: 'dark',
  });
});

test('a variant that is no target of the app, or has no map, falls back to the first that has one', () => {
  assert.equal(variantOf({ target: 'desktop' }, DATA).key, 'web-pc-dark');
  assert.equal(variantOf({ target: 'web-mobile', scheme: 'light' }, DATA).key, 'web-pc-dark');
  assert.equal(variantOf({}, { ...DATA, maps: {} }), null);
});

test('a story counts the steps walked, those the target has none of, and those not walked', () => {
  const steps = ['walked', 'none', 'failed', 'unreached', undefined].map((state) => ({ state }));
  assert.deepEqual(walkOf({ steps }), { steps: 5, walked: 2, none: 1, diverged: 0, behind: 0, broken: 2 });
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
  for (const hash of ['#design', '#design?place=plan', '#design/loop', '#design/loop?step=grill&shell=on']) {
    assert.deepEqual(at(hashOf(at(hash), MAP)), at(hash), hash);
  }
  assert.equal(hashOf(at('#design/loop?step=start'), MAP), '#design/loop');
});

test('a step out of a story or a place is the whole app, and keeps the shell ways on', () => {
  assert.equal(stepOut(parseHash('#design/loop?step=grill')), '#design');
  assert.equal(stepOut(parseHash('#design?place=plan&shell=on')), '#design?shell=on');
  assert.equal(stepOut(parseHash('#design')), null);
  assert.equal(stepOut(parseHash('#design/loop?spots=on&shell=on')), '#design?shell=on&spots=on');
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
  assert.deepEqual([...litOf(MAP, at('#design?place=map&shell=on')).edges].toSorted(), [
    'map>plan',
    'map>ticket',
    'session>map',
  ]);
  const off = litOf(MAP, at('#design?place=map'));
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
  assert.equal(spotHash(at('#design?shell=on'), MAP, 'plan', start), '#design?place=session&shell=on');
});

test('a spot that stays in its place singles the place out', () => {
  assert.equal(spotHash(at('#design'), MAP, 'plan', { to: null, way: null }), '#design?place=plan');
});

const seat = (hash) => focusOf(seatOf(hash), MAP);

test('in a host every address the view writes stays in the host, and the story travels as walk', () => {
  const focus = seat('#feature/12?lens=story&walk=loop&step=grill&scheme=light');
  assert.equal(focus.story, 'loop');
  assert.equal(focus.step, 2);
  assert.equal(stepHash(focus, MAP, 1), '#feature/12?lens=story&walk=loop&step=done&scheme=light');
  assert.equal(hashOf({ ...focus, story: null, place: 'plan' }, MAP), '#feature/12?lens=story&place=plan&scheme=light');
  assert.equal(
    spotHash(seat('#plan/dark-mode?tab=story'), MAP, 'map', { to: 'plan' }),
    '#plan/dark-mode?tab=story&place=plan',
  );
  assert.equal(stepOut(seatOf('#feature/12?lens=story&walk=loop&shell=on')), '#feature/12?lens=story&shell=on');
  assert.equal(stepOut(seatOf('#feature/12?lens=story')), null);
  assert.deepEqual(seat(hashOf(focus, MAP)), focus);
});
