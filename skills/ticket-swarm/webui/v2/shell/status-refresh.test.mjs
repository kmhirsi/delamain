// The Refresh button of the status bar: disabled while a refresh runs, and what it says of the last read of GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as status from './status.mjs';

const refreshState = (read) => status.refreshState({ read });
const ago = (ms) => new Date(Date.now() - ms).toISOString();

void test('the Refresh button is disabled only while a refresh runs', () => {
  assert.equal(refreshState({ at: ago(0), error: null, refreshing: true }).disabled, true);
  assert.equal(refreshState({ at: null, error: null, refreshing: true }).disabled, true);
  assert.equal(refreshState({ at: ago(0), error: null, refreshing: false }).disabled, false);
  assert.equal(refreshState({ at: ago(0), error: 'boom', refreshing: false }).disabled, false);
});

const idle = (at) => refreshState({ at, error: null, refreshing: false });

void test('the Refresh button says when GitHub was last read', () => {
  const recent = idle(ago(5 * 60e3));
  const older = idle(ago(3 * 3600e3));
  const never = idle(null);
  for (const state of [recent, older, never]) {
    assert.equal(state.failed, false);
    assert.equal(typeof state.text, 'string');
    assert.notEqual(state.text, '');
  }
  assert.notEqual(recent.text, older.text);
  assert.notEqual(recent.text, never.text);
  assert.doesNotMatch(never.text, /null|undefined|NaN|Invalid/u);
});

void test('the face of the Refresh button is the time of the last read, and empty before one', () => {
  assert.match(idle(ago(5 * 60e3)).time, /^\d\d:\d\d$/u);
  assert.equal(idle(null).time, '');
});

void test('the Refresh button says that a read failed', () => {
  for (const at of [null, ago(60e3)]) {
    const state = refreshState({ at, error: 'closed issues not read: boom', refreshing: false });
    assert.equal(state.failed, true);
    assert.match(state.text, /fail|not read|error|boom/iu);
  }
});
