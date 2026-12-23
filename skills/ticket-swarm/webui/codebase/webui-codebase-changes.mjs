import { readFileSync } from 'node:fs';
import path from 'node:path';
import { architectureOf } from '../../health/architecture-record.mjs';
import { execFile } from '../../health/index.mjs';
import { git } from '../model/webui-git.mjs';
import { reply } from '../server/webui-http.mjs';
import { branchesOf, codebaseOf } from './webui-codebase.mjs';

export const SINCE = ['branch', 'day', 'week'];
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAP_DOC = 'docs/MAP.md';
const DAYS = { day: 1, week: 7 };
const OWN = '.claude/';
const KEPT_MOST = 4;
const bases = new Map();

const line = (out) => out.trim().split(/\r?\n/u)[0] ?? '';

async function forkOf(root, tip, main) {
  if (!main) {
    return null;
  }
  const remote = line(await git(root, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}^{commit}`));
  return line(await git(root, 'merge-base', remote || `refs/heads/${main}`, tip)) || null;
}

async function baseOf(root, since, { tip, main, now }) {
  if (since === 'branch') {
    return forkOf(root, tip, main);
  }
  const before = new Date(now - DAYS[since] * 24 * 60 * 60 * 1000).toISOString();
  return line(await git(root, 'rev-list', '-1', '--first-parent', `--before=${before}`, tip)) || null;
}

async function usualSince(root, onMain, at) {
  if (!onMain) {
    return 'branch';
  }
  return (await baseOf(root, 'day', at)) === at.tip ? 'week' : 'day';
}

export function parseNumstat(out) {
  const fields = out.split('\0');
  const files = [];
  for (let at = 0; at < fields.length; at += 1) {
    const [added, removed, ...rest] = fields[at].split('\t');
    if (rest.length === 0) {
      continue;
    }
    const lines = { added: Number(added) || 0, removed: Number(removed) || 0 };
    const name = rest.join('\t');
    if (name) {
      files.push({ path: name, ...lines });
    } else {
      files.push({ path: fields[at + 2], from: fields[at + 1], ...lines });
      at += 2;
    }
  }
  return files;
}

const namesIn = (out) => out.split('\0').filter(Boolean);

async function filesSince(root, base, tip, snapshot) {
  const range = tip === null ? [base ?? EMPTY_TREE] : [base ?? EMPTY_TREE, tip];
  const diff = (...flags) => git(root, 'diff', ...flags, '-z', '-M', ...range, '--');
  const [stat, gone, untracked] = await Promise.all([
    diff('--numstat'),
    diff('--name-only', '--diff-filter=D'),
    tip === null ? git(root, 'ls-files', '--others', '--exclude-standard', '-z') : '',
  ]);
  const deleted = new Set(namesIn(gone));
  const lines = new Map((snapshot.files ?? []).map((file) => [file.path, file.lines]));
  return [
    ...parseNumstat(stat).map((file) => Object.assign(file, deleted.has(file.path) ? { deleted: true } : {})),
    ...namesIn(untracked)
      .filter((file) => !file.startsWith(OWN))
      .map((file) => ({ path: file, added: lines.get(file) ?? 0, removed: 0, fresh: true })),
  ].toSorted((a, b) => b.added + b.removed - a.added - a.removed || a.path.localeCompare(b.path));
}

const isProblem = (finding) => finding.severity !== 'info';
const pairKey = ([file, target]) => `${file}\n${target}`;

const allOf = (snapshot) => [
  ...(snapshot.findings ?? []),
  ...(snapshot.accepted ?? []).filter((one) => one.lens !== 'security'),
];

const pairsOf = (snapshot, name) =>
  allOf(snapshot)
    .flatMap((one) => one.pairs ?? [])
    .map((pair) => pairKey(pair.map(name)));

export function freshProblems(now, before, files = []) {
  const renamed = new Map(files.filter((file) => file.from).map((file) => [file.from, file.path]));
  const at = (file) => renamed.get(file) ?? file;
  const old = new Set(pairsOf(before, at));
  const kept = new Set(pairsOf(now, (file) => file));
  const known = new Set(
    allOf(before)
      .map((one) => one.id)
      .filter(Boolean),
  );
  const current = new Set(
    allOf(now)
      .map((one) => one.id)
      .filter(Boolean),
  );
  const fresh = (now.findings ?? [])
    .filter((one) => one.id && isProblem(one))
    .flatMap((one) => {
      if (one.pairs) {
        const pairs = one.pairs.filter((pair) => !old.has(pairKey(pair)));
        return pairs.length > 0 ? [{ id: one.id, pairs }] : [];
      }
      return known.has(one.id) ? [] : [{ id: one.id }];
    });
  const fixed =
    [...old].filter((pair) => !kept.has(pair)).length +
    (before.findings ?? []).filter((one) => one.id && isProblem(one) && !one.pairs && !current.has(one.id)).length;
  return { fresh, fixed };
}

async function mapText(root, tip) {
  if (tip !== null) {
    return (await git(root, 'show', `${tip}:${MAP_DOC}`)) || null;
  }
  try {
    return readFileSync(path.join(root, MAP_DOC), 'utf8');
  } catch {
    return null;
  }
}

async function architectureAt(root, base, tip, exec) {
  const text = await mapText(root, tip);
  const key = `${root}\n${base}\n${text}`;
  if (!bases.has(key)) {
    bases.set(key, architectureOf(root, { exec, sha: base, texts: { [MAP_DOC]: text } }));
    for (const old of [...bases.keys()].slice(0, -KEPT_MOST)) {
      bases.delete(old);
    }
  }
  try {
    return await bases.get(key);
  } catch (error) {
    bases.delete(key);
    throw error;
  }
}

export async function changesOf(
  root,
  { exec = execFile, branch = null, since = null, problems = false, now = Date.now() } = {},
) {
  const snapshot = await codebaseOf(root, { exec, branch });
  const head = await branchesOf(root);
  const tip = branch === null ? null : (head?.branches.find((one) => one.name === branch)?.sha ?? null);
  const end = tip ?? head?.sha ?? null;
  const viewed = branch ?? head?.current ?? null;
  const main = head?.default ?? null;
  const onMain = viewed !== null && viewed === main;
  if (end === null) {
    return { sha: snapshot.sha, since: 'week', base: null, main, commits: 0, files: [], fresh: [], fixed: 0 };
  }
  const at = { tip: end, main, now };
  const wanted = SINCE.includes(since) ? since : await usualSince(root, onMain, at);
  const base = await baseOf(root, wanted, at);
  const files = await filesSince(root, base, tip, snapshot);
  const commits = Number(line(await git(root, 'rev-list', '--count', base ? `${base}..${end}` : end))) || 0;
  const answer = { sha: snapshot.sha, since: wanted, base, main, commits, files };
  if (!problems) {
    return answer;
  }
  if (base === null) {
    return { ...answer, fresh: [], fixed: 0 };
  }
  return { ...answer, ...freshProblems(snapshot, await architectureAt(root, base, tip, exec), files) };
}

export function codebaseChangesRoute({ root, exec = execFile }) {
  return async ({ res, url }) => {
    try {
      const asked = url?.searchParams ?? new URLSearchParams();
      const options = {
        exec,
        branch: asked.get('branch') || null,
        since: asked.get('since'),
        problems: asked.get('problems') === 'on',
      };
      reply(res, 200, await changesOf(root, options));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
