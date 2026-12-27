import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usesOf } from './architecture-uses.mjs';
import { expandUse } from './architecture-native.mjs';

const CONFIGS = new Set(['Cargo.toml', 'pubspec.yaml', 'go.mod']);

function read(tree) {
  const files = Object.entries(tree)
    .filter(([file]) => !CONFIGS.has(file.split('/').pop()))
    .map(([file, text]) => ({ path: file, text }));
  const configs = new Map(Object.entries(tree).filter(([file]) => CONFIGS.has(file.split('/').pop())));
  return usesOf({ files, parts: [], parser: null, configs }).imports;
}

const linked = (imports, file, target) => imports.some((one) => one.file === file && one.target === target);
const packaged = (imports, file, name) => imports.find((one) => one.file === file && one.package === name);

test('a Rust use or mod names the file of its module, in the crate or in a crate of the workspace', () => {
  const imports = read({
    'crates/core/main.rs':
      'mod flags;\nmod search;\nuse crate::flags::parse;\nuse grep_searcher::{Searcher, sinks::Lossy};\nuse std::io;\nuse anyhow::Result;\n',
    'crates/core/flags/mod.rs': 'pub mod parse;\npub fn run() {}\n',
    'crates/core/flags/parse.rs': 'use super::run;\npub(crate) struct Args;\n',
    'crates/core/search.rs': 'use crate::flags::{self, parse::Args};\n',
    'crates/searcher/Cargo.toml': '[package]\nname = "grep-searcher"\nversion = "0.1.0"\n',
    'crates/searcher/src/lib.rs': 'pub mod sinks;\npub struct Searcher;\n',
    'crates/searcher/src/sinks.rs': 'pub struct Lossy;\n',
  });
  assert.ok(linked(imports, 'crates/core/main.rs', 'crates/core/flags/mod.rs'), 'mod flags; is flags/mod.rs');
  assert.ok(linked(imports, 'crates/core/main.rs', 'crates/core/search.rs'), 'mod search; is search.rs');
  assert.ok(linked(imports, 'crates/core/main.rs', 'crates/core/flags/parse.rs'), 'crate:: starts at the crate root');
  assert.ok(linked(imports, 'crates/core/main.rs', 'crates/searcher/src/sinks.rs'), 'a crate of the workspace');
  assert.ok(linked(imports, 'crates/core/flags/parse.rs', 'crates/core/flags/mod.rs'), 'super:: is the parent module');
  assert.ok(linked(imports, 'crates/core/search.rs', 'crates/core/flags/mod.rs'), 'self in a group is the module');
  assert.equal(packaged(imports, 'crates/core/main.rs', 'std')?.builtin, true);
  assert.equal(packaged(imports, 'crates/core/main.rs', 'anyhow')?.builtin, false);
});

test('a Rust use names the items it takes, one wire per file, and prose that starts with use is not read', () => {
  const imports = read({
    'src/main.rs':
      'mod flags;\nuse crate::flags::{Args, Mode};\nuse flags::parse::Parser;\nconst DOC: &str = r"\nuse the \\flag{text} flag.\n";\n',
    'src/flags/mod.rs': 'pub mod parse;\npub struct Args;\npub enum Mode {}\n',
    'src/flags/parse.rs': 'pub struct Parser;\n',
  });
  const wires = imports.filter((one) => one.file === 'src/main.rs' && one.target === 'src/flags/mod.rs');
  assert.equal(wires.length, 1, 'one wire for the pair');
  assert.ok(wires[0].names.includes('Args') && wires[0].names.includes('Mode'));
  assert.ok(linked(imports, 'src/main.rs', 'src/flags/parse.rs'), 'a bare sibling module walks from its own folder');
  assert.ok(!imports.some((one) => one.package?.includes('flag{') || one.package === 'the'), 'prose is not an import');
});

test('a grouped Rust use expands to one path per item', () => {
  assert.deepEqual(expandUse('crate::{a::B, c::{self, D as E}}'), ['crate::a::B', 'crate::c', 'crate::c::D']);
  assert.deepEqual(expandUse('std::io::*'), ['std::io']);
});

