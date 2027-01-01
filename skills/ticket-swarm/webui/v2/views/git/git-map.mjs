import { h, icon, s } from '../../shell/dom.mjs';
import { drawer } from './git-files.mjs';
import { fileBox } from './git-file-box.mjs';
import { STATE, base, btn, logoFor, many, nums, small, stateIcon } from './git-parts.mjs';
import { S, files, locked, phone, place, work } from './git-state.mjs';
import { orbOf } from './git-orbs.mjs';
import { mapNow } from './git-world.mjs';

const MARKS = 160;
const DOT = { least: 19, more: 13, by: 1.3 };

function markOf(model, one, can) {
  const { word, mark } = STATE[one.state];
  const r = Math.round(DOT.least + Math.min(DOT.more, Math.sqrt(one.add + one.del) * DOT.by));
  const full = one.state === 'staged';
  const name = base(one.path);
  return h(
    'div',
    {
      class: 'g-mk',
      'data-path': one.path,
      'data-st': one.state,
      'data-on': S.box === one.path,
      'data-dim': Boolean(S.only && S.only !== one.state),
      style: `--r:${r}px`,
    },
    h(
      'button',
      {
        type: 'button',
        class: 'g-mk-dot',
        'data-act': 'mark',
        'data-arg': one.path,
        title: `${one.path}\n${word}, +${one.add} −${one.del}`,
        'aria-label': `${name}, ${word}, ${one.add} lines added, ${one.del} removed`,
      },
      icon(mark),
    ),
    h(
      'span',
      { class: 'g-mk-tag' },
      h(
        'button',
        {
          type: 'button',
          class: 'g-mk-name',
          tabindex: '-1',
          'data-act': 'mark',
          'data-arg': one.path,
          title: one.path,
        },
        logoFor(one.path),
        h('b', {}, name),
        nums(one),
      ),
      can && one.state !== 'clash'
        ? small(full ? 'unstage' : 'stage', one.path, full ? 'less' : 'plus', `${full ? 'Unstage' : 'Stage'} ${name}`, {
            cls: 'g-mk-act',
          })
        : null,
    ),
  );
}

export function partCounts(model, world) {
  const at = new Map(model.files.map((x) => [x.path, x]));
  return world.parts
    .map((part) => ({
      part,
      own: part.areas.flatMap((area) => area.files.map((x) => at.get(x.path)).filter(Boolean)),
    }))
    .filter(({ own }) => own.length > 0);
}

function partChip({ part, own }, can) {
  const left = own.filter((x) => !['staged', 'clash'].includes(x.state));
  const all = own.length === 1 ? 'it' : `all ${own.length}`;
  let inside = h('span', { class: 'g-pt-n' }, many(own.length, 'file'));
  if (can && left.length > 0) {
    inside = btn('stagePart', part.name, `Stage ${left.length === own.length ? all : `${left.length} more`}`, {
      mark: 'plus',
      title: `Stage every changed file of ${part.name}`,
    });
  } else if (can && own.some((x) => x.state === 'staged')) {
    inside = btn('unstagePart', part.name, 'All staged', {
      cls: 'ghost',
      mark: 'staged',
      title: `Unstage ${part.name}`,
    });
  }
  return h('div', { class: 'g-pt', 'data-part': part.name }, inside);
}

const chipWords = (key) => (key === 'a' || key === 'b' ? `only on ${S.cmp?.[key] ?? 'one side'}` : STATE[key].word);

const mapChip = (act, arg, on, title, ...kids) =>
  h(
    'button',
    { type: 'button', class: 'g-sc', 'data-act': act, 'data-arg': arg, 'aria-pressed': String(on), title },
    ...kids,
  );
const word = (words) => h('span', {}, words);
const total = (list) => h('b', {}, String(list.length));

function stateChips(model) {
  const counts = Map.groupBy(model.files, (x) => x.state);
  return Object.keys(STATE)
    .filter((key) => counts.has(key))
    .map((key) =>
      mapChip(
        'onlyState',
        key,
        S.only === key,
        S.only === key ? 'Show all' : `Show only these: ${chipWords(key)}`,
        stateIcon(key),
        total(counts.get(key)),
        word(chipWords(key)),
      ),
    );
}

