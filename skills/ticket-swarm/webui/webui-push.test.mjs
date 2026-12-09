import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMessages } from './webui-server.mjs';

const clientsOn = (...keys) => new Set(keys.map((key) => ({ key, sent: '' })));

test('clients on one key share one build and one serialization', () => {
  const calls = [];
  const model = { runs: [], webui: { parent: null } };
  const build = (key) => {
    calls.push(key);
    return model;
  };
  const real = JSON.stringify;
  let stringified = 0;
  JSON.stringify = (value, ...rest) => {
    if (value === model) {
      stringified += 1;
    }
    return real(value, ...rest);
  };
  let messages;
  try {
    messages = buildMessages(clientsOn('a', 'a', 'a'), build);
  } finally {
    JSON.stringify = real;
  }
  assert.deepEqual(calls, ['a']);
  assert.equal(stringified, 1);
  assert.equal(messages.size, 1);
  assert.equal(messages.get('a'), real(model));
});

test('clients on different keys each get their own message', () => {
  const calls = [];
  const build = (key) => {
    calls.push(key);
    return { key };
  };
  const messages = buildMessages(clientsOn('a', 'b', 'a', null), build);
  assert.equal(calls.length, 3);
  assert.deepEqual(new Set(calls), new Set(['a', 'b', null]));
  assert.equal(messages.get('a'), JSON.stringify({ key: 'a' }));
  assert.equal(messages.get('b'), JSON.stringify({ key: 'b' }));
  assert.equal(messages.get(null), JSON.stringify({ key: null }));
});

const never = () => assert.fail('build must not run');

test('no clients builds nothing', () => {
  assert.equal(buildMessages(new Set(), never).size, 0);
});

test('a new client with an empty sent gets a message to write at once', () => {
  const [client] = clientsOn('a');
  const messages = buildMessages([client], (key) => ({ key }));
  assert.notEqual(messages.get(client.key), client.sent);
});
