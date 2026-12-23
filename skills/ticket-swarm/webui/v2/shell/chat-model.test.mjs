import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACTS,
  KINDS,
  activityOf,
  attachOf,
  changesOf,
  doing,
  dropMention,
  fileRef,
  filesOf,
  filterSkills,
  foldsPaste,
  groupSteps,
  kindOfStep,
  mentionOf,
  mergeThread,
  modelOf,
  onlyNews,
  openByDefault,
  quietSummary,
  seesLine,
  seesRows,
  seesShort,
  sentLine,
  slashOf,
  stepsShown,
  taskRows,
  tookText,
} from './chat-model.mjs';

const thread = (items, meta = {}) => ({ id: 't', items, meta: { busy: false, tasks: [], ...meta } });
const work = (...steps) => ({ kind: 'work', steps });
const waits = (id) => id === '3';
const at = (step) => activityOf(thread([work(step)], { busy: true }));

describe('what the agent does, as one colour', () => {
  it('gives every kind of step an act that has a colour', () => {
    for (const [kind, look] of Object.entries(KINDS)) {
      assert.ok(Object.hasOwn(ACTS, look.act), `${kind} has the act ${look.act}`);
      assert.ok(look.icon, `${kind} has an icon`);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(ACTS).map(([act, look]) => [act, look.tone])), {
      idle: 'grey',
      think: 'purple',
      write: 'purple',
      look: 'blue',
      change: 'green',
      run: 'text',
      helpers: 'purple',
      need: 'amber',
      fail: 'red',
      done: 'green',
    });
  });

  it('puts an open question above all else', () => {
    const t = thread(
      [
        work({ kind: 'edit', state: 'run', file: 'a.mjs' }),
        { kind: 'ask', state: 'open', title: 'It wants to edit a.mjs' },
      ],
      { busy: true },
    );
    assert.deepEqual(activityOf(t), { act: 'need', text: 'Needs your OK: edit a.mjs' });
  });

  it('names the step that runs, in the colour of its kind', () => {
    assert.deepEqual(at({ kind: 'read', state: 'run', file: 'src/a.mjs' }), { act: 'look', text: 'Reading a.mjs' });
    assert.deepEqual(at({ kind: 'edit', state: 'run', tool: 'Write', file: 'b.py' }), {
      act: 'change',
      text: 'Writing b.py',
    });
    assert.deepEqual(at({ kind: 'run', state: 'run', cmd: { text: 'npm test' } }), {
      act: 'run',
      text: 'Running npm test',
    });
    assert.deepEqual(at({ kind: 'search', state: 'run', query: 'totalOf' }), {
      act: 'look',
      text: 'Searching for “totalOf”',
    });
  });

  it('follows the phase when no step runs', () => {
    assert.deepEqual(activityOf(thread([], { busy: true, phase: 'wait' })), {
      act: 'think',
      text: 'Waiting for the model',
    });
    assert.deepEqual(activityOf(thread([], { busy: true, phase: 'write' })), {
      act: 'write',
      text: 'Writing the answer',
    });
    assert.deepEqual(activityOf(thread([], { busy: true, draft: 'Hel' })), {
      act: 'write',
      text: 'Writing the answer',
    });
    assert.deepEqual(activityOf(thread([], { busy: true })), { act: 'think', text: 'Thinking' });
    assert.deepEqual(activityOf(null, { sending: true, snapping: true }), {
      act: 'think',
      text: 'Taking a picture of the page',
    });
  });

  it('says what still runs in the background once the turn is over', () => {
    const helper = { id: 'a', type: 'agent', state: 'run' };
    const bash = { id: 'b', type: 'bash', state: 'run' };
    assert.equal(activityOf(thread([], { tasks: [helper, bash] })).text, '1 helper at work in the background');
    assert.deepEqual(activityOf(thread([], { tasks: [bash] })), {
      act: 'run',
      text: '1 command runs in the background',
    });
  });

  it('ends on done, stopped or ready', () => {
    assert.deepEqual(activityOf(thread([{ kind: 'say', text: 'ok' }])), { act: 'done', text: 'Done' });
    assert.deepEqual(activityOf(thread([{ kind: 'note', tone: 'bad', text: 'x' }])), { act: 'fail', text: 'Stopped' });
    assert.deepEqual(activityOf(thread([{ kind: 'note', tone: 'plain', text: 'Stopped.' }])), {
      act: 'idle',
      text: 'Ready',
    });
    assert.deepEqual(activityOf(null), { act: 'idle', text: 'Ready' });
  });
});

