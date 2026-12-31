import { h, icon, s } from '../../shell/dom.mjs';
import { LANES, historyOf } from './git-graph.mjs';
import { mapBox } from './git-map.mjs';
import { loadedOne } from './git-model.mjs';
import { orbOf } from './git-orbs.mjs';
import { ago, agoWords, btn, daysAgo, empty, many, seg, short, small } from './git-parts.mjs';
import { S, commitAt, fam, files, holder, localOf, locked, phone, place, work } from './git-state.mjs';

const KEEP_DAYS = 30;
const LANE = 14;
const HERE = 'An agent works here';
const mono = (sha) => h('span', { class: 'mono' }, short(sha));

const graphLine = (d, i, dash = false) =>
  s('path', { d, style: `stroke:var(${LANES[i % LANES.length]})`, 'stroke-dasharray': dash ? '2 3' : null });

function graphSvg({ c, at, before, down }, wide, high) {
  const x = (i) => 10 + i * LANE;
  const m = high / 2;
  const bend = (i) => `M${x(i)} 0C${x(i)} ${m} ${x(i)} ${m} ${x(at)} ${m}`;
  const up = before.flatMap((sha, i) => {
    if (sha === null) {
      return [];
    }
    if (sha !== c.sha) {
      return [graphLine(`M${x(i)} 0V${high}`, i)];
    }
    return [graphLine(i === at ? `M${x(i)} 0V${m}` : bend(i), i)];
  });
  const out = down.map((i) =>
    i === at
      ? graphLine(`M${x(i)} ${m}V${high}`, i, c.work)
      : graphLine(`M${x(at)} ${m}C${x(i)} ${m} ${x(i)} ${m} ${x(i)} ${high}`, i),
  );
  const colour = `var(${LANES[at % LANES.length]})`;
  const open = c.work || c.p.length > 1;
  return s(
    'svg',
    { class: 'g-graph', style: `width:${wide * LANE + 8}px;height:${high}px`, 'aria-hidden': 'true' },
    ...up,
    ...out,
    s('circle', {
      cx: x(at),
      cy: m,
      r: c.p.length > 1 ? 3 : 4,
      style: `stroke:${colour};fill:${open ? 'var(--canvas)' : colour}`,
    }),
  );
}

const ref = (kind, title, ...kids) => h('span', { class: 'g-ref', 'data-kind': kind, title: title || null }, ...kids);

function refsOf(sha) {
  const f = fam();
  const p = place();
  const out = !p.branch && work().at === sha ? [ref('head', '', 'You are here')] : [];
  for (const [name, head] of Object.entries(f.heads).filter(([, one]) => one.tip === sha)) {
    const agent = holder(name)?.agent;
    const level = head.up && f.remotes[head.up]?.tip === sha;
    const kind = name === p.branch ? 'head' : agent ? 'agent' : 'local';
    const title = `${name === p.branch ? 'Checked out' : ''}${level ? ' Level with origin' : ''}`.trim();
    out.push(ref(kind, title, name));
  }
  for (const [name, one] of Object.entries(f.remotes)) {
    if (one.tip === sha && f.heads[localOf(f, name)]?.tip !== sha) {
      out.push(ref('remote', '', name));
    }
  }
  for (const [name, one] of Object.entries(f.tags)) {
    if (one.tip === sha) {
      out.push(ref('tag', '', icon('tag'), name));
    }
  }
  return out;
}

