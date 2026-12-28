import assert from 'node:assert/strict';
import test from 'node:test';
import { nameField, nameOf } from './plan-name.mjs';

test('the short name that the planner gives is kept, and one that is no short name is not', () => {
  assert.equal(nameField(' Cloud  sessions. '), 'Cloud sessions');
  assert.equal(nameField('"Chat parity"'), 'Chat parity');
  assert.equal(nameField('Choose live where the agents and the tests work'), null);
  assert.equal(nameField('x'.repeat(41)), null);
  for (const none of [undefined, null, '', '  ', 7, {}]) {
    assert.equal(nameField(none), null);
  }
});

const idea = (text) => nameOf({ idea: text });

test('a plan with no name of its own gets a trimmed form of its idea', () => {
  assert.equal(
    idea('I would like to make it so can leverage cloud sessions to avoid killing the PC'),
    'Leverage cloud sessions',
  );
  assert.equal(idea('A dark mode for the app, with a switch in Settings'), 'Dark mode');
  assert.equal(idea('Please fix the login.\nMore words here'), 'Fix the login');
  assert.equal(idea('Better code structure, with no change'), 'Better code structure');
  assert.equal(idea('the'), 'The');
  assert.ok(idea('a'.repeat(200)).length <= 32);
  assert.equal(nameOf({ idea: null, issue: 12 }), 'Issue #12');
  assert.equal(nameOf({ name: 'Dark mode', idea: 'Something else' }), 'Dark mode');
});
