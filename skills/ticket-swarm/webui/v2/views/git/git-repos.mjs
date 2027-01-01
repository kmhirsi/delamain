import { h, icon, s } from '../../shell/dom.mjs';
import { flow } from './git-branches.mjs';
import { SORTS } from './git-cleanup.mjs';
import { orbButton, orbOf } from './git-orbs.mjs';
import { STATE, agoWords, base, btn, many, short, sizeWords, stateIcon, stateOf } from './git-parts.mjs';
import {
  D,
  S,
  agentState,
  filesOf,
  linksOf,
  phone,
  places,
  pushOf,
  sharing,
  verdictOf,
  verdicts,
  who,
} from './git-state.mjs';

const mbFor = (p) => D.disk?.sizes[p.id]?.mb ?? null;
export const branchWords = (p) => p.branch ?? (p.at ? `detached at ${short(p.at)}` : 'no commit yet');
const small1 = (p) => h('span', { class: 'mono' }, icon('branch'), h('span', {}, branchWords(p)));

const diskBar = (mb, most) =>
  h(
    'span',
    { class: 'g-dk-bar', title: `${sizeWords(mb)} on disk` },
    h('i', { style: `width:${Math.max(3, Math.sqrt(mb / Math.max(most, 1)) * 100)}%` }),
  );

function diskOf(p, most) {
  if (p.gone) {
    return h('span', { class: 'g-rp-disk' }, h('span', {}, '0 MB'));
  }
  const mb = mbFor(p);
  return h(
    'span',
    { class: 'g-rp-disk' },
    ...(mb === null
      ? [h('span', { class: 'g-dim' }, 'measuring…')]
      : [diskBar(mb, most), h('span', {}, sizeWords(mb))]),
    linksOf(p.id) > 0 ? h('i', { title: 'Its packages are a link to the shared folder' }, icon('link')) : null,
  );
}

const openButton = (p, name, title) =>
  h(
    'button',
    { type: 'button', class: 'g-rp-open', 'data-act': 'place', 'data-arg': p.id, title },
    h('strong', {}, name),
    small1(p),
  );

const dirtyMark = (p) => {
  const n = filesOf(p.id)?.length ?? 0;
  return n > 0
    ? h('span', { class: 'g-rp-n', title: `${many(n, 'file')} not committed` }, icon('pencil'), String(n))
    : null;
};

function treeCard(p, most) {
  const seen = verdictOf(p.id);
  const sort = seen?.sort ?? 'use';
  const [word, mark, tone] = SORTS[sort];
  const push = pushOf(p);
  let state = null;
  if (p.agent) {
    const [says, colour] = agentState(p);
    state = h('span', { class: `c-${colour}` }, `${who(p.agent)}, ${says}`);
  } else if (sort !== 'use') {
    state = h('span', { class: `c-${tone}` }, icon(mark), p.gone ? 'Folder gone' : word);
  } else if (p.sessions?.length > 0) {
    state = h('span', { class: 'c-blue' }, icon('lock'), 'A session is open here');
  }
  const idle = p.gone ? 'ghost' : sort === 'use' ? 'worktree' : 'moon';
  return h(
    'div',
    {
      class: 'g-rp-tree',
      'data-node': p.id,
      'data-sort': sort,
      'data-gone': Boolean(p.gone),
      'data-here': p.id === S.place,
    },
    p.agent ? orbButton(p, 36, 'tree') : h('span', { class: 'g-rp-ic' }, icon(idle)),
    openButton(p, p.name, `${p.path}\n${seen?.why ?? ''}`.trim()),
    h(
      'span',
      { class: 'g-rp-facts' },
      state,
      dirtyMark(p),
      push?.a ? h('span', { title: `${push.a} to push` }, icon('cloud'), `↑${push.a}`) : null,
    ),
    diskOf(p, most),
  );
}

function remoteOf(p) {
  return p.fam === 'main' ? D.fams.main : D.trees?.others[p.id];
}

