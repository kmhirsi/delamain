import assert from 'node:assert/strict';
import { test } from 'node:test';
import { find } from '../agents/agent-test-dom.mjs';

const { trackOf } = await import('./plan-track.mjs');
const { STATION_IDS } = await import('../../../plan/plan-stations.mjs');

const item = (el, name) => find(el, (one) => one.dataset.item === name);
const settled = (id) => ({ id, question: `${id}?`, answer: 'yes', status: 'settled' });
const asking = {
  id: 's',
  decisions: [settled('a'), { id: 'b', question: 'b?', answer: null, status: 'asking' }],
};
const scoped = { id: 's', decisions: [settled('a')], draft: { tickets: [] }, scopeState: 'open' };

const states = (track) => STATION_IDS.map((id) => item(track, `tile:${id}`).attrs.get('data-state'));

test('the track shows each station in order, and only the open ones open', () => {
  const picked = [];
  const track = trackOf(scoped, { pick: (...a) => picked.push(a) }, { shown: 'spec' });
  assert.deepEqual(states(track), ['done', 'done', 'now', 'later', 'later', 'later', 'later', 'later']);
  assert.equal(item(track, 'tile:spec').attrs.get('aria-current'), 'step');
  item(track, 'tile:interview').fire('click');
  item(track, 'tile:spec').fire('click');
  assert.deepEqual(picked, [
    ['interview', null],
    [null, null],
  ]);
});

test('a press on a locked station opens nothing, and says what opens it', () => {
  const picked = [];
  const track = trackOf(asking, { pick: (...a) => picked.push(a) }, { shown: 'interview' });
  const code = item(track, 'tile:code');
  assert.equal(code.attrs.get('aria-disabled'), 'true');
  code.fire('click');
  assert.deepEqual(picked, []);
  const tip = track.querySelector('.pf-tip');
  assert.equal(tip.textContent, 'Opens when the questions are answered.');
  assert.equal(tip.dataset.on, 'true');
});

test('a station says what waits in it, in amber', () => {
  const track = trackOf(asking, {}, { shown: 'interview' });
  const [word] = item(track, 'tile:interview').children.slice(-1);
  assert.equal(word.textContent, '1 open');
  assert.equal(word.attrs.get('data-warn'), 'true');
});

test('the line fills up to the current station, and runs while an agent works', () => {
  const still = trackOf(scoped, {}, { shown: 'spec' });
  assert.equal(still.attrs.has('data-works'), false);
  assert.match(still.attrs.get('style'), new RegExp(`--now:${2 / 7}`, 'u'));
  const works = trackOf(scoped, {}, { shown: 'spec', works: true, share: 0.5 });
  assert.equal(works.attrs.get('data-works'), 'true');
  assert.match(works.attrs.get('style'), new RegExp(`--fill:${2.5 / 7}`, 'u'));
});

const words = (session) => item(trackOf(session, {}, { shown: 'spec' }), 'tile:tickets').textContent;

test('Tickets says that it waits for the contract, while the three views are open', () => {
  assert.match(words({ ...scoped, scopeState: 'approved' }), /after the contract/u);
  assert.doesNotMatch(words(scoped), /after the contract/u);
});
