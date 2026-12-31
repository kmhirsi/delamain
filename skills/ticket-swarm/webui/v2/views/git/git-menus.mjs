import { h, icon } from '../../shell/dom.mjs';
import { viewedNow } from './git-branches.mjs';
import { SORTS } from './git-cleanup.mjs';
import { loose } from './git-lines.mjs';
import { orbOf } from './git-orbs.mjs';
import { agoWords, many, short } from './git-parts.mjs';
import { diverge } from './git-picture.mjs';
import { say } from './git-send.mjs';
import {
  S,
  ab,
  agentState,
  commitAt,
  fam,
  files,
  filesOf,
  holder,
  isMain,
  lastCommit,
  locked,
  phone,
  place,
  places,
  staleHead,
  who,
  work,
} from './git-state.mjs';

const HERE = 'An agent works here';
const DEFAULT = 'It is the default branch';
const MERGING = 'Finish the merge first';

const nameHead = (mark, name, ...sub) =>
  h('header', { class: 'g-mh' }, mark, h('div', {}, h('strong', {}, name), h('span', {}, ...sub)));

const lockWhy = () => (locked(place()) ? HERE : '');

function heldWhy(name) {
  const head = fam().heads[name];
  const q = holder(name);
  if (!head) {
    return '';
  }
  if (q?.agent && locked(q)) {
    return `The ${who(q.agent)} works on it`;
  }
  return head.runner ? `The swarm of #${head.runner} lands here` : '';
}

export function mergeWhy(name) {
  const p = place();
  if (p.branch === name) {
    return 'It is this branch';
  }
  if (!p.branch) {
    return 'No branch is checked out';
  }
  return lockWhy() || (work().merge ? MERGING : heldWhy(name));
}

function endItems(name) {
  const f = fam();
  const head = f.heads[name];
  const p = place();
  const q = holder(name);
  const held = heldWhy(name) || (head.base ? DEFAULT : '');
  const used = q ? `In use in ${q.name}` : '';
  return [
    { mark: 'pencil', label: 'Rename', act: 'rename', arg: name, off: held },
    null,
    {
      mark: 'trash',
      label: 'Delete on this PC',
      act: 'deleteBranch',
      arg: name,
      level: 'kept',
      off: held || (p.branch === name ? 'It is checked out' : used),
    },
    ...(f.remotes[head.up]
      ? [
          {
            mark: 'trash',
            label: 'Delete on origin',
            act: 'deleteFar',
            arg: head.up,
            level: 'lost',
            off: head.base ? DEFAULT : '',
          },
        ]
      : []),
  ];
}

const mergeItem = (name) => ({
  mark: 'merge',
  label: `Merge into ${place().branch ?? 'this branch'}`,
  act: 'askMergeOf',
  arg: name,
  off: mergeWhy(name),
});

const forkItem = (sha) => ({ mark: 'fork', label: 'New branch from here', act: 'newBranch', arg: sha, off: lockWhy() });

function firstItem(name) {
  const p = place();
  const q = holder(name);
  const head = fam().heads[name];
  if (p.branch === name) {
    return { mark: 'layers', label: 'See your changes on the map', act: 'tab', arg: 'changes' };
  }
  return q
    ? { mark: 'worktree', label: `Open ${q.name}`, act: 'place', arg: q.id }
    : {
        mark: 'enter',
        label: 'Check out',
        act: 'checkout',
        arg: name,
        off: lockWhy() || (head.runner ? `The swarm of #${head.runner} lands its tickets here` : ''),
      };
}

const oldSay = (old) => h('p', { class: 'g-mh-say' }, icon(SORTS[old.sort][1]), `${old.why}.`);

