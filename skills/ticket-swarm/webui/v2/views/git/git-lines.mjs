import { S, ab, holder, localOf, staleHead } from './git-state.mjs';

export const STEP = { wide: 30, phone: 25 };
export const FAR_HUE = '--grey';
const HUES = ['--purple', '--tier-2', '--green', '--tier-3', '--amber', '--orange'];
const ROW = 57;
const LEFT = 26;
const MOST = { old: 14, mine: 40, own: 12, main: 14, tags: 8 };
const MARKS = new Set(['base', 'mark', 'ahead']);

export const loose = 'Your place';

function chainsOf(f) {
  const at = new Map(f.commits.map((one) => [one.sha, one]));
  const owner = new Map();
  const chain = (tip) => {
    const own = [];
    let sha = tip;
    while (sha && at.has(sha) && !owner.has(sha)) {
      own.push(sha);
      [sha] = at.get(sha).p;
    }
    return { own: own.toReversed(), from: sha && owner.has(sha) ? sha : null };
  };
  return { at, owner, chain };
}

const kindOf = (head, q, old) => {
  if (head.runner) {
    return 'runner';
  }
  if (q?.agent) {
    return 'agent';
  }
  return old ? 'old' : 'mine';
};

function linesOf(f, p) {
  const { at, owner, chain } = chainsOf(f);
  const lines = [];
  const take = (name, tip, more) => {
    const { own, from } = chain(tip);
    own.forEach((sha) => owner.set(sha, name));
    const line = { name, tip, own, from, ...more };
    lines.push(line);
    return line;
  };
  const main = f.heads[f.main] ? f.main : (p.branch ?? Object.keys(f.heads)[0] ?? loose);
  const head = f.heads[main];
  const far = f.remotes[head?.up]?.tip;
  const baseTip = (head?.push?.a > 0 ? null : far) ?? head?.tip ?? p.at;
  take(main, baseTip, { kind: 'base' });
  const rank = ([name, one]) => (one.runner ? 0 : name === p.branch ? 1 : 2);
  const heads = Object.entries(f.heads)
    .filter(([name]) => name !== main)
    .toSorted((a, b) => rank(a) - rank(b) || b[1].t - a[1].t);
  const left = { old: MOST.old, mine: MOST.mine };
  let more = 0;
  for (const [name, one] of heads) {
    const q = holder(name, p);
    const old = staleHead(name);
    const kind = kindOf(one, q, old);
    const zone = old ? 'old' : 'mine';
    if (name !== p.branch && left[zone] === 0) {
      more += 1;
    } else {
      const line = take(name, one.tip, { kind, q, old, up: one.up });
      if (line.own.length === 0 && !q && ['mine', 'old'].includes(kind) && owner.has(one.tip) && name !== p.branch) {
        line.kind = 'mark';
      } else {
        left[zone] = Math.max(0, left[zone] - 1);
      }
    }
  }
  if (!p.branch && p.at && main !== loose) {
    take(loose, p.at, { kind: 'loose', q: p });
  }
  for (const [name, { tip }] of Object.entries(f.remotes)) {
    const local = localOf(f, name);
    const mine = lines.some((one) => one.name === local);
    if (!owner.has(tip) && at.has(tip) && (mine || left.mine > 0)) {
      take(name, tip, { kind: mine ? 'ahead' : 'remote', of: local });
      left.mine -= mine ? 0 : 1;
    } else if (!f.heads[local] && owner.has(tip) && left.mine > 0) {
      lines.push({ name, tip, own: [], from: tip, kind: 'mark', far: true });
      left.mine -= 1;
    } else if (!f.heads[local]) {
      more += 1;
    }
  }
  return { lines, at, owner, main, baseTip, more };
}

function shownCommits(f, { lines, at, owner, main }, p) {
  const keep = new Set([p.at, f.heads[main]?.tip]);
  const tags = Object.entries(f.tags)
    .filter(([, one]) => owner.has(one.tip))
    .slice(0, MOST.tags);
  tags.forEach(([, one]) => keep.add(one.tip));
  for (const line of lines) {
    const last = line.own.slice(line.kind === 'base' ? -MOST.main : -MOST.own);
    [...last, line.tip, line.from].forEach((sha) => keep.add(sha));
  }
  const joined = new Set(lines.filter((one) => one.kind !== 'base').flatMap((one) => one.own));
  for (const one of f.commits) {
    if (owner.has(one.sha) && one.p.slice(1).some((sha) => joined.has(sha) && keep.has(sha))) {
      keep.add(one.sha);
    }
  }
  const byAge = f.commits.filter((one) => keep.has(one.sha) && owner.has(one.sha)).toReversed();
  for (const line of lines) {
    line.count = line.own.length;
    line.own = line.own.filter((sha) => keep.has(sha));
  }
  return { byAge, tags, at };
}

