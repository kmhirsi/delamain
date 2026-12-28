import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gh, setRounds } from '../../update-gh-board/github.mjs';
import { NOTES, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';
import { ghTracker } from '../runner/optimizer/optimizer-apply.mjs';
import { enterPrivate } from './state.mjs';
import { refusedCommand } from './tool-guard.mjs';

const NEW = ['issue', 'create', '--repo', NOTES, '--title', 'x', '--body', 'hello'];
const MUTATION = 'mutation($b:String!){addComment(input:{subjectId:"x",body:$b}){clientMutationId}}';

const LEAKS = [
  ['issue', '-R', SHARED, 'create', '--title', 'x', '--body', 'hello'],
  ['--repo', SHARED, 'issue', 'create', '--title', 'x', '--body', 'hello'],
  [...NEW, '--repo', SHARED],
  [...NEW, '-R', SHARED],
  [...NEW, `-R${SHARED}`],
  [...NEW, `-R=${SHARED}`],
  [...NEW, `-b${SHARED}#4`],
  [...NEW, `-b=${SHARED}#4`],
  [...NEW, '-Fsecret.md'],
  [...NEW, '-F=secret.md'],
  [...NEW, '-F', '-'],
  [...NEW, '--body-file', 'missing.md'],
  [...NEW, '--label', SHARED],
  [...NEW, '--attach', 'shot.png'],
  [...NEW, '--web'],
  [...NEW, '-we'],
  [...NEW, '--made-up', 'x'],
  ['issue', 'new', '--repo', SHARED, '--title', 'x', '--body', 'hello'],
  ['issue', 'new', '--repo', NOTES, '--title', SHARED, '--body', 'hello'],
  ['issue', 'create', '--title', 'x', '--body', 'hello'],
  ...['github.com/', 'https://github.com/', 'git@github.com:', 'ssh://git@github.com/', 'HTTPS://GitHub.com/'].flatMap(
    (start) => ['', '.git', '/'].map((end) => ['issue', 'create', '--repo', `${start}${SHARED}${end}`, '--title', 'x']),
  ),
  ['issue', 'create', '--repo', `ghe.example.test/${NOTES}`, '--title', 'x'],
  ['issue', 'create', '--repo', 'someone/else', '--title', 'x'],
  ['issue', 'comment', `https://github.com/${SHARED}/issues/3`, '--repo', NOTES, '--body', 'hi'],
  ['issue', 'edit', '3', '--repo', NOTES, '--parent', `https://github.com/${SHARED}/issues/3`],
  ['issue', 'transfer', '3', SHARED, '--repo', NOTES],
  ['issue', 'transfer', '3', 'someone/else', '--repo', NOTES],
  ['issue', 'delete', '3', '--repo', NOTES, '--yes'],
  ['label', 'create', 'bug', '--repo', NOTES, '--description', `from ${SHARED}`],
  ['label', 'create', 'bug', '--repo', NOTES, `-dfrom ${SHARED}`],
  ['label', 'clone', SHARED, '--repo', NOTES],
  ['project', 'item-edit', '--id', 'i', '--project-id', 'p', '--field-id', 'f', '--text', `see ${SHARED}#4`],
  ['project', 'item-create', '5', '--owner', 'acme', '--title', 'plans'],
  ['project', 'item-create', '5', '--owner', 'me', '--title', `plans of ${SHARED}`],
  ['project', 'delete', '5', '--owner', 'me'],
  ['pr', 'create', '--repo', SHARED, '--title', 'x', '--body', 'y'],
  ['pr', 'merge', '4', '--repo', SHARED],
  ['repo', 'edit', NOTES, '--visibility', 'public'],
  ['gist', 'create', 'secret.md'],
  ['release', 'create', 'v1'],
  ['secret', 'set', 'X'],
  ['workflow', 'run', 'x.yml'],
  ['co', '4'],
  ['alias', 'set', 'x', 'issue create'],
  ['api', '-XPOST', `repos/${SHARED}/issues`, '-ftitle=x'],
  ['api', `repos/${SHARED}/issues`, '--raw-field=title=x'],
  ['api', `repos/${NOTES}/issues`, '-f', `title=${SHARED}`],
  ['api', `repos/${NOTES}/issues`, '-F', 'body=@secret.md'],
  ['api', `repos/${NOTES}/issues`, '--input', 'secret.md'],
  ['api', `repos/${NOTES}/issues`, '--input', '-'],
  ['api', '-X', 'POST', `repos/${NOTES}/../../${SHARED}/issues`],
  ['api', '-X', 'POST', 'repos/{owner}/{repo}/issues', '-f', 'title=x'],
  ['api', '-X', 'PATCH', `repos/${NOTES}`, '-F', 'private=false'],
  ['api', '-X', 'POST', `repos/${NOTES}/issues/3/transfer`],
  ['api', '--hostname', 'ghe.example.test', '-X', 'POST', `repos/${NOTES}/issues`, '-f', 'title=x'],
  ['api', 'graphql', '-f', `query=${MUTATION}`, '-f', 'b=hello'],
  ['api', 'graphql', `-fquery=${MUTATION}`],
  ['api', 'graphql', '-f', `query=query Q{viewer{login}}\n# """\n${MUTATION}\n# """`],
  ['api', 'graphql', '-f', `query=query Q($a:String=""" \\""" """){viewer{login}} ${MUTATION} #"""`],
  ['api', 'graphql', '-f', 'query=query A{viewer{login}} query B{viewer{id}}'],
  ['api', 'graphql', '-F', 'query=@secret.md'],
  ['api', 'graphql', '--input', 'secret.md'],
  [
    'api',
    'graphql',
    '-f',
    'query=#x\nmutation{a:updateProjectV2ItemFieldValue(input:{}){x} b:addComment(input:{}){x}}',
  ],
];

const HONEST = [
  NEW,
  ['issue', 'new', '--repo', NOTES, '--title', 'x', '--body', 'hello'],
  ['issue', '-R', NOTES, 'create', '-tx', '-bhello'],
  ['--repo', NOTES, 'issue', 'create', '--title=x', '--body=hello'],
  ['issue', 'create', '--repo', SHARED, '--repo', NOTES, '--title', 'x', '--body', 'hello'],
  ['issue', 'create', '--repo', `https://github.com/${NOTES.toUpperCase()}.git`, '--title', 'x'],
  [...NEW, '--label', 'ready-for-agent', '--parent', '4', '--assignee', '@me'],
  [...NEW, '-Fplan.md'],
  ['issue', 'edit', '3', '--repo', NOTES, '--add-sub-issue', '4', '--add-blocked-by', '5,6', '--remove-parent'],
  ['issue', 'comment', '3', '--repo', NOTES, '--body', 'payments of acme are done'],
  ['issue', 'comment', `https://github.com/${NOTES}/issues/3`, '--repo', NOTES, '--body', 'done'],
  ['issue', 'close', '3', '--repo', NOTES, '--reason', 'not planned'],
  ['issue', 'reopen', '3', '--repo', NOTES],
  ['label', 'create', 'bug', '--repo', NOTES, '--force'],
  ['label', 'edit', 'bug', '--repo', NOTES, '--color', 'ff0000', '--description', 'A fault'],
  ['project', 'item-add', '5', '--owner', 'me', '--url', `https://github.com/${NOTES}/issues/4`],
  ['project', 'item-edit', '--id', 'i', '--project-id', 'p', '--field-id', 'f', '--text', 'soon'],
  ['api', '--method', 'POST', `repos/${NOTES}/issues/3/sub_issues`, '-F', 'sub_issue_id=77'],
  ['api', '-X', 'GET', `repos/${SHARED}/issues`, '-f', 'state=all'],
  ['api', `repos/${SHARED}/pulls/4`, '--jq', '.title'],
  [
    'api',
    'graphql',
    '-f',
    'query=query($t:String!){search(query:$t,type:ISSUE,first:1){issueCount}}',
    '-f',
    't=mutation',
  ],
  ['issue', 'view', '3', '--repo', SHARED, '--json', 'title'],
  ['issue', 'ls', '-R', SHARED],
  ['pr', 'list', '--repo', SHARED],
  ['pr', 'checks', '4', '--repo', SHARED],
  ['run', 'view', '7', '--repo', SHARED, '--log-failed'],
  ['repo', 'view', SHARED],
  ['search', 'issues', SHARED],
  ['auth', 'status'],
  ['issue', 'create', '--help'],
  ['--version'],
];

function notesRepo(t) {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: SHARED });
  write(mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES, owner: 'me' }));
  write(mine, 'secret.md', `see ${SHARED}#4\n`);
  write(mine, 'plan.md', 'the plan\n');
  return mine;
}

