// Each view the router names loads from the module path the Shell imports it by.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { VIEWS } from '../v2/shell/router.mjs';

const SHELL = path.join(import.meta.dirname, '..', 'v2', 'shell', 'shell.mjs');

test('the Shell imports each routed view from a module that exists', () => {
  const source = readFileSync(SHELL, 'utf8');
  const spec = /await import\(`([^`]*)`\)/u.exec(source)?.[1];
  assert.ok(spec, 'the Shell imports the routed view');
  assert.ok(VIEWS.length > 0);
  for (const view of VIEWS) {
    const file = path.resolve(path.dirname(SHELL), spec.replaceAll('${route.view}', view));
    assert.ok(existsSync(file), `view "${view}" has no module at ${file}`);
  }
});
