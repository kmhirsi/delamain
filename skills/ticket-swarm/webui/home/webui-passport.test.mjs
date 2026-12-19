import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { languagesOf, nameOf, passportOf, passportRoute, readmeOf } from './webui-passport.mjs';
import { removeLater } from '../../fixtures/remove-later.mjs';

function repo(t, texts, { git = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-passport-'));
  t.after(() => removeLater(root));
  for (const [file, text] of Object.entries(texts)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  if (git) {
    const run = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore', windowsHide: true });
    run('init', '-q');
    run('add', '.');
    run('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'one');
  }
  return root;
}

test('readmeOf gives the title and the first paragraph of prose, past the badges and the HTML', () => {
  const text = [
    '<p align="center"><img src="logo.png"></p>',
    '',
    '# Widget',
    '',
    '[![CI](https://x/badge.svg)](https://x)',
    '',
    'A **small** tool that turns [inputs](https://x/in) into `outputs`.',
    'It runs anywhere.',
    '',
    '## Install',
    '',
    'Run the installer.',
  ].join('\r\n');

  assert.deepEqual(readmeOf(text), {
    title: 'Widget',
    about: 'A small tool that turns inputs into outputs. It runs anywhere.',
  });
  assert.deepEqual(readmeOf('# Only a title\n'), { title: 'Only a title', about: null });
  assert.deepEqual(readmeOf(''), { title: null, about: null });
});

test('readmeOf finds the about past lists, notes, setup steps and pointers, and reads setext and HTML titles', () => {
  assert.deepEqual(readmeOf('Grep\n====\n\nA tool that greps fast.\n'), {
    title: 'Grep',
    about: 'A tool that greps fast.',
  });
  assert.deepEqual(readmeOf('<div align="center">\n<h1>Mark</h1>\n<p>A fast markdown editor</p>\n</div>\n'), {
    title: 'Mark',
    about: 'A fast markdown editor',
  });
  assert.equal(readmeOf('# X\n\n> ### A quoted tagline here\n').about, 'A quoted tagline here');
  assert.equal(readmeOf('# X\n\n- one item\n- two items here\n\nReal prose is here.\n').about, 'Real prose is here.');
  assert.equal(readmeOf('# X\n\n**Note:** this is a warning line\n\nThe actual about.\n').about, 'The actual about.');
  assert.equal(
    readmeOf('# X\n\n## Install\n\nRun npm install now.\n\n## About\n\nThe real thing.\n').about,
    'The real thing.',
  );
  assert.equal(readmeOf('# X\n\nDocs live in docs/README.md.\n\nA tool for widgets.\n').about, 'A tool for widgets.');
  assert.equal(readmeOf('# X\n\n## License\n\nX is licensed under MIT.\n').about, null);
});

test('readmeOf cuts a long paragraph at a word', () => {
  const { about } = readmeOf(`# T\n\n${'word '.repeat(200)}`);

  assert.ok(about.length <= 401);
  assert.ok(about.endsWith('word…'));
});

test('languagesOf ranks the known languages by their share of the files', () => {
  const found = languagesOf(['a.mjs', 'b.js', 'c.ts', 'd.css', 'README.md', 'logo.png', 'package.json']);

  assert.deepEqual(found, [
    { name: 'JavaScript', share: 0.5 },
    { name: 'CSS', share: 0.25 },
    { name: 'TypeScript', share: 0.25 },
  ]);
  assert.deepEqual(languagesOf(['README.md']), []);
});

test('a .h header follows the C family around it, and .ts is TypeScript only beside a JavaScript manifest', () => {
  assert.deepEqual(languagesOf(['a.h', 'b.c']), [{ name: 'C', share: 1 }]);
  assert.deepEqual(languagesOf(['a.h', 'b.cpp']), [{ name: 'C++', share: 1 }]);
  assert.deepEqual(languagesOf(['a.h', 'b.m']), [{ name: 'Objective-C', share: 1 }]);
  assert.deepEqual(languagesOf(['main.cpp', 'translations/app_fr.ts']), [{ name: 'C++', share: 1 }]);
});

test('the passport of a git repo: name, README paragraph, targets, files, history and licence', async (t) => {
  const root = repo(
    t,
    {
      'package.json': JSON.stringify({ name: 'widget', license: 'MIT', bin: './cli.mjs', engines: { node: '>=20' } }),
      'README.md': '# Widget\n\nA tool for widgets.\n',
      'cli.mjs': '',
      'src/a.mjs': '',
    },
    { git: true },
  );

  const passport = await passportOf(root);

  assert.equal(passport.name, 'widget');
  assert.equal(passport.about, 'A tool for widgets.');
  assert.equal(passport.aboutSource, 'README.md');
  assert.equal(passport.kind, 'Command-line tool');
  assert.deepEqual(
    passport.targets.map((row) => row.id),
    ['devices', 'os', 'cpu', 'runtime', 'ships'],
  );
  assert.equal(passport.madeOf.files, 4);
  assert.equal(passport.madeOf.commits, 1);
  assert.equal(passport.madeOf.people, 1);
  assert.match(passport.madeOf.since, /^\d{4}-\d{2}-\d{2}$/u);
  assert.equal(passport.madeOf.licence, 'MIT');
  assert.deepEqual(passport.madeOf.languages, [{ name: 'JavaScript', share: 1 }]);
  assert.equal(passport.support.level, 'supported');
  assert.equal(passport.support.languages[0].pack.id, 'javascript');
});

test('a folder that is no git repo and has no manifest still has a passport', async (t) => {
  const root = repo(t, {
    'README.rst': 'Thing\n=====\n\nA thing in C.\n',
    'src/main.c': '',
    Makefile: '',
    LICENSE: 'Apache License, Version 2.0\n',
  });

  const passport = await passportOf(root);

  assert.equal(passport.name, 'Thing', 'the setext title of the README');
  assert.equal(passport.about, 'A thing in C.');
  assert.equal(passport.madeOf.commits, null);
  assert.equal(passport.madeOf.people, null);
  assert.equal(passport.madeOf.licence, 'Apache-2.0');
  assert.deepEqual(passport.madeOf.languages, [{ name: 'C', share: 1 }]);
  assert.equal(passport.support.level, 'unsupported', 'no git repo');
});

test('an empty folder has a passport with its folder name and no target', async (t) => {
  const root = repo(t, {});

  const passport = await passportOf(root);

  assert.equal(passport.about, null);
  assert.equal(passport.aboutSource, null);
  assert.equal(passport.kind, 'Codebase');
  assert.deepEqual(passport.targets, []);
  assert.equal(passport.madeOf.files, 0);
});

test('GET /passport works the passport out once per commit', async (t) => {
  const root = repo(t, { 'README.md': '# One\n\nThe first text.\n' });
  let head = 'a';
  const route = passportRoute({ root, head: () => head });
  const server = createServer((req, res) => void route({ req, res }));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  const get = async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/passport`);
    return response.json();
  };

  assert.equal((await get()).about, 'The first text.');
  writeFileSync(path.join(root, 'README.md'), '# One\n\nThe second text.\n');
  assert.equal((await get()).about, 'The first text.', 'the same commit keeps the passport');
  head = 'b';
  assert.equal((await get()).about, 'The second text.');
});

void test('the name is the short head of a README title, or the folder when the title is long or empty', () => {
  assert.equal(nameOf('Sophia: local web research agent', '/work/sophia'), 'Sophia');
  assert.equal(nameOf('Widget - a tool for widgets', '/work/w'), 'Widget');
  assert.equal(nameOf('Widget', '/work/w'), 'Widget');
  assert.equal(nameOf('An unusually long title with no separator at all in it', '/work/my-app'), 'my-app');
  assert.equal(nameOf(null, '/work/my-app'), 'my-app');
});

void test('a README line of one or two words is no About', () => {
  assert.equal(readmeOf('# Thing\n\nhi\n').about, null);
  assert.equal(readmeOf('# Thing\n\nTODO later\n').about, null);
  assert.equal(readmeOf('# Thing\n\nA small tool for things.\n').about, 'A small tool for things.');
});

void test('the support level counts every language of 10% or more, not only the five largest', async (t) => {
  const files = { 'a.py': '', 'b.py': '', 'c.py': '', 'd.py': '', 'e.go': '', 'f.rs': '', 'g.rb': '', 'h.php': '' };
  const root = repo(t, { ...files, 'i.lua': '', 'j.proto': '' }, { git: true });

  const { madeOf, support } = await passportOf(root);

  assert.equal(madeOf.languages.length, 5);
  assert.equal(support.languages.length, 7);
  assert.equal(support.level, 'best');
  assert.deepEqual(
    support.languages.filter((row) => row.counted).map((row) => row.name),
    ['Python', 'Go', 'Lua', 'PHP', 'Protocol Buffers', 'Ruby', 'Rust'],
  );
});

void test('a repo of a GUI-only language is unsupported', async (t) => {
  const root = repo(t, { 'main.vi': '', 'sub.vi': '' }, { git: true });

  const { support } = await passportOf(root);

  assert.equal(support.level, 'unsupported');
  assert.match(support.reason, /LabVIEW/u);
});
