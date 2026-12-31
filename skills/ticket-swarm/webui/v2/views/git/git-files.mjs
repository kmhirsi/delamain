import { h, icon } from '../../shell/dom.mjs';
import { choicesLeft } from './git-diff.mjs';
import { field } from './git-fields.mjs';
import { STATE, agoWords, base, btn, dir, letter, loss, many, nums, seg, small, stateOf } from './git-parts.mjs';
import {
  S,
  UI,
  ab,
  conflicts,
  fam,
  files,
  lastCommit,
  locked,
  phone,
  place,
  places,
  staged,
  unstaged,
  untracked,
  work,
} from './git-state.mjs';

const MOST = 300;

function rowActs(x, side) {
  if (locked(place()) || side === 'conflict') {
    return [];
  }
  const name = base(x.path);
  if (side === 'staged') {
    return [small('unstage', x.path, 'less', `Unstage ${name}`)];
  }
  const fresh = x.s === 'U';
  return [
    x.s === 'S'
      ? null
      : small('discard', x.path, fresh ? 'trash' : 'undo', `${fresh ? 'Delete' : 'Discard'} ${name}. A copy is kept`),
    small('stage', x.path, 'plus', `Stage ${name}`),
  ];
}

function sideNums(x, side) {
  const lines = x.hunks.filter((k) => k.st === (side === 'staged')).flatMap((k) => k.lines);
  return x.staged && x.work
    ? nums({
        add: lines.filter((line) => line[0] === '+').length,
        del: lines.filter((line) => line[0] === '-').length,
      })
    : nums(x);
}

function fileRow(x, side) {
  const on = S.box === x.path;
  const left = side === 'conflict' ? choicesLeft(x) : 0;
  return h(
    'div',
    { class: 'g-file', 'data-on': on },
    h(
      'button',
      {
        type: 'button',
        class: 'g-file-main',
        'data-act': 'file',
        'data-arg': `${side}|${x.path}`,
        title: x.path,
        'aria-current': on ? 'true' : null,
      },
      letter(x.s),
      h('span', { class: 'g-file-name', 'data-gone': x.s === 'D' }, base(x.path)),
      h('span', { class: 'g-file-dir' }, h('bdi', {}, UI.list === 'tree' ? '' : dir(x.path))),
      x.staged && x.work
        ? h('span', { class: 'g-part', title: 'Some blocks of this file are staged, some are not' }, 'part')
        : null,
      side === 'conflict'
        ? h(
            'span',
            { class: 'g-nums c-red' },
            left > 0 ? `${many(left, 'choice')} left` : x.whole ? 'choose' : 'all chosen',
          )
        : sideNums(x, side),
    ),
    ...rowActs(x, side),
  );
}

function treeOf(list) {
  const root = { dirs: new Map(), files: [] };
  for (const x of list) {
    let at = root;
    for (const step of dir(x.path).split('/').filter(Boolean)) {
      if (!at.dirs.has(step)) {
        at.dirs.set(step, { dirs: new Map(), files: [] });
      }
      at = at.dirs.get(step);
    }
    at.files.push(x);
  }
  return root;
}

function joinedDir(name, way, node) {
  if (node.files.length > 0 || node.dirs.size !== 1) {
    return { name, way, node };
  }
  const [[step, next]] = node.dirs;
  return joinedDir(`${name}/${step}`, `${way}/${step}`, next);
}

const folderHead = (id, name, shut) =>
  h(
    'button',
    { type: 'button', class: 'g-folder', 'data-act': 'fold', 'data-arg': id, 'aria-expanded': String(!shut) },
    icon(shut ? 'next' : 'down'),
    icon('folder'),
    h('span', {}, name),
  );

function treeRows(node, side, way = '', depth = 0) {
  const deep = (kid) => h('div', { class: 'g-deep', style: `--deep:${depth}` }, kid);
  return [
    ...[...node.dirs].flatMap(([step, next]) => {
      const one = joinedDir(step, way ? `${way}/${step}` : step, next);
      const id = `${side}:${one.way}`;
      const shut = Boolean(S.shut[id]);
      return [deep(folderHead(id, one.name, shut))].concat(shut ? [] : treeRows(one.node, side, one.way, depth + 1));
    }),
    ...node.files.map((x) => deep(fileRow(x, side))),
  ];
}