function lineMenu(name) {
  const f = fam();
  const head = f.heads[name];
  const q = holder(name);
  const old = staleHead(name);
  const x = ab(f, name);
  const here = place().branch === name;
  return {
    kind: 'line',
    label: name,
    head: [
      nameHead(
        q?.agent ? orbOf(q, 36, 'window') : icon(old ? 'moon' : 'branch'),
        name,
        `${head.msg}, ${agoWords(head.t)}`,
      ),
      h(
        'p',
        { class: 'g-mh-sub' },
        head.base || !head.main ? null : diverge(head.main, f.main),
        x ? h('span', {}, icon('cloud'), `${x.a} to push, ${x.b} to pull`) : null,
      ),
      old ? oldSay(old) : null,
    ],
    items: [
      firstItem(name),
      ...(isMain() && !here
        ? [
            {
              mark: 'eye',
              label: viewedNow() === name ? 'Viewing it now' : 'View, change no file',
              act: 'view',
              arg: name,
            },
          ]
        : []),
      ...(head.base
        ? []
        : [
            {
              mark: 'layers',
              label: `Its changes since ${f.main}, on the map`,
              act: 'compare',
              arg: `${name}|${f.main}`,
            },
          ]),
      { mark: 'compare', label: 'Compare with another line', act: 'cmpWith', arg: name },
      mergeItem(name),
      forkItem(head.tip),
      ...endItems(name),
    ],
  };
}

const runKey = (agent) => agent.key ?? null;

function agentMenu(id) {
  const p = places().find((one) => one.id === id);
  const { agent } = p;
  const [word, tone] = agentState(p);
  const n = filesOf(id)?.length ?? 0;
  const seen = id === S.place && S.tab === 'changes';
  return {
    kind: 'agent',
    label: who(agent),
    head: [
      nameHead(orbOf(p, 44, 'window'), who(agent), h('span', { class: `c-${tone}` }, word)),
      h('p', { class: 'g-mh-sub' }, icon('worktree'), p.name),
    ],
    items: [
      { mark: 'send', label: 'Ask in a new chat', act: 'ask', arg: id },
      ...(agent.feature && agent.ticket
        ? [{ mark: 'nav-map', label: `Open ticket #${agent.ticket}`, act: 'ticket', arg: id }]
        : []),
      ...(seen
        ? []
        : [
            {
              mark: 'layers',
              label: n > 0 ? `See the ${many(n, 'file')} it changes` : 'Open its worktree',
              act: 'place',
              arg: id,
            },
          ]),
      ...(agent.state === 'paused' && runKey(agent)
        ? [{ mark: 'play', label: 'Resume the run', act: 'resume', arg: id }]
        : []),
      ...(agent.state === 'working' && runKey(agent)
        ? [{ mark: 'pause', label: 'Pause the run', act: 'pause', arg: id }]
        : []),
    ],
  };
}

function uncommitWhy() {
  const p = place();
  const f = fam();
  const last = lastCommit();
  const x = ab(f, p.branch);
  if (lockWhy() || work().merge) {
    return lockWhy() || MERGING;
  }
  if (!p.branch) {
    return 'No branch here';
  }
  if (last?.p.length !== 1) {
    return last?.p.length > 1 ? 'It is a merge' : 'It is the first commit';
  }
  return x && x.a === 0 ? 'Already on origin: use Revert' : '';
}

function moreMenu() {
  const p = place();
  const f = fam();
  const x = ab(f, p.branch);
  const shut = lockWhy() || (work().merge ? MERGING : '');
  const remote = [];
  if (f.remote) {
    remote.push({ mark: 'refresh', label: 'Fetch', act: 'fetch' });
  }
  if (phone() && x) {
    remote.push(
      {
        mark: 'download',
        label: x.b ? `Pull ${x.b}` : 'Pull',
        act: 'pull',
        off: shut || (x.b ? '' : 'Nothing to pull'),
      },
      { mark: 'send', label: x.a ? `Push ${x.a}` : 'Push', act: 'push', off: shut || (x.a ? '' : 'Nothing to push') },
    );
  }
  return {
    kind: 'menu',
    right: true,
    items: [
      ...remote,
      { mark: 'plus', label: 'New branch', act: 'newBranch', off: lockWhy() || (work().at ? '' : 'No commit yet') },
      {
        mark: 'stash',
        label: 'Stash all changes',
        act: 'stashAll',
        off: shut || (files().length > 0 && work().at ? '' : 'Nothing to stash'),
      },
      { mark: 'undo', label: 'Undo last commit', act: 'uncommit', off: uncommitWhy() },
      null,
      { mark: 'folder', label: 'Copy the folder path', act: 'copyPath' },
      { mark: 'security', label: 'What can lose work', act: 'lossSheet' },
    ],
  };
}

