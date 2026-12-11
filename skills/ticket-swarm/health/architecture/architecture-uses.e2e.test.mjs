// The uses of the architecture record (#226): exports, imports and who relies on each name, on the fixture repo.
// The shapes under `interfaces` and `uses` are read by their content, not by field names.
// The slow tests; the fast ones are in architecture-uses.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { architectureOf } from './architecture.mjs';
import { makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const exec = (cmd, args, options) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...options });
const git = (cwd, ...args) => exec('git', args, { cwd }).trim();

/** The fixture repo with `extra` files committed on main, and its snapshot. */
async function snapshotOf(t, extra = {}) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  if (Object.keys(extra).length > 0) {
    for (const [file, text] of Object.entries(extra)) {
      mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
      writeFileSync(path.join(repo.root, file), text);
    }
    git(repo.root, 'add', '-A');
    git(repo.root, 'commit', '-q', '--no-verify', '-m', 'extra');
  }
  const snapshot = await architectureOf(repo.root, { exec });
  return snapshot;
}

const text = (value) => JSON.stringify(value ?? null);

/** The entries (objects) of a tree whose own text holds every needle, the smallest first. */
function entriesWith(tree, ...needles) {
  const found = [];
  const walk = (value) => {
    if (value && typeof value === 'object') {
      if (needles.every((needle) => text(value).includes(needle))) {
        found.push(value);
      }
      for (const child of Object.values(value)) {
        walk(child);
      }
    }
  };
  walk(tree);
  return found.toSorted((a, b) => text(a).length - text(b).length);
}

test('a test that imports an inner file of the part it tests is no use around the interface', async (t) => {
  const plain = await snapshotOf(t);
  const withTest = await snapshotOf(t, {
    'saves/store.test.mjs': "import { readRecord } from './store.mjs';\nexport const t = readRecord;\n",
  });
  assert.equal(text(withTest.uses), text(plain.uses));
});

test('`import *` counts as one use of `all names`', async (t) => {
  const { uses } = await snapshotOf(t, {
    'webui/all.mjs': "import * as saves from '../saves/index.mjs';\nexport const all = saves;\n",
  });
  const [entry] = entriesWith(uses, 'webui/all.mjs', 'all names');
  assert.ok(entry, 'webui/all.mjs takes all names');
});

test('a part with a surface and no interface is a top', async (t) => {
  const { interfaces } = await snapshotOf(t);
  const body = text(interfaces).toLowerCase();
  assert.ok(body.includes('top'), 'a top is marked');
  assert.ok(entriesWith(interfaces, 'Web UI').some((entry) => /top/i.test(text(entry))));
});

test('the base is the part more than half the other parts use', async (t) => {
  const { interfaces } = await snapshotOf(t, {
    // Files already on the map, so Web UI and Command line join Rendering and Physics in using Helpers.
    'webui/hud.mjs':
      "import { clamp } from '../helpers/index.mjs';\nexport const score = (world) => clamp(world.score, 0, 9);\n",
    'physics/index.mjs': [
      "import { draw } from '../rendering/draw.mjs';",
      "import { clamp } from '../helpers/index.mjs';",
      '',
      'export const bounds = (world) => ({ width: clamp(world.width ?? 10, 0, 99) });',
      'export const step = (world) => ({ ...world, frame: draw(world) });',
      '',
    ].join('\n'),
    'cli/export.mjs': [
      "import { score } from '../webui/hud.mjs';",
      "import { loadSave } from '../saves/index.mjs';",
      "import { clamp } from '../helpers/index.mjs';",
      '',
      'export const exportSave = (name) => clamp(score(loadSave(name)), 0, 9) + name;',
      '',
    ].join('\n'),
  });
  const helpers = interfaces.find((entry) => entry.part === 'Helpers');
  const rendering = interfaces.find((entry) => entry.part === 'Rendering');
  assert.ok(helpers?.base, 'Helpers is used by 4 of the 6 other parts');
  assert.ok(!rendering?.base, 'Rendering is used by 2 of the 6 other parts');
});

test('packages and built-in modules appear per part with the number of files that import each', async (t) => {
  const { interfaces } = await snapshotOf(t, {
    'helpers/clamp.mjs': "import fs from 'node:fs';\nimport pad from 'left-pad';\nexport const clamp = [fs, pad];\n",
    'helpers/index.mjs':
      "import { readFileSync } from 'node:fs';\nexport { clamp } from './clamp.mjs';\nexport const defaults = readFileSync;\n",
  });
  const part = interfaces.find((entry) => entry.part === 'Helpers');
  assert.equal(part?.packages.find((pkg) => pkg.name === 'node:fs')?.files, 2, 'two files import node:fs');
  assert.equal(part.packages.find((pkg) => pkg.name === 'left-pad')?.files, 1);
});
