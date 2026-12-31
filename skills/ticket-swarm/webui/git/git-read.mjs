import { existsSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { changedMs } from '../../runner/interface-files.mjs';
import { commonDirOf, gitDirOf, limited, line, read, rows, run } from './git-run.mjs';
import { keptOf } from './git-keep.mjs';
import { mainOf, remoteOf } from './git-names.mjs';
import { conflictsOf } from './git-conflict.mjs';
import { countOf } from './git-patch.mjs';
import { between, changesOf, statusOf } from './git-status.mjs';

const COMMITS = 600;
const TAGS = 200;
const STASHES = 60;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const COMMIT = '%H%x00%P%x00%ct%x00%an%x00%s%x01';
const seenLandings = new Map();
const seenStashes = new Map();

const records = (text, end = '\u0001') =>
  text
    .split(end)
    .map((row) => row.replace(/^\r?\n/u, ''))
    .filter(Boolean)
    .map((row) => row.split('\0'));

const numbers = (text) => {
  const [a = 0, b = 0] = String(text ?? '')
    .split(' ')
    .map(Number);
  return { a: a || 0, b: b || 0 };
};

const trackOf = (text) => ({
  a: Number(/ahead (?<n>\d+)/u.exec(text)?.groups.n ?? 0),
  b: Number(/behind (?<n>\d+)/u.exec(text)?.groups.n ?? 0),
});

async function slowHeads(cwd, plain, bases) {
  const format = plain.map((one) => `%(${one})`).join('%00');
  const all = records(await read(cwd, 'for-each-ref', `--format=${format}%01`, 'refs/heads/'));
  const counted = await limited(all, 8, async (row) => {
    const apart = await Promise.all(
      bases.map(async ([, ref]) => line(cwd, 'rev-list', '--left-right', '--count', `${row[1]}...${ref}`)),
    );
    return [...row, ...apart.map((one) => one.replace(/\s+/u, ' '))].join('\0');
  });
  return counted.map((row) => `${row}\u0001`).join('');
}

async function headsOf(cwd, { bases, remote }) {
  const plain = [
    'refname:lstrip=2',
    'objectname',
    'committerdate:unix',
    'authorname',
    'contents:subject',
    'upstream',
    'upstream:track,nobracket',
  ];
  const format = [...plain, ...bases.map(([, ref]) => `ahead-behind:${ref}`)].map((one) => `%(${one})`).join('%00');
  const quick = await read(cwd, 'for-each-ref', `--format=${format}%01`, 'refs/heads/');
  const text = quick || (await slowHeads(cwd, plain, bases));
  return Object.fromEntries(
    records(text).map(([name, tip, t, who, msg, upstream, track, ...apart]) => {
      const up = upstream.replace(/^refs\/remotes\//u, '');
      const own = remote !== null && up === `${remote}/${name}`;
      const landed = bases.find(([base], i) => base !== name && numbers(apart[i]).a === 0)?.[0] ?? null;
      const main = numbers(apart[0]);
      return [
        name,
        {
          tip,
          t: Number(t) * 1000,
          who,
          msg,
          up: own ? up : null,
          gone: own && track === 'gone',
          push: own ? trackOf(track) : null,
          main,
          landed,
        },
      ];
    }),
  );
}

const byName = (text) =>
  Object.fromEntries(
    records(text).map(([name, sha, peeled, t, msg]) => [name, { tip: peeled || sha, t: Number(t) * 1000, msg }]),
  );

async function othersOf(cwd, remote) {
  const format =
    '--format=%(refname:lstrip=2)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)%00%(contents:subject)%01';
  const [far, tags] = await Promise.all([
    remote ? read(cwd, 'for-each-ref', format, `refs/remotes/${remote}/`) : '',
    read(cwd, 'for-each-ref', '--sort=-creatordate', `--count=${TAGS}`, format, 'refs/tags/'),
  ]);
  const remotes = byName(far);
  Reflect.deleteProperty(remotes, `${remote}/HEAD`);
  return { remotes, tags: byName(tags) };
}

async function commitsOf(cwd) {
  const args = [
    'log',
    '--date-order',
    `-n${COMMITS}`,
    `--format=${COMMIT}`,
    'HEAD',
    '--branches',
    '--remotes',
    '--tags',
  ];
  return records(await read(cwd, ...args)).map(([sha, parents, t, who, msg]) => ({
    sha,
    p: parents.split(' ').filter(Boolean),
    t: Number(t) * 1000,
    who,
    msg,
  }));
}

async function stashFiles(cwd, sha) {
  if (!seenStashes.has(sha)) {
    const parents = (await line(cwd, 'rev-parse', `${sha}^@`)).split(/\r?\n/u).filter(Boolean);
    const [changed, fresh] = await Promise.all([
      read(cwd, 'diff', '--name-only', '-z', parents[0], sha),
      parents[2] ? read(cwd, 'ls-tree', '-r', '-z', '--name-only', parents[2]) : '',
    ]);
    seenStashes.set(sha, [...changed.split('\0'), ...fresh.split('\0')].filter(Boolean));
  }
  return seenStashes.get(sha);
}

const LEFT = /^delamain:left:(?<branch>[^:]+): /u;

export async function stashesOf(cwd) {
  const text = await read(cwd, 'stash', 'list', `--format=%H%x00%ct%x00%gs%x01`);
  const all = records(text).slice(0, STASHES);
  return limited(all, 4, async ([sha, t, said]) => {
    const { branch = '', msg = said } = /^(?:WIP on|On) (?<branch>[^:]+): (?<msg>.*)$/u.exec(said)?.groups ?? {};
    const left = LEFT.exec(msg)?.groups.branch ?? null;
    return {
      id: sha,
      t: Number(t) * 1000,
      msg: left ? `Left on ${left}` : msg,
      branch: left ?? branch,
      auto: left !== null,
      n: (await stashFiles(cwd, sha)).length,
    };
  });
}

async function fetchedAt(cwd) {
  const [dir, common] = await Promise.all([gitDirOf(cwd), commonDirOf(cwd)]);
  return Math.max(...[dir, common].map((one) => changedMs(path.join(one, 'FETCH_HEAD')))) || null;
}

export async function refExists(cwd, ref) {
  return (await run(cwd, ['show-ref', '--verify', '--quiet', ref])).code === 0;
}

export async function basesOf(cwd, held = new Map()) {
  const [remote, main] = await Promise.all([remoteOf(cwd), mainOf(cwd)]);
  const wanted = [
    ...(remote ? [[main, `refs/remotes/${remote}/${main}`]] : []),
    [main, `refs/heads/${main}`],
    ...[...held.keys()].map((name) => [name, `refs/heads/${name}`]),
  ];
  const there = await Promise.all(wanted.map(async ([, ref]) => refExists(cwd, ref)));
  const bases = wanted.filter((_, i) => there[i]);
  const newer =
    remote &&
    there[0] &&
    there[1] &&
    (await run(cwd, ['merge-base', '--is-ancestor', wanted[0][1], wanted[1][1]])).code === 0;
  return { remote, main, bases: newer ? [bases[1], bases[0], ...bases.slice(2)] : bases };
}

export async function familyOf(cwd, { held = new Map(), now = Date.now() } = {}) {
  const { remote, main, bases } = await basesOf(cwd, held);
  const [heads, far, commits, stashes, kept, url, fetched] = await Promise.all([
    headsOf(cwd, { bases, remote }),
    othersOf(cwd, remote),
    commitsOf(cwd),
    stashesOf(cwd),
    keptOf(cwd, now),
    remote ? line(cwd, 'remote', 'get-url', remote) : null,
    remote ? fetchedAt(cwd) : null,
  ]);
  for (const [name, feature] of held) {
    if (heads[name]) {
      heads[name].runner = feature;
    }
  }
  if (heads[main]) {
    heads[main].base = true;
  }
  return { remote, url: shownUrl(url), main, heads, ...far, commits, stashes, kept, fetched };
}

export const shownUrl = (url) =>
  url ? url.replace(/^(?<scheme>\w+:\/\/)[^/@]*@/u, '$<scheme>').replace(/\.git$/u, '') : null;

export async function sameAsMerged(cwd, base, tips) {
  const asked = tips.filter((tip) => !seenLandings.has(`${base} ${tip}`));
  if (asked.length > 0) {
    const tree = await line(cwd, 'rev-parse', `${base}^{tree}`);
    const done = await run(cwd, ['merge-tree', '--write-tree', '--stdin', '--name-only', '--no-messages'], {
      input: asked.map((tip) => `${base} ${tip}\n`).join(''),
    });
    const parts = done.out.split('\0');
    let i = 0;
    for (const tip of asked) {
      const [clean, made] = [parts[i], parts[i + 1]];
      i += 2;
      while (i < parts.length && parts[i] !== '') {
        i += 1;
      }
      i += 1;
      seenLandings.set(`${base} ${tip}`, done.code >= 0 && clean === '1' && made === tree);
    }
  }
  return new Set(tips.filter((tip) => seenLandings.get(`${base} ${tip}`)));
}

export async function mergeOf(cwd) {
  const dir = await gitDirOf(cwd);
  const doing = [
    ['MERGE_HEAD', 'merge'],
    ['REVERT_HEAD', 'revert'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['rebase-merge', 'rebase'],
    ['rebase-apply', 'rebase'],
  ].find(([name]) => existsSync(path.join(dir, name)));
  if (!doing) {
    return null;
  }
  const said = doing[1] === 'merge' ? await readFile(path.join(dir, 'MERGE_MSG'), 'utf8').catch(() => '') : '';
  const from = /^Merge (?:remote-tracking )?(?:branch|commit|tag) '(?<name>[^']+)'/u.exec(said)?.groups.name ?? null;
  const theirs = doing[1] === 'merge' ? await line(cwd, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD') : null;
  return {
    kind: doing[1],
    from: from ?? theirs?.slice(0, 7) ?? 'another commit',
    theirs,
    msg: said.split(/\r?\n/u)[0],
  };
}

export async function orphansOf(cwd, sha, others) {
  const text = await read(
    cwd,
    'log',
    '-n',
    '50',
    '--format=%H%x00%s%x01',
    sha,
    '--not',
    '--branches',
    '--remotes',
    '--tags',
    ...others,
  );
  return records(text).map(([id, msg]) => ({ sha: id, msg }));
}

export async function workOf(place) {
  const status = await statusOf(place.path);
  const [files, merge, orphans] = await Promise.all([
    changesOf(place.path, status),
    mergeOf(place.path),
    status.branch || !status.head ? [] : orphansOf(place.path, status.head, []),
  ]);
  const clashes = files.some((x) => x.s === 'C') ? await conflictsOf(place.path, files) : files;
  return {
    branch: status.branch,
    at: status.head,
    files: clashes,
    more: status.more,
    links: status.links,
    merge,
    orphans,
  };
}

export async function touchedOf(place, files) {
  const dir = await gitDirOf(place.path);
  const stats = await limited(files.slice(0, 60), 12, async (file) =>
    lstat(path.join(place.path, file.path)).then(
      (one) => one.mtimeMs,
      () => 0,
    ),
  );
  return Math.max(changedMs(path.join(dir, 'logs', 'HEAD')), changedMs(path.join(dir, 'HEAD')), ...stats);
}

export async function pinOf(place) {
  if (!place.expects || !place.at || place.at === place.expects) {
    return { behind: 0, ahead: 0, missing: false };
  }
  const known = await run(place.path, ['cat-file', '-e', `${place.expects}^{commit}`]);
  if (known.code !== 0) {
    return { behind: 0, ahead: 0, missing: true };
  }
  const text = await line(place.path, 'rev-list', '--left-right', '--count', `${place.at}...${place.expects}`);
  const [ahead, behind] = text.split(/\s+/u).map(Number);
  return { ahead, behind, missing: false };
}

const lettered = { A: 'A', D: 'D', R: 'R', M: 'M', T: 'M', C: 'A' };

export async function filesBetween(cwd, from, to) {
  const [names, side] = await Promise.all([
    read(cwd, 'diff', '--name-status', '-z', '-M', from, to),
    between(cwd, from, to),
  ]);
  const parts = names.split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const letter = parts[i][0];
    const moved = letter === 'R' || letter === 'C';
    const file = parts[i + (moved ? 2 : 1)];
    const count = side.counts.get(file) ?? { add: 0, del: 0 };
    const hunks = (side.patches.get(file)?.hunks ?? []).map((x) => Object.assign(x, { st: false }));
    out.push({
      path: file,
      ...(moved ? { from: parts[i + 1] } : {}),
      s: lettered[letter] ?? 'M',
      hunks,
      add: count.add,
      del: count.del,
      ...(hunks.length === 0 && (count.binary || count.add + count.del > 0) ? { big: true } : {}),
    });
    i += moved ? 1 : 0;
  }
  return out;
}

export async function commitOf(cwd, sha) {
  const [found] = records(await read(cwd, 'log', '-1', `--format=%H%x00%P%x00%ct%x00%an%x00%s%x00%b%x01`, sha));
  if (!found) {
    return null;
  }
  const [id, parents, t, who, msg, body] = found;
  const p = parents.split(' ').filter(Boolean);
  const files = p.length > 1 ? [] : await filesBetween(cwd, p[0] ?? EMPTY_TREE, id);
  return { sha: id, p, t: Number(t) * 1000, who, msg, body: body.trim(), files };
}

export async function stashOf(cwd, sha) {
  const parents = (await line(cwd, 'rev-parse', `${sha}^@`)).split(/\r?\n/u).filter(Boolean);
  const changed = await filesBetween(cwd, parents[0], sha);
  const fresh = parents[2] ? await filesBetween(cwd, EMPTY_TREE, parents[2]) : [];
  return { id: sha, files: [...changed, ...fresh.map((x) => Object.assign(x, { s: 'U' }))] };
}

export async function compareOf(cwd, a, b) {
  const base = (await line(cwd, 'merge-base', a, b)) || EMPTY_TREE;
  const log = async (from, to) =>
    records(await read(cwd, 'log', '-n', '200', '--format=%H%x00%s%x01', to, '--not', from)).map(([sha, msg]) => ({
      sha,
      msg,
    }));
  const [left, right, ca, cb] = await Promise.all([
    filesBetween(cwd, base, a),
    filesBetween(cwd, base, b),
    log(b, a),
    log(a, b),
  ]);
  const other = new Map(right.map((x) => [x.path, x]));
  const mine = new Set(left.map((x) => x.path));
  const files = [
    ...left.map((x) => {
      const y = other.get(x.path);
      const n = countOf([...x.hunks, ...(y?.hunks ?? [])]);
      return { path: x.path, state: y ? 'both' : 'a', add: n.add, del: n.del, left: x, right: y ?? null };
    }),
    ...right
      .filter((x) => !mine.has(x.path))
      .map((x) => ({ path: x.path, state: 'b', add: x.add, del: x.del, left: null, right: x })),
  ];
  return { files, ca, cb, clash: await clashesOf(cwd, b, a) };
}

export async function clashesOf(cwd, into, from) {
  const done = await run(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', into, from]);
  return done.code === 1 ? done.out.split('\0').slice(1).filter(Boolean) : [];
}

export const logRows = (text) => rows(text).map((row) => row.split('\t'));