function commitLine(row, wide) {
  const { c } = row;
  const refs = c.work ? [] : refsOf(c.sha);
  const most = phone() ? 1 : 3;
  return h(
    'button',
    {
      type: 'button',
      class: 'g-commit-line',
      'data-act': c.work ? 'tab' : 'showCommit',
      'data-arg': c.work ? 'changes' : c.sha,
      'aria-current': S.commit === c.sha ? 'true' : null,
      'data-merge': c.p.length > 1,
      title: c.msg,
    },
    graphSvg(row, wide, phone() ? 52 : 34),
    h(
      'span',
      { class: 'g-cwords' },
      h('span', { class: 'g-csub' }, c.msg),
      c.work ? h('span', { class: 'g-count' }, String(files().length)) : null,
      h(
        'span',
        { class: 'g-refs' },
        ...refs.slice(0, most),
        refs.length > most ? ref('more', '', `+${refs.length - most}`) : null,
      ),
    ),
    h('span', { class: 'g-cwho' }, c.work ? '' : c.who),
    h('span', { class: 'g-cage' }, c.work ? '' : ago(c.t)),
  );
}

function rail() {
  const { rows, wide, more } = historyOf(fam());
  return h(
    'aside',
    { class: 'g-sp-rail' },
    h('div', { class: 'g-bar' }, seg('Which commits', 'hist', S.hist, ['all', 'All branches'], ['one', 'This branch'])),
    h(
      'div',
      { class: 'g-files g-commits', 'data-scroll': 'history' },
      ...rows.map((row) => commitLine(row, Math.min(wide, 12))),
      more > 0 ? btn('histMore', '', `Show ${Math.min(more, 200)} more`, { cls: 'ghost' }) : null,
    ),
  );
}

const backButton = () =>
  btn('back', '', [], {
    cls: 'ghost g-back',
    mark: 'back',
    title: 'Back to the list',
    props: { 'aria-label': 'Back to the list' },
  });

function commitHead(c) {
  const lock = locked(place());
  const one = c.p.length === 1;
  return h(
    'header',
    { class: 'g-dhead' },
    backButton(),
    h(
      'div',
      { class: 'g-dname' },
      h('strong', { class: 'g-cmsg' }, c.msg),
      h('span', { class: 'g-ddir' }, `${c.who}, ${agoWords(c.t)} · `, mono(c.sha)),
    ),
    h(
      'span',
      { class: 'g-acts' },
      small('copySha', c.sha, 'copy', 'Copy the commit id'),
      btn('newBranch', c.sha, 'Branch from here', { cls: 'ghost', mark: 'branch', off: lock, why: HERE }),
      btn('revert', c.sha, 'Revert', {
        cls: 'ghost',
        mark: 'undo',
        title: 'Adds a new commit that takes this one back',
        off: lock || !one,
        why: lock ? HERE : 'Only a commit with one parent',
      }),
      small('commitMenu', c.sha, 'dots', 'More for this commit'),
    ),
  );
}

const para = (cls, ...kids) => h('p', { class: cls }, ...kids);

function commitNote(c) {
  const refs = refsOf(c.sha);
  const parents = c.p.flatMap((sha, i) => [
    i > 0 ? ' and ' : null,
    btn('showCommit', sha, short(sha), { cls: 'ghost g-link mono' }),
  ]);
  return refs.length > 0 || c.body || c.p.length > 1
    ? h(
        'div',
        { class: 'g-sp-note' },
        refs.length > 0 ? para('g-refline', ...refs) : null,
        c.body ? para(null, c.body) : null,
        c.p.length > 1 ? para(null, 'A merge of ', ...parents, '.') : null,
      )
    : null;
}

const split = (list, ...kids) =>
  h('div', { class: 'g-sp', 'data-open': S.open }, list, h('div', { class: 'g-sp-map' }, ...kids));

export function historyTab() {
  if (!work().at) {
    return { kids: [empty('clock', 'No commit yet', 'The first commit starts the history.')] };
  }
  const one = loadedOne();
  const c = one?.sha ? one : commitAt(S.commit);
  if (!c) {
    return { kids: [split(rail(), empty(null, null, 'Choose a commit to see it on the map.'))] };
  }
  return {
    kids: [],
    map: (model, world) => split(rail(), commitHead(c), commitNote(c), mapBox(model, world)),
  };
}

const canStash = () => files().length > 0 && !locked(place()) && !work().merge && Boolean(work().at);

