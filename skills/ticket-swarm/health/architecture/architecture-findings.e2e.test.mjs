import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { architectureOf } from './architecture.mjs';
import { structureFindings } from './architecture-findings.mjs';
import { MAP, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const exec = (cmd, args, options) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', ...options });
const git = (cwd, ...args) => exec('git', args, { cwd }).trim();
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..', '..');

const cache = new Map();
const cleanups = [];
process.on('exit', () => {
  for (const cleanup of cleanups) {
    cleanup();
  }
});

function snapshotOf(_t, rules, extra = {}) {
  const key = JSON.stringify([rules, extra]);
  if (!cache.has(key)) {
    cache.set(key, buildSnapshot(rules, extra));
  }
  return cache.get(key);
}

async function buildSnapshot(rules, extra) {
  const repo = makeArchitectureRepo();
  cleanups.push(repo.cleanup);
  const files = { ...extra };
  if (rules) {
    files['docs/agents/board.json'] = JSON.stringify({ health: { architecture: { rules } } });
  }
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo.root, file)), { recursive: true });
    writeFileSync(path.join(repo.root, file), body);
  }
  if (Object.keys(files).length > 0) {
    git(repo.root, 'add', '-A');
    git(repo.root, 'commit', '-q', '--no-verify', '-m', 'extra');
  }
  return architectureOf(repo.root, { exec });
}

const structure = (snapshot) => snapshot.findings.filter((f) => f.lens === 'structure');
const mentions = (finding, ...needles) => {
  const all = `${finding.text} ${(finding.files ?? []).join(' ')}`;
  return needles.every((needle) => all.includes(needle));
};
const find = (findings, ...needles) => findings.filter((f) => mentions(f, ...needles));
const stateOf = (snapshot, name) => snapshot.parts.find((p) => p.name === name)?.state;

const RULE = { from: 'Command line', deny: 'Web UI', why: 'ADR-0002' };

test('structureFindings returns findings of the structure lens with the full shape', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const list = structureFindings(snapshot, [RULE], snapshot.terms);
  assert.ok(list.length > 0);
  for (const f of list) {
    assert.equal(f.lens, 'structure');
    assert.equal(typeof f.id, 'string');
    assert.equal(typeof f.severity, 'string');
    assert.equal(typeof f.text, 'string');
    assert.ok(Array.isArray(f.files));
    assert.ok(Array.isArray(f.parts));
    assert.equal(f.kind, f.id.split(':')[0]);
    assert.ok(f.title.length > 0 && f.title.length < f.text.length, `${f.id}: ${f.title}`);
    assert.ok(f.measure.length > 0 && f.measure.length <= 40, `${f.id}: ${f.measure}`);
    assert.ok(f.weight > 0, f.id);
  }
});

test('a rule that is broken is a red finding naming the ADR and the imports', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const [finding] = find(structureFindings(snapshot, [RULE], snapshot.terms), 'ADR-0002');
  assert.ok(finding, 'rule break finding');
  assert.match(finding.severity, /red|error|high/iu);
  assert.ok(mentions(finding, 'cli/export.mjs', 'webui/hud.mjs'));
  assert.equal(stateOf(await snapshotOf(t, [RULE]), 'Command line'), 'Breaks a rule');
});

test('with no rule there is no rule break', async (t) => {
  const snapshot = await snapshotOf(t, []);
  assert.equal(find(structureFindings(snapshot, [], snapshot.terms), 'ADR-').length, 0);
  assert.notEqual(stateOf(snapshot, 'Command line'), 'Breaks a rule');
});

test('a rule by path globs is also a finding', async (t) => {
  const rule = { from: 'cli/**', deny: 'webui/**', why: 'ADR-0007' };
  const snapshot = await snapshotOf(t, [RULE]);
  assert.equal(find(structureFindings(snapshot, [rule], snapshot.terms), 'ADR-0007').length, 1);
});