export function fileGroup(name, list, side, { acts = [], tip = '' } = {}) {
  if (list.length === 0) {
    return null;
  }
  const seen = list.slice(0, MOST);
  return h(
    'section',
    { class: 'g-group' },
    h(
      'header',
      {},
      h('h3', { class: 'caps', title: tip || null }, name),
      h('span', { class: 'g-count' }, String(list.length)),
      h('span', { class: 'g-group-acts' }, ...(locked(place()) ? [] : acts)),
    ),
    ...(UI.list === 'tree' ? treeRows(treeOf(seen), side) : seen.map((x) => fileRow(x, side))),
    list.length > MOST ? h('p', { class: 'g-dim' }, `and ${list.length - MOST} more`) : null,
  );
}

const all = (act, arg, words) => btn(act, arg, words, { cls: 'ghost' });

export function fileGroups() {
  return [
    fileGroup('Conflicts', conflicts(), 'conflict', { tip: 'Both sides changed the same lines' }),
    fileGroup('Staged', staged(), 'staged', {
      tip: 'Goes into the next commit',
      acts: [all('unstageAll', '', 'Unstage all')],
    }),
    fileGroup('Changed', unstaged(), 'work', {
      tip: 'Not in the next commit yet',
      acts: [
        small('discardAll', 'work', 'undo', 'Discard all changed files. A copy is kept'),
        all('stageAll', 'work', 'Stage all'),
      ],
    }),
    fileGroup('New', untracked(), 'work', {
      tip: 'Files git does not know yet',
      acts: [
        small('discardAll', 'new', 'trash', 'Delete all new files. A copy is kept'),
        all('stageAll', 'new', 'Stage all'),
      ],
    }),
  ];
}

export const drawer = () =>
  h(
    'aside',
    { class: 'g-dw', 'aria-label': 'List of files' },
    h(
      'header',
      {},
      h('h2', {}, 'Files'),
      seg('Show files as', 'list', UI.list, ['list', 'List'], ['tree', 'Tree']),
      small('drawer', '', 'close', 'Close the list (L)'),
    ),
    h(
      'div',
      { class: 'g-files', 'data-scroll': 'files' },
      ...fileGroups(),
      files().length === 0 ? h('p', { class: 'g-dim' }, 'No changed file.') : null,
      work().more ? h('p', { class: 'g-dim' }, `${work().more} more files are not shown.`) : null,
    ),
  );

export const oldSubs = () =>
  places().filter((one) => one.kind === 'submodule' && one.parent === S.place && (one.pin?.behind ?? 0) > 0);

export const leftOut = () =>
  oldSubs()
    .map((one) => one.name)
    .filter((name) => files().some((x) => x.path === name && !x.staged));

export function commitState() {
  const p = place();
  const { merge } = work();
  const n = staged().length;
  const count = files().length - (n > 0 ? 0 : leftOut().length);
  const left = conflicts().length;
  let label = 'Commit';
  if (S.busy === 'commit') {
    label = 'Running the checks…';
  } else if (merge) {
    label = 'Commit the merge';
  } else if (S.amend) {
    label = 'Amend last commit';
  } else if (n > 0) {
    label = `Commit ${many(n, 'file')}`;
  } else if (count > 0) {
    label = `Commit all ${many(count, 'file')}`;
  }
  let why = '';
  if (locked(p)) {
    why = 'An agent works here';
  } else if (left > 0) {
    why = 'Settle the conflicts first';
  } else if (count === 0 && !S.amend && !merge) {
    why = 'Nothing to commit';
  } else if (!S.msg.trim() && !merge) {
    why = 'Write a message first';
  }
  return { label, why, off: Boolean(why || S.busy), count, merge };
}

const hintOf = (...kids) => h('p', { class: 'g-hint' }, ...kids);

