import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileAct } from './file-viewer.mjs';

const root = 'C:\\repos\\app';
const file = 'src/orders/total.mjs';

test('on a remote page the file link opens the viewer and has no vscode address', () => {
  const act = fileAct({ root, file, remote: true });
  assert.equal(act.href, undefined);
  assert.equal(typeof act.open, 'string');
  assert.ok(act.open.includes('src/orders/total.mjs'));
  assert.equal(JSON.stringify(act).includes('vscode:'), false);
});

test('on a remote page a file under a Windows root still opens the viewer', () => {
  const act = fileAct({ root: 'D:/work/shop', file: 'docs/notes.md', remote: true });
  assert.equal(JSON.stringify(act).includes('vscode:'), false);
  assert.ok(act.open.includes('docs/notes.md'));
});

test('on a local page the file link is the vscode address of the file', () => {
  const act = fileAct({ root, file, remote: false });
  assert.equal(act.open, undefined);
  assert.equal(typeof act.href, 'string');
  assert.ok(act.href.startsWith('vscode://file/'));
  assert.ok(act.href.endsWith('src/orders/total.mjs'));
});

test('the remote and local answers name the same file', () => {
  const local = fileAct({ root, file, remote: false });
  const remote = fileAct({ root, file, remote: true });
  assert.ok(local.href.includes('total.mjs'));
  assert.ok(remote.open.includes('total.mjs'));
});
