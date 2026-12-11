import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triggerFor, checkSplit, optimizerConfig } from './optimizer.mjs';

// cfg is the board config. The cases come from the comment on #298.
const CFG = { swarm: { optimizer: { compactions: 3, failRounds: 4, cost: 12 } } };

const attempt = (over = {}) => ({ compactions: 0, timedOut: false, cost: 1, ...over });
const state = (over = {}) => ({ attempts: [attempt()], failRounds: 0, triggered: [], ...over });

const reasonOf = (s, cfg = CFG) => {
  const hit = triggerFor(s, cfg);
  assert.ok(hit, 'expected a trigger');
  assert.equal(typeof hit.reason, 'string');
  return hit.reason;
};

void test('a ticket inside every limit does not trigger', () => {
  assert.equal(triggerFor(state(), CFG), null);
});

void test('compactions over the limit trigger and the reason names the numbers', () => {
  const reason = reasonOf(state({ attempts: [attempt({ compactions: 7 })] }));
  assert.match(reason, /\b7\b/u);
  assert.match(reason, /\b3\b/u);
});

void test('compactions at the limit trigger', () => {
  const attempts = [attempt({ compactions: 3 })];
  assert.match(reasonOf(state({ attempts })), /\b3\b/u);
});

void test('compactions count per agent run, not as a sum over the ticket', () => {
  const run = attempt({ compactions: 2 });
  const attempts = [run, run, run];
  assert.equal(triggerFor(state({ attempts }), CFG), null);
});

void test('an earlier run over the compaction limit triggers', () => {
  const attempts = [attempt({ compactions: 9 }), attempt()];
  assert.match(reasonOf(state({ attempts })), /\b9\b/u);
});

void test('#148: a timeout triggers even inside every limit', () => {
  const attempts = [attempt(), attempt({ timedOut: true })];
  assert.match(reasonOf(state({ attempts, failRounds: 1 })), /time/iu);
});

void test('a timeout triggers with an optimizer config that sets no thresholds', () => {
  const cfg = { swarm: { optimizer: {} } };
  const attempts = [attempt({ timedOut: true })];
  assert.match(reasonOf(state({ attempts }), cfg), /time/iu);
});

void test('#163: the FAIL round limit triggers and the reason names the numbers', () => {
  const reason = reasonOf(state({ failRounds: 4 }));
  assert.match(reason, /\b4\b/u);
  assert.match(reason, /fail/iu);
});

void test('FAIL rounds under the limit do not trigger', () => {
  assert.equal(triggerFor(state({ failRounds: 3 }), CFG), null);
});

void test('#165: the cost limit triggers on the sum of all attempts', () => {
  const attempts = [attempt({ cost: 8 }), attempt({ cost: 9 }), attempt({ cost: 7.5 })];
  const reason = reasonOf(state({ attempts }));
  assert.match(reason, /24\.5/u);
  assert.match(reason, /\b12\b/u);
});

void test('the cost of a timed-out attempt counts toward the cost limit', () => {
  const attempts = [attempt({ cost: 5 }), attempt({ cost: 9, timedOut: true })];
  // The timeout has already started the optimizer, so only the cost can fire now.
  const first = state({ attempts, triggered: ['timeout'] });
  const reason = reasonOf(first);
  assert.match(reason, /\b14\b/u);
  assert.match(reason, /\b12\b/u);
});

void test('cost under the limit does not trigger', () => {
  const attempts = [attempt({ cost: 5 }), attempt({ cost: 6 })];
  assert.equal(triggerFor(state({ attempts }), CFG), null);
});

const DEFAULT_CFG = { swarm: {} };

void test('optimizerConfig: a missing key gets the defaults', () => {
  for (const cfg of [{}, { swarm: {} }]) {
    const c = optimizerConfig(cfg);
    assert.equal(c.compactions, 3);
    assert.equal(c.failRounds, 3);
    assert.equal(c.cost, 15);
  }
});