describe('steps', () => {
  it('reads the kind from the step, or from its title for an old chat', () => {
    assert.equal(kindOfStep({ kind: 'edit' }), 'edit');
    assert.equal(kindOfStep({ title: 'Ran npm test' }), 'run');
    assert.equal(kindOfStep({ title: 'Asked a helper: look' }), 'helper');
    assert.equal(kindOfStep({ title: 'Something else' }), 'other');
    assert.equal(doing({ kind: 'skill', skill: 'tdd' }), 'Using the skill tdd');
  });

  it('folds a run of quiet steps into one line and leaves the loud ones out', () => {
    const steps = [
      { id: 1, kind: 'think' },
      { id: 2, kind: 'read' },
      { id: 3, kind: 'read' },
      { id: 4, kind: 'edit' },
      { id: 5, kind: 'search' },
      { id: 6, kind: 'read', state: 'fail' },
    ];
    const groups = groupSteps(steps);
    assert.deepEqual(
      groups.map((g) => (g.type === 'quiet' ? g.steps.map((s) => s.id) : g.step.id)),
      [[1, 2, 3], 4, 5, 6],
    );
    assert.deepEqual(quietSummary(groups[0].steps), { kinds: ['think', 'read'], text: 'Thought, read 2 files' });
    assert.equal(
      groupSteps(steps, { unfolded: true }).every((g) => g.type === 'step'),
      true,
    );
  });

  it('opens a change or a failure, and keeps a refused or stopped step folded', () => {
    assert.equal(openByDefault({ kind: 'edit', state: 'ok' }), true);
    assert.equal(openByDefault({ kind: 'read', state: 'ok' }), false);
    assert.equal(openByDefault({ kind: 'read', state: 'fail' }), true);
    assert.equal(openByDefault({ kind: 'edit', state: 'refused' }), false);
    assert.equal(openByDefault({ kind: 'run', state: 'stopped' }), false);
    assert.equal(openByDefault({ kind: 'edit', state: 'refused' }, { unfolded: true }), true);
  });

  it('leaves out of the chat what the tray or the permission card already shows', () => {
    const steps = [
      { id: '1', kind: 'read', state: 'ok' },
      { id: '2', kind: 'todo', state: 'ok' },
      { id: '3', kind: 'edit', state: 'run' },
    ];
    const ids = (ctx) => stepsShown(steps, ctx).map((step) => step.id);
    assert.deepEqual(ids({ tray: true, waits }), ['1']);
    assert.deepEqual(ids({ tray: true }), ['1', '3']);
    assert.deepEqual(ids({ tray: true, unfolded: true, waits }), ['1', '2', '3']);
    assert.deepEqual(ids({ waits }), ['1', '2', '3']);
  });

  it('keeps a background command to one line where a tray shows it', () => {
    const step = { kind: 'run', state: 'ok', cmd: { bg: true } };
    assert.equal(openByDefault(step, { tray: true }), false);
    assert.equal(openByDefault(step), true);
    assert.equal(openByDefault(step, { tray: true, unfolded: true }), true);
    assert.equal(openByDefault({ ...step, state: 'fail' }, { tray: true }), true);
  });

  it('says how long a step took, and nothing for a short one', () => {
    assert.equal(tookText(400), '');
    assert.equal(tookText(2400), '2 s');
  });
});

describe('the thread as it comes from the server', () => {
  it('keeps what did not change and takes what did', () => {
    const first = mergeThread(null, {
      id: 't',
      title: 'Hi',
      seq: 2,
      total: 2,
      meta: { busy: true },
      changed: [
        [0, { kind: 'you', text: 'hi' }],
        [1, { kind: 'say', text: 'he' }],
      ],
    });
    assert.equal(first.items.length, 2);
    assert.equal(mergeThread(first, { same: true }), first);
    const next = mergeThread(first, { id: 't', seq: 3, total: 2, changed: [[1, { kind: 'say', text: 'hello' }]] });
    assert.equal(next.items[0], first.items[0]);
    assert.equal(next.items[1].text, 'hello');
    assert.equal(next.title, 'Hi');
    assert.deepEqual(next.meta, { busy: true });
  });

  it('starts again for another chat and cuts what the server no longer has', () => {
    const local = { id: 'a', items: [{ kind: 'you' }, { kind: 'say' }, { kind: 'note' }], meta: {} };
    assert.equal(mergeThread(local, { id: 'a', seq: 9, total: 1, changed: [] }).items.length, 1);
    const other = mergeThread(local, { id: 'b', seq: 1, total: 2, changed: [[1, { kind: 'say', text: 'x' }]] });
    assert.deepEqual(
      other.items.map((item) => item.kind),
      ['note', 'say'],
    );
  });
});

