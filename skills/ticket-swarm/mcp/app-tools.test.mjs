import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runApp } from './app-tools.mjs';

const place = { name: 'host.mjs', trail: ['Architecture', 'Server'] };
const answers = (found) => ({ argv: ['/repo', 'findings', 'look'], spawn: () => ({ stdout: JSON.stringify(found) }) });

const go = (asked) => runApp('go', { asked }, answers({ ok: true, place, text: 'x' })).text;
const look = (options) => runApp('look', { view: 'codebase', about: 'x' }, options);

test('go says whether the page moves or a card waits; only a plain true moves it', () => {
  assert.match(go(true), /^The page opens host\.mjs \(Architecture › Server\)/u);
  assert.match(go(false), /^The owner gets a card/u);
  assert.match(go('true'), /^The owner gets a card/u);
});

test('look gives what the command found, and an error when it found nothing', () => {
  assert.deepEqual(look(answers({ ok: true, place, text: 'facts' })), { isError: false, text: 'facts' });
  assert.deepEqual(look(answers({ ok: false, text: 'none' })), { isError: true, text: 'none' });
  assert.equal(look({ argv: ['/repo'] }).isError, true);
  assert.equal(
    look({ argv: ['/repo', 'a', 'b'], spawn: () => ({ stdout: '', error: new Error('late') }) }).isError,
    true,
  );
});