const areaChips = (counts) =>
  counts
    .toSorted((a, b) => b.own.length - a.own.length)
    .map(({ part, own }) =>
      mapChip('toPart', part.name, S.part === part.name, null, icon('layers'), word(part.name), total(own)),
    );

export const zoomBox = () =>
  h(
    'div',
    { class: 'g-zoom', role: 'group', 'aria-label': 'Zoom' },
    small('zoom', 'in', 'plus', 'Closer (+)'),
    h('output', {}, '100%'),
    small('zoom', 'out', 'less', 'Further (-)'),
    small('zoom', 'fit', 'fit', 'Show all (0)'),
  );

function noteOf(model, world) {
  if (model.error) {
    return h('p', { class: 'g-map-note c-red', role: 'alert' }, icon('need'), model.error);
  }
  if (model.waits) {
    return h('p', { class: 'g-map-note' }, h('span', { class: 'spinner' }), 'Reading the changes…');
  }
  if (world) {
    return null;
  }
  const { error = '', map = null } = mapNow() ?? {};
  if (error) {
    return h('p', { class: 'g-map-note c-red', role: 'alert' }, icon('need'), error);
  }
  return map
    ? h('p', { class: 'g-map-note' }, 'This repo has no file to draw on a map yet.')
    : h('p', { class: 'g-map-note' }, h('span', { class: 'spinner' }), 'Drawing the map of this repo…');
}

export function mapBox(model, world, { over = null } = {}) {
  const can = model.mode === 'changes' && !locked(place()) && !work().merge;
  const drawn = new Set(
    (world?.parts ?? []).flatMap((part) => part.areas.flatMap((area) => area.files.map((x) => x.path))),
  );
  const on = model.files.filter((x) => drawn.has(x.path));
  const off = model.files.filter((x) => !drawn.has(x.path));
  const counts = world ? partCounts(model, world) : [];
  const box = fileBox(model);
  const list = S.drawer && model.mode === 'changes';
  const marked = on.length > MARKS ? on.toSorted((a, b) => b.add + b.del - a.add - a.del).slice(0, MARKS) : on;
  const orb = model.mode === 'changes' && place().agent && files().length > 0;
  return h(
    'div',
    {
      class: 'g-mp',
      'data-mode': model.mode,
      'data-box': Boolean(box),
      'data-drawer': list,
      tabindex: '0',
      role: 'group',
      'aria-label': `Map of the repo. ${many(model.files.length, 'changed file')}. N and P go through them.`,
    },
    h('div', { class: 'g-mp-slot' }),
    s(
      'svg',
      { class: 'g-mp-wire', 'aria-hidden': 'true' },
      s('path', { class: 'g-w-back' }),
      s('path', { class: 'g-w-front' }),
    ),
    h('div', { class: 'g-mp-parts' }, ...counts.map((one) => partChip(one, can))),
    h(
      'div',
      { class: 'g-mp-marks' },
      ...marked.map((one) => markOf(model, one, can)),
      orb ? h('span', { class: 'g-mp-orb' }, orbOf(place(), 40, 'map')) : null,
    ),
    h(
      'div',
      { class: 'g-mp-top' },
      h(
        'div',
        { class: 'g-mp-chips', 'data-scroll': 'chips' },
        model.mode === 'changes'
          ? btn('drawer', '', h('span', {}, 'List'), {
              mark: 'list',
              cls: 'g-sc',
              title: 'The same files as a list (L)',
              props: { 'aria-pressed': String(S.drawer), 'aria-label': 'List' },
            })
          : null,
        ...stateChips(model),
        ...(phone() ? areaChips(counts) : []),
      ),
      off.length > 0
        ? h(
            'div',
            { class: 'g-mp-off', title: 'These are not files of the map' },
            h('span', {}, icon('package'), 'Off the map'),
            ...off
              .slice(0, 6)
              .map((x) => btn('mark', x.path, [stateIcon(x.state), base(x.path)], { cls: 'g-sc', title: x.path })),
            off.length > 6
              ? btn('drawer', '', `${off.length - 6} more`, { cls: 'g-sc', title: 'Open the list' })
              : null,
          )
        : null,
    ),
    list ? drawer() : null,
    zoomBox(),
    noteOf(model, world),
    over,
    box,
    h('div', { class: 'g-mp-tip', hidden: true }),
  );
}