const quote = (arg) => `'${arg.replaceAll("'", String.raw`'\''`)}'`;

const sender = (root) => (args) => {
  let sent = false;
  try {
    gh(args, { root, call: () => (sent = true) });
  } catch (error) {
    assert.match(error.message, /private mode/iu, args.join(' '));
  }
  return sent;
};

test('Delamain sends no gh write that reaches or names the shared repo, however it is written', (t) => {
  const sent = sender(notesRepo(t));
  assert.deepEqual(LEAKS.filter(sent), []);
});

test('an agent gets the same answer from the hook', (t) => {
  const root = notesRepo(t);
  const refused = (args) => refusedCommand(['gh', ...args.map(quote)].join(' '), { root, env: {} });
  assert.deepEqual(
    LEAKS.filter((args) => !refused(args)),
    [],
  );
  assert.deepEqual(
    HONEST.filter((args) => refused(args)),
    [],
  );
});

test('reads and writes to your private repo still go through', (t) => {
  const sent = sender(notesRepo(t));
  assert.deepEqual(
    HONEST.filter((args) => !sent(args)),
    [],
  );
});

test('the word gh in another command is no gh command', (t) => {
  const context = { root: notesRepo(t), env: {} };
  for (const command of ['grep -rn gh docs', 'ls gh', 'git log --author gh -- docs', 'which gh']) {
    assert.equal(refusedCommand(command, context), null, command);
  }
  for (const command of ['sudo gh gist create x', 'xargs -n1 gh issue close', 'time gh alias set x y', 'gh unheard']) {
    assert.ok(refusedCommand(command, context), command);
  }
});

