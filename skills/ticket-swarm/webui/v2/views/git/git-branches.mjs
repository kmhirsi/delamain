import { h, icon, s } from '../../shell/dom.mjs';
import { viewedBranch } from '../../shell/branch-menu.mjs';
import { finder } from './git-fields.mjs';
import { mapBox, zoomBox } from './git-map.mjs';
import { loadedOne } from './git-model.mjs';
import { agoWords, base, btn, empty, many, seg, small } from './git-parts.mjs';
import { linesPicture } from './git-picture.mjs';
import { D, S, UI, ab, fam, files, holder, isMain, localOf, locked, phone, place, who, work } from './git-state.mjs';

const MOST = 200;
const AGENT_HERE = 'An agent works in this worktree';

export const viewedNow = () => {
  const seen = viewedBranch(D.app?.webui?.head);
  return seen.checkedOut ? null : seen.name;
};

const chip = (words, mark = null, tone = null) =>
  h('span', { class: 'chip', 'data-tone': tone }, mark ? icon(mark) : null, words);
const count = (tone, words) => h('b', { class: tone }, words);

export function flow(x) {
  return x && (x.a || x.b)
    ? h(
        'span',
        { class: 'g-flow', title: `${x.a} to push, ${x.b} to pull` },
        x.a ? count('c-blue', `↑${x.a}`) : null,
        x.b ? count('c-amber', `↓${x.b}`) : null,
      )
    : null;
}

function holdChip(p, q) {
  if (!q || q.id === p.id) {
    return null;
  }
  return q.agent
    ? chip(who(q.agent), locked(q) ? 'lock' : 'pause', locked(q) ? 'blue' : 'amber')
    : chip(`In ${q.name}`, 'worktree');
}

const rowOf = (mark, name, chips, { msg, t }, acts, on = false) =>
  h(
    'div',
    { class: 'g-row', 'data-on': on },
    h(
      'div',
      { class: 'g-row-main' },
      mark ? icon(mark) : null,
      h('strong', { class: 'mono' }, name),
      ...chips,
      h('span', { class: 'g-row-sub' }, msg, h('span', {}, ` · ${agoWords(t)}`)),
    ),
    h('span', { class: 'g-row-acts' }, ...acts),
  );

export const holdsLine = (head) => (head.runner ? `The swarm of #${head.runner} lands its tickets here` : '');

function branchRow(name, menu) {
  const p = place();
  const f = fam();
  const head = f.heads[name];
  const here = p.branch === name;
  const q = holder(name);
  let act = h('span', { class: 'g-here' }, 'Checked out');
  if (!here && q) {
    act = btn('place', q.id, 'Open');
  } else if (!here) {
    act = btn('checkout', name, 'Check out', {
      off: locked(p) || Boolean(head.runner),
      why: holdsLine(head) || AGENT_HERE,
    });
  }
  return rowOf(
    null,
    name,
    [
      flow(ab(f, name)),
      head.base ? chip('default') : null,
      head.runner ? chip('Swarm lands here', 'lock', 'blue') : null,
      holdChip(p, q),
      !head.up && f.remote && !q?.agent && !head.runner ? h('span', { class: 'g-dim' }, 'only on this PC') : null,
    ],
    head,
    [
      here || !isMain()
        ? null
        : btn('view', name, viewedNow() === name ? 'Viewing' : 'View', {
            cls: 'ghost',
            title: 'Home, Health and Architecture show it. Your files do not change',
          }),
      act,
      menu ? small('branchMenu', name, 'dots', `More for ${name}`) : null,
    ],
    here,
  );
}

function remoteRow(name) {
  const f = fam();
  const local = localOf(f, name);
  return rowOf(null, name, [], f.remotes[name], [
    f.heads[local]
      ? h('span', { class: 'g-dim' }, 'You have it')
      : btn('checkout', name, 'Check out', {
          title: `Makes a local branch ${local}`,
          off: locked(place()),
          why: AGENT_HERE,
        }),
    small('remoteMenu', name, 'dots', `More for ${name}`),
  ]);
}

const tagRow = (name) =>
  rowOf('tag', name, [], fam().tags[name], [
    btn('checkout', name, 'Check out', { off: locked(place()), why: AGENT_HERE }),
    small('tagMenu', name, 'dots', `More for ${name}`),
  ]);

const hit = (name) => name.toLowerCase().includes(S.find.trim().toLowerCase());