test('a C or C++ include names the header beside it, or the one its path ends with', () => {
  const imports = read({
    'src/main.cpp':
      '#include "core/app.h"\n#include <QApplication>\n#include <QtCore/QString>\n#include <qt_windows.h>\n#include <vector>\n#include <sys/socket.h>\n#include <Shlobj.h>\n#include <KSystemClipboard>\n// #include "gone.h"\n',
    'src/core/app.h': '#pragma once\n#include "widgets/panel.h"\n',
    'src/core/app.cpp': '#include "app.h"\n#include <src/widgets/panel.h>\n',
    'src/widgets/panel.h': '#pragma once\n',
  });
  assert.ok(linked(imports, 'src/main.cpp', 'src/core/app.h'), 'a quoted include beside the file');
  assert.ok(linked(imports, 'src/core/app.h', 'src/widgets/panel.h'), 'a quoted include found by its ending');
  assert.ok(linked(imports, 'src/core/app.cpp', 'src/widgets/panel.h'), 'an angle include inside the repo');
  assert.equal(packaged(imports, 'src/main.cpp', 'Qt')?.builtin, false, 'a Qt class is the Qt package');
  assert.equal(packaged(imports, 'src/main.cpp', 'vector')?.builtin, true);
  for (const name of ['sys', 'Shlobj']) {
    assert.equal(packaged(imports, 'src/main.cpp', name)?.builtin, true, `${name} is part of the system`);
  }
  assert.equal(packaged(imports, 'src/main.cpp', 'KSystemClipboard')?.builtin, false);
  assert.ok(!imports.some((one) => /^(?:QtCore|qt_windows)$/u.test(one.package ?? '')), 'Qt modules fold into Qt');
  assert.ok(!imports.some((one) => one.file === 'src/main.cpp' && one.target === null && one.package === null));
});

test('a header with a copy in many folders is linked only from a folder that has one', () => {
  const copies = ['arch/arm', 'arch/arm64', 'arch/x86', 'arch/riscv', 'tools'].map((dir) => `${dir}/include/asm/io.h`);
  const imports = read({
    ...Object.fromEntries(copies.map((file) => [file, '#pragma once\n'])),
    'drivers/disk.c': '#include <asm/io.h>\n#include <linux/list.h>\n',
    'arch/x86/boot.c': '#include <asm/io.h>\n',
    'include/linux/list.h': '#pragma once\n',
    ...Object.fromEntries(['a', 'b', 'c', 'd'].map((dir) => [`${dir}/linux/list.h`, '#pragma once\n'])),
  });
  const asm = imports.filter((one) => one.file === 'drivers/disk.c' && one.target !== 'include/linux/list.h');
  assert.deepEqual(asm, [], 'no copy is nearer to a driver than another');
  assert.ok(linked(imports, 'arch/x86/boot.c', 'arch/x86/include/asm/io.h'), 'the copy of its own folder');
  assert.ok(linked(imports, 'drivers/disk.c', 'include/linux/list.h'), 'the shared headers win over the copies');
});

test('a plain header that the repo has many copies of is no package, but a header of the C library is', () => {
  const copies = ['one', 'two/x', 'three/x', 'four/x'].flatMap((dir) =>
    ['config.h', 'setup.hpp', 'string.h'].map((name) => [`${dir}/${name}`, '#pragma once\n']),
  );
  const imports = read({
    ...Object.fromEntries(copies),
    'app/main.c': '#include <config.h>\n#include <setup.hpp>\n#include <string.h>\n',
  });
  assert.deepEqual(
    imports.filter((one) => one.file === 'app/main.c').map((one) => one.target ?? one.package),
    ['string'],
  );
});

test('of many copies equally near, none is linked but the one in the shared include folder', () => {
  const header = '#pragma once\n';
  const imports = read({
    ...Object.fromEntries(['gpu', 'usb/host', 'video/fb', 'iio/adc'].map((dir) => [`drivers/${dir}/regs.h`, header])),
    'drivers/net/a/main.c': '#include "regs.h"\n',
    'drivers/usb/core/hub.c': '#include "regs.h"\n',
    ...Object.fromEntries(
      ['include', 'include/uapi', 'tools/include', 'tools/include/uapi'].map((dir) => [`${dir}/linux/types.h`, header]),
    ),
    'tools/perf/top.c': '#include <linux/types.h>\n',
    'kernel/fork.c': '#include <linux/types.h>\n',
  });
  assert.ok(!imports.some((one) => one.file === 'drivers/net/a/main.c'), 'the shortest path is not the nearest');
  assert.ok(linked(imports, 'drivers/usb/core/hub.c', 'drivers/usb/host/regs.h'), 'one copy is nearer');
  assert.ok(linked(imports, 'tools/perf/top.c', 'tools/include/linux/types.h'), 'the shared folder of the tools');
  assert.ok(linked(imports, 'kernel/fork.c', 'include/linux/types.h'), 'the shared folder of the repo');
});

