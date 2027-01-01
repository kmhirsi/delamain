import { h, icon } from '../../shell/dom.mjs';
import { orbOf } from './git-orbs.mjs';
import { ago, btn, many, sizeWords, small } from './git-parts.mjs';
import { D, S, isLoud, linksOf, mbOf, phone, place, places, sharing, sumOf, unusedMb, verdicts } from './git-state.mjs';

export const SORTS = {
  safe: ['Safe to remove', 'pass', 'green', 'Merged, nothing uncommitted, nobody uses it'],
  look: ['Look first', 'eye', 'amber', 'Holds work that is nowhere else, or is not merged'],
  use: ['In use', 'lock', 'blue', 'Never offered for removal'],
};
const WIDE = 1000;
const ROWS = 200;

export function squarify(items, room) {
  const out = [];
  let rest = items.toSorted((a, b) => b.v - a.v);
  let { x, y, w, h: high } = room;
  let left = rest.reduce((sum, one) => sum + one.v, 0);
  while (rest.length > 0) {
    const side = Math.min(w, high);
    const area = w * high;
    const row = [];
    let sum = 0;
    let best = Infinity;
    for (const it of rest) {
      const next = ((sum + it.v) / left) * area;
      const worst = Math.max(
        ...[...row, it].map((one) => {
          const own = (one.v / left) * area;
          return Math.max((side * side * own) / (next * next), (next * next) / (side * side * own));
        }),
      );
      if (worst > best) {
        break;
      }
      best = worst;
      row.push(it);
      sum += it.v;
    }
    const thick = ((sum / left) * area) / side;
    let along = 0;
    for (const it of row) {
      const long = (it.v / sum) * side;
      out.push(w >= high ? { it, x, y: y + along, w: thick, h: long } : { it, x: x + along, y, w: long, h: thick });
      along += long;
    }
    if (w >= high) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      high -= thick;
    }
    left -= sum;
    rest = rest.slice(row.length);
  }
  return out;
}

const treeOf = (one) => (one.place ? (places().find((p) => p.id === one.place) ?? null) : null);
const picked = (one) => S.picks.includes(one.id);

function markOf(one, tree) {
  if (!tree) {
    return 'branch';
  }
  if (tree.gone) {
    return 'ghost';
  }
  return tree.kind === 'main' ? 'repo' : 'worktree';
}

function pressOf(one, tree) {
  if (one.shared) {
    return ['none', ''];
  }
  if (one.sort !== 'use') {
    return ['pickClean', one.id];
  }
  return [tree?.agent ? 'agent' : 'place', one.place];
}

function tile(t, high) {
  const { one } = t.it;
  const tree = treeOf(one);
  const on = picked(one);
  const [act, arg] = pressOf(one, tree);
  const links = one.shared ? 'counted once' : linksOf(one.place) > 0 ? 'shares packages' : '';
  return h(
    'button',
    {
      type: 'button',
      class: 'g-tm',
      'data-sort': one.sort,
      'data-act': act,
      'data-arg': arg,
      'aria-pressed': on ? 'true' : null,
      'data-small': t.w < 120 || t.h < 74,
      'data-low': t.h < 95,
      'data-tiny': phone() && t.w < 150,
      title: `${one.name}, ${sizeWords(one.mb)}\n${one.why}`,
      style: `left:${t.x / 10}%;top:${(t.y / high) * 100}%;width:${t.w / 10}%;height:${(t.h / high) * 100}%`,
    },
    h(
      'span',
      { class: 'g-tm-in' },
      tree?.agent ? orbOf(tree, 24, 'tile') : icon(one.shared ? 'package' : markOf(one, tree)),
      h('b', {}, one.name),
      h('em', {}, sizeWords(one.mb)),
      links ? h('small', {}, icon('link'), links) : null,
    ),
    on ? h('i', { class: 'g-tm-on' }, icon('pass')) : null,
  );
}