test('the fixture cases are each one finding, with files', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const list = structureFindings(snapshot, [RULE], snapshot.terms);
  const cases = {
    'use around an interface': find(list, 'webui/play.mjs', 'saves/store.mjs'),
    'no interface': find(list, 'rendering/draw.mjs', 'Rendering'),
    'name offered and unused': find(list, 'exportSave'),
    cycle: find(list, 'in a ring'),
    'scattered area': find(list, 'Settings', 'webui/settings.mjs'),
    'file not on the map': find(list, 'tools/stray.mjs'),
    'avoided word': find(list, 'Helpers', 'Tool'),
  };
  for (const [name, found] of Object.entries(cases)) {
    assert.ok(found.length >= 1, `finding for ${name}`);
  }
  assert.equal(cases['name offered and unused'].length, 1);
  assert.equal(cases['file not on the map'].length, 1);
});

test('the findings come in the order of the spec', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const list = structureFindings(snapshot, [RULE], snapshot.terms);
  const at = (...needles) => list.findIndex((f) => mentions(f, ...needles));
  const order = [
    at('ADR-0002'),
    at('webui/play.mjs', 'saves/store.mjs'),
    at('rendering/draw.mjs', 'Rendering'),
    at('exportSave'),
    at('in a ring'),
    at('Settings', 'webui/settings.mjs'),
    at('tools/stray.mjs'),
    at('Helpers', 'Tool'),
  ];
  assert.ok(!order.includes(-1), `all found: ${order}`);
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
});

test('a cycle names the imports that close the ring', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const [cycle] = find(structureFindings(snapshot, [], snapshot.terms), 'in a ring');
  assert.ok(cycle);
  assert.ok(mentions(cycle, 'physics/index.mjs', 'rendering/draw.mjs'));
  assert.ok(mentions(cycle, 'draw.mjs'), 'the import of Rendering on Physics');
});

test('a part has one state word, the worst that applies', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const allowed = new Set([
    'Breaks a rule',
    'In a cycle',
    'Used around its interface',
    'No interface',
    'Clear contracts',
  ]);
  for (const part of snapshot.parts) {
    assert.ok(allowed.has(part.state), `${part.name}: ${part.state}`);
  }
  assert.equal(stateOf(snapshot, 'Command line'), 'Breaks a rule');
  assert.equal(stateOf(snapshot, 'Physics'), 'In a cycle');
  assert.equal(stateOf(snapshot, 'Rendering'), 'In a cycle');
  assert.equal(stateOf(snapshot, 'Web UI'), 'Clear contracts');
  assert.equal(stateOf(snapshot, 'Saves'), 'Used around its interface');
});

test('architectureOf merges the structure findings into snapshot.findings', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const merged = structure(snapshot);
  assert.ok(merged.length > 0);
  assert.ok(find(merged, 'ADR-0002').length === 1);
});

test('a part that uses more than half of the other parts relies on too much, the base not counted', async (t) => {
  const extra = {
    'physics/index.mjs': [
      "import { draw } from '../rendering/draw.mjs';",
      "import { loadSave } from '../saves/index.mjs';",
      "import { score } from '../webui/hud.mjs';",
      "import { exportSave } from '../cli/export.mjs';",
      "import { clamp } from '../helpers/index.mjs';",
      'export const bounds = (w) => ({ width: w.width ?? 10 });',
      'export const step = (w) => [draw, loadSave, score, exportSave, clamp, w];',
      '',
    ].join('\n'),
  };
  const snapshot = await snapshotOf(t, [], extra);
  const list = structureFindings(snapshot, [], snapshot.terms);
  const found = find(list, 'Physics uses', 'the base not counted');
  assert.equal(found.length, 1);
  assert.match(found[0].text, /takes \d+ names?/u);
});

test('the base part is not counted in relies on too much', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const list = structureFindings(snapshot, [], snapshot.terms);
  assert.equal(list.filter((f) => /too much|too many/iu.test(f.text) && mentions(f, 'Helpers')).length, 0);
});

