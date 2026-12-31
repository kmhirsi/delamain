import { h, icon } from '../../shell/dom.mjs';
import { mapBox } from './git-map.mjs';
import { branchesTab, viewedNow } from './git-branches.mjs';
import { cleanupTab, loudWords, unusedCount } from './git-cleanup.mjs';
import { commitCard, oldSubs } from './git-files.mjs';
import { historyTab, keptTab, placeMark, stashTab } from './git-history.mjs';
import { branchWords, fetchedWords, reposTab } from './git-repos.mjs';
import { orbOf } from './git-orbs.mjs';
import { agoWords, btn, many, short, small } from './git-parts.mjs';
import { S, ab, conflicts, fam, files, isLoud, isMain, locked, phone, place, places, who, work } from './git-state.mjs';

export const TABS = [
  ['changes', 'Changes', 'layers'],
  ['branches', 'Branches', 'branch'],
  ['repos', 'Repos', 'repo'],
  ['history', 'History', 'clock'],
  ['stashes', 'Stashes', 'stash'],
  ['kept', 'Kept copies', 'security'],
  ['cleanup', 'Clean-up', 'broom'],
];

const busy = (key) => (S.busy === key ? { 'data-sent': '' } : {});

export function whyShut(p = place()) {
  if (work().merge) {
    return 'Finish the merge first';
  }
  return locked(p) ? `The ${who(p.agent)} works here` : '';
}

function syncActs(p, f) {
  const x = ab(f, p.branch);
  const why = whyShut(p);
  const off = Boolean(why || S.busy);
  if (!f.remote) {
    return [btn('remote', '', 'Add a remote', { mark: 'globe' })];
  }
  const fetch = phone()
    ? null
    : btn('fetch', '', 'Fetch', {
        cls: 'ghost',
        mark: 'refresh',
        title: `Ask ${f.url} what is new. Changes none of your files`,
        props: busy('fetch'),
      });
  if (p.branch && !x && !p.agent && work().at) {
    return [
      fetch,
      btn('push', '', 'Publish branch', {
        mark: 'send',
        off,
        why,
        title: `Push ${p.branch} to origin for the first time`,
        props: busy('push'),
      }),
    ];
  }
  if (!x) {
    return [fetch];
  }
  const flowing = x.a || x.b;
  const label = phone() && flowing ? [x.b ? `↓${x.b}` : '', x.a ? `↑${x.a}` : ''].filter(Boolean).join(' ') : 'Sync';
  return [
    fetch,
    phone()
      ? null
      : btn('pull', '', x.b ? `Pull ↓${x.b}` : 'Pull', {
          cls: x.b ? '' : 'ghost',
          off: off || !x.b,
          why: why || 'Nothing to pull',
          title: `Bring ${many(x.b, 'commit')} from origin into ${p.branch}`,
          props: busy('pull'),
        }),
    phone()
      ? null
      : btn('push', '', x.a ? `Push ↑${x.a}` : 'Push', {
          cls: x.a ? '' : 'ghost',
          off: off || !x.a,
          why: why || 'Nothing to push',
          title: `Send ${many(x.a, 'commit')} to origin`,
          props: busy('push'),
        }),
    btn('sync', '', label, {
      cls: phone() && flowing ? '' : 'ghost',
      mark: 'sync',
      off,
      why,
      title: 'Sync: pull, then push',
      props: { 'aria-label': `Sync: pull ${x.b}, push ${x.a}`, ...busy('sync') },
    }),
  ];
}