export function stashTab() {
  const { stashes } = fam();
  if (stashes.length === 0) {
    return {
      kids: [
        empty(
          'stash',
          'No stash',
          'A stash puts your changes aside, off every branch, until you bring them back.',
          canStash() ? btn('stashAll', '', `Stash ${many(files().length, 'file')}`) : null,
        ),
      ],
    };
  }
  const lock = locked(place()) || Boolean(work().merge);
  const one = stashes.find((x) => x.id === S.stash) ?? null;
  const list = h(
    'aside',
    { class: 'g-sp-rail' },
    h(
      'div',
      { class: 'g-bar' },
      h('p', { class: 'g-dim' }, 'Shared by every worktree of this repo.'),
      btn('stashAll', '', 'Stash changes', {
        mark: 'plus',
        off: !canStash(),
        why: files().length > 0 ? 'Not possible here now' : 'Nothing to stash',
      }),
    ),
    h(
      'div',
      { class: 'g-files', 'data-scroll': 'stashes' },
      ...stashes.map((x) =>
        h(
          'button',
          {
            type: 'button',
            class: 'g-line',
            'data-act': 'stash',
            'data-arg': x.id,
            'aria-current': x === one ? 'true' : null,
          },
          h('strong', {}, x.msg),
          h('span', {}, `${many(x.n, 'file')}${x.branch ? ` from ${x.branch}` : ''}, ${agoWords(x.t)}`),
        ),
      ),
    ),
  );
  if (!one) {
    return { kids: [split(list, empty(null, null, 'Choose a stash to see it on the map.'))] };
  }
  const off = { off: lock, why: 'Not possible here now' };
  const head = h(
    'header',
    { class: 'g-dhead' },
    backButton(),
    h(
      'div',
      { class: 'g-dname' },
      h('strong', {}, one.msg),
      h('span', { class: 'g-ddir' }, `${one.branch ? `from ${one.branch}, ` : ''}${agoWords(one.t)}`),
    ),
    h(
      'span',
      { class: 'g-acts' },
      btn('stashDrop', one.id, 'Drop', { cls: 'ghost', mark: 'trash' }),
      btn('stashApply', one.id, 'Bring back, keep stash', { cls: 'ghost', ...off }),
      btn('stashPop', one.id, 'Bring back', { cls: 'primary', ...off }),
    ),
  );
  return { kids: [], map: (model, world) => split(list, head, mapBox(model, world)) };
}

export function keptTab() {
  const { kept } = fam();
  const lock = locked(place()) || Boolean(work().merge);
  const rows = kept.map((one) =>
    h(
      'div',
      { class: 'g-row' },
      h(
        'div',
        { class: 'g-row-main' },
        h('strong', {}, one.what),
        h(
          'span',
          { class: 'g-row-sub' },
          `${one.why}, ${agoWords(one.at)}. Kept for ${many(Math.max(1, KEEP_DAYS - Math.floor(daysAgo(one.at))), 'more day')}`,
        ),
      ),
      h(
        'span',
        { class: 'g-row-acts' },
        btn('restore', one.id, 'Bring back', { off: lock, why: 'Not possible here now' }),
      ),
    ),
  );
  return {
    kids: [
      h(
        'div',
        { class: 'g-bar' },
        h(
          'p',
          { class: 'g-dim' },
          'Before Delamain discards, deletes or rewrites something, it saves a copy here, in this repo on this PC.',
        ),
        btn('lossSheet', '', 'What can lose work', { cls: 'ghost', mark: 'security' }),
      ),
      h(
        'div',
        { class: 'g-files g-wide', 'data-scroll': 'kept' },
        ...(rows.length > 0
          ? rows
          : [empty('security', 'No kept copy', `Nothing was discarded in the last ${KEEP_DAYS} days.`)]),
      ),
    ],
  };
}

export const placeMark = (p, size, slot) => {
  if (p.agent) {
    return orbOf(p, size, slot);
  }
  return icon({ submodule: 'package', worktree: 'worktree' }[p.kind] ?? 'repo');
};
