import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { reply } from '../server/webui-http.mjs';
import { onTree } from '../server/webui-tree.mjs';
import { filesOf, gitOut, headOf, namerOf, readCache, writeCache } from './webui-passport.mjs';

const READ_MAX = 1024 * 1024;
const PARALLEL = 24;
const BUCKETS = 40;
const PEOPLE_SHOWN = 12;
const GH_MS = 8000;
const DAY_MS = 864e5;

const SLASH = { line: ['//'], open: '/*', close: '*/' };
const HASH = { line: ['#'], open: null, close: null };
const FAMILIES = {
  Python: HASH,
  Ruby: { line: ['#'], open: '=begin', close: '=end' },
  Shell: HASH,
  Elixir: HASH,
  PowerShell: { line: ['#'], open: '<#', close: '#>' },
  PHP: { line: ['//', '#'], open: '/*', close: '*/' },
  CSS: { line: [], open: '/*', close: '*/' },
  HTML: { line: [], open: '<!--', close: '-->' },
  Vue: { line: ['//'], open: '<!--', close: '-->' },
  Svelte: { line: ['//'], open: '<!--', close: '-->' },
  SQL: { line: ['--'], open: '/*', close: '*/' },
  Lua: { line: ['--'], open: '--[[', close: ']]' },
  Haskell: { line: ['--'], open: '{-', close: '-}' },
  Assembly: { line: [';', '#'], open: null, close: null },
};
const NOT_CODE = [
  ['Markdown', /\.(?:md|mdx|markdown|rst|adoc)$/iu],
  ['JSON', /\.(?:json|jsonc|json5|jsonl)$/iu],
];

export function linesOf(text, family = SLASH) {
  let code = 0;
  let comments = 0;
  let closing = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    if (closing) {
      comments += 1;
      closing = line.includes(closing) ? null : closing;
    } else if (family.open && line.startsWith(family.open)) {
      comments += 1;
      closing = line.slice(family.open.length).includes(family.close) ? null : family.close;
    } else if (family.line.some((mark) => line.startsWith(mark))) {
      comments += 1;
    } else {
      code += 1;
    }
  }
  return { code, comments };
}

