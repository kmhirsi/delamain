// A fake board over a fake `gh`: the issues, items and finished work that the archive, the Board size check and the Insights totals read.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as github from '../../update-gh-board/github.mjs';
import { PLANNED, STATUSES } from '../../update-gh-board/github.mjs';

export const failure = (stderr) => Object.assign(new Error('Command failed: gh'), { stderr });

export const DAY = 24 * 3600e3;
export const T0 = Date.now();
/** A clock that reads as a Date, a number and a `() => ms` alike. */
export const clock = Object.assign(() => T0, { getTime: () => T0, valueOf: () => T0 });
const ago = (days) => new Date(T0 - days * DAY).toISOString();
export const SHA = '9f3c2b1a7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b';
export const ARCHIVE_CFG = {
  repo: 'o/r',
  o: 'o',
  r: 'r',
  owner: 'o',
  number: 5,
  projectId: 'PVT_1',
  fields: {
    status: { id: 'F_STATUS', options: Object.fromEntries(STATUSES.map((s, i) => [s, `s${i}`])) },
    planned: { id: 'F_PLANNED', options: Object.fromEntries(PLANNED.map((s, i) => [s, `p${i}`])) },
    rounds: { id: 'F_ROUNDS' },
    cost: { id: 'F_COST' },
  },
};

/** A fake issue: `closed` is days ago, or null for open. */
function issue(n, { title = `Ticket ${n}`, closed = null, parent = null, kids = [], planned = 'Tier 2' } = {}) {
  return { n, title, closed, parent, kids, planned, rounds: (n % 3) + 1, cost: (n % 7) + 0.25 };
}

/**
 * The fake board: finished parent 300 with closed children 301, 302 (302's closing comment names the squash);
 * recent parent 310 with 311; open parent 320 with closed 321 and open 322; open loose 330.
 */
export function fakeIssues() {
  const list = [
    issue(300, { closed: 30, kids: [301, 302], planned: 'Parent' }),
    issue(301, { closed: 20, parent: 300, planned: 'Tier 3' }),
    issue(302, { closed: 25, parent: 300, planned: 'Tier 1' }),
    issue(310, { closed: 2, kids: [311], planned: 'Parent' }),
    issue(311, { closed: 3, parent: 310 }),
    issue(320, { kids: [321, 322], planned: 'Parent' }),
    issue(321, { closed: 30, parent: 320 }),
    issue(322, { parent: 320 }),
    issue(330, {}),
  ];
  return new Map(list.map((i) => [i.n, i]));
}

const stateOf = (i) => (i?.closed == null ? 'OPEN' : 'CLOSED');
export const closedOf = (i) => (i?.closed == null ? null : ago(i.closed));
const commentsOf = (i) =>
  i.n === 302 && i.closed != null
    ? [{ body: `Squashed as ${SHA} on \`parent/300\` after 3 round(s), API cost $2.25.`, createdAt: closedOf(i) }]
    : [];

function contentOf(i, issues) {
  const p = i.parent ? issues.get(i.parent) : null;
  const kids = i.kids.map((k) => issues.get(k));
  return {
    __typename: 'Issue',
    id: `ISSUE_${i.n}`,
    number: i.n,
    title: i.title,
    body: '',
    state: stateOf(i),
    closed: i.closed != null,
    closedAt: closedOf(i),
    updatedAt: closedOf(i) ?? ago(0),
    url: `https://github.com/o/r/issues/${i.n}`,
    repository: { nameWithOwner: 'o/r' },
    parent: p ? { number: p.n, title: p.title, state: stateOf(p), closedAt: closedOf(p) } : null,
    subIssues: {
      totalCount: kids.length,
      nodes: kids.map((k) => ({ number: k.n, state: stateOf(k), closedAt: closedOf(k) })),
    },
    subIssuesSummary: { total: kids.length, completed: kids.filter((k) => k.closed != null).length },
    blockedBy: { nodes: [] },
    labels: { nodes: [] },
    comments: { totalCount: commentsOf(i).length, nodes: commentsOf(i) },
  };
}

