import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { settingOf, typedCommand } from './pet-commands.mjs';
import { PROVIDERS } from './pet-providers.mjs';

const settings = { provider: 'claude', model: 'sonnet', effort: 'medium', mode: 'default' };
const set = (skill, text, more = {}) =>
  settingOf(skill, text, { settings: { ...settings, ...more }, provider: PROVIDERS.claude });

describe('the commands of a chat', () => {
  it('reads a command that was typed, with what follows it', () => {
    assert.deepEqual(typedCommand({ text: '/autocompact 120k' }), { skill: 'autocompact', text: '120k' });
    assert.deepEqual(typedCommand({ text: '/context' }), { skill: 'context', text: '' });
    assert.deepEqual(typedCommand({ skill: 'compact', text: 'keep the plan' }), {
      skill: 'compact',
      text: 'keep the plan',
    });
  });

  it('leaves a path and an unknown name as words', () => {
    for (const text of ['/etc/hosts is missing', '/nothing here', 'what does /compact do?']) {
      assert.deepEqual(typedCommand({ text }), { skill: null, text });
    }
  });

  it('sets the window of this chat, from 100k', () => {
    assert.deepEqual(set('autocompact', '120k').change, { window: 120_000 });
    assert.deepEqual(set('autocompact', '150000').change, { window: 150_000 });
    assert.deepEqual(set('autocompact', 'auto').change, { window: 'auto' });
    assert.equal(set('autocompact', '20k').change, undefined);
    assert.match(set('autocompact', '', { window: 120_000 }).say, /at 120k tokens/u);
  });

  it('changes the model and the effort, and names the choices for a word it does not know', () => {
    assert.deepEqual(set('model', 'Opus').change, { model: 'opus' });
    assert.match(set('model', 'big').say, /\/model haiku/u);
    assert.deepEqual(set('effort', 'low').change, { effort: 'low' });
    assert.match(set('effort', '').say, /\/effort high/u);
    assert.equal(set('context', ''), null);
  });
});
