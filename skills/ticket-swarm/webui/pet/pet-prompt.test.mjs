import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerLine, checkShow, SHOWN, TOOL } from '../../mcp/home-mcp.mjs';
import { draftNews, passportLines, SYSTEM, VIEW_GUIDE } from './pet-prompt.mjs';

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
    [
      TOOL,
      'propose',
      'look',
      'go',
      'do',
      'plan_feature',
      'report_audit',
      'report_attack',
      'report_design_notes',
      'offer_run_app',
      'findings',
      'accept_findings',
      'reopen_findings',
    ],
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

test('the system prompt sends a change to a view through a draft, and the picture of the page is gone', () => {
  assert.match(
    SYSTEM,
    /builds three views with you by talking: Architecture \(docs\/MAP\.md and docs\/STORIES\.md, or docs\/agents\/threat-model\.json in a draft of its own\)/u,
  );
  assert.match(
    SYSTEM,
    /do not edit those files: read what you need with your file tools \(a shell command would stop the owner for an OK\), then call mcp__swarm-home__propose with the change itself/u,
  );
  assert.doesNotMatch(SYSTEM, /picture of/iu);
});

const draft = (id, state, rev, more = {}) => ({ kind: 'proposed', id, title: `Draft ${id}`, state, rev, ...more });
const lines = (items) => draftNews(items)[0].lines;

test('the next message tells the agent what the owner did with its drafts since their last message', () => {
  assert.deepEqual(lines([{ kind: 'you', rev: 1 }]), []);
  assert.deepEqual(lines([{ kind: 'you', rev: 1 }, draft('a', 'building', 2)]), []);
  const told = lines([
    draft('old', 'accepted', 1),
    { kind: 'you', rev: 2 },
    draft('a', 'committed', 5, { commit: { sha: 'abc1234', message: 'Update MAP.md', branch: 'main' } }),
    draft('b', 'discarded', 6),
    draft('c', 'open', 7),
  ]);
  assert.equal(told[0], 'YOUR DRAFTS:');
  assert.equal(told.length, 4);
  assert.equal(told[1], 'The owner accepted the draft "Draft a" and committed it: Update MAP.md (abc1234).');
  assert.equal(told[2], 'The owner discarded the draft "Draft b": nothing was written.');
  assert.match(told[3], /"Draft c" is open: the owner has not accepted it/u);
  assert.doesNotMatch(told.join('\n'), /Draft old/u);
});
