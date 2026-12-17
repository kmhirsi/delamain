import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_NAMES, isReadable, usesOf } from './architecture-uses.mjs';
import { parsePython } from './architecture-python.mjs';

const filesOf = (texts, partOf = () => null) =>
  Object.entries(texts).map(([path, text]) => ({ path, text, part: partOf(path) }));

const importsOf = (texts, partOf) => usesOf({ files: filesOf(texts, partOf), parts: [], parser: null }).imports;

const from = (imports, file) => imports.filter((one) => one.file === file);

test('a Python file is readable', () => {
  assert.ok(isReadable('app/models.py'));
  assert.ok(isReadable('app/models.pyi'));
  assert.ok(!isReadable('app/models.pyc'));
});

test('parsePython reads import, from-import, aliases, dots and parenthesised lists', () => {
  const info = parsePython(
    [
      'import os, sys as system',
      'import app.models as m',
      'from app.views import (',
      '    index,  # the home page',
      '    detail as show,',
      ')',
      'from . import helpers',
      'from ..core.base import *',
      'from \\',
      '  app.util import slug',
      '',
    ].join('\n'),
  );
  assert.deepEqual(
    info.imports.map((one) => [one.source, one.names]),
    [
      ['os', [ALL_NAMES]],
      ['sys', [ALL_NAMES]],
      ['app.models', [ALL_NAMES]],
      ['app.views', ['index', 'detail']],
      ['.', ['helpers']],
      ['..core.base', [ALL_NAMES]],
      ['app.util', ['slug']],
    ],
  );
});

test('parsePython skips imports inside strings and comments', () => {
  const info = parsePython(
    ['"""', 'import fake', '"""', "text = 'from nowhere import thing'", '# import hidden', 'import real', ''].join(
      '\n',
    ),
  );
  assert.deepEqual(
    info.imports.map((one) => one.source),
    ['real'],
  );
});

test('parsePython offers the public top-level names, or __all__ when it is set', () => {
  const open = parsePython(
    [
      'LIMIT = 3',
      '_hidden = 1',
      'def load(path, mode="r"):',
      '    inner = 2',
      '    def nested():',
      '        pass',
      'async def fetch(self, url):',
      '    pass',
      'class Store:',
      '    def get(self):',
      '        pass',
      '',
    ].join('\n'),
  );
  assert.deepEqual(open.own.toSorted(), ['LIMIT', 'Store', 'fetch', 'load']);
  assert.equal(open.params, 3);
  const listed = parsePython(
    ['__all__ = ["load", \'Store\']', 'def load():', '    pass', 'def other():', '    pass', ''].join('\n'),
  );
  assert.deepEqual(listed.own.toSorted(), ['Store', 'load']);
});

test('parsePython takes the routes of decorators as handled routes', () => {
  const info = parsePython(['@app.get("/api/notes")', 'def notes():', '    return []', ''].join('\n'));
  assert.ok(info.named.has('/api/notes'));
});

test('an absolute import resolves to the module file or the package __init__', () => {
  const imports = importsOf({
    'app/__init__.py': '',
    'app/models.py': 'class Note:\n    pass\n',
    'app/views/__init__.py': 'def index():\n    pass\n',
    'app/main.py': 'import app.models\nfrom app.views import index\n',
  });
  const found = from(imports, 'app/main.py');
  assert.deepEqual(
    found.map((one) => [one.target, one.names]),
    [
      ['app/models.py', [ALL_NAMES]],
      ['app/views/__init__.py', ['index']],
    ],
  );
});

test('from a package import a module resolves to that module', () => {
  const imports = importsOf({
    'app/__init__.py': '',
    'app/models.py': '',
    'app/forms.py': '',
    'app/main.py': 'from app import models, forms\n',
  });
  assert.deepEqual(
    from(imports, 'app/main.py').map((one) => one.target),
    ['app/models.py', 'app/forms.py'],
  );
});