describe('what the agent sees of the page', () => {
  const seen = {
    title: 'Architecture: Web UI server',
    items: [
      { id: 'part', icon: 'tree', label: 'The part you selected', lines: ['Web UI server, 12 files'], files: [] },
      { id: 'files', icon: 'folder', label: 'Files of the part', lines: [], files: ['a.mjs', 'b.mjs'] },
      { id: 'lens', icon: 'layers', label: 'The lens', lines: [], files: [] },
      { id: 'big', icon: 'file', label: 'The open file', lines: ['x'], files: [], off: true },
    ],
  };

  it('lists the page, each part and the picture, with what is on', () => {
    const rows = seesRows('codebase', seen);
    assert.deepEqual(
      rows.map((row) => [row.id, row.on, row.empty, row.lock]),
      [
        ['page', true, false, true],
        ['part', true, false, false],
        ['files', true, false, false],
        ['lens', false, true, false],
        ['big', false, false, false],
        ['picture', true, false, false],
      ],
    );
    assert.equal(rows[0].detail, 'Architecture: Web UI server');
    assert.ok(rows[1].tokens > 0);
  });

  it('says what it sees in one short line and in one sentence', () => {
    const rows = seesRows('codebase', seen);
    const files = new Set(rows.filter((row) => row.on).flatMap((row) => row.files)).size;
    assert.equal(seesShort(rows), 'Web UI server');
    assert.equal(
      seesLine(rows),
      `I see Web UI server, ${files} ${files === 1 ? 'file' : 'files'} and a picture of it.`,
    );
    const alone = seesRows('codebase', seen, { part: false, files: false, picture: false });
    assert.equal(seesLine(alone), 'I see Web UI server.');
    assert.equal(seesShort([]), 'this page');
  });

  it('counts no more files than it sends', () => {
    const files = Array.from({ length: 60 }, (_, n) => `f${n}.mjs`);
    const rows = seesRows('codebase', {
      title: 'Architecture: all',
      items: [{ id: 'files', icon: 'folder', label: 'Files', lines: ['60 files'], files }],
    });
    assert.match(seesLine(rows), /, 40 files/u);
    assert.equal(
      attachOf({
        view: 'codebase',
        seen: { items: [{ id: 'files', icon: 'folder', label: 'Files', lines: ['60'], files }] },
      }).files.length,
      40,
    );
  });

  it('says what went with a message once, until it changes', () => {
    const view = { kind: 'view', label: 'Architecture: the whole repo' };
    const files = { kind: 'files', label: '40 files' };
    const picture = { kind: 'picture', label: 'Picture of the page' };
    const own = { kind: 'image', label: 'shot.png' };
    const first = { text: 'a', attach: [view, files, picture] };
    assert.equal(sentLine(first.attach), 'the whole repo, 40 files, a picture');
    assert.equal(onlyNews(first, null), first);
    assert.deepEqual(onlyNews({ text: 'b', attach: [view, files, picture, own] }, first).attach, [own]);
    const moved = { text: 'c', attach: [{ ...view, label: 'UX: checkout' }, files, picture] };
    assert.equal(onlyNews(moved, first), moved);
  });

  it('follows the choice of the owner, but never sends an empty part', () => {
    const rows = seesRows('codebase', seen, { part: false, big: true, lens: true, picture: false });
    assert.deepEqual(
      rows.filter((row) => row.on).map((row) => row.id),
      ['page', 'files', 'big'],
    );
  });

  it('builds what goes with a message from the parts that are on', () => {
    const sent = attachOf({
      view: 'codebase',
      seen,
      choice: { picture: false },
      hash: '#codebase',
      width: 800,
      theme: 'light',
    });
    assert.deepEqual(sent, {
      view: 'Architecture',
      title: 'Architecture: Web UI server',
      lines: ['Web UI server, 12 files'],
      files: ['a.mjs', 'b.mjs'],
      picture: false,
      hash: '#codebase',
      width: 800,
      theme: 'light',
    });
  });

  it('still names the page when the view has reported nothing yet', () => {
    const sent = attachOf({ view: 'codebase', seen: null });
    assert.equal(sent.title, 'Architecture');
    assert.equal(sent.picture, true);
    assert.deepEqual(sent.lines, []);
  });
});

