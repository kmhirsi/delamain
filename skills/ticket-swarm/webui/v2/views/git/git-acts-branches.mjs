import { h } from '../../shell/dom.mjs';
import { chooseBranch } from '../../shell/branch-menu.mjs';
import { hold } from '../../shell/pressed.mjs';
import { ask } from './git-ask.mjs';
import { viewedNow } from './git-branches.mjs';
import { openDialog, textField } from './git-overlay.mjs';
import { base, commitList, many, short } from './git-parts.mjs';
import { look, redraw, say, send } from './git-send.mjs';
import {
  D,
  S,
  ab,
  choose,
  commitAt,
  conflicts,
  fam,
  files,
  localOf,
  locked,
  place,
  places,
  targetOf,
  who,
  work,
} from './git-state.mjs';

const BAD_NAME = /[\0-\u{20}~^:?*[\\\u{7f}]|\.\.|@\{|^[-/.]|[/.]$|\/\/|\/\.|\.lock(?:\/|$)|^@$/u;

export function nameWhy(name, old = null) {
  if (!name) {
    return 'Give it a name.';
  }
  if (BAD_NAME.test(name)) {
    return 'No spaces and none of ~ ^ : ? * [ \\';
  }
  if (name === old) {
    return 'Give it another name.';
  }
  return fam().heads[name] ? 'This branch exists already.' : '';
}

const valueOf = (id) => document.querySelector(`#${id}`)?.value.trim() ?? '';

function inUse(name, q) {
  const busy = q.busy;
  openDialog({
    title: `${name} is in use in ${q.name}`,
    body: [
      h(
        'p',
        {},
        `Git lets one folder hold a branch at a time. ${busy ? `The ${who(q.agent)} works on it now, so leave it alone.` : 'Nothing was changed.'}`,
      ),
    ],
    choices: [
      {
        act: 'place',
        arg: q.id,
        mark: 'worktree',
        label: `Open ${q.name}`,
        text: busy ? 'Read what the agent has done so far.' : 'Work on the branch where it is.',
      },
      {
        act: 'newBranch',
        arg: q.tip,
        mark: 'branch',
        label: 'New branch from it',
        text: `Start your own branch at the last commit of ${name}.`,
      },
      ...(place().fam === 'main'
        ? [
            {
              act: 'view',
              arg: name,
              mark: 'eye',
              label: 'View it',
              text: 'Home, Health and Architecture show it. No file changes.',
            },
          ]
        : []),
    ],
  });
}

function askLoose(name, orphans) {
  openDialog({
    title: `${many(orphans.length, 'commit')} would be left on no branch`,
    body: [commitList(orphans)],
    choices: [
      {
        act: 'newBranch',
        arg: work().at,
        mark: 'branch',
        label: 'Give them a branch',
        text: 'Then go on from there.',
      },
      {
        act: 'leave',
        arg: name,
        mark: 'next',
        label: `Leave them and go to ${name}`,
        text: 'They go to Kept copies.',
        level: 'kept',
        words: 'Kept 30 days',
      },
    ],
  });
}

function askDirty(name, { n, clash }) {
  const differs = `Not possible: ${clash.slice(0, 3).map(base).join(' and ')} ${clash.length === 1 ? 'differs' : 'differ'} on that branch, so git refuses.`;
  openDialog({
    title: `Go to ${localOf(fam(), name) && fam().remotes[name] ? localOf(fam(), name) : name} with ${many(n, 'uncommitted file')}?`,
    body: [h('p', {}, 'What should happen to your changes?')],
    choices: [
      {
        act: 'goWith',
        arg: `take|${name}`,
        mark: 'leave',
        label: 'Take them along',
        text: clash.length > 0 ? differs : 'They stay in your files, on the other branch.',
        off: clash.length > 0,
      },
      {
        act: 'goWith',
        arg: `stash|${name}`,
        mark: 'stash',
        label: 'Leave them here',
        text: `Kept in a stash. Offered again when you come back to ${place().branch ?? 'this commit'}.`,
      },
      {
        act: 'commitFirst',
        mark: 'pass',
        label: 'Commit them first',
        text: 'Back to the message. Then switch.',
      },
    ],
  });
}

let leaving = false;

async function goTo(name, how) {
  const done = await send('checkout', { to: targetOf(fam(), name), how, leave: leaving }, { busy: 'checkout' });
  if (!done.error) {
    leaving = false;
    if (viewedNow()) {
      chooseBranch(null);
      D.nav.follow?.();
    }
    Object.assign(S, { find: '', box: null, amend: false, dock: null });
    redraw();
  }
}

async function checkout(name, { leave = false } = {}) {
  leaving = leave;
  if (work().merge) {
    openDialog({
      title: 'Finish the merge first',
      body: [h('p', {}, `The merge of ${work().merge.from} is not finished, and git cannot leave it half way.`)],
      acts: [
        { act: 'stopMerge', label: 'Stop the merge', cls: '' },
        { act: 'closeDlg', label: 'Go on with the merge' },
      ],
    });
    return;
  }
  const found = await look('checkout', { to: targetOf(fam(), name) });
  if (found.error) {
    say(found.error, 'red');
  } else if (found.holder) {
    inUse(name, found.holder);
  } else if (found.orphans.length > 0 && !leave) {
    askLoose(name, found.orphans);
  } else if (found.n > 0) {
    askDirty(name, found);
  } else {
    await goTo(name, 'clean');
  }
  redraw();
}

async function made(from, name) {
  const go = document.querySelector('#git-go')?.checked ?? true;
  const here = from === work().at;
  const at = { kind: 'commit', name: from };
  const done = await send('createBranch', { name, at, go: go && here });
  if (!done.error) {
    S.find = '';
    if (go && !here) {
      await checkout(name);
    }
    redraw();
  }
}

function newBranch(from) {
  const p = place();
  const at = from || work().at;
  const named = S.find.trim();
  const n = files().length;
  openDialog({
    title: 'New branch',
    body: [
      h('p', {}, 'From ', h('code', {}, short(at)), ` ${commitAt(at)?.msg ?? ''}`),
      textField('git-branch-name', 'Name', named, { hint: 'feat/…' }),
      h(
        'label',
        { class: 'g-check' },
        h('input', { id: 'git-go', type: 'checkbox', checked: true }),
        'Check it out now',
      ),
      n > 0 && at === work().at
        ? h(
            'p',
            { class: 'g-dim' },
            `Your ${many(n, 'uncommitted file')} ${n === 1 ? 'stays as it is' : 'stay as they are'}.`,
          )
        : null,
    ],
    check: () => nameWhy(valueOf('git-branch-name')),
    run: async () => made(at, valueOf('git-branch-name')),
    acts: [{ act: 'go', label: 'Create', off: Boolean(nameWhy(named)) || locked(p), why: 'Give it a name' }],
  });
}

function rename(name) {
  const { up } = fam().heads[name];
  openDialog({
    title: `Rename ${name}`,
    level: 'safe',
    body: [
      textField('git-branch-name', 'New name', name),
      up
        ? h(
            'p',
            { class: 'g-dim' },
            `${up} keeps the old name. Publish the new one, then delete the old one on origin.`,
          )
        : null,
    ],
    check: () => nameWhy(valueOf('git-branch-name'), name),
    run: async () => send('renameBranch', { name, to: valueOf('git-branch-name') }),
    acts: [{ act: 'go', label: 'Rename', off: true, why: 'Give it another name' }],
  });
}

async function deleteBranch(name) {
  const found = await look('delete', { name });
  if (found.error) {
    say(found.error, 'red');
    return;
  }
  const { lonely } = found;
  const { up } = fam().heads[name] ?? {};
  const n = lonely.length;
  openDialog({
    title: `Delete ${name}?`,
    level: n > 0 ? 'kept' : 'safe',
    body:
      n > 0
        ? [h('p', {}, `${many(n, 'commit')} ${n === 1 ? 'is' : 'are'} on this branch only:`), commitList(lonely)]
        : [h('p', {}, `All its commits are on another branch too.${up ? ` ${up} stays on origin.` : ''}`)],
    run: async () => {
      const done = await send('deleteBranch', { name });
      if (!done.error && viewedNow() === name) {
        chooseBranch(null);
        D.nav.follow?.();
      }
    },
    acts: [{ act: 'go', label: n > 0 ? `Delete with ${many(n, 'commit')}` : 'Delete', cls: 'g-danger' }],
  });
  redraw();
}

function typedDialog({ title, words, text, list = null, want, label, run }) {
  openDialog({
    title,
    level: 'lost',
    levelWords: words,
    body: [h('p', {}, text), list, textField('git-typed', 'Type the branch name to go on', '', { want })],
    check: () => (valueOf('git-typed') === want ? '' : 'Type the branch name'),
    run,
    acts: [{ act: 'go', label, cls: 'g-danger', off: true, why: 'Type the branch name' }],
  });
}

function deleteFar(name) {
  const local = localOf(fam(), name);
  typedDialog({
    title: `Delete ${name} on origin?`,
    words: 'Gone for everyone',
    text: 'An open pull request from this branch is closed. This PC keeps a copy of the last commit.',
    want: local,
    label: 'Delete on origin',
    run: async () => send('deleteFar', { name, typed: valueOf('git-typed') }),
  });
}

async function openDock(name) {
  Object.assign(S, { dlg: null, menu: null, dock: { kind: 'merge', name, look: null }, cmp: null, cmpOpen: false });
  choose({ lines: 'picture' });
  const mine = S.dock;
  redraw();
  const found = await look('merge', { from: targetOf(fam(), name) });
  if (S.dock === mine) {
    S.dock = { ...mine, look: found };
    redraw();
  }
}

async function merged(acts, name, how) {
  const done = await send('merge', { from: targetOf(fam(), name), ...(how ? { how } : {}) });
  if (done.error) {
    return;
  }
  Object.assign(S, { dock: null, cmp: null, cmpOpen: false, box: null });
  if (done.clash) {
    acts.tab('changes');
    S.box = conflicts()[0]?.path ?? null;
    S.look = S.box;
  }
  redraw();
}

function refusedPush({ branch, remote, theirs, base: isBase }) {
  openDialog({
    title: `${remote} has ${many(theirs.length, 'commit')} that you do not have`,
    body: [h('p', {}, `A plain push is refused. These are on ${remote}/${branch} only:`), commitList(theirs)],
    choices: [
      { act: 'sync', mark: 'sync', label: 'Pull, then push', text: 'Joins both sides with a merge.' },
      {
        act: 'askForce',
        mark: 'need',
        label: `Replace what is on ${remote}`,
        text: isBase ? 'Not offered on the default branch.' : 'Force push. Others lose these commits from the branch.',
        level: 'lost',
        off: isBase,
      },
    ],
  });
}

const pushNow = async (more = {}) => send('push', { sure: true, ...more });

async function askPush({ then = null } = {}) {
  const found = await look('push');
  if (found.error) {
    say(found.error, 'red');
    return;
  }
  if (found.theirs.length > 0 && !then) {
    refusedPush(found);
    redraw();
    return;
  }
  const n = found.mine.length;
  if (n === 0 && found.known) {
    say('Nothing to push.', 'blue');
    return;
  }
  const { loose, branch, remote } = found;
  const to = found.known ? `${remote}/${branch}` : remote;
  if (loose.length > 0) {
    const [sub] = loose;
    openDialog({
      title: `Push ${sub.name} too?`,
      body: [
        h(
          'p',
          {},
          `Your commits point to ${short(sub.at)} of this submodule, which is only on this PC. Without it, nobody else can open this branch in full.`,
        ),
      ],
      choices: [
        sub.branch
          ? {
              act: 'pushBoth',
              arg: sub.id,
              mark: 'send',
              label: 'Push both, the submodule first',
              text: 'The others get everything.',
            }
          : {
              act: 'place',
              arg: sub.id,
              mark: 'package',
              label: `Open ${sub.name}`,
              text: 'It stands on no branch, so give its commits a branch first.',
            },
      ],
    });
    redraw();
    return;
  }
  openDialog({
    title: found.known ? `Push ${many(n, 'commit')} to ${to}?` : `Publish ${branch} on ${remote}?`,
    level: 'safe',
    levelWords: 'Others can see it after this',
    body: [
      h('p', {}, found.known ? 'These leave this PC:' : `${remote} gets a new branch with these commits:`),
      commitList(found.mine),
    ],
    run: then ?? pushNow,
    acts: [{ act: 'go', label: found.known ? 'Push' : 'Publish' }],
  });
  redraw();
}

async function askForce() {
  const found = await look('push');
  if (found.error) {
    say(found.error, 'red');
    return;
  }
  const up = `${found.remote}/${found.branch}`;
  typedDialog({
    title: `Replace ${up}?`,
    words: 'Cannot be undone for others',
    text: `${many(found.theirs.length, 'commit')} will leave the branch on ${found.remote}. Whoever has them must repair their copy. It is refused if someone pushed after your last fetch.`,
    list: commitList(found.theirs),
    want: found.branch,
    label: `Replace on ${found.remote}`,
    run: async () => pushNow({ replace: true, typed: valueOf('git-typed') }),
  });
  redraw();
}

async function sync() {
  S.dlg = null;
  const pulled = ab(fam(), place().branch)?.b > 0 || (await send('fetch', {}, { busy: 'sync', quiet: true }));
  if (pulled.error) {
    return;
  }
  if (ab(fam(), place().branch)?.b > 0) {
    const done = await send('pull', {}, { busy: 'sync' });
    if (done.error || done.clash) {
      return;
    }
  }
  if (ab(fam(), place().branch)?.a > 0) {
    await askPush();
  } else if (pulled !== true) {
    say('Already level with origin.');
  }
}

export const branchActs = {
  async checkout(name) {
    Object.assign(S, { menu: null, dlg: null });
    await checkout(name);
  },
  async goWith(arg) {
    const at = arg.indexOf('|');
    await goTo(arg.slice(at + 1), arg.slice(0, at));
  },
  async leave(name) {
    S.dlg = null;
    await checkout(name, { leave: true });
  },
  commitFirst() {
    S.dlg = null;
    this.tab('changes');
    S.tray = true;
    requestAnimationFrame(() => document.querySelector('#git-message')?.focus());
  },
  newBranch,
  rename,
  deleteBranch,
  deleteFar,
  askMergeOf: openDock,
  async merge(name) {
    S.menu = null;
    const n = files().length;
    if (n > 0) {
      openDialog({
        title: 'Commit or stash first',
        body: [
          h(
            'p',
            {},
            `You have ${many(n, 'uncommitted file')}. Merging on top of them can mix them with the merge, so Delamain does not start it.`,
          ),
        ],
        choices: [
          {
            act: 'stashMerge',
            arg: name,
            mark: 'stash',
            label: 'Stash them, then merge',
            text: 'Offered again after the merge.',
          },
          { act: 'commitFirst', mark: 'pass', label: 'Commit them first', text: 'Back to the message.' },
        ],
      });
      return;
    }
    await merged(this, name);
  },
  async stashMerge(name) {
    S.dlg = null;
    await merged(this, name, 'stash');
  },
  async stopMerge() {
    const done = await send('stopMerge');
    if (!done.error) {
      S.box = null;
      redraw();
    }
  },
  async fetch() {
    await send('fetch');
  },
  async pull() {
    const done = await send('pull');
    if (done.clash) {
      this.tab('changes');
      S.box = conflicts()[0]?.path ?? null;
      S.look = S.box;
      redraw();
    }
  },
  async push() {
    await askPush();
  },
  async pushBoth(id) {
    S.dlg = null;
    const done = await hold(ask('/git/act', { act: 'push', place: id, sure: true }));
    if (done.error) {
      say(done.error, 'red');
    } else {
      await pushNow();
    }
  },
  askForce,
  sync,
  remote() {
    openDialog({
      title: 'Add a remote',
      body: [
        h('p', {}, `Where should ${place().name} be pushed? The repo must exist there. This sends nothing yet.`),
        textField('git-remote-url', 'Address', '', { hint: 'https://github.com/me/my-repo' }),
      ],
      check: () => (valueOf('git-remote-url') ? '' : 'Give an address'),
      run: async () => send('addRemote', { url: valueOf('git-remote-url') }),
      acts: [{ act: 'go', label: 'Add', off: true, why: 'Give an address' }],
    });
  },
  view(name) {
    chooseBranch(place().branch === name && place().kind === 'main' ? null : name);
    Object.assign(S, { menu: null, dlg: null });
    D.nav.follow?.();
    if (viewedNow()) {
      say(`You view ${name}. No file changed.`, 'blue');
    }
  },
  unview() {
    chooseBranch(null);
    D.nav.follow?.();
  },
  async subUpdate(id) {
    const sub = places().find((one) => one.id === id);
    const parent = places().find((one) => one.id === sub.parent);
    await send('updateSubmodule', { place: parent.id, sub: id });
  },
};