test('a relative import resolves from the package of the file', () => {
  const imports = importsOf({
    'app/__init__.py': 'from .core import base\n',
    'app/core/__init__.py': '',
    'app/core/base.py': '',
    'app/api/__init__.py': '',
    'app/api/routes.py': 'from ..core.base import Model\nfrom . import auth\n',
    'app/api/auth.py': '',
  });
  assert.deepEqual(
    from(imports, 'app/api/routes.py').map((one) => [one.target, one.names]),
    [
      ['app/core/base.py', ['Model']],
      ['app/api/auth.py', [ALL_NAMES]],
    ],
  );
  assert.deepEqual(
    from(imports, 'app/__init__.py').map((one) => one.target),
    ['app/core/base.py'],
  );
});

test('a package under src or a project folder resolves from that root', () => {
  const imports = importsOf({
    'src/notes/__init__.py': '',
    'src/notes/store.py': '',
    'src/notes/cli.py': 'from notes.store import load\n',
    'backend/api/__init__.py': '',
    'backend/api/db.py': '',
    'backend/api/server.py': 'import api.db\n',
  });
  assert.equal(from(imports, 'src/notes/cli.py')[0].target, 'src/notes/store.py');
  assert.equal(from(imports, 'backend/api/server.py')[0].target, 'backend/api/db.py');
});

test('a script imports the module beside it', () => {
  const imports = importsOf({
    'scripts/run.py': 'import helpers\n',
    'scripts/helpers.py': '',
  });
  assert.equal(from(imports, 'scripts/run.py')[0].target, 'scripts/helpers.py');
});

test('a standard library module is built in and another unknown name is a package', () => {
  const imports = importsOf({
    'app.py': 'import os.path\nfrom collections import OrderedDict\nimport numpy as np\nfrom flask import Flask\n',
  });
  assert.deepEqual(
    from(imports, 'app.py').map((one) => [one.package, one.builtin, one.target]),
    [
      ['os', true, null],
      ['collections', true, null],
      ['numpy', false, null],
      ['flask', false, null],
    ],
  );
});

test('a local name that resolves to no file is neither a link nor a package', () => {
  const imports = importsOf({
    'app/__init__.py': '',
    'app/main.py': 'from app.missing import thing\nfrom .gone import other\n',
  });
  assert.deepEqual(from(imports, 'app/main.py'), []);
});

test('Python uses between parts roll up, and a Python test is not a use', () => {
  const parts = [
    { name: 'Web', areas: [{ name: 'Pages', files: ['web/__init__.py', 'web/pages.py'] }], interfaceFiles: [] },
    {
      name: 'Store',
      areas: [{ name: 'Data', files: ['store/__init__.py', 'store/db.py'] }],
      interfaceFiles: ['store/__init__.py'],
    },
    { name: 'Tests', areas: [{ name: 'Checks', files: ['tests/test_db.py'] }], interfaceFiles: [] },
  ];
  const files = filesOf({
    'web/__init__.py': '',
    'web/pages.py': 'from store import load\n',
    'store/__init__.py': 'from .db import load, save\n',
    'store/db.py': 'def load():\n    pass\ndef save(row):\n    pass\n',
    'tests/test_db.py': 'from store.db import save\n',
  });
  const result = usesOf({ files, parts, parser: null });
  assert.deepEqual(
    result.uses.map((one) => [one.user, one.part, one.file, one.names]),
    [['Web', 'Store', 'store/__init__.py', ['load']]],
  );
  const store = result.interfaces.find((one) => one.part === 'Store');
  assert.deepEqual(
    store.names.map((one) => [one.name, one.used]),
    [
      ['load', true],
      ['save', false],
    ],
  );
});

test('a Python file is read with no JS parser at hand', () => {
  const result = usesOf({ files: filesOf({ 'a.py': 'import b\n', 'b.py': 'X = 1\n' }), parts: [], parser: null });
  assert.equal(from(result.imports, 'a.py')[0].target, 'b.py');
  assert.deepEqual(result.exports.find((one) => one.file === 'b.py').names, ['X']);
});