describe('the composer', () => {
  it('finds a slash command only at the start, and a mention at the end', () => {
    assert.equal(slashOf('/'), '');
    assert.equal(slashOf('/code-rev'), 'code-rev');
    assert.equal(slashOf('see /code'), null);
    assert.equal(slashOf('/code review this'), null);
    assert.equal(mentionOf('look at @src/a'), 'src/a');
    assert.equal(mentionOf('@'), '');
    assert.equal(mentionOf('mail a@b'), null);
    assert.equal(mentionOf('@a.mjs and'), null);
    assert.equal(dropMention('look at @src/a'), 'look at ');
  });

  it('ranks skills by name first, then by what they are about', () => {
    const skills = [
      { name: 'pr', about: 'Write a pull request body after a review' },
      { name: 'code-review', about: 'Review the changes' },
      { name: 'review-all', about: 'Everything' },
      { name: 'tdd', about: 'Tests first' },
    ];
    assert.deepEqual(
      filterSkills(skills, 'review').map((skill) => skill.name),
      ['review-all', 'code-review', 'pr'],
    );
    assert.equal(filterSkills(skills, '').length, 4);
    assert.equal(filterSkills(skills, '', 2).length, 2);
    assert.deepEqual(filterSkills(null, 'x'), []);
  });

  it('folds a long paste into a block', () => {
    assert.equal(foldsPaste('one line'), false);
    assert.equal(foldsPaste(Array.from({ length: 9 }, () => 'x').join('\n')), true);
    assert.equal(foldsPaste('x'.repeat(801)), true);
  });

  it('finds the provider and the model of the settings, or the first ones', () => {
    const options = {
      providers: [
        { id: 'claude', models: [{ id: 'haiku' }, { id: 'sonnet' }] },
        { id: 'antigravity', models: [{ id: 'neon' }] },
      ],
    };
    assert.equal(modelOf(options, { provider: 'claude', model: 'sonnet' }).model.id, 'sonnet');
    assert.equal(modelOf(options, { provider: 'antigravity', model: 'sonnet' }).model.id, 'neon');
    assert.equal(modelOf(options, { provider: 'none' }).provider.id, 'claude');
    assert.deepEqual(modelOf(null, null), { provider: null, model: null });
  });
});

describe('background work', () => {
  it('lists what still runs, a helper with what it does now', () => {
    const meta = {
      tasks: [
        { id: 'a', type: 'agent', state: 'run', title: 'Explore the tests', now: 'Reading a.mjs', tools: 3, at: 1000 },
        { id: 'b', type: 'bash', state: 'stopping', title: 'Watch the orders', at: 1000 },
        { id: 'c', type: 'bash', state: 'ok', title: 'Done' },
      ],
    };
    assert.deepEqual(taskRows(meta, 6000), [
      { id: 'a', helper: true, title: 'Explore the tests', note: 'Reading a.mjs · 3 tools · 5 s', stopping: false },
      { id: 'b', helper: false, title: 'Watch the orders', note: 'stopping · 5 s', stopping: true },
    ]);
    assert.deepEqual(taskRows(null), []);
  });
});

const edit = (file, state, added = 1, mode = 'edit') => ({
  kind: 'edit',
  state,
  file,
  edit: { added, removed: 0, mode, hunks: [{ new: 1, lines: [] }] },
});

describe('files of a chat', () => {
  const items = [
    { kind: 'you', text: 'go' },
    work(
      { kind: 'read', state: 'ok', file: 'src\\orders.mjs' },
      edit('src/orders.mjs', 'ok', 2),
      edit('src/orders.mjs', 'ok', 3),
      edit('src/new.mjs', 'ok', 5, 'new'),
      edit('src/no.mjs', 'refused'),
      edit('src/cut.mjs', 'stopped'),
      edit('src/bad.mjs', 'fail'),
      {
        kind: 'helper',
        state: 'ok',
        helper: { steps: [edit('lib/inner.mjs', 'ok', 4), { kind: 'read', file: 'lib/seen.mjs' }] },
      },
    ),
  ];

  it('sums the changes that were made, and none that was refused, stopped or failed', () => {
    const changes = changesOf(items);
    assert.deepEqual([...changes.keys()], ['src/orders.mjs', 'src/new.mjs', 'lib/inner.mjs']);
    assert.equal(changes.get('src/orders.mjs').added, 5);
    assert.equal(changes.get('src/orders.mjs').hunks.length, 2);
    assert.equal(changes.get('src/new.mjs').made, true);
    assert.equal(changesOf(null).size, 0);
  });

  it('knows every file the chat touched, those of a helper too', () => {
    const files = filesOf(items);
    assert.equal(files.has('src/orders.mjs'), true);
    assert.equal(files.has('lib/seen.mjs'), true);
    assert.equal(files.has('src/no.mjs'), true);
  });

  it('reads a path in an answer as a file, with its line', () => {
    const known = new Set(['src/orders.mjs', 'lib/orders.test.mjs', 'a/index.mjs', 'b/index.mjs']);
    assert.deepEqual(fileRef('src/orders.mjs:12', known), { file: 'src/orders.mjs', line: 12 });
    assert.deepEqual(fileRef('./docs/SPEC.md'), { file: 'docs/SPEC.md', line: null });
    assert.deepEqual(fileRef('orders.test.mjs', known), { file: 'lib/orders.test.mjs', line: null });
    assert.equal(fileRef('index.mjs', known), null);
    assert.equal(fileRef('unknown.mjs', known), null);
    assert.equal(fileRef('totalOf', known), null);
    assert.equal(fileRef('npm run check', known), null);
    assert.equal(fileRef('1.5', known), null);
  });
});
