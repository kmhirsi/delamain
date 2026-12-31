import { h, icon, s } from '../../shell/dom.mjs';
import { tierClass } from '../../shell/marks.mjs';
import { FAR_HUE, lineModel, loose } from './git-lines.mjs';
import { orbButton } from './git-orbs.mjs';
import { agoWords, btn, daysAgo, many, sizeWords } from './git-parts.mjs';
import { D, S, agentState, ab, filesOf, place, phone, staleHead } from './git-state.mjs';

const EVER = 1e9;
const FLAGS = 3;

const curve = (x0, y0, x1, y1) => {
  const k = Math.min(Math.abs(x1 - x0) * 0.7, 44);
  return `M${x0} ${y0}C${x0 + k} ${y0} ${x1 - k} ${y1} ${x1} ${y1}`;
};
const at = (x, y, more = '') => `left:${x}px;top:${y}px;${more}`;
const hue = (name) => `var(${name})`;

export const diverge = ({ a, b }, main) =>
  h(
    'span',
    { class: 'g-dv', title: `${b} behind ${main}, ${a} ahead of it` },
    h('i', { class: 'g-dv-b' }, `${b} behind`),
    h(
      'span',
      { class: 'g-dv-bar' },
      h('u', { style: `width:${Math.min(b, 8) * 4}px` }),
      h('s', {}),
      h('u', { style: `width:${Math.min(a, 8) * 4}px` }),
    ),
    h('i', { class: 'g-dv-a' }, `${a} ahead`),
  );

const fact = (title, mark, words = '', tone = '') =>
  h('span', { title, class: tone || null }, icon(mark), words || null);

function syncFact({ f }, line) {
  const head = f.heads[line.name];
  const x = line.sync;
  if (x && (x.a || x.b)) {
    const words = [x.a ? `↑${x.a}` : '', x.b ? `↓${x.b}` : ''].filter(Boolean).join(' ');
    return fact(`${x.a} to push, ${x.b} to pull`, 'cloud', words);
  }
  if (!head) {
    return null;
  }
  if (head.gone) {
    return fact('Its branch on origin is gone', 'cloudoff');
  }
  if (x) {
    return fact('Level with origin', 'cloudok');
  }
  return f.remote && line.kind === 'mine' ? fact('Only on this PC', 'laptop') : null;
}

function aloneFact(m, line, here) {
  const head = m.f.heads[line.name];
  if (phone() && here) {
    return null;
  }
  if (line.old && head?.landed) {
    return fact('Merged', 'merge', 'merged', 'c-green');
  }
  if (!head?.main) {
    return fact('Commits that are on this line only', 'commit', `${many(line.count, 'commit')} alone`);
  }
  return line.old || phone()
    ? fact('Commits that are nowhere else', 'commit', `${many(head.main.a, 'commit')} alone`)
    : diverge(head.main, m.main);
}

function folderFact({ p }, line) {
  if (!line.q || line.q.id === p.id) {
    return null;
  }
  if (line.q.agent) {
    const [word, tone] = agentState(line.q);
    return h('span', { class: `c-${tone}` }, word);
  }
  const mb = D.disk?.sizes[line.q.id]?.mb;
  const size = mb === undefined ? '' : sizeWords(mb);
  return fact(`Checked out in ${line.q.name}${size ? `, ${size}` : ''}`, 'worktree', line.old ? size : '');
}

const MARK = { loose: 'pin', runner: 'nav-agents', remote: 'cloud' };
const youAreHere = () => h('span', { class: 'g-ln-here' }, icon('pin'), 'You are here');

function mainButton(name, title, ...kids) {
  return h(
    'button',
    { type: 'button', class: 'g-ln-main', 'data-act': 'line', 'data-arg': name, title },
    h('strong', {}, name),
    h('span', { class: 'g-ln-facts' }, ...kids),
  );
}