const hostOf = (url) => url.replace(/^\w+:\/\//u, '').replace(/^git@(?<host>[^:]+):/u, '$<host>/');

function cloudCard(p) {
  const far = remoteOf(p);
  if (!far) {
    return h(
      'div',
      { class: 'g-rp-cloud', 'data-node': `c-${p.id}` },
      icon('cloud'),
      h('span', { class: 'g-dim' }, 'reading…'),
    );
  }
  if (!far.url) {
    return h(
      'div',
      { class: 'g-rp-cloud', 'data-none': '', 'data-node': `c-${p.id}` },
      icon('cloudoff'),
      h('strong', {}, 'No remote'),
      h('span', {}, 'Only on this PC'),
      btn('remoteOf', p.id, 'Add one', { cls: 'ghost', mark: 'plus' }),
    );
  }
  const parts = hostOf(far.url).split(/[/\\]/u);
  const x = pushOf(p);
  const level = x && !x.a && !x.b;
  return h(
    'div',
    { class: 'g-rp-cloud', 'data-node': `c-${p.id}`, title: far.url },
    icon('cloud'),
    h('strong', {}, parts.at(-1)),
    h('span', {}, parts.slice(0, -1).join('/')),
    h(
      'span',
      { class: 'g-rp-flow' },
      x?.a ? h('b', { class: 'c-blue' }, icon('up'), `${x.a} to push`) : null,
      x?.b ? h('b', { class: 'c-amber' }, icon('down2'), `${x.b} to pull`) : null,
      level ? h('b', { class: 'c-green' }, icon('pass'), 'level') : null,
    ),
  );
}

function pinWords({ behind = 0, ahead = 0, missing = false } = {}, parent) {
  if (missing) {
    return ['amber', 'need', `Its folder does not have the commit that ${parent} expects`];
  }
  if (behind > 0) {
    return ['amber', 'need', `Out of date: ${many(behind, 'commit')} behind what ${parent} expects`];
  }
  return ahead > 0
    ? ['purple', 'up', `${many(ahead, 'commit')} newer than ${parent} expects`]
    : ['green', 'pass', `Where ${parent} expects it`];
}

function subCard(p, parent) {
  const pin = p.pin ?? {};
  const old = Boolean(pin.missing || pin.behind > 0);
  const [tone, mark, words] = p.gone ? ['amber', 'need', 'Its files are not here yet'] : pinWords(pin, parent.name);
  const n = Math.min(12, Math.max(pin.behind ?? 0, pin.ahead ?? 0));
  return h(
    'div',
    { class: 'g-rp-sub', 'data-node': p.id, 'data-tone': tone === 'amber' ? tone : null },
    h(
      'div',
      { class: 'g-rp-row' },
      h('span', { class: 'g-rp-ic' }, icon('package')),
      openButton(p, base(p.name), p.path),
      dirtyMark(p),
    ),
    p.expects
      ? h(
          'span',
          { class: 'g-rp-pin', 'data-tone': tone },
          h('span', { title: 'Where the folder is' }, icon('pin'), h('code', {}, p.at ? short(p.at) : 'none')),
          h('i', {}, ...Array.from({ length: n }, () => h('u', {}))),
          h('span', { title: `What ${parent.name} expects` }, icon('target'), h('code', {}, short(p.expects))),
        )
      : null,
    h('p', { class: `c-${tone}` }, icon(mark), words),
    old || p.gone ? btn('subUpdate', p.id, `Update to ${short(p.expects)}`, { mark: 'refresh' }) : null,
  );
}

function stateRow(files) {
  if (!files) {
    return h('div', { class: 'g-rp-files' }, h('span', { class: 'g-dim' }, 'reading…'));
  }
  if (files.length === 0) {
    return h('div', { class: 'g-rp-files' }, h('span', { class: 'c-green' }, icon('pass'), 'Nothing to commit'));
  }
  const states = Map.groupBy(files, stateOf);
  return h(
    'div',
    { class: 'g-rp-files' },
    ...Object.keys(STATE)
      .filter((key) => states.has(key))
      .map((key) =>
        h('span', {}, stateIcon(key), h('b', {}, String(states.get(key).length)), STATE[key].word.toLowerCase()),
      ),
  );
}

const ORDER = { use: 0, look: 1, safe: 2 };

const sortOf = (p) => ORDER[verdictOf(p.id)?.sort ?? 'use'];

const atWork = (p) => Number(Boolean(p.agent && p.agent.state !== 'done'));

export function reposTab() {
  const all = places();
  const main = all.find((p) => p.kind === 'main') ?? all[0];
  const trees = all.filter((p) => p.kind === 'worktree');
  const others = all.filter((p) => p.kind === 'other');
  const subs = all.filter((p) => p.kind === 'submodule');
  const shared = D.disk?.shared ?? { n: 0, mb: 0 };
  const most = Math.max(...all.map((p) => mbFor(p) ?? 0), shared.mb);
  const inOrder = trees.toSorted((a, b) => atWork(b) - atWork(a) || sortOf(a) - sortOf(b));
  const repoRow = (p) =>
    h(
      'div',
      { class: 'g-rp-row' },
      h('span', { class: 'g-rp-ic g-rp-big' }, icon('repo')),
      openButton(p, p.name, p.path),
      diskOf(p, most),
    );
  const mine = subs.filter((p) => p.parent === main.id);
  return h(
    'div',
    { class: 'g-rp', 'data-scroll': 'repos' },
    s('svg', { class: 'g-rp-wires', 'aria-hidden': 'true' }),
    h(
      'section',
      { class: 'g-rp-col g-rp-far' },
      h('h3', { class: 'caps' }, icon('cloud'), 'Far away'),
      ...[main, ...subs.filter((p) => !p.gone), ...others].map(cloudCard),
    ),
    h(
      'section',
      { class: 'g-rp-col g-rp-pc' },
      h('h3', { class: 'caps' }, icon('laptop'), 'On this PC'),
      h(
        'div',
        { class: 'g-rp-repo', 'data-node': main.id, 'data-here': S.place === main.id },
        repoRow(main),
        stateRow(filesOf(main.id)),
        mine.length > 0 ? h('h4', { class: 'caps' }, icon('package'), 'Submodules inside it') : null,
        mine.length > 0 ? h('div', { class: 'g-rp-subs' }, ...mine.map((p) => subCard(p, main))) : null,
      ),
      ...others.map((p) =>
        h('div', { class: 'g-rp-repo', 'data-node': p.id, 'data-here': S.place === p.id }, repoRow(p)),
      ),
    ),
    h(
      'section',
      { class: 'g-rp-col g-rp-trees' },
      h(
        'h3',
        { class: 'caps' },
        icon('worktree'),
        `Worktrees of ${main.name} `,
        h('span', { class: 'g-count' }, String(trees.length)),
      ),
      trees.length > 0
        ? h('div', { class: 'g-rp-grid' }, ...inOrder.map((p) => treeCard(p, most)))
        : h('p', { class: 'g-dim' }, 'No worktree. A swarm makes them, or you do with git worktree add.'),
      shared.n > 0
        ? h(
            'div',
            { class: 'g-rp-shared', 'data-node': 'shared' },
            h('span', { class: 'g-rp-ic' }, icon('package')),
            h(
              'span',
              {},
              h('strong', {}, 'Shared packages'),
              h(
                'small',
                {},
                icon('link'),
                `${many(sharing(), 'worktree')} ${sharing() === 1 ? 'links' : 'link'} to this folder. It is counted once.`,
              ),
            ),
            h('span', { class: 'g-rp-disk' }, diskBar(shared.mb, most), h('span', {}, sizeWords(shared.mb))),
          )
        : null,
      verdicts().length === 0 ? h('p', { class: 'g-dim' }, 'Reading each worktree…') : null,
    ),
  );
}

export function reposWires(root) {
  const box = root.querySelector('.g-rp');
  const svg = box?.querySelector('.g-rp-wires');
  if (!box) {
    return;
  }
  if (phone()) {
    svg.replaceChildren();
    return;
  }
  const o = box.getBoundingClientRect();
  const left = (r) => r.left - o.left + box.scrollLeft;
  const top = (r) => r.top - o.top + box.scrollTop;
  const nodes = new Map([...box.querySelectorAll('[data-node]')].map((el) => [el.dataset.node, el]));
  const at = (id) => {
    const r = nodes.get(id)?.getBoundingClientRect();
    return r ? { l: left(r), r: left(r) + r.width, y: top(r) + Math.min(r.height / 2, 34) } : null;
  };
  svg.setAttribute('width', box.scrollWidth);
  svg.setAttribute('height', box.scrollHeight);
  const lines = places().flatMap((p) => {
    const [a, b] = [at(`c-${p.id}`), at(p.id)];
    if (!a || !b) {
      return [];
    }
    const mid = (a.r + b.l) / 2 - (p.kind === 'submodule' ? 8 : 0);
    const d = `M${a.r} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.l} ${b.y}`;
    return [s('path', { d, class: remoteOf(p)?.url ? '' : 'g-none' })];
  });
  const grid = box.querySelector('.g-rp-grid')?.getBoundingClientRect();
  const main = at(places().find((p) => p.kind === 'main')?.id);
  if (grid && main) {
    const trunk = left(grid) - 20;
    const near = places()
      .filter((p) => p.kind === 'worktree')
      .map((p) => ({ p, r: at(p.id) }))
      .filter(({ r }) => r && r.l < trunk + 40);
    if (near.length > 0) {
      const last = Math.max(...near.map(({ r }) => r.y));
      lines.push(s('path', { d: `M${main.r} ${main.y}H${trunk}M${trunk} ${main.y}V${last}`, class: 'g-trunk' }));
    }
    for (const { p, r } of near) {
      lines.push(s('path', { d: `M${trunk} ${r.y}H${r.l}`, class: p.gone ? 'g-trunk g-none' : 'g-trunk' }));
    }
  }
  svg.replaceChildren(...lines);
}

const KIND = { submodule: 'package', worktree: 'worktree' };

function placeRow(p) {
  const n = filesOf(p.id)?.length ?? 0;
  const notes = [];
  if (p.agent) {
    const [word, tone, mark] = agentState(p);
    notes.push(h('span', { class: `c-${tone}` }, icon(mark), `${who(p.agent)}, ${word}`));
  }
  if (p.gone) {
    notes.push(h('span', { class: 'c-amber' }, p.kind === 'submodule' ? 'Not here yet' : 'Folder gone'));
  }
  if (p.pin?.behind > 0) {
    notes.push(h('span', { class: 'c-amber' }, `Out of date, ${many(p.pin.behind, 'commit')} behind`));
  }
  return h(
    'button',
    {
      type: 'button',
      class: 'g-place',
      'data-act': 'place',
      'data-arg': p.id,
      'aria-current': p.id === S.place ? 'true' : null,
      title: p.path,
    },
    p.agent ? orbOf(p, 20, 'list') : icon(KIND[p.kind] ?? 'repo'),
    h('span', { class: 'g-place-name' }, p.name),
    h(
      'span',
      { class: 'g-place-end' },
      flow(pushOf(p)),
      n > 0 ? h('span', { class: 'g-count', title: `${many(n, 'file')} not committed` }, String(n)) : null,
    ),
    h('span', { class: 'g-place-branch' }, icon('branch'), h('span', {}, branchWords(p))),
    notes.length > 0 ? h('span', { class: 'g-place-note' }, ...notes) : null,
  );
}

const group = (name, list) => (list.length > 0 ? [h('h3', { class: 'caps' }, name), ...list.map(placeRow)] : []);

export function reposList() {
  const all = places();
  const trees = all.filter((p) => p.kind === 'worktree');
  return [
    ...group(
      'Repo',
      all.filter((p) => p.kind === 'main'),
    ),
    ...group(
      'Submodules',
      all.filter((p) => p.kind === 'submodule'),
    ),
    ...group(
      'Worktrees',
      trees.filter((p) => !p.agent),
    ),
    ...group(
      'Agents at work',
      trees.filter((p) => p.agent),
    ),
    ...group(
      'Other repos',
      all.filter((p) => p.kind === 'other'),
    ),
  ];
}

export const fetchedWords = (f) => {
  if (!f.remote) {
    return 'Only on this PC';
  }
  return f.fetched ? `Fetched ${agoWords(f.fetched)}` : 'Not fetched yet';
};
