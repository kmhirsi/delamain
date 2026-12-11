// The outline of the Codebase view (#236, SPEC 5.10): a pure function from an architecture snapshot and a lens to the
// tree of links that stands for the canvas under 900 px and for a screen reader. Each node is `{ label, href, children }`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outlineOf } from './codebase-outline.mjs';

const LINK = /^#codebase(\/|$)|\?file=/u;

/** The sections of the tree: the tree is a list of nodes, or one root whose children are the sections. */
const sectionsOf = (tree) => (Array.isArray(tree) ? tree : (tree.children ?? []));

/** Every node of the tree in order, parents before children. */
function nodesOf(tree) {
  const out = [];
  const walk = (node) => {
    out.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  for (const section of sectionsOf(tree)) walk(section);
  return out;
}

const labels = (tree) => nodesOf(tree).map((node) => node.label);

/** The findings of one lens of the snapshot: the outline takes the findings of the lens as a list. */
const lensOf = (doc, lens) => doc.findings.filter((one) => one.lens === lens);

/** The index of the first node whose label holds the text, in order of the tree. */
const at = (tree, text) => labels(tree).findIndex((label) => String(label).includes(text));

/** The first node whose label holds the text. */
const nodeAt = (tree, text) => nodesOf(tree).find((node) => String(node.label).includes(text));

/** A small app: two parts in map doc order, one interface name relied on by the other part, two stories, two findings. */
function snapshot(overrides = {}) {
  return {
    parts: [
      { name: 'Swarm and Web UI', purpose: 'Runs the swarm', state: 'Clear contracts', surface: 'Web UI' },
      { name: 'Health', purpose: 'Repo checks', state: 'In a cycle', surface: null },
    ],
    areas: [
      { part: 'Swarm and Web UI', name: 'Plan session', surface: 'Web UI' },
      { part: 'Health', name: 'Readiness checks', surface: null },
    ],
    files: [
      { part: 'Swarm and Web UI', area: 'Plan session', path: 'skills/ticket-swarm/webui/plan.mjs', lines: 210 },
      { part: 'Health', area: 'Readiness checks', path: 'skills/ticket-swarm/health/index.mjs', lines: 120 },
      { part: 'Health', area: 'Readiness checks', path: 'skills/ticket-swarm/health/checks.mjs', lines: 80 },
    ],
    interfaces: [
      {
        part: 'Health',
        hasInterface: true,
        base: false,
        files: ['skills/ticket-swarm/health/index.mjs'],
        names: [
          {
            name: 'readiness',
            file: 'skills/ticket-swarm/health/index.mjs',
            used: true,
            reliedOnBy: ['Swarm and Web UI'],
          },
        ],
        around: [],
      },
    ],
    uses: [
      {
        user: 'Swarm and Web UI',
        part: 'Health',
        file: 'skills/ticket-swarm/health/index.mjs',
        names: ['readiness'],
      },
    ],
    stories: [
      {
        id: 'start-a-run',
        name: 'Start a run from the Plan view',
        text: '',
        surface: 'Web UI',
        part: 'Swarm and Web UI',
        steps: [{ file: 'skills/ticket-swarm/webui/plan.mjs', frame: 'The Plan view' }],
      },
      {
        id: 'check-the-repo',
        name: 'Check the repo is ready',
        text: '',
        surface: 'On the command line',
        part: 'Health',
        steps: [{ file: 'skills/ticket-swarm/health/index.mjs', frame: 'The report' }],
      },
    ],
    findings: [
      {
        id: 'contract:readiness',
        lens: 'structure',
        severity: 'warning',
        text: 'Swarm and Web UI uses Health around its interface',
        files: ['skills/ticket-swarm/health/index.mjs'],
        parts: ['Health'],
      },
      {
        id: 'quality:checks',
        lens: 'quality',
        severity: 'warning',
        text: 'checks.mjs needs work',
        files: ['skills/ticket-swarm/health/checks.mjs'],
        parts: ['Health'],
      },
    ],
    ...overrides,
  };
}

test('the outline lists the stories before the parts', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  const story = at(tree, 'Start a run from the Plan view');
  const part = at(tree, 'Swarm and Web UI');
  assert.ok(story >= 0, 'a story is listed');
  assert.ok(part >= 0, 'a part is listed');
  assert.ok(story < part, 'the first story comes before the first part');
  assert.ok(at(tree, 'Check the repo is ready') < part, 'every story comes before the parts');
});