test('a scattered area triggers at 3 folders or more', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const list = structureFindings(snapshot, [], snapshot.terms);
  assert.equal(find(list, 'Settings', 'webui/settings.mjs').length, 1);
  assert.equal(find(list, 'Play screen', 'scattered').length, 0);
});

test('one folder holding files of 3 areas or more is a scattered finding', async (t) => {
  const extra = {
    'docs/MAP.md': MAP.replace('`cli/export.mjs`', '`cli/export.mjs`, `webui/export-button.mjs`'),
    'webui/export-button.mjs': 'export const exportButton = () => "Export";\n',
  };
  const snapshot = await snapshotOf(t, [], extra);
  const list = structureFindings(snapshot, [], snapshot.terms);
  const found = list.filter((f) => f.text.includes('webui') && f.text.includes('3 areas'));
  assert.equal(found.length, 1, list.map((f) => f.text).join('\n'));
  assert.ok(mentions(found[0], 'webui/export-button.mjs', 'webui/play.mjs', 'webui/settings.mjs'));
  const plain = await snapshotOf(t, [RULE]);
  const none = structureFindings(plain, [], plain.terms).filter((f) => /\d+ areas/u.test(f.text));
  assert.equal(none.length, 0, 'no folder of the fixture holds 3 areas');
});

test('the merged findings hold the file not on the map once', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const stray = snapshot.findings.filter((f) => mentions(f, 'tools/stray.mjs'));
  assert.equal(stray.length, 1, stray.map((f) => `${f.lens}: ${f.text}`).join('\n'));
  assert.equal(stray[0].lens, 'structure');
});

test('an avoided word in a part or area name names the files of that part or area', async (t) => {
  const snapshot = await snapshotOf(t, [RULE]);
  const [avoided] = find(structureFindings(snapshot, [RULE], snapshot.terms), 'Helpers', 'Tool');
  assert.ok(avoided, 'avoided word finding');
  assert.ok(avoided.files.length > 0, 'files of the matched part');
  assert.ok(
    avoided.files.some((file) => file.startsWith('helpers/')),
    avoided.files.join(', '),
  );
});

test('board.json carries the seeded rule: runner never imports webui', () => {
  const config = JSON.parse(readFileSync(path.join(repoRoot, 'docs', 'agents', 'board.json'), 'utf8'));
  const rules = config.health?.architecture?.rules;
  assert.ok(Array.isArray(rules));
  const rule = rules.find((r) => /runner/u.test(r.from) && /webui/u.test(r.deny));
  assert.ok(rule, 'runner/webui rule');
  assert.match(rule.why, /ADR-0002/u);
});