export function headBar() {
  const p = place();
  const f = fam();
  return h(
    'header',
    { class: 'g-head' },
    h('h1', { class: 'sr-only' }, 'Git'),
    h(
      'button',
      { type: 'button', class: 'g-where', 'data-act': 'repos', 'data-arg': '', 'aria-haspopup': 'true', title: p.path },
      placeMark(p, 20, 'head'),
      h('strong', {}, p.name),
      icon('down'),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'g-branch',
        'data-act': 'switcher',
        'data-arg': '',
        title: 'Switch branch',
        'aria-haspopup': 'true',
      },
      icon('branch'),
      h('span', {}, branchWords({ ...p, at: work().at })),
      icon('down'),
    ),
    h('span', { class: 'g-fetched' }, fetchedWords(f)),
    h('span', { class: 'g-acts' }, ...syncActs(p, f), small('more', '', 'dots', 'More for this repo')),
  );
}

export function tabBar() {
  const f = fam();
  const n = { changes: files().length, stashes: f.stashes.length, kept: f.kept.length, cleanup: unusedCount() };
  return h(
    'div',
    { class: 'tabs g-tabs', role: 'tablist', 'data-scroll': 'tabs' },
    ...TABS.filter(([id]) => id !== 'cleanup' || isMain()).map(([id, name, mark]) =>
      h(
        'button',
        { type: 'button', role: 'tab', 'data-act': 'tab', 'data-arg': id, 'aria-selected': String(S.tab === id) },
        icon(mark),
        name,
        n[id] ? h('span', { class: 'g-count' }, String(n[id])) : null,
      ),
    ),
  );
}

const banner = (tone, title, text, acts, { slim = false } = {}) =>
  h(
    'section',
    { class: 'banner g-banner', 'data-tone': tone, 'data-slim': slim, role: tone === 'red' ? 'alert' : null },
    h('div', {}, h('b', {}, ...[title].flat()), h('p', {}, text)),
    h('span', { class: 'g-banner-acts' }, ...acts),
  );

function agentBanner(p) {
  const { agent } = p;
  const named = who(agent);
  if (locked(p)) {
    return banner(
      'blue',
      [orbOf(p, 28, 'banner'), `Do not touch: the ${named} works here`],
      'You can read everything. Stage, commit, discard and checkout are off until the agent stops, since they would break its round.',
      [
        agent.feature ? btn('ticket', p.id, 'Open ticket', { cls: 'ghost' }) : null,
        btn('ask', p.id, 'Ask the agent', { cls: 'ghost' }),
        agent.key ? btn('pause', p.id, 'Pause the run', { mark: 'pause' }) : null,
      ],
    );
  }
  if (agent.state === 'done') {
    return banner(
      'green',
      `The ${named} is done`,
      'Its work has landed. The runner removes this folder at the end of the run, or you do it in Clean-up.',
      [btn('tab', 'cleanup', 'Open Clean-up', { cls: 'ghost', mark: 'broom' })],
    );
  }
  return banner(
    'amber',
    agent.state === 'paused' ? 'The run is paused, so you may work here' : 'The run stopped, so you may work here',
    `The unfinished work of the ${agent.role} is still in these files. What you change, it finds when it goes on.`,
    agent.state === 'paused' && agent.key ? [btn('resume', p.id, 'Resume the run', { mark: 'play' })] : [],
  );
}

function mergeBanner(merge) {
  const left = conflicts().length;
  return left > 0
    ? banner(
        'red',
        `Merge of ${merge.from}: ${many(left, 'file')} in conflict`,
        'Both sides changed the same lines. Open each file and choose what stays.',
        [btn('askMerge', '', 'Ask an agent', { cls: 'ghost' }), btn('stopMerge', '', 'Stop the merge')],
      )
    : banner('green', `Merge of ${merge.from}: all settled`, 'Commit to finish the merge.', [
        btn('stopMerge', '', 'Stop the merge'),
        btn('commit', '', 'Commit the merge', { cls: 'primary' }),
      ]);
}

