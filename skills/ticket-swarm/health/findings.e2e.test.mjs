import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { makeArchitectureRepo } from '../fixtures/architecture-harness.mjs';
import { ACCEPT, FINDINGS, REOPEN } from '../mcp/finding-tools.mjs';
import { changesOf } from '../webui/codebase/webui-codebase-changes.mjs';
import { codebaseOf, servedOf } from '../webui/codebase/webui-codebase.mjs';
import { ACCEPTED_DOC } from './architecture/architecture-accepted.mjs';
import { listText } from './findings.mjs';
import { FINDINGS_COMMAND } from './index.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const RULE = 'rule:Command line->Web UI';
const SERVERS = ['home', 'plan'];
const listOf = (root) => JSON.parse(readFileSync(path.join(root, ACCEPTED_DOC), 'utf8'));

function repoOf(t) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const file = path.join(repo.root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const rules = [{ from: 'Command line', deny: 'Web UI', why: 'ADR-1' }];
  writeFileSync(file, JSON.stringify({ health: { architecture: { rules } } }));
  execFileSync('git', ['-C', repo.root, 'add', '-A']);
  execFileSync('git', ['-C', repo.root, 'commit', '-q', '--no-verify', '-m', 'rules']);
  return repo.root;
}

function run(root, ...args) {
  const out = spawnSync(process.execPath, [FINDINGS_COMMAND, ...args], { cwd: root, encoding: 'utf8' });
  return { ok: out.status === 0, text: out.status === 0 ? out.stdout : out.stderr };
}

function call(server, root, name, args) {
  const line = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const file = path.join(import.meta.dirname, '..', 'mcp', `${server}-mcp.mjs`);
  const out = spawnSync(process.execPath, [file, root, FINDINGS_COMMAND], { input: `${line}\n`, encoding: 'utf8' });
  const { result } = JSON.parse(out.stdout);
  return { ok: !result.isError, text: result.content[0].text };
}

const served = async (root) => servedOf(root, await codebaseOf(root)).lenses;
const refs = (list) => list.map((one) => one.ref);

for (const server of SERVERS) {
  test(`an agent lists, accepts and reopens a finding through the ${server} server, and the view follows`, async (t) => {
    const root = repoOf(t);
    assert.match(call(server, root, FINDINGS, {}).text, new RegExp(`\\[${RULE}\\]`, 'u'));
    const reason = 'The export draws a preview.';
    const said = call(server, root, ACCEPT, {
      findings: [
        { id: RULE, reason },
        { id: 'no-interface:Rendering', reason: 'It is small.' },
      ],
    });
    assert.ok(said.ok, said.text);
    const lenses = await served(root);
    assert.ok(!refs(lenses.structure).includes(RULE));
    assert.equal(lenses.accepted.find((one) => one.ref === RULE).accepted.reason, reason);
    assert.match(call(server, root, FINDINGS, {}).text, /ACCEPTED: 2\n[^]*The export draws a preview\./u);
    assert.ok(call(server, root, REOPEN, { ids: [RULE] }).ok);
    assert.ok(refs((await served(root)).structure).includes(RULE));
    assert.deepEqual(
      listOf(root).map((one) => one.id),
      ['no-interface:Rendering'],
    );
  });
}

test('an id that is not there, a reason that is missing and a broken list write nothing', (t) => {
  const root = repoOf(t);
  const none = call('home', root, ACCEPT, { findings: [{ id: 'rule:none', reason: 'x' }] });
  assert.deepEqual([none.ok, /There is no finding rule:none/u.test(none.text)], [false, true]);
  assert.match(run(root, 'accept', RULE).text, /Give the reason/u);
  assert.equal(call('home', root, ACCEPT, {}).ok, false);
  assert.equal(run(root, 'reopen', RULE).ok, false);
  writeFileSync(path.join(root, ACCEPTED_DOC), '{ broken');
  assert.match(run(root, 'accept', RULE, '--reason', 'x').text, /cannot be read/u);
  assert.equal(readFileSync(path.join(root, ACCEPTED_DOC), 'utf8'), '{ broken');
});

test('an accepted import is no new problem and no fixed one, and the next import that breaks the rule is new', async (t) => {
  const root = repoOf(t);
  execFileSync('git', ['-C', root, 'switch', '-q', '-c', 'work']);
  assert.ok(run(root, 'accept', RULE, '--reason', 'It draws a preview.').ok);
  const quiet = await changesOf(root, { problems: true, since: 'branch' });
  assert.deepEqual([quiet.fresh, quiet.fixed], [[], 0]);
  appendFileSync(path.join(root, 'cli', 'export.mjs'), "\nexport { play } from '../webui/play.mjs';\n");
  const { fresh } = await changesOf(root, { problems: true, since: 'branch' });
  assert.deepEqual(fresh.find((one) => one.id === RULE).pairs, [['cli/export.mjs', 'webui/play.mjs']]);
});

test('the findings can be asked for one lens, and a lens that does not exist is refused', (t) => {
  const root = repoOf(t);
  const rule = new RegExp(`\\[${RULE}\\]`, 'u');
  assert.match(call('plan', root, FINDINGS, { lens: 'structure' }).text, rule);
  const quality = call('plan', root, FINDINGS, { lens: 'quality', hints: true });
  assert.ok(quality.ok);
  assert.doesNotMatch(quality.text, rule);
  const wrong = run(root, '--lens', 'walrus');
  assert.ok(!wrong.ok);
  assert.match(wrong.text, /There is no lens walrus\. Name one of: structure, quality, security\./u);
});

const one = (lens, ref) => ({ ref, lens, severity: 'warning', title: ref, text: 'x' });

test('the count of the list says how many each lens holds, as the views count them', () => {
  const open = [one('structure', 'a'), one('structure', 'b'), one('quality', 'c')];
  assert.match(listText({ open, accepted: [] }), /^TO LOOK AT: 3 \(Structure 2, Quality 1\)$/mu);
  assert.match(listText({ open: open.slice(0, 2), accepted: [] }), /^TO LOOK AT: 2$/mu);
});