void test('optimizerConfig: an object overrides only the keys it names', () => {
  const c = optimizerConfig({ swarm: { optimizer: { cost: 40 } } });
  assert.equal(c.cost, 40);
  assert.equal(c.compactions, 3);
  assert.equal(c.failRounds, 3);
});

void test('optimizerConfig: false turns the optimizer off', () => {
  assert.equal(optimizerConfig({ swarm: { optimizer: false } }), null);
});

void test('with no swarm.optimizer, 3 compactions trigger', () => {
  assert.match(reasonOf(state({ attempts: [attempt({ compactions: 3 })] }), DEFAULT_CFG), /\b3\b/u);
});

void test('with no swarm.optimizer, 3 FAIL rounds trigger', () => {
  assert.match(reasonOf(state({ failRounds: 3 }), DEFAULT_CFG), /fail/iu);
});

void test('with no swarm.optimizer, a cost of 15 USD triggers', () => {
  assert.match(reasonOf(state({ attempts: [attempt({ cost: 15 })] }), DEFAULT_CFG), /\b15\b/u);
});

void test('with no swarm.optimizer, a timeout triggers', () => {
  assert.match(reasonOf(state({ attempts: [attempt({ timedOut: true })] }), DEFAULT_CFG), /time/iu);
});

void test('with no swarm.optimizer, an oversized diff (size FAIL) triggers', () => {
  assert.match(reasonOf(state({ unfinished: true }), DEFAULT_CFG), /size/iu);
});

void test('with no swarm.optimizer, values under the defaults do not trigger', () => {
  const s = state({ attempts: [attempt({ compactions: 2, cost: 14 })], failRounds: 2 });
  assert.equal(triggerFor(s, DEFAULT_CFG), null);
});

void test('with swarm.optimizer false, no trigger fires', () => {
  const bad = state({
    attempts: [attempt({ compactions: 99, timedOut: true, cost: 99 })],
    failRounds: 99,
    unfinished: true,
  });
  assert.equal(triggerFor(bad, { swarm: { optimizer: false } }), null);
});

void test('with swarm.optimizer { cost: 40 }, cost fires at 40 and not at 15', () => {
  const cfg = { swarm: { optimizer: { cost: 40 } } };
  assert.equal(triggerFor(state({ attempts: [attempt({ cost: 15 })] }), cfg), null);
  assert.match(reasonOf(state({ attempts: [attempt({ cost: 40 })] }), cfg), /\b40\b/u);
});

void test('with swarm.optimizer { cost: 40 }, compactions and FAIL rounds still fire at 3', () => {
  const cfg = { swarm: { optimizer: { cost: 40 } } };
  assert.ok(triggerFor(state({ attempts: [attempt({ compactions: 3 })] }), cfg));
  assert.ok(triggerFor(state({ failRounds: 3 }), cfg));
});

const ONCE = {
  compactions: { attempts: [attempt({ compactions: 7 })] },
  timeout: { attempts: [attempt({ timedOut: true })] },
  failRounds: { failRounds: 5 },
  cost: { attempts: [attempt({ cost: 30 })] },
};

for (const [name, over] of Object.entries(ONCE)) {
  void test(`the ${name} trigger starts the optimizer only once per ticket`, () => {
    assert.ok(triggerFor(state(over), CFG));
    assert.equal(triggerFor(state({ ...over, triggered: [name] }), CFG), null);
  });
}

void test('a used trigger does not hide another one', () => {
  const s = state({ failRounds: 5, attempts: [attempt({ timedOut: true })], triggered: ['timeout'] });
  assert.match(reasonOf(s), /fail/iu);
});

// #116 was split by folder by hand: each child gets its own folder.
const SOURCE = { acceptance: ['render folder is lint clean', 'save folder is lint clean', 'the gates pass'] };

