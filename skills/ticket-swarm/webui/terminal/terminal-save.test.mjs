import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { heldOnce } from '../../fixtures/held-once.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { savedApps } from '../run-app/run-saved.mjs';
import { terminalSettings } from './terminal-access.mjs';

function tempHome(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'terminal-save-'));
  t.after(() => removeLater(home));
  return home;
}

test('the settings of the terminal are saved although another program holds their file for a moment', (t) => {
  const settings = terminalSettings(tempHome(t));
  const refused = heldOnce(t);
  settings.change({ size: 15 });
  assert.equal(refused(), 1);
  assert.equal(settings.read().size, 15);
});

test('a command of Run app is saved although another program holds its file for a moment', (t) => {
  const home = tempHome(t);
  const saved = savedApps({ home, root: home });
  const refused = heldOnce(t);
  saved.save({ name: 'Site', command: 'npm run dev' });
  assert.equal(refused(), 1);
  assert.deepEqual(
    saved.read().apps.map(({ name }) => name),
    ['Site'],
  );
});