test('an agent sets no other repo through the environment', (t) => {
  const root = notesRepo(t);
  const context = { root, env: { GH_REPO: NOTES } };
  assert.equal(refusedCommand('gh issue create --title x --body y', context), null);
  for (const command of [
    `GH_REPO=${SHARED} gh issue create --title x --body y`,
    `export GH_REPO=${SHARED}; gh issue create --title x --body y`,
    `env GH_REPO=${SHARED} gh issue close 3`,
    `$env:GH_REPO = '${SHARED}'; gh issue close 3`,
    'GH_HOST=ghe.example.test gh issue close 3',
  ]) {
    assert.ok(refusedCommand(command, { ...context, shell: 'PowerShell' }), command);
  }
});

test('the board fields, the links of tickets and the board setup of Delamain still go through', (t) => {
  const root = notesRepo(t);
  const calls = [];
  const call = (args) => {
    calls.push(args);
    return '';
  };
  const writes = [
    ['project', 'create', '--owner', 'me', '--title', 'notes', '--format', 'json'],
    ['project', 'link', '5', '--owner', 'me', '--repo', NOTES],
    ['project', 'field-create', '5', '--owner', 'me', '--name', 'Rounds', '--data-type', 'NUMBER'],
    ['project', 'item-delete', '5', '--owner', 'me', '--id', 'i'],
    ['api', 'graphql', '-f', 'query=mutation($f:ID!){updateProjectV2Field(input:{fieldId:$f}){projectV2Field{id}}}'],
  ];
  for (const args of writes) {
    gh(args, { root, call });
    assert.ok(refusedCommand(['gh', ...args.map(quote)].join(' '), { root, env: {} }), args.join(' '));
  }
  assert.equal(calls.length, writes.length);
  assert.throws(
    () => gh(['project', 'link', '5', '--owner', 'me', '--repo', SHARED], { root, call }),
    /private mode/iu,
  );

  const cfg = {
    root,
    repo: NOTES,
    o: 'me',
    r: 'x',
    projectId: 'P',
    fields: { rounds: { id: 'R' }, status: {}, planned: {} },
  };
  const value = { number: 3, field: { id: 'R' } };
  const issue = { number: 7, projectItems: { nodes: [{ id: 'I', project: { id: 'P' }, fieldValues: { nodes: [] } }] } };
  const item = { projectV2Item: { fieldValues: { nodes: [value] } } };
  const answer = (args) =>
    JSON.stringify({
      data: args.some((arg) => arg.includes('mutation'))
        ? { updateProjectV2ItemFieldValue: item }
        : { repository: { issue } },
    });
  setRounds(cfg, 7, 3, { exec: (args) => gh(args, { root, call: answer }) });
  assert.equal(typeof ghTracker(cfg).createIssue, 'function');
});

test('one person who owns both repos gets a board of their own, and an agent still makes none', (t) => {
  const { mine: root } = teamRepo(t);
  enterPrivate(root, { sharedRepo: SHARED, ticketRepo: 'acme/payments-notes' });
  const board = ['project', 'create', '--owner', 'acme', '--title', 'notes', '--format', 'json'];
  const sent = [];
  const send = (args) => {
    sent.push(args);
    return '';
  };
  gh(board, { root, call: send });
  gh(['project', 'link', '5', '--owner', 'acme', '--repo', 'acme/payments-notes'], { root, call: send });
  assert.equal(sent.length, 2);
  assert.throws(() => gh(['project', 'link', '5', '--owner', 'acme', '--repo', SHARED], { root, call: send }));
  for (const args of [board, ['project', 'item-create', '5', '--owner', 'acme', '--title', 'x']]) {
    assert.ok(refusedCommand(`gh ${args.join(' ')}`, { root, env: {} }), args.join(' '));
  }
});

const call = () => 'sent';

test('only a publish that the owner approved writes a pull request on the shared repo', (t) => {
  const root = notesRepo(t);
  const create = ['pr', 'create', '--repo', SHARED, '--base', 'main', '--head', 'me:x', '--title', 'x', '--body', 'y'];
  const edit = ['pr', 'edit', '4', '--repo', SHARED, '--title', 'x', '--body', 'y'];
  for (const args of [create, edit]) {
    assert.throws(() => gh(args, { root, call }), /private mode/iu);
    assert.equal(gh(args, { root, call, approved: true }), 'sent');
  }
  assert.throws(() => gh(['pr', 'merge', '4', '--repo', SHARED], { root, call, approved: true }), /private mode/iu);
  assert.throws(() => gh(['issue', 'close', '4', '--repo', SHARED], { root, call, approved: true }), /private mode/iu);
});