const zoneOf = (line) => {
  if (line.old) {
    return 'old';
  }
  return ['runner', 'agent'].includes(line.kind) ? 'swarm' : 'up';
};

function widthOf(line, p, phone) {
  if (phone) {
    return 250;
  }
  if (line.name === p.branch) {
    return 318;
  }
  return line.kind === 'agent' ? 280 : 250;
}

const isOld = (line) => Number(zoneOf(line) === 'old');

function placeLines(lines, { X, step, phone, p, dirtyOf }) {
  const rows = { up: [], swarm: [] };
  for (const line of lines.toSorted((a, b) => isOld(a) - isOld(b))) {
    if (!MARKS.has(line.kind)) {
      line.zone = zoneOf(line);
      line.x0 = line.from ? X(line.from) : 6;
      line.x1 = line.own.length > 0 ? X(line.own.at(-1)) : line.x0 + step * 1.4;
      line.dirty = line.q ? dirtyOf(line.q.id) : 0;
      line.xe = line.x1 + (line.dirty ? 42 : 0);
      line.xc = line.xe + 16;
      line.x2 = line.xc + widthOf(line, p, phone);
      const list = line.zone === 'up' ? rows.up : rows.swarm;
      let row = list.findIndex((all) => all.every((one) => one.x2 + 10 < line.x0 || line.x2 + 10 < one.x0));
      if (row < 0) {
        row = list.length;
        list.push([]);
      }
      list[row].push(line);
      line.row = row;
    }
  }
  return rows;
}

function hueOf(line, i, p, tierOf) {
  if (line.kind === 'base') {
    return '--text';
  }
  if (line.name === p.branch) {
    return '--blue';
  }
  if (line.kind === 'runner') {
    return '--purple';
  }
  if (line.kind === 'agent') {
    const tier = tierOf(line.q);
    return tier ? `--${tier}` : '--blue';
  }
  return line.old ? '--grey' : HUES[i % HUES.length];
}

export function lineModel(f, p, { phone = false, dirtyOf = () => 0, tierOf = () => null } = {}) {
  const made = linesOf(f, p);
  const { lines, owner, main, baseTip, more } = made;
  const { byAge, tags, at } = shownCommits(f, made, p);
  const step = phone ? STEP.phone : STEP.wide;
  const column = new Map(byAge.map((one, i) => [one.sha, i]));
  const X = (sha) => LEFT + (column.get(sha) ?? 0) * step;
  const rows = placeLines(lines, { X, step, phone, p, dirtyOf });
  const y0 = 46 + (tags.length > 0 ? 22 : 0) + rows.up.length * ROW + 34;
  for (const line of lines.filter((one) => one.zone)) {
    line.y = line.zone === 'up' ? y0 - ROW * (line.row + 1) - 4 : y0 + 94 + ROW * line.row;
  }
  const byName = new Map(lines.map((line) => [line.name, line]));
  const yOf = (sha) => {
    const line = byName.get(owner.get(sha));
    if (!line || line.kind === 'base') {
      return y0;
    }
    return line.kind === 'ahead' ? (byName.get(line.of)?.y ?? y0) + 31 : (line.y ?? y0);
  };
  const find = S.find.trim().toLowerCase();
  lines.forEach((line, i) => {
    line.hue = hueOf(line, i, p, tierOf);
    line.dim = Boolean(find && !line.name.toLowerCase().includes(find));
    line.sync = f.heads[line.name] ? ab(f, line.name) : null;
  });
  const end = byAge.length * step + LEFT;
  return {
    f,
    p,
    lines,
    byAge,
    byName,
    tags,
    at,
    X,
    y0,
    yOf,
    owner,
    main,
    baseTip,
    step,
    rows,
    end,
    more,
    high: Math.max(...lines.map((line) => line.y ?? y0)) + 46 + 24 * 3,
    wide: Math.max(end + 300, ...lines.map((line) => line.x2 ?? 0)) + 14,
  };
}
