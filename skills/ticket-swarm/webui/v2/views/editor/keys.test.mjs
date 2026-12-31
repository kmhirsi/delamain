import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keysOf } from './keys.mjs';

test('the keys of a button are named as the computer names them', () => {
  assert.equal(keysOf('Save all (Ctrl+Alt+S)', true), 'Save all (Cmd+Option+S)');
  assert.equal(keysOf('Save all (Ctrl+Alt+S)', false), 'Save all (Ctrl+Alt+S)');
});