function dotMenu(sha) {
  const c = commitAt(sha);
  const off = lockWhy();
  return {
    kind: 'line',
    label: c.msg,
    head: [
      nameHead(
        icon(c.p.length > 1 ? 'merge' : 'commit'),
        c.msg,
        `${c.who}, ${agoWords(c.t)}, `,
        h('span', { class: 'mono' }, short(sha)),
      ),
    ],
    items: [
      { mark: 'layers', label: 'See it on the map', act: 'showCommit', arg: sha },
      forkItem(sha),
      { mark: 'enter', label: 'Check out this commit', act: 'checkout', arg: sha, off },
      {
        mark: 'undo',
        label: 'Revert it',
        act: 'revert',
        arg: sha,
        off: off || (c.p.length === 1 ? '' : 'Only a commit with one parent'),
      },
      { mark: 'copy', label: 'Copy the commit id', act: 'copySha', arg: sha },
    ],
  };
}

async function copied(text, words) {
  try {
    await navigator.clipboard.writeText(text);
    say(words);
  } catch {
    say('The browser did not let Delamain copy it.', 'red');
  }
}

export const menuActs = (open) => ({
  repos: (_, el) => open(el, { kind: 'repos' }),
  switcher(_, el) {
    S.find = '';
    open(el, { kind: 'switcher' });
  },
  more: (_, el) => open(el, moreMenu()),
  agent: (id, el) => open(el, agentMenu(id)),
  line(name, el) {
    if (S.cmp && !S.cmp.b) {
      if (!S.cmp.a) {
        S.cmp = { a: name, b: null };
      } else if (S.cmp.a !== name) {
        this.compare(`${S.cmp.a}|${name}`);
      }
      return;
    }
    if (name === loose) {
      open(el, {
        kind: 'line',
        label: 'No branch',
        head: [nameHead(icon('pin'), 'No branch', `You stand on ${short(work().at)}`)],
        items: [{ mark: 'branch', label: 'Create a branch here', act: 'newBranch', arg: work().at, off: lockWhy() }],
      });
    } else if (fam().heads[name]) {
      open(el, lineMenu(name));
    } else {
      this.remoteMenu(name, el);
    }
  },
  branchMenu(name, el) {
    open(el, {
      kind: 'menu',
      right: true,
      label: name,
      items: [mergeItem(name), forkItem(fam().heads[name].tip), ...endItems(name)],
    });
  },
  remoteMenu(name, el) {
    const f = fam();
    open(el, {
      kind: 'menu',
      right: true,
      label: name,
      items: [
        { mark: 'enter', label: 'Check out', act: 'checkout', arg: name, off: lockWhy() },
        { mark: 'compare', label: 'Compare with another line', act: 'cmpWith', arg: name },
        forkItem(f.remotes[name].tip),
        null,
        {
          mark: 'trash',
          label: 'Delete on origin',
          act: 'deleteFar',
          arg: name,
          level: 'lost',
          off: name === `${f.remote}/${f.main}` ? DEFAULT : '',
        },
      ],
    });
  },
  tagMenu(name, el) {
    const { tip } = fam().tags[name];
    open(el, {
      kind: 'menu',
      right: true,
      label: name,
      items: [
        { mark: 'clock', label: 'Show in History', act: 'showCommit', arg: tip },
        { mark: 'enter', label: 'Check out this tag', act: 'checkout', arg: name, off: lockWhy() },
        forkItem(tip),
      ],
    });
  },
  dot(sha, el) {
    if (commitAt(sha)) {
      open(el, dotMenu(sha));
    }
  },
  commitMenu(sha, el) {
    open(el, {
      kind: 'menu',
      right: true,
      items: [
        { mark: 'eye', label: 'Check out this commit', act: 'checkout', arg: sha, off: lockWhy() },
        { mark: 'copy', label: 'Copy the commit id', act: 'copySha', arg: sha },
      ],
    });
  },
  copySha: (sha) => copied(sha, `Copied ${short(sha)}.`),
  copyPath: () => copied(place().path, `Copied ${place().path}`),
});