export function commitFoot() {
  const p = place();
  const f = fam();
  const { label, why, off, count, merge } = commitState();
  const up = ab(f, p.branch);
  const far = Boolean(up && up.a === 0);
  const sent = S.busy === 'commit' ? { 'data-sent': '' } : {};
  const push = Boolean(f.remote && p.branch);
  const hints = [];
  if (S.amend) {
    hints.push(
      far
        ? hintOf(loss('kept', 'Already on origin'), ' The next push must replace the commit there.')
        : hintOf(loss('kept'), ' The last commit is written again. The old one goes to Kept copies.'),
    );
  } else if (why === 'Write a message first') {
    hints.push(hintOf(`${why}.`));
  }
  if (!p.branch && count > 0) {
    hints.push(hintOf(loss('kept', 'No branch'), ' A commit made here belongs to no branch.'));
  }
  if (leftOut().length > 0 && staged().length === 0) {
    hints.push(hintOf(`Left out: ${leftOut().join(', ')}, which is out of date.`));
  }
  return [
    h(
      'div',
      { class: 'g-commit-row' },
      btn('commit', '', label, { cls: 'primary', off, why, title: 'Ctrl Enter', props: sent }),
      btn('commit', 'push', phone() ? 'and push' : 'Commit and push', {
        off: off || !push,
        why: why || (f.remote ? 'No branch is checked out here' : 'No remote to push to'),
      }),
      h(
        'label',
        { class: 'g-check' },
        h('input', {
          type: 'checkbox',
          'data-act': 'amend',
          checked: S.amend,
          disabled: Boolean(merge) || !work().at,
        }),
        'Amend',
      ),
      small('suggest', '', 'spark', 'Suggest a message', { off: files().length === 0, why: 'Nothing to describe' }),
    ),
    ...hints,
  ];
}

export const commitBox = () =>
  h(
    'div',
    { class: 'g-commit' },
    field(
      'git-message',
      'textarea',
      { class: 'g-msg', rows: '2', placeholder: 'What did you change?', 'aria-label': 'Commit message' },
      S.msg,
    ),
    h('div', { class: 'g-commit-foot' }, ...commitFoot()),
  );

function levelWords() {
  const p = place();
  const f = fam();
  const x = ab(f, p.branch);
  if (x) {
    const words = [x.a ? `${many(x.a, 'commit')} to push.` : '', x.b ? `${many(x.b, 'commit')} to pull.` : ''];
    return words.join(' ').trim() || 'Level with origin.';
  }
  if (!p.branch) {
    return '';
  }
  return f.remote ? 'This branch is only on this PC.' : 'This repo has no remote, so it is only on this PC.';
}

function cleanCard() {
  const last = lastCommit();
  return h(
    'section',
    { class: 'g-cc', 'data-clean': '', 'aria-label': 'Commit' },
    h('h2', {}, icon('pass'), 'Nothing to commit'),
    h('p', {}, levelWords()),
    last
      ? h(
          'p',
          { class: 'g-last' },
          'Last: ',
          btn('showCommit', last.sha, last.msg, { cls: 'ghost g-link' }),
          h('span', {}, agoWords(last.t)),
        )
      : null,
  );
}

const stateFor = (x) => (stateOf(x) === 'part' ? 'staged' : stateOf(x));

function stateBar() {
  const shares = Object.keys(STATE)
    .map((key) => [key, files().filter((x) => stateFor(x) === key).length])
    .filter(([, n]) => n > 0);
  return h(
    'div',
    { class: 'g-cc-bar', role: 'img', 'aria-label': shares.map(([key, n]) => `${n} ${STATE[key].word}`).join(', ') },
    ...shares.map(([key, n]) =>
      h(
        'i',
        { 'data-st': key, style: `flex:${n}`, title: `${n} ${STATE[key].word}` },
        icon(STATE[key].mark),
        String(n),
      ),
    ),
  );
}

export function commitCard() {
  const p = place();
  const { merge } = work();
  if (locked(p)) {
    return null;
  }
  if (files().length === 0 && !merge && !S.amend) {
    return cleanCard();
  }
  if (phone() && !S.tray) {
    const left = conflicts().length;
    const { label } = commitState();
    return h(
      'section',
      { class: 'g-cc', 'data-shut': '', 'aria-label': 'Commit' },
      stateBar(),
      btn('tray', '1', left ? `${many(left, 'conflict')} to settle` : label, { cls: 'primary', mark: 'commit' }),
    );
  }
  return h(
    'section',
    { class: 'g-cc', 'aria-label': 'Commit' },
    h(
      'header',
      {},
      icon('commit'),
      h('h2', {}, merge ? 'Commit the merge' : 'Commit'),
      h('span', {}, p.branch ? `to ${p.branch}` : 'to no branch'),
      phone() ? small('tray', '', 'close', 'Close') : null,
    ),
    stateBar(),
    commitBox(),
  );
}
