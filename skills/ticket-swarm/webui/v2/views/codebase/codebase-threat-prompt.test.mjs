import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftThreats } from '../../../../health/architecture/threat-draft.mjs';
import { auditAsk, draftAsk, fixSeed, updateAsk } from './codebase-threat-prompt.mjs';
import { seedIdea } from './health-quality.mjs';

const way = (file, lines = [4], over = {}) => ({
  file,
  way: 'port',
  side: 'in',
  name: 'Opens a port',
  lines,
  dev: false,
  ...over,
});
const snapshot = (over = {}) => ({
  build: ['Dockerfile'],
  ways: { found: [way('app/main.py'), way('tools/dev.py', [9], { dev: true })], unread: [{ ext: '.java', files: 2 }] },
  ...over,
});

test('the first draft asks for one thing in the message, and carries the ways in, what to look for and the rules', () => {
  const { text, brief } = draftAsk(snapshot());
  assert.ok(text.length < 200);
  assert.match(brief, /Opens a port:\n- app\/main\.py:4/u);
  assert.match(brief, /In developer tools, which users do not get:\nOpens a port:\n- tools\/dev\.py:9/u);
  assert.match(brief, /Not read by the patterns: \.java files/u);
  assert.match(brief, /Build and release: Dockerfile/u);
  for (const said of ['Assets:', 'Actors:', 'Only the owner confirms', 'Never "accepted"', 'call "propose"']) {
    assert.ok(brief.includes(said), said);
  }
});

test('a repo where nothing was found is told so, and that it proves nothing', () => {
  assert.match(draftAsk(snapshot()).brief, /every kind of place found below[^]*Read with your file tools/u);
  assert.match(draftAsk(snapshot({ ways: null })).brief, /Nothing\. That is no proof/u);
});

test('a long list is cut, and says how much is left', () => {
  const found = Array.from({ length: 30 }, (_, at) => way(`src/f${at}.py`, [1, 2, 3, 4, 5, 6, 7, 8]));
  const { brief } = draftAsk(snapshot({ ways: { found, unread: [] } }));
  assert.match(brief, /src\/f19\.py:1, 2, 3, 4, 5, 6 …\n- and 10 more files/u);
});

test('an update carries only what no threat names, and what no longer fits', () => {
  const threat = { id: 'a', from: 'x', to: 'y', state: 'open', in: [{ file: 'app/main.py', line: 4 }], guard: null };
  const model = { state: 'changed', actors: [], assets: [], threats: [threat], problems: [{ text: 'a.py is gone.' }] };
  const found = [way('app/main.py'), way('app/admin.py', [7])];
  const { brief } = updateAsk(snapshot({ ways: { found, unread: [] }, threatModel: model }));
  assert.match(brief, /- app\/admin\.py:7/u);
  assert.doesNotMatch(brief, /- app\/main\.py/u);
  assert.match(brief, /3\. Mend what no longer fits the code:\n- a\.py is gone\./u);
});

test('the example in the rules is a model that the server takes', () => {
  const { brief } = draftAsk(snapshot());
  const sample = brief.slice(brief.indexOf('{\n'), brief.indexOf('\n}\n') + 2);
  const lines = {};
  for (const one of JSON.parse(sample).threats) {
    for (const { file, line, text } of one.in.concat(one.guard, one.proof)) {
      lines[file] = `${'\n'.repeat(line - 1)}${text}\n`;
    }
  }
  const tree = { has: (file) => file in lines, textOf: (file) => lines[file] };
  const { ok, error } = draftThreats({ before: null, after: sample }, tree);
  assert.equal(ok, true, error);
});

const HELD = {
  id: 'steal',
  title: 'Reads the notes of others',
  from: 'site',
  to: 'data',
  state: 'guarded',
  in: [{ file: 'app/routes.py', line: 41 }],
  guard: { file: 'app/login.py', line: 12 },
  why: 'Each route checks the owner.',
};
const SIDES = { actors: [{ id: 'site', name: 'A website' }], assets: [{ id: 'data', name: 'Your notes' }] };

test('an audit names the threat and its places, and is told to change nothing and to doubt itself', () => {
  const { text, brief } = auditAsk(HELD, SIDES);
  assert.match(text, /"Reads the notes of others".*Read only, change no file\./u);
  assert.match(brief, /Who: A website\nAfter what: Your notes\nWay in: app\/routes\.py:41\nGuard: app\/login\.py:12/u);
  for (const said of ['second look', 'a test in the style of this repo that fails today', 'only the owner can']) {
    assert.ok(brief.includes(said), said);
  }
});

test('the plan of a fix starts from the threat, and says when it is done', () => {
  const idea = seedIdea(fixSeed({ ...HELD, state: 'open', guard: null }, SIDES));
  assert.match(idea, /^Plan a fix for the open threat "Reads the notes of others"/u);
  assert.match(idea, /- Guard: none found/u);
  assert.match(idea, /- Done when: a test fails without the fix/u);
});
