import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeOf, stampOf } from './capture.mjs';

const step = (place, state = 'walked') => ({ place, state });
const maps = {
  maps: {
    'web-pc-dark': {
      places: [{ id: 'map' }, { id: 'plan' }, { id: 'command' }, { id: 'health', absent: true }],
      stories: [
        { id: 'plan-a-feature', steps: [step('map'), step('plan'), step('health', 'unreached')] },
        { id: 'run-a-command', steps: [step('command', 'failed'), step('map')] },
      ],
    },
    'web-mobile-dark': {
      places: [{ id: 'inbox' }],
      stories: [{ id: 'plan-a-feature', steps: [step('inbox')] }],
    },
  },
};
const prefix = 'skills/ticket-swarm/webui/v2/';
/** A git that answers the top of the checkout and its HEAD. */
const gitAt = (_, args) => {
  const answers = { '--show-toplevel': '/repo\n', HEAD: 'abc123\n' };
  return { status: 0, stdout: answers[args.at(-1)] };
};

test('the stamp has the commit, the time, the places each story went through and the folders of each place', () => {
  const stamp = stampOf({
    maps,
    built: ['plan-a-feature', 'run-a-command'],
    previous: null,
    commit: 'abc',
    prefix,
    at: 'T1',
  });
  assert.equal(stamp.version, 1);
  assert.equal(stamp.commit, 'abc');
  assert.equal(stamp.at, 'T1');
  assert.deepEqual(stamp.stories['plan-a-feature'], { commit: 'abc', at: 'T1', places: ['inbox', 'map', 'plan'] });
  assert.deepEqual(stamp.stories['run-a-command'], { commit: 'abc', at: 'T1', places: ['command', 'map'] });
  assert.deepEqual(stamp.places.plan, [`${prefix}views/plan/`]);
  assert.deepEqual(stamp.places.command, [`${prefix}shell/`]);
  assert.equal(stamp.places.health, undefined, 'an absent place has no code of its own');
});

test('a story not built again keeps its stamp from before, and one never stamped has none', () => {
  const previous = { stories: { 'run-a-command': { commit: 'old', at: 'T0', places: ['command'] } } };
  const stamp = stampOf({ maps, built: ['plan-a-feature'], previous, commit: 'new', prefix, at: 'T1' });
  assert.equal(stamp.stories['plan-a-feature'].commit, 'new');
  assert.deepEqual(stamp.stories['run-a-command'], { commit: 'old', at: 'T0', places: ['command', 'map'] });
  const none = stampOf({ maps, built: [], previous: null, commit: 'new', prefix, at: 'T1' });
  assert.deepEqual(none.stories['run-a-command'], { commit: null, at: null, places: ['command', 'map'] });
});

test('the code of a capture is the commit of its checkout and the folder of webui/v2 in it', () => {
  const dir = '/repo/skills/ticket-swarm/journeys';
  assert.deepEqual(codeOf(dir, gitAt), { commit: 'abc123', prefix: 'skills/ticket-swarm/webui/v2/' });
  assert.deepEqual(
    codeOf(dir, () => ({ status: 128, stdout: '' })),
    { commit: null, prefix: 'skills/ticket-swarm/webui/v2/' },
  );
});