function treeMap(list) {
  const shared = D.disk.shared ?? { n: 0, mb: 0 };
  const high = phone() ? 900 : 640;
  const sized = list.map((one) => Object.assign({}, one, { mb: mbOf(one) })).filter((one) => one.mb > 0);
  const tiles =
    shared.n > 0
      ? [
          ...sized,
          {
            id: 'shared',
            name: 'Shared packages',
            mb: shared.mb,
            sort: 'use',
            shared: true,
            why: `The packages that ${many(sharing(), 'worktree')} share through links. Counted once`,
          },
        ]
      : sized;
  const all = tiles.reduce((sum, one) => sum + one.mb, 0);
  const groups = Object.keys(SORTS).flatMap((key) => {
    const own = tiles.filter((one) => one.sort === key);
    const mb = own.reduce((sum, one) => sum + one.mb, 0);
    return own.length > 0 ? [{ key, own, mb, v: Math.max(mb, all * 0.12) }] : [];
  });
  const kids = squarify(groups, { x: 0, y: 0, w: WIDE, h: high }).flatMap((g) => {
    const { key, own, mb } = g.it;
    const [word, mark, tone] = SORTS[key];
    const head = phone() ? 84 : 34;
    const inner = squarify(
      own.map((one) => ({ v: Math.max(one.mb, all * 0.011), one })),
      { x: g.x + 4, y: g.y + head, w: g.w - 8, h: Math.max(10, g.h - head - 4) },
    );
    const zone = [
      h(
        'div',
        {
          class: 'g-tm-zone',
          'data-sort': key,
          style: `left:${g.x / 10}%;top:${(g.y / high) * 100}%;width:${g.w / 10}%;height:${(g.h / high) * 100}%`,
        },
        h('h3', { class: `c-${tone}` }, icon(mark), h('span', {}, word), h('b', {}, sizeWords(mb))),
      ),
    ];
    return zone.concat(inner.map((t) => tile(t, high)));
  });
  return h('div', { class: 'g-tm-box', style: `--ratio:${WIDE}/${high}` }, ...kids);
}

function rowSize(one, tree) {
  if (!tree) {
    return 'branch';
  }
  if (tree.gone) {
    return 'gone';
  }
  const known = D.disk?.sizes[one.place];
  return known ? sizeWords(known.mb) : '…';
}

function cleanRow(one) {
  const tree = treeOf(one);
  const on = picked(one);
  return h(
    'div',
    { class: 'g-cl-row', 'data-sort': one.sort, 'data-on': on },
    h(
      'label',
      {},
      one.sort === 'use'
        ? h('i', { class: 'c-blue', title: 'In use, never offered' }, icon('lock'))
        : h('input', {
            type: 'checkbox',
            'data-act': 'pickClean',
            'data-arg': one.id,
            checked: on,
            'aria-label': `Remove ${one.name}`,
          }),
      tree?.agent ? orbOf(tree, 20, 'clean') : icon(markOf(one, tree)),
      h(
        'span',
        { class: 'g-cl-name' },
        h('strong', {}, one.name),
        tree && one.branch ? h('small', { class: 'mono' }, icon('branch'), one.branch) : null,
      ),
    ),
    h('b', { class: 'g-cl-size' }, rowSize(one, tree)),
    h('p', {}, `${one.why}.`),
    one.sort === 'look'
      ? btn(tree ? 'place' : 'cmpWith', tree ? tree.id : one.name, 'See it', { cls: 'ghost', mark: 'eye' })
      : null,
  );
}

function group(key, list) {
  const rows = list.filter((one) => one.sort === key).toSorted((a, b) => mbOf(b) - mbOf(a));
  const [word, mark, tone, tip] = SORTS[key];
  return rows.length > 0
    ? h(
        'section',
        { class: 'g-cl-group' },
        h(
          'header',
          { class: `c-${tone}` },
          icon(mark),
          h('h3', {}, word),
          h('span', { class: 'g-count' }, String(rows.length)),
          h('small', {}, tip),
        ),
        ...rows.slice(0, ROWS).map(cleanRow),
        rows.length > ROWS ? h('p', { class: 'g-dim' }, `and ${rows.length - ROWS} more`) : null,
      )
    : null;
}