function lineCard(m, line) {
  const here = line.name === m.p.branch || line.kind === 'loose';
  const msg = m.f.heads[line.name]?.msg ?? m.f.remotes[line.name]?.msg ?? m.at.get(line.tip)?.msg ?? '';
  return h(
    'div',
    {
      class: 'g-ln',
      'data-line': line.name,
      'data-kind': line.kind,
      'data-here': here,
      'data-pick': [S.cmp?.a, S.cmp?.b].includes(line.name),
      'data-dim': line.dim,
      style: at(line.xc, line.y, `width:${line.x2 - line.xc}px;--hue:${hue(line.hue)}`),
    },
    line.q?.agent
      ? orbButton(line.q, phone() ? 36 : 42, 'line')
      : h('span', { class: 'g-ln-mark' }, icon(line.old ? 'moon' : (MARK[line.kind] ?? 'branch'))),
    mainButton(
      line.name,
      `${line.name}: ${msg}\nPress for its acts, or drag it onto another line`,
      here ? youAreHere() : null,
      aloneFact(m, line, here),
      syncFact(m, line),
      folderFact(m, line),
    ),
  );
}

function mainCard(m, landing) {
  const x = ab(m.f, m.main);
  const here = m.p.branch === m.main;
  let sync = fact('Only on this PC', 'laptop', 'only here');
  if (x?.b) {
    const words = `${x.a ? `↑${x.a} ` : ''}↓${x.b} yours is behind`;
    sync = fact(`Your ${m.main} is ${x.b} behind origin`, 'cloud', words, 'c-amber');
  } else if (x) {
    sync = fact(x.a ? `${x.a} to push` : 'Level with origin', x.a ? 'cloud' : 'cloudok', x.a ? `↑${x.a}` : 'level');
  }
  return h(
    'div',
    {
      class: 'g-ln g-ln-main-card',
      'data-line': m.main,
      'data-here': here,
      'data-pick': [S.cmp?.a, S.cmp?.b].includes(m.main),
      style: at(landing, m.y0, '--hue:var(--text)'),
    },
    h('span', { class: 'g-ln-mark' }, icon('trunk')),
    mainButton(m.main, m.main, here ? youAreHere() : null, sync),
  );
}

const path = (d, tone, cls = '', width = 3.5) =>
  s('path', { d, class: cls.trim(), style: `stroke:${hue(tone)};stroke-width:${width}` });

function drawLine(m, line, out) {
  const { X, p } = m;
  const now = line.name === p.branch;
  const cls = [line.old ? 'g-ln-old' : '', line.dim ? 'g-ln-dim' : '', now ? 'g-ln-now' : ''].filter(Boolean).join(' ');
  const width = now ? 5.5 : line.old ? 3 : 4;
  const first = line.own.length > 0 ? X(line.own[0]) : line.x1;
  const from = line.from ? m.yOf(line.from) : m.y0;
  out.paths.push(path(`${curve(line.x0, from, first, line.y)}H${line.x1}`, line.hue, cls, width));
  if (line.dirty > 0) {
    const words = `${many(line.dirty, 'file')} not committed`;
    out.paths.push(path(`M${line.x1} ${line.y}H${line.xe - 20}`, line.hue, `${cls} g-ln-open`, width));
    out.marks.push(
      btn('place', line.q.id, String(line.dirty), {
        cls: line.old ? 'g-ln-work g-is-old' : 'g-ln-work',
        mark: 'pencil',
        title: words,
        props: {
          style: at(line.xe - 6, line.y, `--hue:${hue(line.hue)}`),
          'aria-label': `${words} on ${line.name}`,
        },
      }),
    );
  } else if (line.own.length === 0) {
    out.dots.push(
      s('circle', { cx: line.x1, cy: line.y, r: 5, class: `g-ring ${cls}`, style: `stroke:${hue(line.hue)}` }),
    );
  }
  const toPush = line.old ? 0 : Math.min(line.sync?.a ?? 0, line.own.length);
  if (toPush > 0) {
    const start = X(line.own.at(-toPush)) - 6;
    out.paths.push(
      s('path', { d: `M${start} ${line.y - 11}V${line.y - 15}H${line.x1 + 6}V${line.y - 11}`, class: 'g-ln-brace' }),
    );
    out.marks.push(
      h(
        'span',
        { class: 'g-ln-push', style: at((start + line.x1) / 2, line.y - 23), title: `${line.sync.a} to push` },
        `↑${line.sync.a} to push`,
      ),
    );
  }
  out.cards.push(lineCard(m, line));
}

