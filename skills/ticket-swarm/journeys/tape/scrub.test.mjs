import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findPrivate, rulesFor, scrubBytes, scrubText, scrubUrl, scrubValue } from './scrub.mjs';

const RULES = rulesFor({
  home: String.raw`C:\Users\Marta`,
  users: ['Marta'],
  accounts: ['mvdberg', 'ox'],
  machines: ['WORKSHOP-7'],
  words: ['Project Heron'],
});
const HEX = '0123456789abcdef0123456789abcdef';
const KEY = (edge) => `-----${edge} RSA PRIVATE KEY-----`;

const CASES = {
  'home folder': [
    [String.raw`C:\Users\Zed\repos`, String.raw`C:\Users\demo\repos`],
    [String.raw`"C:\\Users\\Zed\\repos"`, String.raw`"C:\\Users\\demo\\repos"`],
    ['c:/Users/Zed/repos', 'c:/Users/demo/repos'],
    ['/c/Users/Zed/repos', '/c/Users/demo/repos'],
    ['C%3A%5CUsers%5CZed%5Crepos', 'C%3A%5CUsers%5Cdemo%5Crepos'],
    ['cd /Users/zed/repos', 'cd /Users/demo/repos'],
    ['cd /home/zed/repos', 'cd /home/demo/repos'],
    ['projects/C--Users-Zed-repos', 'projects/C--Users-demo-repos'],
  ],
  'user name': [['the plan of MARTA', 'the plan of demo']],
  'account name': [
    ['https://github.com/mvdberg/notes', 'https://github.com/example/notes'],
    ['by ox, in a box', 'by example, in a box'],
  ],
  'machine name': [['on workshop-7 now', 'on desk now']],
  'private word': [['project heron ships', 'private ships']],
  'e-mail address': [['mail zed.q+x@mail.corp.io now', 'mail demo@example.com now']],
  'tailnet name': [
    ['https://box-2.tail1a2b3c.ts.net:8443/v2', 'https://desk.tail00000.ts.net:8443/v2'],
    ['tailnet tail1a2b3c is up', 'tailnet tail00000 is up'],
  ],
  'Tailscale IP': [
    ['http://100.101.7.9:4471', 'http://100.64.0.1:4471'],
    ['fd7a:115c:a1e0:ab12::7:1', 'fd7a:115c:a1e0::1'],
  ],
  'local IP': [
    ['192.168.1.20:80', '10.0.0.1:80'],
    ['at 10.1.2.3.', 'at 10.0.0.1.'],
    ['172.20.0.4', '10.0.0.1'],
    ['fe80::1c2d:3e4f', 'fe80::1'],
  ],
  token: [
    [`${'ghp'}_${HEX}`, 'TOKEN'],
    [`${'github_pat'}_${HEX}`, 'TOKEN'],
    [`${'sk-ant'}-api03-${HEX}`, 'TOKEN'],
    [`${'tskey'}-auth-${HEX}`, 'TOKEN'],
    [`${'AKIA'}ABCDEFGHIJKLMNOP`, 'TOKEN'],
    [`Authorization: Bearer ${HEX}`, 'Authorization: Bearer TOKEN'],
    ['https://zed:hunter22@git.host/x', 'https://zed:TOKEN@git.host/x'],
    [`${KEY('BEGIN')}\nabc\n${KEY('END')}`, 'TOKEN'],
  ],
};

for (const [kind, list] of Object.entries(CASES)) {
  test(`${kind}: found, replaced, and not found again`, () => {
    for (const [text, clean] of list) {
      assert.ok(
        findPrivate(text, RULES).some((one) => one.kind === kind),
        `not found in ${text}`,
      );
      assert.equal(scrubText(text, RULES), clean);
      assert.deepEqual(findPrivate(clean, RULES), []);
    }
  });
}

test('what is not private stays as it is', () => {
  for (const text of [
    'http://127.0.0.1:4471/v2',
    'webui/home/home.css and /v2/views/home/home.css',
    'version 1.10.0.2',
    'a task-of-the-day-with-a-long-name-in-it',
    'git@github.com:example/notes.git',
    '@media (min-width: 10px)',
    'npm i @scope/pack@1.2.3',
    'the tailored detail',
    HEX,
  ]) {
    assert.equal(scrubText(text, RULES), text);
  }
});

test('JSON stays JSON, also where an address follows an escaped new line, and in JSON kept as text', () => {
  const inner = JSON.stringify({ note: 'line\nzed@corp.io', at: String.raw`C:\Users\Marta\notes` });
  const value = { 'C:/Users/Marta/a.js': ['x\nzed@corp.io', inner], n: 3, none: null };
  const clean = JSON.parse(scrubBytes(Buffer.from(JSON.stringify(value)), 'application/json', RULES).toString());
  assert.deepEqual(clean, {
    'C:/Users/demo/a.js': [
      'x\ndemo@example.com',
      JSON.stringify({ note: 'line\ndemo@example.com', at: String.raw`C:\Users\demo\notes` }),
    ],
    n: 3,
    none: null,
  });
  assert.equal(scrubText(String.raw`say \nzed@corp.io`, RULES), String.raw`say \ndemo@example.com`);
  assert.equal(scrubValue('{ "spaced": 1 }', RULES), '{ "spaced": 1 }');
});

test('an address with a private query is the address the page will ask for', () => {
  const asked = `/pet/file?path=${encodeURIComponent(String.raw`C:\Users\Marta\notes\a.js`)}&n=1`;
  const later = `/pet/file?n=1&path=${encodeURIComponent(String.raw`C:\Users\demo\notes\a.js`)}`;
  assert.equal(scrubUrl(asked, RULES), scrubUrl(later, RULES));
  assert.equal(scrubUrl('/proof/p12/pr-1/after.png', RULES), '/proof/p12/pr-1/after.png');
});

test('a home folder that is not under Users is found too', () => {
  const rules = rulesFor({ home: String.raw`D:\people\zed` });
  assert.equal(scrubText(String.raw`"D:\\people\\zed\\x"`, rules), String.raw`"/demo-home\\x"`);
  assert.equal(scrubText('/d/people/zed/x', rules), '/demo-home/x');
});

test('a picture is left byte for byte', () => {
  const bytes = Buffer.from([0x89, 0x50, 0xff, 0x00, 0xfe]);
  assert.equal(scrubBytes(bytes, 'image/png', RULES), bytes);
});

test('nothing of the plan limits of the owner or of an agent session stays', () => {
  const window = { name: 'week', used: 0.4, resetsAt: '2026-01-02T00:00:00Z', spendUsd: 12 };
  const clean = scrubValue(
    {
      planUsage: [{ provider: 'claude', windows: [window] }],
      health: { usage: [{ provider: 'claude', status: 'warn', detail: 'session 74%' }] },
      status: { providers: [{ id: 'claude', rateLimit: { status: 'allowed', resetsAt: window.resetsAt } }] },
      run: { usage: { costUsd: 3, rateLimit: { utilization: 0.7 } } },
      session: { claudeSession: 'c9c6ad62-0000-4000-9000-000000000000', costUsd: 2 },
    },
    RULES,
  );
  assert.deepEqual(clean, {
    planUsage: [],
    health: { usage: [] },
    status: { providers: [{ id: 'claude', rateLimit: null }] },
    run: { usage: { costUsd: 3, rateLimit: null } },
    session: { claudeSession: '00000000-0000-4000-8000-000000000000', costUsd: 2 },
  });
});
