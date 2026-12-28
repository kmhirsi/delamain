import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rootFields } from './gh-command.mjs';

const WRITE = 'mutation M{addComment(input:{subjectId:"x",body:"y"}){clientMutationId}}';
const READ = 'query Q{viewer{login}}';

const HIDDEN = [
  `${READ}\n# """\n${WRITE}\n# """`,
  `query Q($a:String=""" \\""" """){viewer{login}} ${WRITE} #"""`,
  `query Q($a:String=""" \\\\""" """){viewer{login}} ${WRITE} #"""`,
  `${READ}\n# "\n${WRITE}\n# "`,
  `${READ} # x\r${WRITE}`,
  `${READ},${WRITE}`,
  `query Q($a:String="#"){viewer{login}}${WRITE}`,
  `query Q($a:String="""#"""){viewer{login}}${WRITE}`,
  `query Q($a:I={b:1}){viewer{login}}${WRITE}`,
  `fragment F on User{login}${WRITE}`,
  `\uFEFF${WRITE}`,
  `mutation#x\n{addComment(input:{}){x}}`,
];

test('a mutation behind a comment, a string or another operation is seen', () => {
  assert.deepEqual(
    HIDDEN.filter((query) => rootFields(query)?.writes !== true),
    [],
  );
});

test('a query is a read, whatever its strings and comments say', () => {
  const reads = [
    READ,
    '{viewer{login}}',
    'query($t:String="mutation M{x}"){search(query:$t){issueCount}} # mutation M{x}',
    'query($t:String="""say \\""" mutation M{x}"""){mutation:search(query:$t){issueCount}}',
    `fragment F on User{login} query{viewer{...F}}`,
  ];
  assert.deepEqual(
    reads.map((query) => rootFields(query)?.writes),
    reads.map(() => false),
  );
});

test('a document that does not close, or holds what GraphQL does not know, is not read', () => {
  const broken = [
    'query{viewer{login}',
    'query{viewer{login}}}',
    'query Q($a:String="x){viewer{login}}',
    'query Q($a:String="""x){viewer{login}}',
    'query Q($a:I={b:1)}){viewer{login}}',
    'query{viewer{login}} mutation',
    'extend{viewer}',
    'query{viewer{login}} %',
    '',
  ];
  assert.deepEqual(
    broken.map((query) => rootFields(query)),
    broken.map(() => null),
  );
});

test('the fields at the root have their own names, not their aliases', () => {
  assert.deepEqual(rootFields('mutation($i:ID!)@d(a:{b:1}){a:one(input:{x:1}){y} b : two @skip(if:$i){z} ...F}'), {
    writes: true,
    operations: 1,
    fields: ['one', 'two', '...'],
  });
  assert.equal(rootFields('{a} query B{b}').operations, 2);
});