test('each story lists its steps under it', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  const story = nodeAt(tree, 'Start a run from the Plan view');
  assert.ok(story, 'the story is a node');
  const under = nodesOf({ children: story.children ?? [] }).map((node) => JSON.stringify(node));
  assert.ok(
    under.some((text) => text.includes('skills/ticket-swarm/webui/plan.mjs')),
    'the step file is a child of the story',
  );
});

test('the parts come in the order of the map doc', () => {
  const doc = snapshot();
  const forward = outlineOf(doc, lensOf(doc, 'structure'));
  assert.ok(at(forward, 'Swarm and Web UI') < at(forward, 'Health'), 'Swarm and Web UI first, as in the map doc');
  const reversed = outlineOf({ ...doc, parts: [...doc.parts].toReversed() }, lensOf(doc, 'structure'));
  assert.ok(at(reversed, 'Health') < at(reversed, 'Swarm and Web UI'), 'the order follows the parts of the snapshot');
});

test('a part lists its interface names and who relies on them before its areas and files', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  const part = nodeAt(tree, 'Health');
  assert.ok(part, 'the part is a node');
  const inside = nodesOf({ children: part.children ?? [] });
  const name = inside.findIndex((node) => String(node.label).includes('readiness'));
  const area = inside.findIndex((node) => String(node.label).includes('Readiness checks'));
  assert.ok(name >= 0, 'the interface name is listed under the part');
  assert.ok(area >= 0, 'the area is listed under the part');
  assert.ok(name < area, 'the interface names come before the areas');
  const reliant = JSON.stringify(inside[name]);
  assert.ok(reliant.includes('Swarm and Web UI'), 'the name lists the part that relies on it');
});

test('each area lists its files, and each file is linked', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  const area = nodeAt(tree, 'Readiness checks');
  assert.ok(area, 'the area is a node');
  const files = nodesOf({ children: area.children ?? [] }).map((node) => node.label);
  assert.ok(files.some((label) => String(label).includes('health/index.mjs')));
  assert.ok(files.some((label) => String(label).includes('health/checks.mjs')));
});

test('every story, part, area and file is a link to the codebase or to a file', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  const named = [
    'Start a run from the Plan view',
    'Check the repo is ready',
    'Swarm and Web UI',
    'Health',
    'Plan session',
    'Readiness checks',
    'skills/ticket-swarm/webui/plan.mjs',
    'skills/ticket-swarm/health/index.mjs',
    'skills/ticket-swarm/health/checks.mjs',
  ];
  for (const text of named) {
    const node = nodeAt(tree, text);
    assert.ok(node, `${text} is in the outline`);
    assert.match(String(node.href), LINK, `${text} links to its focus`);
  }
});

test('the links in the outline all point at the codebase route or a file', () => {
  const tree = outlineOf(snapshot(), lensOf(snapshot(), 'structure'));
  for (const node of nodesOf(tree)) {
    if (node.href !== undefined && node.href !== null && node.href !== '') {
      assert.match(String(node.href), LINK, `${node.label} has a codebase link`);
    }
  }
});

test('the Structure lens lists its findings and not the Code quality ones', () => {
  const text = JSON.stringify(outlineOf(snapshot(), lensOf(snapshot(), 'structure')));
  assert.ok(text.includes('Swarm and Web UI uses Health around its interface'));
  assert.ok(!text.includes('checks.mjs needs work'));
});

test('the Code quality lens lists its findings and not the Structure ones', () => {
  const text = JSON.stringify(outlineOf(snapshot(), lensOf(snapshot(), 'quality')));
  assert.ok(text.includes('checks.mjs needs work'));
  assert.ok(!text.includes('Swarm and Web UI uses Health around its interface'));
});

test('the outline of the same snapshot and lens is the same every time, and the snapshot is not changed', () => {
  const doc = snapshot();
  const before = JSON.stringify(doc);
  const once = outlineOf(doc, lensOf(doc, 'structure'));
  assert.deepEqual(outlineOf(doc, lensOf(doc, 'structure')), once);
  assert.equal(JSON.stringify(doc), before);
});

test('an empty snapshot gives an outline with no parts and no stories', () => {
  const tree = outlineOf({}, []);
  assert.ok(Array.isArray(tree) || typeof tree === 'object', 'the outline is a tree');
  assert.equal(
    labels(tree).some((label) => String(label).includes('Health')),
    false,
  );
});