function itemNode(i, issues) {
  return {
    id: `ITEM_${i.n}`,
    type: 'ISSUE',
    fieldValues: {
      nodes: [
        { name: i.closed != null ? 'Done' : 'Ready', field: { id: 'F_STATUS' } },
        { name: i.planned, field: { id: 'F_PLANNED' } },
        { number: i.rounds, field: { id: 'F_ROUNDS' } },
        { number: i.cost, field: { id: 'F_COST' } },
      ],
    },
    content: contentOf(i, issues),
  };
}

/** A fake gh over the board: `onBoard` holds the issue numbers still on the project; `failDelete` the ones whose delete fails. */
export function fakeGh({ failDelete = new Set() } = {}) {
  const issues = fakeIssues();
  const onBoard = new Set(issues.keys());
  const calls = [];
  const deletes = [];
  const nodes = () => [...onBoard].map((n) => itemNode(issues.get(n), issues));
  const page = () => ({ totalCount: onBoard.size, pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes() });
  const deleted = (text) => [...onBoard].find((n) => new RegExp(`\\bITEM_${n}\\b`).test(text));
  const exec = (args) => {
    calls.push(args);
    const text = args.join(' ');
    if (/deleteProjectV2Item|item-delete/.test(text)) {
      const n = deleted(text);
      if (n == null) {
        throw new Error(`fake gh: delete of an unknown item: ${text}`);
      }
      if (failDelete.has(n)) {
        throw failure('gh: Something went wrong (HTTP 502)');
      }
      onBoard.delete(n);
      deletes.push(n);
      return JSON.stringify({ data: { deleteProjectV2Item: { deletedItemId: `ITEM_${n}` } } });
    }
    if (args[0] === 'project' && args.includes('item-list')) {
      return JSON.stringify({
        items: nodes().map((x) => ({ id: x.id, content: { number: x.content.number, type: 'Issue' } })),
        totalCount: onBoard.size,
      });
    }
    if (args[0] === 'issue' && args[1] === 'view') {
      const i = issues.get(Number(args[2]));
      const c = contentOf(i, issues);
      return JSON.stringify({ ...c, comments: c.comments.nodes });
    }
    const rest = /issues\/(\d+)\/comments/.exec(text);
    if (rest) {
      return JSON.stringify(commentsOf(issues.get(Number(rest[1]))));
    }
    if (args[0] === 'api' && args[1] === 'graphql') {
      const nArg = args.find((a) => /^n=\d+$/.test(a));
      if (nArg && /repository\s*\(/.test(text)) {
        const i = issues.get(Number(nArg.slice(2)));
        const c = i ? contentOf(i, issues) : null;
        const withItem = c && { ...c, projectItems: { nodes: [{ ...itemNode(i, issues), project: { id: 'PVT_1' } }] } };
        return JSON.stringify({ data: { repository: { issue: withItem } } });
      }
      const items = page();
      return JSON.stringify({
        data: {
          node: { id: 'PVT_1', items },
          user: { projectV2: { id: 'PVT_1', items } },
          organization: { projectV2: { id: 'PVT_1', items } },
        },
      });
    }
    throw new Error(`fake gh: unexpected call: ${text}`);
  };
  return { exec, calls, deletes, board: onBoard };
}

export const quiet = (fn) => {
  const out = [];
  const keep = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a) => out.push(a.join(' '));
  console.error = console.log;
  console.warn = console.log;
  try {
    return { result: fn(), out: out.join('\n') };
  } finally {
    Object.assign(console, keep);
  }
};
export const archiveOf = (fake, file, extra = {}) =>
  quiet(() => github.archive(ARCHIVE_CFG, { dry: false, before: 14, exec: fake.exec, now: clock, file, ...extra }));

/** A repo root under `dir` with the board config of the fake board; `health` goes into the config. */
export function boardRoot(dir, health) {
  const root = mkdtempSync(path.join(dir, 'root-'));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const { o: _o, r: _r, ...cfg } = ARCHIVE_CFG;
  writeFileSync(github.configPath(root), JSON.stringify({ ...cfg, ...(health && { health }) }));
  return root;
}