function looseBanner(p, f) {
  const { at, orphans } = work();
  const n = orphans.length;
  const tag = Object.entries(f.tags).find(([, one]) => one.tip === at)?.[0];
  const stand = tag ? `You stand on the tag ${tag}` : `You stand on commit ${short(at)}`;
  const normal = p.kind === 'submodule' ? ' That is normal for a submodule.' : '';
  return banner(
    n > 0 ? 'red' : 'amber',
    n > 0
      ? `${many(n, 'commit')} here ${n === 1 ? 'belongs' : 'belong'} to no branch`
      : 'No branch is checked out (detached head)',
    n > 0
      ? 'Give them a branch before you leave, or they are hard to find again.'
      : `${stand}.${normal} To commit here, make a branch first.`,
    [
      btn('newBranch', at, 'Create a branch here', { cls: n > 0 ? 'primary' : '' }),
      f.heads[f.main] ? btn('checkout', f.main, `Go to ${f.main}`, { cls: 'ghost' }) : null,
    ],
  );
}

export function banners() {
  const p = place();
  const f = fam();
  const { merge, at, orphans } = work();
  const out = [];
  const viewed = isMain(p) ? viewedNow() : null;
  if (viewed) {
    out.push(
      banner(
        'blue',
        `You are viewing ${viewed}`,
        `Home, Health and Architecture read it from git. Your files stay on ${branchWords(p)}.`,
        [btn('unview', '', `View ${branchWords(p)}`, { cls: 'ghost' }), btn('checkout', viewed, 'Check out')],
      ),
    );
  }
  if (p.agent) {
    out.push(agentBanner(p));
  }
  if (merge) {
    out.push(mergeBanner(merge));
  }
  const behind = p.pin?.behind ?? 0;
  if (!p.branch && !merge && at && (behind === 0 || orphans.length > 0)) {
    out.push(looseBanner(p, f));
  }
  if (behind > 0) {
    const parent = places().find((one) => one.id === p.parent)?.name ?? 'the repo';
    out.push(
      banner(
        'amber',
        `This submodule is ${many(behind, 'commit')} behind what ${parent} expects`,
        `${parent} was committed with ${short(p.expects)}; the folder is still on ${short(at)}. Tests may fail for that reason only.`,
        [btn('subUpdate', p.id, `Update to ${short(p.expects)}`, { cls: 'primary' })],
      ),
    );
  }
  if (S.tab === 'changes' && !merge) {
    for (const sub of oldSubs()) {
      out.push(
        banner(
          'amber',
          `${sub.name} is out of date`,
          `${many(sub.pin.behind, 'commit')} behind. Left out of your commits, so it is not moved back by accident.`,
          [btn('place', sub.id, 'Open', { cls: 'ghost' }), btn('subUpdate', sub.id, 'Update')],
          { slim: true },
        ),
      );
    }
  }
  const left = p.branch ? f.stashes.find((one) => one.auto && one.branch === p.branch) : null;
  if (left && !locked(p)) {
    out.push(
      banner(
        'blue',
        `You left ${many(left.n, 'file')} here`,
        `Stashed when you went to another branch, ${agoWords(left.t)}.`,
        [btn('stashPop', left.id, 'Bring them back', { cls: 'primary' })],
      ),
    );
  }
  return out.length > 0 ? h('div', { class: 'g-banners' }, ...out) : null;
}

export function loudBanner() {
  if (!isLoud() || S.tab === 'cleanup' || !isMain()) {
    return null;
  }
  const { title, text } = loudWords();
  return h(
    'div',
    { class: 'g-banners' },
    banner('red', title, text, [btn('tab', 'cleanup', 'Open Clean-up', { cls: 'primary', mark: 'broom' })]),
  );
}

const BODY = {
  changes: () => ({ kids: [], map: (model, world) => mapBox(model, world, { over: commitCard() }) }),
  branches: branchesTab,
  repos: () => ({ kids: [reposTab()] }),
  history: historyTab,
  stashes: stashTab,
  kept: keptTab,
  cleanup: () => ({ kids: [cleanupTab()] }),
};
export const bodyOf = () => BODY[S.tab]();
export const quietTab = () => ['repos', 'cleanup'].includes(S.tab) || S.cmpOpen;