test('a Kotlin or Java import names the file of its package that declares the name', () => {
  const imports = read({
    'core/data/src/main/kotlin/com/app/data/Repo.kt': 'package com.app.data\n\nclass Repo\nfun load() = 1\n',
    'core/data/src/main/kotlin/com/app/data/util.kt': 'package com.app.data\n\nfun helper() = 2\n',
    'feature/src/main/kotlin/com/app/feature/Screen.kt':
      'package com.app.feature\n\nimport com.app.data.Repo\nimport com.app.data.helper\nimport androidx.compose.ui.Modifier\nimport kotlin.math.max\n',
    'app/src/main/java/com/app/Main.java': 'package com.app;\n\nimport com.app.feature.*;\n\npublic class Main {}\n',
  });
  const screen = 'feature/src/main/kotlin/com/app/feature/Screen.kt';
  assert.ok(linked(imports, screen, 'core/data/src/main/kotlin/com/app/data/Repo.kt'), 'a class by its file name');
  assert.ok(linked(imports, screen, 'core/data/src/main/kotlin/com/app/data/util.kt'), 'a top-level function');
  assert.ok(linked(imports, 'app/src/main/java/com/app/Main.java', screen), 'a star import reaches the package');
  assert.equal(packaged(imports, screen, 'androidx.compose')?.builtin, false);
  assert.equal(packaged(imports, screen, 'kotlin.math')?.builtin, true);
});

test('a Dart import names the file, by its own package or a relative path', () => {
  const imports = read({
    'pubspec.yaml': 'name: best_ui\nversion: 1.0.0\n',
    'lib/main.dart':
      "import 'package:flutter/material.dart';\nimport 'package:best_ui/home.dart';\nimport 'theme/app_theme.dart';\nimport 'dart:math';\n",
    'lib/home.dart': "export 'theme/app_theme.dart';\n",
    'lib/theme/app_theme.dart': 'class AppTheme {}\n',
  });
  assert.ok(linked(imports, 'lib/main.dart', 'lib/home.dart'), 'its own package');
  assert.ok(linked(imports, 'lib/main.dart', 'lib/theme/app_theme.dart'), 'a relative path');
  assert.ok(linked(imports, 'lib/home.dart', 'lib/theme/app_theme.dart'), 'an export');
  assert.equal(packaged(imports, 'lib/main.dart', 'flutter')?.builtin, false);
  assert.equal(packaged(imports, 'lib/main.dart', 'dart:math')?.builtin, true);
});

test('a Go import of the module names the files of that folder', () => {
  const imports = read({
    'go.mod': 'module github.com/acme/tool\n\ngo 1.22\n',
    'cmd/tool/main.go':
      'package main\n\nimport (\n\t"fmt"\n\t"github.com/acme/tool/internal/store"\n\tx "github.com/pkg/errors"\n)\n',
    'internal/store/store.go': 'package store\n\nfunc Open() {}\n',
    'internal/store/store_test.go': 'package store\n',
  });
  assert.ok(linked(imports, 'cmd/tool/main.go', 'internal/store/store.go'));
  assert.ok(!linked(imports, 'cmd/tool/main.go', 'internal/store/store_test.go'), 'not its tests');
  assert.equal(packaged(imports, 'cmd/tool/main.go', 'fmt')?.builtin, true);
  assert.equal(packaged(imports, 'cmd/tool/main.go', 'github.com/pkg/errors')?.builtin, false);
});

test('an HTML page names the scripts it loads, and not the remote ones', () => {
  const imports = read({
    'index.html':
      '<script src="js/game.js"></script>\n<script src="/src/main.tsx" type="module"></script>\n<script src="https://cdn.example/x.js"></script>\n',
    'js/game.js': 'var game = 1;\n',
    'src/main.tsx': 'export {};\n',
  });
  assert.ok(linked(imports, 'index.html', 'js/game.js'));
  assert.ok(linked(imports, 'index.html', 'src/main.tsx'), 'a path from the root of the site');
  assert.equal(imports.filter((one) => one.file === 'index.html').length, 2);
});
