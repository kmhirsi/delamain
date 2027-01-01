import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACT_SPECS, levelOf, namesIt, readAct, readFeature, runAct } from './app-acts.mjs';

test('an act is one of the known names, with what it needs', () => {
  assert.deepEqual(readAct({ action: 'create_branch', name: 'try/folder', asked: true, extra: 'x' }), {
    ok: true,
    act: { action: 'create_branch', name: 'try/folder' },
    asked: true,
    from: '',
  });
  for (const action of ['git push', 'constructor', '', null, 'force_push', ['push']]) {
    assert.match(readAct({ action }).error, /by name only/u, String(action));
  }
  for (const name of ['-f', '--force', 'a b', 'a..b', 'a@{1}', 'x:y', '', 'a/', 'a\nb;rm', '.hidden', undefined]) {
    assert.equal(readAct({ action: 'delete_branch', name }).ok, false, String(name));
  }
  assert.match(readAct({ action: 'commit' }).error, /message/u);
  assert.match(readAct({ action: 'pause_run', ticket: '12' }).error, /ticket/u);
  assert.match(readAct({ action: 'open_view', view: 'toString' }).error, /view/u);
});

test('only a plain true counts as asked by the owner', () => {
  for (const asked of ['true', 1, undefined, null, {}]) {
    assert.equal(readAct({ action: 'push', asked }).asked, false);
  }
});

test('a push, a merge and a delete always wait for the owner', () => {
  for (const [action, name] of [['push'], ['merge_branch', 'x'], ['delete_branch', 'x']]) {
    assert.equal(levelOf(action), 'risk');
    assert.match(runAct('do', { action, name, asked: true }).text, /Nothing is done until then/u);
    assert.equal(namesIt(action, 'What does ticket #412 still need?'), false);
  }
  assert.equal(namesIt('push', 'ok, push it'), true);
  assert.match(runAct('do', { action: 'open_terminal', asked: true }).text, /does it now/u);
  assert.match(runAct('do', { action: 'open_terminal', asked: false }).text, /sees a card/u);
  assert.equal(runAct('do', { action: 'rm -rf' }).isError, true);
});

test('a feature has a title and a summary, and a bounded list of what goes along', () => {
  const files = Array.from({ length: 40 }, (_, n) => `src/${n}.js`);
  const { feature } = readFeature({ title: ' One\nfolder ', summary: 'x'.repeat(5000), files, findings: 'no' });
  assert.equal(feature.title, 'One folder');
  assert.equal(feature.summary.length, 1200);
  assert.deepEqual([feature.files.length, feature.findings], [12, []]);
  assert.equal(readFeature({ title: 'x' }).ok, false);
  assert.match(runAct('plan_feature', { title: 'a', summary: 'b' }).text, /Start planning/u);
  assert.equal(ACT_SPECS.length, 2);
});