export function branchLists(menu) {
  const f = fam();
  const p = place();
  const mine = (name) => !f.heads[name].runner && !holder(name)?.agent;
  const heads = Object.keys(f.heads)
    .filter(hit)
    .toSorted((a, b) => Number(b === p.branch) - Number(a === p.branch) || f.heads[b].t - f.heads[a].t);
  const far = Object.keys(f.remotes)
    .filter(hit)
    .filter((name) => menu || !f.heads[localOf(f, name)]);
  const groups = [
    ['On this PC', heads.filter(mine), (name) => branchRow(name, menu)],
    ['Agents at work', heads.filter((name) => !mine(name)), (name) => branchRow(name, menu)],
    ['On origin', far, remoteRow],
    ['Tags', Object.keys(f.tags).filter(hit), tagRow],
  ].filter(([, names]) => names.length > 0);
  if (groups.length === 0) {
    return [
      S.find.trim()
        ? empty(
            null,
            null,
            `No branch or tag has “${S.find}” in its name.`,
            btn('newBranch', '', `Create ${S.find.trim()}`, { mark: 'plus', off: locked(p), why: AGENT_HERE }),
          )
        : empty('branch', 'No branch yet', 'The first commit makes one.'),
    ];
  }
  return groups.map(([title, names, row]) =>
    h(
      'section',
      { class: 'g-group' },
      h('header', {}, h('h3', { class: 'caps' }, title), h('span', { class: 'g-count' }, String(names.length))),
      ...names.slice(0, MOST).map(row),
      names.length > MOST ? h('p', { class: 'g-dim' }, `and ${names.length - MOST} more. Find one by its name.`) : null,
    ),
  );
}

function mergeFacts(look, name) {
  const p = place();
  const clash = look.clash.length > 0;
  let words = 'Joins without a question';
  if (clash) {
    words = `${many(look.clash.length, 'file')} changed on the same lines`;
  } else if (look.straight) {
    words = 'The line just moves on';
  }
  return h(
    'ul',
    { class: 'g-dk-facts', 'data-of': name },
    h(
      'li',
      {},
      icon('commit'),
      h(
        'span',
        {},
        h('b', {}, many(look.n, 'commit')),
        look.n === 1 ? ' comes in' : ' come in',
        ...look.news.slice(0, 2).map((one) => h('small', {}, one.msg)),
      ),
    ),
    h(
      'li',
      {},
      icon('layers'),
      h('span', {}, h('b', {}, many(look.files, 'file')), ` ${look.files === 1 ? 'changes' : 'change'} on ${p.branch}`),
    ),
    h(
      'li',
      { class: clash ? 'c-red' : 'c-green' },
      icon(clash ? 'clash' : 'pass'),
      h('span', {}, h('b', {}, words), ...look.clash.slice(0, 3).map((path) => h('small', {}, base(path)))),
    ),
  );
}

function dockBody({ name, look }) {
  const p = place();
  if (!look) {
    return [h('p', {}, h('span', { class: 'spinner' }), 'Looking at what would happen…')];
  }
  if (look.error) {
    return [h('p', { class: 'c-red', role: 'alert' }, look.error)];
  }
  const n = files().length;
  return [
    look.n > 0 ? mergeFacts(look, name) : h('p', {}, `${p.branch} already has everything of ${name}.`),
    n > 0 && look.n > 0
      ? h(
          'p',
          { class: 'g-dk-note c-amber' },
          icon('pencil'),
          `You have ${many(n, 'uncommitted file')}. Merge asks what to do with ${n === 1 ? 'it' : 'them'} first.`,
        )
      : null,
  ];
}

function dock() {
  if (S.cmp && !S.cmp.b) {
    return h(
      'section',
      { class: 'g-dk', 'data-slim': '' },
      h(
        'span',
        {},
        icon('compare'),
        S.cmp.a ? h('b', {}, S.cmp.a) : null,
        S.cmp.a ? ' and …? Press the second line.' : 'Press the first line to compare.',
      ),
      btn('dockOff', '', 'Stop', { cls: 'ghost' }),
    );
  }
  if (S.dock?.kind !== 'merge') {
    return null;
  }
  const { name, look } = S.dock;
  const p = place();
  return h(
    'section',
    { class: 'g-dk', 'aria-label': 'Before the merge' },
    h(
      'header',
      {},
      icon('merge'),
      h('h2', {}, name, h('span', {}, ' into '), p.branch),
      small('dockOff', '', 'close', 'Close'),
    ),
    ...dockBody(S.dock),
    h(
      'footer',
      {},
      btn('compare', `${name}|${p.branch}`, 'See it on the map', { mark: 'layers' }),
      look?.n > 0
        ? btn('merge', name, look.clash.length > 0 ? 'Merge and settle' : 'Merge', { cls: 'primary', mark: 'merge' })
        : null,
    ),
  );
}

const label = (words) => (phone() ? [] : words);

