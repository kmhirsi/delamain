import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayWeaken, testsIn, weakenedTail, weakenedTests } from './weakened.mjs';

const one = (name, ...body) => [`void test('${name}', () => {`, ...body.map((l) => `  ${l}`), '});', ''].join('\n');
const EQUAL = 'assert.equal(a, 1);';
const judge = (before, after, file = 'a.test.mjs') => weakenedTests([{ file, before, after }]);

void test('a test that stays as it was, or checks more, is fine', () => {
  const before = one('adds', EQUAL);
  assert.deepEqual(judge(before, before), []);
  assert.deepEqual(judge(before, one('adds', EQUAL, EQUAL) + one('more', EQUAL)), []);
});

void test('a deleted test and a deleted file are named', () => {
  const two = one('adds', EQUAL) + one('takes away', EQUAL);
  assert.deepEqual(judge(two, one('adds', EQUAL)), ['a.test.mjs: 1 test is gone: "takes away"']);
  assert.deepEqual(judge(two, null), ['a.test.mjs: 2 tests are gone: "adds", "takes away"']);
});

void test('a commented-out test counts as gone', () => {
  const off = one('adds', EQUAL)
    .split('\n')
    .map((l) => `// ${l}`)
    .join('\n');
  assert.deepEqual(judge(one('adds', EQUAL), off), ['a.test.mjs: 1 test is gone: "adds"']);
});

void test('a lost assertion is named with how many are left', () => {
  assert.deepEqual(judge(one('adds', EQUAL, EQUAL), one('adds', EQUAL)), [
    'a.test.mjs: "adds" checks less: 1 of its 2 assertions are left',
  ]);
});

void test('one comparison of the whole, or a helper that checks, may replace several assertions', () => {
  const before = one('adds', EQUAL, EQUAL, EQUAL);
  assert.deepEqual(judge(before, one('adds', 'assert.deepEqual(all, [1, 1, 1]);')), []);
  assert.deepEqual(judge(before, one('adds', 'assertSums(a);')), []);
});

void test('a test that is skipped now, or runs alone, is named', () => {
  const before = one('adds', EQUAL);
  const line = 'a.test.mjs: "adds" is skipped, or is now the only one that runs';
  assert.deepEqual(judge(before, before.replace('test(', 'test.skip(')), [line]);
  assert.deepEqual(judge(before, before.replace('test(', 'test.only(')), [line]);
  assert.deepEqual(judge(before, before.replace('() =>', '{ skip: true }, () =>')), [line]);
  const windows = before.replace('() =>', "{ skip: process.platform === 'win32' }, () =>");
  assert.deepEqual(judge(before, windows), [], 'a condition is not a skip');
});

void test('a test may move to another file or get a new name', () => {
  const adds = one('adds', EQUAL);
  const moved = [
    { file: 'a.test.mjs', before: adds, after: null },
    { file: 'b.test.mjs', before: one('other', EQUAL), after: one('other', EQUAL) + adds },
  ];
  assert.deepEqual(weakenedTests(moved), []);
  assert.deepEqual(judge(adds, one('adds two numbers', EQUAL)), []);
  const same = [
    { file: 'a.test.mjs', before: adds, after: null },
    { file: 'b.test.mjs', before: adds, after: adds },
  ];
  assert.deepEqual(weakenedTests(same), ['a.test.mjs: 1 test is gone: "adds"'], 'its own test is not a moved one');
});

void test('Python, Rust, Go and Java tests are read too', () => {
  const python = 'def test_adds():\n    assert add(1) == 2\n    assert add(2) == 3\n\ndef test_b():\n    assert True\n';
  assert.deepEqual(
    testsIn('test_a.py', python).map((t) => [t.name, t.asserts]),
    [
      ['test_adds', 2],
      ['test_b', 1],
    ],
  );
  const skipped = python.replace('def test_b', '@pytest.mark.skip\ndef test_b');
  assert.deepEqual(judge(python, skipped, 'test_a.py'), [
    'test_a.py: "test_b" is skipped, or is now the only one that runs',
  ]);
  const rust = '#[test]\nfn adds() {\n    assert_eq!(add(1), 2);\n}\n';
  assert.deepEqual(judge(rust, rust.replace('fn', '#[ignore]\nfn'), 'add_test.rs').length, 1);
  assert.deepEqual(judge(rust, 'fn adds() {}\n', 'add_test.rs'), ['add_test.rs: 1 test is gone: "adds"']);
  const go = 'func TestAdds(t *testing.T) {\n\tif add(1) != 2 {\n\t\tt.Fatal("no")\n\t}\n}\n';
  assert.deepEqual(judge(go, go.replace('t.Fatal("no")', ''), 'add_test.go').length, 1);
  const java = 'class A {\n  @Test\n  void adds() {\n    assertEquals(2, add(1));\n  }\n}\n';
  assert.deepEqual(
    testsIn('A.java', java).map((t) => [t.name, t.asserts]),
    [['adds', 1]],
  );
});

void test('a test file in a language it cannot read is named only when it is deleted', () => {
  assert.deepEqual(judge('test "adds"', 'x', 'add_test.exs'), []);
  assert.deepEqual(judge('test "adds"', null, 'add_test.exs'), ['add_test.exs: the file is deleted']);
});

void test('a ticket says that tests may go with a line of its own', () => {
  assert.equal(mayWeaken('## What\n\nRemoves tests: the old parser goes\n'), true);
  assert.equal(mayWeaken('Tests: none'), false);
  assert.equal(mayWeaken('Removes tests:\n'), false);
});

void test('the finding names each test and says what to do', () => {
  const tail = weakenedTail(Array.from({ length: 20 }, (_, i) => `f${i}.test.mjs: gone`));
  assert.match(tail, /f14\.test\.mjs/u);
  assert.match(tail, /and 5 more/u);
  assert.match(tail, /Removes tests:/u);
});
