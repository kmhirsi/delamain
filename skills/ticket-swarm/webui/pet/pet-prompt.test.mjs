import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerLine, checkShow, SHOWN, TOOL } from '../../mcp/home-mcp.mjs';
import { passportLines, SYSTEM, VIEW_GUIDE } from './pet-prompt.mjs';

const PASSPORT = {
  name: 'widget',
  kind: 'Command-line tool',
  about: 'A tool for widgets.',
  targets: [{ id: 'os', label: 'Operating system', values: [{ value: 'Linux', proof: 'ci', source: 'ci.yml' }] }],
  madeOf: { languages: [{ name: 'Go', share: 1 }], files: 12, licence: 'MIT' },
};

test('the show tool takes a view of the app with a reason, and nothing else; the server lists the tools of the agent', () => {
  assert.equal(checkShow({ view: 'plan', why: 'Plan the first feature there.' }).isError, false);
  assert.equal(checkShow({ view: 'home', why: 'x' }).isError, true);
  assert.equal(checkShow({ view: 'plan' }).isError, true);
  assert.equal(checkShow({ view: 'plan', why: 'x'.repeat(301) }).isError, true);
  assert.equal(checkShow(null).isError, true);
  const listed = answerLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    [TOOL, 'propose', 'findings', 'accept_findings', 'reopen_findings'],
  );
});

test('the guide names every view the show tool can point at, and the system prompt lists them', () => {
  assert.deepEqual(VIEW_GUIDE.map(([view]) => view).toSorted(), [...SHOWN].toSorted());
  assert.match(SYSTEM, /- plan \(Planning\): /u);
});

test('the passport lines name the repo, its targets with their proof, and what it is made of', () => {
  assert.deepEqual(passportLines(PASSPORT), [
    'Name: widget. Kind: Command-line tool.',
    'About: A tool for widgets.',
    'Operating system: Linux (ci, ci.yml)',
    'Made of: Go 100% · 12 files · licence MIT',
  ]);
});