export function branchesTab() {
  if (S.cmpOpen) {
    return comparePage();
  }
  const p = place();
  const top = h(
    'div',
    { class: 'g-bar g-bd-bar' },
    seg('Show branches as', 'lines', UI.lines, ['picture', 'Picture', 'branch'], ['list', 'List', 'list']),
    finder('git-find', S.find),
    btn('cmpPick', '', label('Compare two'), {
      mark: 'compare',
      title: 'Compare two branches',
      props: { 'aria-label': 'Compare two branches' },
    }),
    btn('newBranch', '', label('New branch'), {
      mark: 'plus',
      title: 'New branch',
      props: { 'aria-label': 'New branch' },
      off: locked(p) || !work().at,
      why: work().at ? AGENT_HERE : 'Make the first commit first',
    }),
  );
  if (UI.lines === 'list' || !work().at) {
    return { kids: [top, h('div', { class: 'g-files g-wide', 'data-scroll': 'branches' }, ...branchLists(true))] };
  }
  const { m, kids } = linesPicture(fam());
  return {
    board: m,
    kids: [
      top,
      h(
        'div',
        {
          class: 'g-bd',
          'data-choose': Boolean(S.cmp && !S.cmp.b),
          tabindex: '0',
          role: 'group',
          'aria-label': 'The branches as lines over time',
        },
        h('div', { class: 'g-bd-in', style: `width:${m.wide}px;height:${m.high}px` }, ...kids),
        s('svg', { class: 'g-bd-drag', 'aria-hidden': 'true' }, s('path', {})),
        zoomBox(),
        m.more > 0 ? btn('lines', 'list', `${m.more} more in the list`, { cls: 'g-bd-more', mark: 'list' }) : null,
        dock(),
      ),
    ],
  };
}

const barOf = (n, tone) =>
  h('i', { class: 'g-cmp-bar', 'data-tone': tone }, ...Array.from({ length: Math.min(n, 14) }, () => h('u', {})));

function verdictOf(one) {
  const both = one.files.filter((x) => x.state === 'both').length;
  if (one.files.length === 0) {
    return ['green', 'pass', 'Nothing differs.', ''];
  }
  if (both === 0) {
    return ['green', 'pass', 'No file changed on both sides.', ' A merge joins them without a question.'];
  }
  const clash = one.clash.length;
  return clash > 0
    ? [
        'red',
        'both',
        `${many(both, 'file')} changed on both sides.`,
        ` A merge will ask you about ${many(clash, 'file')}.`,
      ]
    : [
        'amber',
        'both',
        `${many(both, 'file')} changed on both sides.`,
        ' Different lines, so a merge should join them.',
      ];
}

function whyNotMerge(one) {
  const { a, b } = S.cmp;
  const p = place();
  if (b !== p.branch) {
    return `Check out ${b} first`;
  }
  if (locked(p)) {
    return 'An agent works here';
  }
  if (!fam().heads[a]) {
    return `Check out ${a} once, so that it is on this PC`;
  }
  if (work().merge) {
    return 'Finish the merge first';
  }
  return one?.ca?.length > 0 ? '' : 'Nothing to merge';
}

const side = (name, tone, mark, n) =>
  h(
    'div',
    { 'data-tone': tone },
    icon(mark),
    h('b', {}, name),
    n === undefined ? null : barOf(n, tone),
    h('span', {}, n === undefined ? '…' : `${many(n, 'commit')} alone`),
  );

function compareCard() {
  const { a, b } = S.cmp;
  const one = loadedOne();
  const why = whyNotMerge(one);
  const [tone, mark, strong, words] = one?.files ? verdictOf(one) : ['blue', 'compare', 'Comparing…', ''];
  return h(
    'section',
    { class: 'g-cc g-cmp', 'aria-label': 'Two branches' },
    h('header', {}, icon('compare'), h('h2', {}, 'Before a merge')),
    h('div', { class: 'g-cmp-sides' }, side(a, 'a', 'sideA', one?.ca?.length), side(b, 'b', 'sideB', one?.cb?.length)),
    h('p', { class: `g-cmp-say c-${tone}` }, icon(mark), h('span', {}, h('b', {}, strong), words)),
    h(
      'footer',
      {},
      small('cmpSwap', '', 'swap', 'Swap the two sides'),
      btn('merge', a, `Merge into ${b}`, { cls: 'primary', mark: 'merge', off: Boolean(why), why }),
    ),
    b !== place().branch && fam().heads[b]
      ? h(
          'p',
          { class: 'g-hint' },
          'To merge, ',
          btn('checkout', b, `check out ${b}`, { cls: 'ghost g-link' }),
          ' first.',
        )
      : null,
  );
}

function comparePage() {
  const { a, b } = S.cmp;
  return {
    kids: [
      h(
        'div',
        { class: 'g-cmp-head' },
        btn('cmpBack', '', 'Branches', { cls: 'ghost', mark: 'back' }),
        h('span', { class: 'g-cmp-t' }, icon('sideA'), h('b', {}, a), h('i', {}, 'and'), icon('sideB'), h('b', {}, b)),
      ),
    ],
    map: (model, world) => mapBox(model, world, { over: S.box && phone() ? null : compareCard() }),
  };
}
