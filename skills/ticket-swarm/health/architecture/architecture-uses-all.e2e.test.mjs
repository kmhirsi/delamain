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

test('the snapshot holds interfaces and uses', async (t) => {
  const snapshot = await snapshotOf(t);
  assert.ok(Object.hasOwn(snapshot, 'interfaces'));
  assert.ok(Object.hasOwn(snapshot, 'uses'));
});

test('the interface part lists its names, with the parts that rely on each', async (t) => {
  const { interfaces } = await snapshotOf(t);
  const body = text(interfaces);
  for (const name of ['loadSave', 'writeSave']) {
    assert.ok(body.includes(name), `${name} is offered by Saves`);
  }
  assert.ok(entriesWith(interfaces, 'loadSave', 'Command line').length > 0, 'Command line relies on loadSave');
  assert.ok(entriesWith(interfaces, 'clamp', 'Rendering').length > 0, 'Rendering relies on clamp of Helpers');
});

test('the use around an interface shows the file, the names, the user part and the count', async (t) => {
  const { uses } = await snapshotOf(t);
  const [entry] = entriesWith(uses, 'saves/store.mjs', 'writeRecord', 'Web UI');
  assert.ok(entry, 'Web UI takes writeRecord from the inner file saves/store.mjs');
  assert.match(text(entry), /\b1\b/, 'the number of uses');
});

test('the part with no interface lists the files others reach and the names each takes', async (t) => {
  const { uses } = await snapshotOf(t);
  const entry = uses.find((use) => use.file === 'rendering/draw.mjs' && use.noInterface);
  assert.ok(entry, 'rendering/draw.mjs is reached with the name draw');
  assert.deepEqual(entry.names, ['draw']);
});

test('a name offered and used by no part is marked', async (t) => {
  const { interfaces } = await snapshotOf(t);
  const [entry] = entriesWith(interfaces, 'exportSave', 'No part uses it');
  assert.ok(entry, 'exportSave of saves/index.mjs');
  assert.ok(!text(entry).includes('loadSave'), 'the mark sits on exportSave only');
});

const ROUTE_FILES = {
  'srv/server.mjs': [
    "import { routes } from './routes.mjs';",
    '',
    'export const serve = (req) => routes(req);',
    '',
  ].join('\n'),
  'srv/routes.mjs': [
    "import { planRoutes } from './plan-routes.mjs';",
    '',
    'export const routes = (req) => planRoutes(req);',
    '',
  ].join('\n'),
  'srv/plan-routes.mjs': [
    'export const planRoutes = (req) => {',
    "  if (req.method === 'GET' && req.url === '/plan/data') {",
    '    return { ok: true };',
    '  }',
    '  return null;',
    '};',
    '',
  ].join('\n'),
  'ui/plan.mjs': "export const load = () => fetch('/plan/data');\n",
  'bin/cli.mjs': [
    "import { spawnSync } from 'node:child_process';",
    "import path from 'node:path';",
    '',
    "const script = path.join(import.meta.dirname, '..', 'tool', 'board.mjs');",
    'export const run = () => spawnSync(process.execPath, [script]);',
    '',
  ].join('\n'),
  'tool/board.mjs': "console.log('board');\n",
};

const linked = (snapshot, file, target) => snapshot.links.some((link) => link.file === file && link.target === target);

test('a page that fetches a route is linked to the module that handles it', async (t) => {
  const snapshot = await snapshotOf(t, ROUTE_FILES);
  assert.ok(linked(snapshot, 'ui/plan.mjs', 'srv/plan-routes.mjs'));
});

test('a module that spawns a script is linked to that script', async (t) => {
  const snapshot = await snapshotOf(t, ROUTE_FILES);
  assert.ok(linked(snapshot, 'bin/cli.mjs', 'tool/board.mjs'));
});

const PYTHON_AND_ALIAS_FILES = {
  'py/app/__init__.py': '',
  'py/app/core.py': 'def run(job):\n    return job\n',
  'py/app/cli.py': 'from app.core import run\n\n\ndef main():\n    return run(1)\n',
  'web/tsconfig.json':
    '{\n  // aliases\n  "compilerOptions": { "baseUrl": ".", "paths": { "@lib/*": ["lib/*"] } },\n}\n',
  'web/lib/util.ts': 'export const util = 1;\n',
  'web/main.ts': "import { util } from '@lib/util';\n\nexport const main = () => util;\n",
};

test('a Python import and a tsconfig path alias are each linked to the file they name', async (t) => {
  const snapshot = await snapshotOf(t, PYTHON_AND_ALIAS_FILES);
  assert.ok(linked(snapshot, 'py/app/cli.py', 'py/app/core.py'), 'the Python import');
  assert.ok(linked(snapshot, 'web/main.ts', 'web/lib/util.ts'), 'the alias import');
  assert.ok(!text(snapshot.imports).includes('"package":"@lib'), 'the alias is not an outside package');
  const python = entriesWith(snapshot, '"path":"py/app/cli.py"').at(0);
  assert.ok(python, 'the Python file is in the record');
  assert.ok(!text(python).includes('Uses not read'), 'the Python file is read');
});

const COMPONENT_FILES = {
  'ui/App.vue':
    "<template><Card /></template>\n<script setup lang=\"ts\">\nimport Card from './Card.vue';\nimport { fmt } from './fmt';\n</script>\n",
  'ui/Card.vue': '<template><p>card</p></template>\n<script>\nexport default { name: "Card" };\n</script>\n',
  'ui/fmt.ts': 'export const fmt = (x: number) => String(x);\n',
  'ui/Page.svelte': "<script>\n  import Card from './Card.vue';\n</script>\n<Card />\n",
  'ui/index.astro': "---\nimport { fmt } from './fmt';\n---\n<p>{fmt(1)}</p>\n",
  'kit/package.json': '{ "name": "kit" }\n',
  'kit/src/lib/api.js': 'export const get = () => 1;\n',
  'kit/src/routes/+page.svelte':
    "<script>\n  import { get } from '$lib/api.js';\n  import { page } from '$app/state';\n</script>\n",
};

test('the script of a Vue, Svelte or Astro component is read for its imports', async (t) => {
  const snapshot = await snapshotOf(t, COMPONENT_FILES);
  assert.ok(linked(snapshot, 'ui/App.vue', 'ui/Card.vue'), 'a Vue component imports another');
  assert.ok(linked(snapshot, 'ui/App.vue', 'ui/fmt.ts'), 'a script setup in TypeScript');
  assert.ok(linked(snapshot, 'ui/Page.svelte', 'ui/Card.vue'), 'a Svelte component');
  assert.ok(linked(snapshot, 'ui/index.astro', 'ui/fmt.ts'), 'the frontmatter of an Astro page');
  assert.ok(linked(snapshot, 'kit/src/routes/+page.svelte', 'kit/src/lib/api.js'), 'the $lib alias of SvelteKit');
  assert.ok(!text(snapshot.imports).includes('"package":"$app'), 'a $app module is the kit, not a package of its own');
});