function drawAhead(m, line, out) {
  const { X, yOf } = m;
  if (line.own.length === 0) {
    return;
  }
  const y = yOf(line.tip);
  const start = line.from ? [X(line.from), yOf(line.from)] : [6, y];
  out.paths.push(path(`${curve(...start, X(line.own[0]), y)}H${X(line.tip)}`, FAR_HUE, 'g-ln-far', 3));
  out.marks.push(
    h(
      'span',
      { class: 'g-ln-origin', style: at(X(line.tip) + 10, y), title: `On ${line.name}, not here yet` },
      icon('cloud'),
      `↓${line.count}`,
    ),
  );
}

function drawCommits(m, out) {
  const { X, yOf, owner, byName } = m;
  const shown = new Set(m.byAge.map((one) => one.sha));
  for (const c of m.byAge) {
    const line = byName.get(owner.get(c.sha));
    const [x, y] = [X(c.sha), yOf(c.sha)];
    const tone = hue(line.kind === 'ahead' ? FAR_HUE : line.hue);
    const old = line.old ? 'g-ln-old' : '';
    const merge = c.p.length > 1;
    for (const sha of c.p.slice(1).filter((one) => shown.has(one))) {
      const from = byName.get(owner.get(sha));
      out.paths.push(path(curve(X(sha), yOf(sha), x, y), from.hue, `${from.old ? 'g-ln-old ' : ''}g-ln-join`, 3));
    }
    out.dots.push(
      merge
        ? s('rect', {
            x: x - 5,
            y: y - 5,
            width: 10,
            height: 10,
            rx: 1.5,
            transform: `rotate(45 ${x} ${y})`,
            class: `g-ring ${old}`,
            style: `stroke:${tone}`,
          })
        : s('circle', {
            cx: x,
            cy: y,
            r: line.kind === 'base' ? 5.5 : 5,
            class: `g-dot-in ${old}`,
            style: `fill:${tone}`,
          }),
    );
    out.hits.push(
      h('button', {
        type: 'button',
        class: 'g-ln-dot',
        'data-act': 'dot',
        'data-arg': c.sha,
        style: at(x, y),
        title: `${c.msg}\n${c.who}, ${agoWords(c.t)}${merge ? '. A merge' : ''}`,
        'aria-label': `${c.msg}, ${agoWords(c.t)}`,
      }),
    );
  }
}

const FLAG = { tag: 'tagMenu', cloud: 'remoteMenu' };

