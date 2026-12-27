import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT, keepRun, logsOf, rootRule } from './run-keep.mjs';
import { rulesFor } from './scrub.mjs';

const T = '2026-01-02T03:04:05.000Z';
const OWN = { home: String.raw`C:\Users\Marta`, users: ['Marta'], machines: ['WORKSHOP-7'] };
const lines = (...events) => events.map((event) => JSON.stringify(event)).join('\n');

function repoWith(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'run-keep-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

const said = (content, more) => ({
  type: 'assistant',
  timestamp: T,
  message: { id: 'm', model: 'x', content },
  ...more,
});

test('a folder is found in every spelling an agent writes it in', () => {
  const rule = rootRule(String.raw`C:\Users\Marta\notes`);
  for (const spelling of [
    String.raw`C:\Users\Marta\notes`,
    String.raw`c:\\Users\\Marta\\notes`,
    'C:/Users/Marta/notes',
    '/c/Users/Marta/notes',
  ]) {
    assert.equal(`in ${spelling}/a.mjs`.replaceAll(rule, ROOT), `in ${ROOT}/a.mjs`);
  }
  assert.equal('/home/marta/notes/a'.replaceAll(rootRule('/home/marta/notes'), ROOT), `${ROOT}/a`);
});

test('a log keeps what an agent said, ran and got back, and drops what the page never shows', (t) => {
  const root = repoWith(t, {
    '.claude/swarm/p1/2-coder.jsonl': lines(
      { type: 'stream_event', timestamp: T, event: {} },
      said([
        { type: 'thinking', thinking: 'long', signature: 'abc' },
        { type: 'text', text: 'I read it.' },
        { type: 'tool_use', id: 'u', name: 'Bash', input: { command: 'npm test' } },
      ]),
      said([{ type: 'text', text: 'from a helper' }], { parent_tool_use_id: 'u' }),
      {
        type: 'user',
        timestamp: T,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'u',
              content: [
                { type: 'text', text: 'y'.repeat(9000) },
                { type: 'image', source: {} },
              ],
            },
          ],
        },
      },
    ),
    '.claude/swarm/p1/2-coder.in.jsonl': lines(said([])),
    '.claude/swarm/orch/p1-a.jsonl': lines(said([{ type: 'text', text: 'All tickets run.' }])),
    '.claude/swarm/orch/p9-a.jsonl': lines(said([{ type: 'text', text: 'another run' }])),
    '.claude/swarm/usage.jsonl': lines({ t: T, cost: 1 }),
  });
  const logs = logsOf({ root, key: 'p1' });
  assert.deepEqual(Object.keys(logs).toSorted(), ['orch/p1-a.jsonl', 'p1/2-coder.jsonl', 'usage.jsonl']);
  const [spoke, got, ...more] = logs['p1/2-coder.jsonl'].split('\n').map((line) => JSON.parse(line));
  assert.equal(more.length, 0);
  assert.deepEqual(
    spoke.message.content.map(({ type }) => type),
    ['text', 'tool_use'],
  );
  assert.equal(got.message.content[0].content.length, 1);
  assert.equal(got.message.content[0].content[0].text.length, 1501);
});

const exec = async (args) =>
  args.includes('issue')
    ? { code: 0, out: JSON.stringify({ title: 'Ask Marta', body: 'Do it', planned: 'tier1' }) }
    : { code: 0, out: '' };

test('a kept run holds the tickets, the diffs and the contract, with no private name in any of them', async (t) => {
  const root = repoWith(t, {
    '.claude/swarm/p1.json': JSON.stringify({ parent: 1, tickets: { 2: { phase: 'done', history: [] } } }),
    '.claude/swarm/usage.jsonl': lines({ t: T, by: 'Marta' }),
    '.claude/swarm/p1/2-coder.jsonl': '',
    '.claude/swarm/orch/p1-a.jsonl': '',
    '.claude/agents/swarm-coder.md': 'Ask Marta.',
    'docs/agents/pipeline.json': '{"stages":[]}',
  });
  writeFileSync(
    path.join(root, '.claude/swarm/orch/p1-a.jsonl'),
    lines(said([{ type: 'text', text: `Marta works in ${path.join(root, 'src')} on WORKSHOP-7` }])),
  );
  const kept = await keepRun({ root, key: 'p1', rules: rulesFor(OWN), exec });
  assert.equal(kept.parent, 1);
  assert.deepEqual(Object.keys(kept.tickets), ['2']);
  assert.deepEqual(Object.keys(kept.docs).toSorted(), ['.claude/agents/swarm-coder.md', 'docs/agents/pipeline.json']);
  const all = JSON.stringify(kept);
  assert.doesNotMatch(all, /marta|workshop-7/iu);
  assert.ok(all.includes(ROOT));
  assert.ok(!all.includes(path.basename(root)));
});