async function textOf(file) {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    if (size > READ_MAX) {
      return null;
    }
    const bytes = await handle.readFile();
    return bytes.subarray(0, 8000).includes(0) ? null : bytes.toString('utf8');
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function pool(items, size, fn) {
  let next = 0;
  const lane = async () => {
    if (next >= items.length) {
      return;
    }
    const at = next;
    next += 1;
    await fn(items[at]);
    await lane();
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
}

export async function sizeOf(root, files) {
  const nameOfFile = namerOf(files);
  const languages = new Map();
  const notCode = new Map(NOT_CODE.map(([name]) => [name, 0]).concat([['Other', 0]]));
  const code = [];
  for (const file of files) {
    const name = nameOfFile(file);
    if (name) {
      code.push([file, name]);
    } else {
      const group = NOT_CODE.find(([, test]) => test.test(file))?.[0] ?? 'Other';
      notCode.set(group, notCode.get(group) + 1);
    }
  }
  let skipped = 0;
  await pool(code, PARALLEL, async ([file, name]) => {
    const text = await textOf(path.join(root, file));
    const row = languages.get(name) ?? { name, files: 0, code: 0, comments: 0 };
    languages.set(name, row);
    row.files += 1;
    if (text === null) {
      skipped += 1;
      return;
    }
    const counted = linesOf(text, FAMILIES[name] ?? SLASH);
    row.code += counted.code;
    row.comments += counted.comments;
  });
  const rows = [...languages.values()].toSorted((a, b) => b.code - a.code || a.name.localeCompare(b.name));
  return {
    files: files.length,
    code: rows.reduce((sum, row) => sum + row.code, 0),
    comments: rows.reduce((sum, row) => sum + row.comments, 0),
    languages: rows,
    notCode: [...notCode].filter(([, n]) => n > 0).map(([name, n]) => ({ name, files: n })),
    skipped,
  };
}

const NOREPLY = /^(?:\d+\+)?(?<login>[^@]+)@users\.noreply\.github\.com$/iu;

const iso = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const dayOf = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

export function historyOf(log, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const commits = log
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([date, name, email]) => /^\d{4}-\d{2}-\d{2}$/u.test(date ?? '') && name && email !== undefined);
  if (commits.length === 0) {
    return { history: null, people: { list: [], total: 0 } };
  }
  const days = commits.map(([date]) => dayOf(date));
  const first = Math.min(...days);
  const last = Math.max(...days);
  const end = Math.max(dayOf(today), last);
  const bucketDays = Math.max(1, Math.ceil((end - first + 1) / BUCKETS));
  const buckets = Array.from({ length: Math.ceil((end - first + 1) / bucketDays) }, () => 0);
  for (const day of days) {
    buckets[Math.floor((day - first) / bucketDays)] += 1;
  }
  const people = new Map();
  for (const [date, name, email] of commits) {
    const key = email.toLowerCase() || name;
    const one = people.get(key) ?? { name, email: key, commits: 0, last: date };
    one.commits += 1;
    if (date >= one.last) {
      one.last = date;
      one.name = name;
    }
    people.set(key, one);
  }
  return {
    history: { commits: commits.length, first: iso(first), last: iso(last), today: iso(end), bucketDays, buckets },
    people: {
      list: [...people.values()]
        .toSorted((a, b) => b.commits - a.commits || a.name.localeCompare(b.name))
        .map((one) => Object.assign(one, { login: NOREPLY.exec(one.email)?.groups.login ?? null })),
      total: people.size,
    },
  };
}

const ghOut = (root, args) =>
  new Promise((resolve) => {
    const child = execFile('gh', args, { cwd: root, timeout: GH_MS, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : stdout),
    );
    child.stdin?.end();
  });

export function githubOf(url) {
  const found = /github\.com[:/](?<owner>[\w.-]+)\/(?<name>[\w.-]+?)(?:\.git)?\/?$/u.exec((url ?? '').trim());
  return found ? `${found.groups.owner}/${found.groups.name}` : null;
}

async function loginsOf(root, slug, gh) {
  if (!slug) {
    return new Map();
  }
  const out = await gh(root, [
    'api',
    `repos/${slug}/commits?per_page=100`,
    '--jq',
    '.[] | [(.commit.author.email // ""), (.author.login // "")] | @tsv',
  ]);
  const pairs = (out ?? '')
    .split('\n')
    .map((line) => line.trim().split('\t'))
    .filter(([email, login]) => email && login);
  return new Map(pairs.map(([email, login]) => [email.toLowerCase(), login]));
}

const shown = (one) => ({ name: one.name, login: one.login, commits: one.commits, last: one.last });

export async function moreOf(root, { gh = ghOut, today } = {}) {
  const [{ files }, log, origin] = await Promise.all([
    filesOf(root),
    gitOut(root, ['log', '--no-merges', '--format=%cs%x09%an%x09%ae', 'HEAD']),
    gitOut(root, ['remote', 'get-url', 'origin']),
  ]);
  const slug = githubOf(origin);
  const { history, people } = historyOf(log ?? '', { today });
  const missing = people.list.some((one) => !one.login);
  const [size, logins] = await Promise.all([sizeOf(root, files), missing ? loginsOf(root, slug, gh) : new Map()]);
  const list = foldOf(
    people.list.map((one) => Object.assign(one, { login: one.login ?? logins.get(one.email) ?? null })),
  );
  return {
    size,
    history,
    github: slug,
    people: { list: list.slice(0, PEOPLE_SHOWN).map(shown), total: list.length },
  };
}

export function foldOf(list) {
  const kept = new Map();
  for (const one of list) {
    const key = one.login ? `@${one.login.toLowerCase()}` : `~${one.name.toLowerCase()}`;
    const same = kept.get(key) ?? (one.login ? null : kept.get(`name:${one.name.toLowerCase()}`));
    if (same) {
      same.commits += one.commits;
      same.last = one.last > same.last ? one.last : same.last;
      continue;
    }
    const copy = { ...one };
    kept.set(key, copy);
    if (!kept.has(`name:${one.name.toLowerCase()}`)) {
      kept.set(`name:${one.name.toLowerCase()}`, copy);
    }
  }
  return [...new Set(kept.values())].toSorted((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
}

export function passportMoreRoute({ root, head = () => headOf(root), gh }) {
  let kept = null;
  return onTree(root, async ({ res, tree }) => {
    try {
      if (!tree.checkedOut) {
        reply(res, 200, await moreOf(tree.root, { gh }));
        return;
      }
      const at = await head();
      if (!kept || kept.at !== at || at === null) {
        const cached = at && readCache(root, 'passport-more.json', at);
        kept = {
          at,
          more: cached
            ? Promise.resolve(cached)
            : moreOf(root, { gh }).then((more) => {
                if (at) {
                  writeCache(root, 'passport-more.json', at, more);
                }
                return more;
              }),
        };
      }
      reply(res, 200, await kept.more);
    } catch (error) {
      kept = null;
      reply(res, 500, { error: error.message });
    }
  });
}