function drawFlags(m, out) {
  const { X } = m;
  const flags = [
    ...m.tags.map(([name, one]) => [name, one.tip, 'tag']),
    ...m.lines
      .filter((line) => line.kind === 'mark')
      .map((line) => [line.name, line.tip, line.far ? 'cloud' : staleHead(line.name) ? 'moon' : 'branch']),
  ];
  const seen = new Map();
  for (const [name, tip, mark] of flags) {
    const y = m.yOf(tip);
    const side = mark === 'tag' ? 'up' : 'down';
    const key = `${tip}${side}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    if (k === FLAGS) {
      out.marks.push(
        btn('lines', 'list', 'more in the list', {
          cls: 'g-ln-flag',
          mark: 'list',
          props: { style: at(X(tip), side === 'up' ? y - 32 - k * 24 : y + 30 + k * 24) },
        }),
      );
    }
    if (k < FLAGS) {
      out.marks.push(
        h(
          'button',
          {
            type: 'button',
            class: 'g-ln-flag',
            'data-kind': mark,
            'data-act': FLAG[mark] ?? 'line',
            'data-arg': name,
            'data-line': FLAG[mark] ? null : name,
            style: at(X(tip), side === 'up' ? y - 32 - k * 24 : y + 30 + k * 24),
            title: name,
          },
          icon(mark),
          h('span', {}, name),
        ),
      );
      const to = side === 'up' ? y - 24 : y + 22 + k * 24;
      out.paths.push(s('path', { d: `M${X(tip)} ${y}V${to}`, class: 'g-ln-stem' }));
    }
  }
}

function ghostOf(m) {
  const head = S.dock?.kind === 'merge' ? m.f.heads[S.dock.name] : null;
  if (!head || !m.p.branch) {
    return [];
  }
  const { X } = m;
  const yFor = (name) => m.byName.get(name)?.y ?? m.y0;
  const mine = m.f.heads[m.p.branch].tip;
  const [y, from] = [yFor(m.p.branch), yFor(S.dock.name)];
  const x = Math.max(X(mine), X(head.tip)) + 34;
  return [
    s('path', { d: `M${X(mine)} ${y}H${x}`, class: 'g-ln-ghost' }),
    s('path', { d: curve(X(head.tip), from, x, y), class: 'g-ln-ghost' }),
    s('rect', {
      x: x - 7,
      y: y - 7,
      width: 14,
      height: 14,
      rx: 2,
      transform: `rotate(45 ${x} ${y})`,
      class: 'g-ln-ghost-dot',
    }),
  ];
}

function whenWords(t) {
  const days = daysAgo(t);
  const steps = [
    [1 / 24, 'Last hour'],
    [1, 'Today'],
    [2, 'Yesterday'],
    [7, 'This week'],
    [21, 'Some weeks ago'],
  ];
  return steps.find(([most]) => days < most)?.[1] ?? 'Older';
}

function ticksOf(m) {
  const ticks = [];
  for (const one of m.byAge) {
    const words = whenWords(one.t);
    if (words !== ticks.at(-1)?.words) {
      ticks.push({ x: m.X(one.sha) - m.step / 2, words });
    }
  }
  return ticks;
}

const timeOf = (ticks) =>
  h(
    'div',
    { class: 'g-ln-time' },
    ...ticks.map(({ x, words }, i) =>
      (ticks[i + 1]?.x ?? EVER) - x < words.length * 6 ? null : h('span', { style: `left:${x + 6}px` }, words),
    ),
  );

const topOf = (list) => Math.min(...list.map((line) => line.y));

const caption = (where, mark, ...words) => h('span', { class: 'g-ln-cap', style: where }, icon(mark), ...words);

function captionsOf(m) {
  const zone = (name) => m.lines.filter((line) => line.zone === name);
  const [up, team, old] = [zone('up'), zone('swarm'), zone('old')];
  return [
    up.length > 0 ? caption(at(10, topOf(up) - 40), 'user', 'Yours') : null,
    team.length > 0
      ? caption(at(Math.min(...team.map((line) => line.xc)) + 34, m.y0 + 42), 'nav-agents', 'Agents')
      : null,
    old.length > 0
      ? caption(
          at(10, m.y0 + 34),
          'moon',
          'Not used any more',
          btn('tab', 'cleanup', 'Clean up', { cls: 'ghost', mark: 'broom' }),
        )
      : null,
  ];
}

const tierOf = (q) => tierClass((D.app?.hive?.agents ?? []).find((one) => one.ticket === q.agent.ticket)?.model ?? '');

export function linesPicture(f) {
  const m = lineModel(
    f,
    { ...place(), at: D.view.work.at },
    {
      phone: phone(),
      dirtyOf: (id) => filesOf(id)?.length ?? 0,
      tierOf,
    },
  );
  const out = { paths: [], dots: [], hits: [], marks: [], cards: [] };
  const { X, y0 } = m;
  const mine = X(f.heads[m.main]?.tip ?? m.baseTip);
  const end = X(m.baseTip);
  const landing = Math.max(m.end, end) + 14;
  out.paths.push(path(`M10 ${y0}H${mine}`, '--text', 'g-ln-base', 7));
  if (end > mine) {
    out.paths.push(path(`M${mine} ${y0}H${end}`, '--text', 'g-ln-base g-ln-far', 7));
  }
  out.paths.push(path(`M${end} ${y0}H${landing}`, '--text', 'g-ln-rest', 2));
  for (const line of m.lines) {
    if (line.zone) {
      drawLine(m, line, out);
    } else if (line.kind === 'ahead') {
      drawAhead(m, line, out);
    }
  }
  drawCommits(m, out);
  drawFlags(m, out);
  if (m.main !== loose) {
    out.cards.push(mainCard(m, landing));
  }
  const ticks = ticksOf(m);
  const wide = Math.max(m.wide, landing + 240);
  return {
    m: Object.assign(m, { wide }),
    kids: [
      s(
        'svg',
        { class: 'g-ln-svg', width: wide, height: m.high, 'aria-hidden': 'true' },
        ...ticks.map(({ x }) => s('path', { d: `M${x} 26V${m.high}`, class: 'g-ln-tick' })),
        ...out.paths,
        ...out.dots,
        ...ghostOf(m),
      ),
      timeOf(ticks),
      ...captionsOf(m),
      ...out.hits,
      ...out.marks,
      ...out.cards,
    ],
  };
}
