import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { diskTree } from '../health/architecture-record.mjs';
import { homeOf, languageFor } from './languages.mjs';
import { reachOf } from './reach.mjs';

function repoOf(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-reach-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  spawnSync('git', ['init', '-q'], { cwd: root });
  return root;
}

const CASES = {
  JavaScript: {
    guard: 'src/lock.mjs',
    attack: "import { isOpen } from './src/door.mjs';\n",
    files: {
      'src/lock.mjs': "import { read } from './words.mjs';\nimport fs from 'node:fs';\n",
      'src/words.mjs': "export { read } from './deep.mjs';\n",
      'src/deep.mjs': 'export const read = 1;\n',
      'src/door.mjs': "import { lock } from './lock.mjs';\nexport const isOpen = 1;\n",
      'src/other.mjs': "import './lock.mjs';\n",
    },
    reach: ['src/deep.mjs', 'src/door.mjs', 'src/lock.mjs', 'src/words.mjs'],
  },
  Python: {
    guard: 'app/lock.py',
    attack: 'from app.door import is_open\n',
    files: {
      'app/__init__.py': '',
      'app/lock.py': 'from . import words\nimport os\n',
      'app/words.py': 'A = 1\n',
      'app/door.py': 'from app.lock import x\n',
      'app/other.py': 'import app.lock\n',
    },
    reach: ['app/door.py', 'app/lock.py', 'app/words.py'],
  },
  Go: {
    guard: 'lock/lock.go',
    attack: 'package lock\n\nimport "testing"\n',
    files: {
      'go.mod': 'module example.com/shop\n',
      'lock/lock.go': 'package lock\n\nimport "example.com/shop/words"\n',
      'lock/beside.go': 'package lock\n',
      'lock/lock_test.go': 'package lock\n',
      'words/words.go': 'package words\n',
      'other/other.go': 'package other\n\nimport "example.com/shop/lock"\n',
    },
    reach: ['lock/beside.go', 'lock/lock.go', 'words/words.go'],
  },
  Rust: {
    guard: 'src/lock.rs',
    attack: 'use shop::door::open;\n',
    files: {
      'Cargo.toml': '[package]\nname = "shop"\n',
      'src/lib.rs': 'pub mod lock;\npub mod door;\npub mod words;\n',
      'src/lock.rs': 'use crate::words::read;\n',
      'src/words.rs': 'pub fn read() {}\n',
      'src/door.rs': 'pub fn open() {}\n',
    },
    reach: ['src/door.rs', 'src/lock.rs', 'src/words.rs'],
  },
  'C++': {
    guard: 'src/lock.cpp',
    attack: '#include "src/lock.cpp"\n#include "src/words.cpp"\n',
    files: {
      'src/lock.cpp': '#include "lock.hpp"\n#include <string>\n',
      'src/lock.hpp': '#include "words.hpp"\n',
      'src/words.hpp': '',
      'src/words.cpp': '#include "words.hpp"\n',
      'src/other.cpp': '#include "lock.hpp"\n',
    },
    reach: ['src/lock.cpp', 'src/lock.hpp', 'src/words.cpp', 'src/words.hpp'],
  },
  C: {
    guard: 'src/lock.c',
    attack: '#include "src/lock.c"\n',
    files: {
      'src/lock.c': '#include "words.h"\n#include <stdio.h>\n',
      'src/words.h': '',
      'src/other.c': '#include "words.h"\n',
    },
    reach: ['src/lock.c', 'src/words.h'],
  },
};

for (const [name, { guard, attack, files, reach }] of Object.entries(CASES)) {
  test(`${name}: the code a guard rests on is what it and its attack import`, async (t) => {
    const root = repoOf(t, files);
    const tree = diskTree(root);
    const language = languageFor(guard, tree);
    assert.equal(language.name, name);
    const file = language.place({ guard, home: homeOf(language, guard, tree) });
    const found = await reachOf(root, [{ file: guard }, { file, text: attack }], tree);
    assert.deepEqual(found.toSorted(), reach);
  });
}

test('imports are followed three steps from the guard, and a circle ends', async (t) => {
  const next = { a: 'b', b: 'c', c: 'd', d: 'e', e: 'a' };
  const root = repoOf(
    t,
    Object.fromEntries(Object.entries(next).map(([name, to]) => [`${name}.mjs`, `import './${to}.mjs';\n`])),
  );
  assert.deepEqual(await reachOf(root, [{ file: 'a.mjs' }], diskTree(root)), ['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs']);
  assert.equal((await reachOf(root, [{ file: 'a.mjs' }], diskTree(root), { steps: 20 })).length, 5);
});

const noGit = () => Promise.reject(new Error('no git'));

test('with no git only the guard counts', async (t) => {
  const root = repoOf(t, { 'a.mjs': "import './b.mjs';\n", 'b.mjs': '' });
  assert.deepEqual(await reachOf(root, [{ file: 'a.mjs' }], diskTree(root), { exec: noGit }), ['a.mjs']);
});