const child = (id, over = {}) => ({
  id,
  acceptance: [`${id} done`],
  testSeam: `src/${id}/${id}.test.ts`,
  files: [`src/${id}/${id}.ts`],
  model: 'Sonnet',
  blockedBy: [],
  ...over,
});

const split = (a = {}, b = {}) => [
  child('render', { acceptance: [SOURCE.acceptance[0]], ...a }),
  child('save', { acceptance: [SOURCE.acceptance[1], SOURCE.acceptance[2]], ...b }),
];

const errorsOf = (children, source = SOURCE) => {
  const errors = checkSplit(source, children);
  assert.ok(Array.isArray(errors));
  return errors.map(String);
};

const hasError = (errors, pattern) =>
  assert.ok(
    errors.some((e) => pattern.test(e)),
    `no error matches ${pattern}: ${JSON.stringify(errors)}`,
  );

void test('a valid split has no errors', () => {
  assert.deepEqual(errorsOf(split()), []);
});

for (const [what, key, empty] of [
  ['acceptance items', 'acceptance', []],
  ['a test seam', 'testSeam', ''],
  ['owned files', 'files', []],
  ['a planned model', 'model', ''],
]) {
  for (const [how, value] of [
    ['empty', empty],
    ['missing', undefined],
  ]) {
    void test(`a child with ${how} ${what} is an error that names the child`, () => {
      const children = [...split(), child('extra', { [key]: value })];
      hasError(errorsOf(children), /extra/u);
    });
  }
}

void test('each bad child gets its own error', () => {
  const errors = errorsOf([...split(), child('one', { model: '' }), child('two', { files: [] })]);
  hasError(errors, /one/u);
  hasError(errors, /two/u);
});

void test('a source acceptance item that no child covers is an error that names it', () => {
  const errors = errorsOf(split({}, { acceptance: [SOURCE.acceptance[1]] }));
  hasError(errors, /the gates pass/u);
});

void test('two unordered children that own the same file are an error', () => {
  // #148: parallel children that change the same lint baseline collide.
  const shared = 'lint-baseline.json';
  const errors = errorsOf(split({ files: ['src/a.ts', shared] }, { files: ['src/b.ts', shared] }));
  hasError(errors, /lint-baseline\.json/u);
});

void test('ordered children may own the same file', () => {
  const children = split({ files: ['shared.ts'] }, { files: ['shared.ts'], blockedBy: ['render'] });
  assert.deepEqual(errorsOf(children), []);
});

void test('children ordered through a third child may own the same file', () => {
  const children = [
    ...split({ files: ['shared.ts'] }, { blockedBy: ['render'] }),
    child('last', { files: ['shared.ts'], blockedBy: ['save'] }),
  ];
  assert.deepEqual(errorsOf(children), []);
});

void test('two children blocked by the same child are still unordered', () => {
  const children = [
    ...split(),
    child('left', { files: ['shared.ts'], blockedBy: ['render'] }),
    child('right', { files: ['shared.ts'], blockedBy: ['render'] }),
  ];
  hasError(errorsOf(children), /shared\.ts/u);
});

void test('an unknown blocked-by link is an error that names it', () => {
  hasError(errorsOf(split({}, { blockedBy: ['ghost'] })), /ghost/u);
});

void test('a cyclic blocked-by link is an error', () => {
  const errors = errorsOf(split({ blockedBy: ['save'] }, { blockedBy: ['render'] }));
  hasError(errors, /cycle|cyclic/iu);
});

void test('a long cycle is an error', () => {
  const children = [
    ...split({ blockedBy: ['last'] }, { blockedBy: ['render'] }),
    child('last', { blockedBy: ['save'] }),
  ];
  hasError(errorsOf(children), /cycle|cyclic/iu);
});

void test('a child blocked by itself is a cycle', () => {
  hasError(errorsOf(split({ blockedBy: ['render'] })), /cycle|cyclic/iu);
});
