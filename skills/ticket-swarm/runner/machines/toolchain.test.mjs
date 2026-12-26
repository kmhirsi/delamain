import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { machinesFixture, silentRecord } from '../../fixtures/machines-harness.mjs';
import { runOnMachines } from './pool.mjs';
import { toolchain, toolsIn } from './toolchain.mjs';

const tools = async (files) => await toolsIn(Object.keys(files), async (file) => files[file]);

test('a Node repo with no version file needs no more than the container has', async () => {
  assert.deepEqual(await tools({ 'package.json': '{}', 'package-lock.json': '{}', 'src/a.js': '' }), {});
});

test('the version comes from the file of each language', async () => {
  const cases = [
    [{ '.nvmrc': 'v20.11.0\n' }, { node: '20.11.0' }],
    [{ '.nvmrc': 'lts/iron\n' }, { node: 'lts-iron' }],
    [{ 'go.mod': 'module a\n\ngo 1.22\n' }, { go: '1.22' }],
    [{ 'go.mod': 'module a\n\ngo 1.22\n\ntoolchain go1.23.4\n' }, { go: '1.23.4' }],
    [{ 'go.mod': 'module a\n' }, { go: 'latest' }],
    [{ 'Cargo.toml': '' }, { rust: 'stable' }],
    [{ 'Cargo.toml': '', 'rust-toolchain.toml': '[toolchain]\nchannel = "1.80"\n' }, { rust: '1.80' }],
    [{ 'Cargo.toml': '', 'rust-toolchain': 'nightly-2026-01-01\n' }, { rust: 'nightly-2026-01-01' }],
    [{ 'requirements.txt': 'pytest\n' }, { python: '3.13' }],
    [{ '.python-version': '3.11.4\n', 'pyproject.toml': '' }, { python: '3.11.4' }],
    [{ 'pom.xml': '<java.version>17</java.version>', mvnw: '' }, { java: '17' }],
    [{ 'build.gradle': 'sourceCompatibility = JavaVersion.VERSION_1_8' }, { java: '8', gradle: 'latest' }],
    [{ 'build.gradle.kts': 'kotlin { jvmToolchain(21) }', gradlew: '' }, { java: '21' }],
    [{ 'src/App/App.csproj': '<TargetFramework>net8.0</TargetFramework>' }, { dotnet: ['8'] }],
    [{ 'global.json': '{"sdk":{"version":"9.0.100"}}', 'App.csproj': '' }, { dotnet: '9.0.100' }],
    [
      {
        'a/A.csproj': '<TargetFrameworks>net10.0;netstandard2.0</TargetFrameworks>',
        'b/B.csproj': '<TargetFrameworks>net11.0;net10.0</TargetFrameworks>',
      },
      { dotnet: ['11', '10'] },
    ],
    [{ Gemfile: "source 'x'\nruby '3.3.1'\n" }, { ruby: '3.3.1' }],
    [{ 'bun.lock': '' }, { bun: 'latest' }],
  ];
  for await (const [files, expected] of cases) {
    assert.deepEqual(await tools(files), expected, Object.keys(files).join(', '));
  }
});

test('the range that a Python project asks for gives one version inside it', async () => {
  const cases = { '>=3.9': '3.13', '>=3.9,<3.12': '3.11', '>=3.14': '3.14', '==3.10.*': '3.10', '<=3.11': '3.11' };
  for await (const [asked, version] of Object.entries(cases)) {
    assert.deepEqual(await tools({ 'pyproject.toml': `[project]\nrequires-python = "${asked}"\n` }), {
      python: version,
    });
  }
  const poetry = { 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.10"\n', 'poetry.lock': '' };
  assert.deepEqual(await tools(poetry), { python: '3.13', poetry: 'latest' });
});

test('test data and deep folders ask for nothing, and the nearest file wins', async () => {
  assert.deepEqual(await tools({ 'fixtures/a/go.mod': 'go 1.10', 'a/b/c/d/Cargo.toml': '' }), {});
  assert.deepEqual(await tools({ 'b/deep/go.mod': 'go 1.20', 'api/go.mod': 'go 1.24' }), { go: '1.24' });
});

test('a tool that the repo names for mise is left to mise', async () => {
  assert.deepEqual(await tools({ '.tool-versions': 'golang 1.21\n', 'go.mod': 'go 1.24', 'Cargo.toml': '' }), {
    rust: 'stable',
  });
  assert.deepEqual(await tools({ 'mise.toml': '[tools]\nrust = "1.80"\n', 'Cargo.toml': '' }), {});
});

test('the settings of the repo add, change and drop tools, and unsafe names never pass', async (t) => {
  const f = machinesFixture(t, {}, { files: { 'go.mod': 'module a\n\ngo 1.22\n', 'Cargo.toml': '' } });
  const sha = f.git('rev-parse', 'HEAD');
  assert.deepEqual(await toolchain(f.root, sha), { tools: ['go@1.22', 'rust@stable'], packages: [] });
  const machine = {
    tools: { go: ['1.24', '1.23'], rust: false, 'npm:tap': '21', 'a;b': '1', zig: '$(id)' },
    packages: ['postgresql', 'g++', '--force', 'openssh-server-', 'a b'],
  };
  assert.deepEqual(await toolchain(f.root, sha, machine), {
    tools: ['go@1.24', 'go@1.23', 'npm:tap@21'],
    packages: ['postgresql', 'g++'],
  });
});

const FAKE = `
import { appendFileSync } from 'node:fs';
const [, , verb, ...rest] = process.argv;
appendFileSync(process.env.DELAMAIN_WORK_LOG ?? new URL('mise.log', import.meta.url), [verb, ...rest].join(' ') + '\\n');
if (verb === 'install' && rest.includes('rust@0')) process.exit(1);
if (verb === 'env') console.log(JSON.stringify({ PATH: process.env.PATH ?? process.env.Path, GOROOT: 'from-mise' }));
`;

const mise = (base) => {
  const file = path.join(base, 'mise.mjs');
  writeFileSync(file, FAKE);
  return [process.execPath, file];
};

async function runWith(t, swarm, files, options = { mise }) {
  const f = machinesFixture(t, swarm, { files, ...options });
  f.join('atlas');
  let out = '';
  const lost = [];
  const result = await runOnMachines(
    { cwd: f.root, cmd: 'node -p process.env.GOROOT', kind: 'gate' },
    {
      home: f.home,
      dial: f.dial,
      newRecord: silentRecord,
      onOut: (chunk) => {
        out += chunk;
      },
      onLost: (_, why) => lost.push(why),
    },
  );
  return { result, out, lost };
}

test('the install and the tests see the tools that the repo needs', async (t) => {
  const install = 'node -e "console.log(\'installs with \' + process.env.GOROOT)"';
  const { result, out } = await runWith(t, { install }, { 'go.mod': 'module a\n\ngo 1.22\n' });
  assert.equal(result.code, 0);
  assert.match(out, /installs with from-mise[\s\S]*\nfrom-mise/u);
});

test('a tool that does not install is named', async (t) => {
  const { result, lost } = await runWith(t, { machine: { tools: { rust: '0' } } }, {});
  assert.equal(result, null);
  assert.deepEqual(lost, ['It could not install rust@0, which this repo needs.']);
});

test('a container from before the tools says to set it up again', async (t) => {
  const missing = { mise: () => ['no-such-mise'] };
  const { lost } = await runWith(t, {}, { 'go.mod': 'go 1.22\n' }, missing);
  assert.match(lost[0], /older than this Delamain/u);
});