export const freeGb = () => (D.disk?.free ? sizeWords(D.disk.free) : null);

function headOf(list) {
  const { disk } = D;
  const loud = isLoud();
  const all = sumOf(list) + (disk?.shared?.mb ?? 0);
  const measuring = !disk || disk.measuring;
  return h(
    'header',
    { class: 'g-cu-head' },
    h(
      'div',
      {},
      h('b', { class: 'g-cu-big' }, sizeWords(sumOf(list.filter((one) => one.sort === 'safe')))),
      h('span', {}, `can be freed safely, of ${sizeWords(all)} that this repo takes`),
    ),
    freeGb()
      ? h('span', { class: `g-cu-disk ${loud ? 'c-red' : ''}`.trim() }, icon('disk'), `${freeGb()} free on this disk`)
      : null,
    measuring
      ? h('span', { class: 'g-dim' }, h('span', { class: 'spinner' }), 'Measuring in the background')
      : h('span', { class: 'g-dim' }, ago(disk.at) === 'now' ? 'Measured just now' : `Measured ${ago(disk.at)} ago`),
    small('measure', '', 'refresh', 'Measure again, in the background', {
      off: Boolean(measuring),
      why: 'Measuring already',
    }),
  );
}

function footOf(list) {
  const chosen = list.filter((one) => picked(one) && one.sort !== 'use');
  const safe = list.filter((one) => one.sort === 'safe').length;
  return h(
    'footer',
    { class: 'g-cu-foot' },
    ...(chosen.length > 0
      ? [
          h('p', {}, `${many(chosen.length, 'item')} chosen: `, h('b', {}, sizeWords(sumOf(chosen)))),
          btn('pickNone', '', 'None', { cls: 'ghost' }),
          btn('previewClean', '', 'See what goes', { cls: 'primary', mark: 'eye' }),
        ]
      : [
          h('p', {}, 'Nothing is removed by itself.'),
          btn('pickSafe', '', safe > 0 ? `Choose the ${safe} safe ones` : 'Nothing safe to remove', {
            mark: 'pass',
            off: safe === 0,
            why: 'None is safe to remove',
          }),
        ]),
  );
}

export function cleanupTab() {
  if (!D.trees) {
    return h('div', { class: 'g-empty' }, h('p', {}, h('span', { class: 'spinner' }), 'Looking at each worktree…'));
  }
  const list = verdicts();
  return h(
    'div',
    { class: 'g-cu' },
    h(
      'div',
      { class: 'g-cu-main' },
      headOf(list),
      D.disk && Object.keys(D.disk.sizes ?? {}).length > 0
        ? treeMap(list)
        : h('p', { class: 'g-dim' }, h('span', { class: 'spinner' }), 'The sizes show here once they are measured.'),
      h(
        'p',
        { class: 'g-dim g-cu-note' },
        icon('link'),
        'The size of a tile is its own space on disk. A link to the shared packages counts for nothing in the folder that holds it.',
      ),
    ),
    h(
      'aside',
      { class: 'g-cu-side' },
      h('div', { class: 'g-files', 'data-scroll': 'clean' }, ...['safe', 'look', 'use'].map((key) => group(key, list))),
      footOf(list),
    ),
  );
}

export const unusedCount = () => (place()?.fam === 'main' ? verdicts().filter((one) => one.sort !== 'use').length : 0);

export function loudWords() {
  const safe = verdicts().filter((one) => one.sort === 'safe').length;
  return {
    title: `Unused worktrees take ${sizeWords(unusedMb())}${freeGb() ? `, and this disk has ${freeGb()} left` : ''}`,
    text: safe > 0 ? `${many(safe, 'item')} can go without a loss.` : 'Look at each before it goes.',
  };
}