test('the runner imports nothing from the Web UI', () => {
  const dir = path.join(repoRoot, 'skills', 'ticket-swarm', 'runner');
  if (!existsSync(dir)) {
    return;
  }
  const walk = (d) =>
    readdirSync(d).flatMap((name) => {
      const full = path.join(d, name);
      return statSync(full).isDirectory() ? walk(full) : /\.m?[jt]s$/u.test(name) ? [full] : [];
    });
  const bad = [];
  for (const file of walk(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/gu)) {
      if (m[1].startsWith('.') && path.resolve(path.dirname(file), m[1]).includes(`${path.sep}webui${path.sep}`)) {
        bad.push(`${path.relative(repoRoot, file)} imports ${m[1]}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

const EXCEPT_SNAPSHOT = {
  files: [
    { path: 'webui/play.mjs', part: 'Web UI', area: 'Play' },
    { path: 'runner/interface-run.mjs', part: 'Runner', area: 'Interface' },
    { path: 'runner/loop.mjs', part: 'Runner', area: 'Loop' },
  ],
  links: [
    { file: 'webui/play.mjs', target: 'runner/interface-run.mjs', names: ['run'] },
    { file: 'webui/play.mjs', target: 'runner/loop.mjs', names: ['tick'] },
  ],
};

test('a rule with except: an import whose target matches except is no rule break', () => {
  const rule = { from: 'webui/**', deny: 'runner/**', except: 'runner/interface-*.mjs', why: 'ADR-0002' };
  const list = structureFindings(EXCEPT_SNAPSHOT, [rule], []);
  const breaks = list.filter((f) => f.id.startsWith('rule:'));
  assert.equal(breaks.length, 1, breaks.map((f) => f.text).join('\n'));
  assert.ok(mentions(breaks[0], 'webui/play.mjs', 'runner/loop.mjs'), breaks[0].text);
  assert.ok(!breaks[0].files.includes('runner/interface-run.mjs'), breaks[0].files.join(', '));
  assert.equal(breaks[0].text.includes('interface-run'), false, 'the excepted import is not named in the finding');
});

test('a rule finding carries the exact importing and imported file of each break', () => {
  const rule = { from: 'webui/**', deny: 'runner/**', why: 'ADR-0002' };
  const found = structureFindings(EXCEPT_SNAPSHOT, [rule], []).find((f) => f.id.startsWith('rule:'));
  assert.deepEqual(found.pairs, [
    ['webui/play.mjs', 'runner/interface-run.mjs'],
    ['webui/play.mjs', 'runner/loop.mjs'],
  ]);
});

test('a rule with except whose target matches except alone gives no finding', () => {
  const rule = { from: 'webui/**', deny: 'runner/**', except: 'runner/**' };
  const list = structureFindings(EXCEPT_SNAPSHOT, [rule], []);
  assert.equal(list.filter((f) => f.id.startsWith('rule:')).length, 0);
});

test('a rule without except still breaks on every import of the denied part', () => {
  const rule = { from: 'webui/**', deny: 'runner/**', why: 'ADR-0002' };
  const list = structureFindings(EXCEPT_SNAPSHOT, [rule], []);
  const breaks = list.filter((f) => f.id.startsWith('rule:'));
  assert.equal(breaks.length, 1, breaks.map((f) => f.text).join('\n'));
  assert.ok(mentions(breaks[0], 'webui/play.mjs', 'runner/interface-run.mjs'), breaks[0].text);
  assert.ok(mentions(breaks[0], 'webui/play.mjs', 'runner/loop.mjs'), breaks[0].text);
});

const EXCEPT_FROM_SNAPSHOT = {
  files: [
    { path: 'webui/play.mjs', part: 'Web UI', area: 'Play' },
    { path: 'webui/old.mjs', part: 'Web UI', area: 'Play' },
    { path: 'runner/loop.mjs', part: 'Runner', area: 'Loop' },
  ],
  links: [
    { file: 'webui/play.mjs', target: 'runner/loop.mjs', names: ['tick'] },
    { file: 'webui/old.mjs', target: 'runner/loop.mjs', names: ['tick'] },
  ],
};

test('a rule with exceptFrom: an import whose importing file matches exceptFrom is no rule break', () => {
  const rule = { from: 'webui/**', deny: 'runner/**', exceptFrom: '**/old.mjs', why: 'ADR-0002' };
  const list = structureFindings(EXCEPT_FROM_SNAPSHOT, [rule], []);
  const breaks = list.filter((f) => f.id.startsWith('rule:'));
  assert.equal(breaks.length, 1, breaks.map((f) => f.text).join('\n'));
  assert.ok(mentions(breaks[0], 'webui/play.mjs', 'runner/loop.mjs'), breaks[0].text);
  assert.equal(breaks[0].files.includes('webui/old.mjs'), false, breaks[0].files.join(', '));
});

test('a rule with except and exceptFrom given as lists applies every spec in each list', () => {
  const rule = {
    from: 'webui/**',
    deny: 'runner/**',
    except: ['runner/interface-*.mjs', 'runner/loop.mjs'],
    exceptFrom: ['**/old.mjs', 'webui/other/**'],
  };
  assert.equal(structureFindings(EXCEPT_SNAPSHOT, [rule], []).filter((f) => f.id.startsWith('rule:')).length, 0);
  const onlyTests = { from: 'webui/**', deny: 'runner/**', exceptFrom: ['**/old.mjs', 'webui/other/**'] };
  const breaks = structureFindings(EXCEPT_FROM_SNAPSHOT, [onlyTests], []).filter((f) => f.id.startsWith('rule:'));
  assert.equal(breaks.length, 1, breaks.map((f) => f.text).join('\n'));
  assert.equal(breaks[0].files.includes('webui/old.mjs'), false, breaks[0].files.join(', '));
});

test('a test, a fixture and what the tests share are exempt from every rule, with no exceptFrom', () => {
  const users = ['webui/play.test.mjs', 'webui/play.e2e.test.mjs', 'webui/fixtures/fake.mjs', 'webui/play.mjs'];
  const snapshot = {
    files: [...users, 'runner/loop.mjs'].map((file) => ({ path: file, part: file.split('/')[0], area: 'All' })),
    links: users.map((file) => ({ file, target: 'runner/loop.mjs', names: ['tick'] })),
  };
  const found = structureFindings(snapshot, [{ from: 'webui/**', deny: 'runner/**' }], []);
  assert.deepEqual(found.find((one) => one.kind === 'rule').pairs, [['webui/play.mjs', 'runner/loop.mjs']]);
});

test('board.json has a Runner rule that uses except for the Runner interface files', () => {
  const config = JSON.parse(readFileSync(path.join(repoRoot, 'docs', 'agents', 'board.json'), 'utf8'));
  const rules = config.health?.architecture?.rules ?? [];
  const rule = rules.find(
    (r) =>
      [r.except].flat().some((spec) => typeof spec === 'string' && /interface/u.test(spec)) &&
      /runner/u.test(r.deny ?? ''),
  );
  assert.ok(rule, 'Runner rule with except for interface files');
  assert.match(rule.why ?? '', /\S/u);
});

const scatteredSnapshot = (area) => ({
  parts: [],
  files: [],
  terms: [],
  areas: [{ part: 'Skills', name: 'Planning', ...area }],
});
const scatteredOf = (snapshot) => structureFindings(snapshot, [], []).filter((f) => /folders/u.test(f.text));

test('an area whose files sit in sibling folders under its declared root is not scattered', () => {
  const files = ['skills/a/SKILL.md', 'skills/b/SKILL.md', 'skills/c/SKILL.md', 'skills/d/SKILL.md'];
  assert.equal(scatteredOf(scatteredSnapshot({ files, root: 'skills' })).length, 0);
});

test('an area with files in 3 folders and no root is still found as scattered', () => {
  const files = ['one/a.mjs', 'two/b.mjs', 'three/c.mjs'];
  const found = scatteredOf(scatteredSnapshot({ files }));
  assert.equal(found.length, 1);
  assert.match(found[0].text, /Planning/u);
});

test('an area with a root is still scattered when files lie outside the root in 3 folders', () => {
  const files = ['skills/a/x.md', 'one/a.mjs', 'two/b.mjs', 'three/c.mjs'];
  assert.equal(scatteredOf(scatteredSnapshot({ files, root: 'skills' })).length, 1);
});

const inFolder = (file) => ({ path: file, part: file.split('/')[0].toUpperCase(), area: 'All' });

test('a cycle has the import that closes each step of its ring', () => {
  const links = [
    ['a/one.mjs', 'b/one.mjs'],
    ['b/two.mjs', 'c/one.mjs'],
    ['c/one.mjs', 'a/two.mjs'],
  ];
  const files = [...new Set(links.flat())].map(inFolder);
  const snapshot = { files, links: links.map(([file, target]) => ({ file, target, names: ['x'] })) };
  const cycle = structureFindings(snapshot, [], []).find((one) => one.kind === 'cycle');
  assert.deepEqual(cycle.ring.toSorted(), links.toSorted());
});
