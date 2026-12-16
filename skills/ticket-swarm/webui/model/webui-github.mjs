// The features of the GitHub board for the Web UI: each parent with its children, blockers, PR and the commits
// its base branch is behind the default branch, and the warning of a parent PR with a wrong target.
import { existsSync } from 'node:fs';
import { configPath, historyPath, loadConfig, plannedName, readHistory } from '../../../update-gh-board/board.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';
import { unitOf } from '../../runner/interface-files.mjs';

/** @typedef {import('./webui-features.mjs').FeatureBoard} FeatureBoard */
/**
 * `output` runs a program and rejects when it fails; `git` gives '' then. `base` is the default branch.
 * `now` is the clock of the board item cache.
 * @typedef {{ output: (file: string, args: string[], options?: object) => Promise<string>,
 *   git: (cwd: string, ...args: string[]) => Promise<string>, base: string, now?: () => number }} Tools
 */

export const ITEMS_Q = `query($id:ID!,$after:String){node(id:$id){... on ProjectV2{items(first:100,after:$after){
  pageInfo{hasNextPage endCursor}
  nodes{
    fieldValues(first:30){nodes{
      ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{id}}}
      ... on ProjectV2ItemFieldNumberValue{number field{... on ProjectV2FieldCommon{id}}}}}
    content{... on Issue{number title body state closedAt repository{nameWithOwner}
      parent{number title state closedAt}
      subIssues{totalCount}
      blockedBy(first:50){nodes{number}}}}}}}}}`;

/** Every item of the project, page by page. */
async function boardItems(root, cfg, { output }) {
  const items = [];
  let after = null;
  for await (const _ of loopWhile((page) => page === 0 || after)) {
    const args = ['api', 'graphql', '-f', `query=${ITEMS_Q}`, '-f', `id=${cfg.projectId}`];
    const cursor = after ? ['-f', `after=${after}`] : [];
    const text = await output('gh', [...args, ...cursor], { cwd: root, timeout: 60e3 });
    const page = JSON.parse(text).data.node.items;
    items.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  }
  return items.filter((i) => i.content?.repository?.nameWithOwner === cfg.repo);
}

const ITEMS_MS = 60e3;
/** The last read of the items of each repo: `{ at, read, pending, old }`. */
const itemReads = new Map();

/** A board write: the next look reads the items again. */
export function clearBoardItems() {
  for (const entry of itemReads.values()) {
    entry.old = true;
  }
}

/** The items of the project, kept for 60 s. One read of a repo runs at a time; a failed one is not kept. */
async function cachedItems(root, cfg, tools) {
  const now = tools.now ?? Date.now;
  const last = itemReads.get(root);
  if (last && !last.old && (last.pending || now() - last.at < ITEMS_MS)) {
    return last.read;
  }
  if (last?.pending) {
    // A write came after this read started: wait for it, then read again.
    await Promise.allSettled([last.read]);
    return cachedItems(root, cfg, tools);
  }
  const entry = { at: now(), pending: true, old: false };
  const load = async () => {
    try {
      return await boardItems(root, cfg, tools);
    } catch (error) {
      entry.old = true;
      throw error;
    } finally {
      entry.pending = false;
    }
  };
  itemReads.set(root, entry);
  entry.read = load();
  return entry.read;
}

/** A board field value of a history line, in the shape of the items query. */
function valuesOf(line, cfg) {
  const { status, planned, rounds, cost } = cfg.fields;
  const select = [
    [status, line.status],
    [planned, line.planned],
  ];
  const number = [
    [rounds, line.rounds],
    [cost, line.cost],
  ];
  return [
    ...select
      .filter(([field, name]) => field && name != null)
      .map(([field, name]) => ({ name, field: { id: field.id } })),
    ...number
      .filter(([field, value]) => field && typeof value === 'number')
      .map(([field, value]) => ({ number: value, field: { id: field.id } })),
  ];
}

/**
 * The board `items` with the archived items of the history `lines` that the board no longer holds, each in the
 * shape of the items query, so their rounds and cost still count.
 */
export function withHistory(items, lines, cfg) {
  const live = new Set(items.map((i) => i.content?.number));
  const byNumber = new Map(lines.map((line) => [line.number, line]));
  const kids = Map.groupBy(
    lines.filter((line) => line.parent != null),
    (line) => line.parent,
  );
  const archived = [...byNumber.values()]
    .filter((line) => !live.has(line.number))
    .map((line) => {
      const head = line.parent == null ? null : byNumber.get(line.parent);
      const parent =
        line.parent == null
          ? null
          : { number: line.parent, title: head?.title ?? '', state: 'CLOSED', closedAt: head?.closedAt ?? null };
      return {
        archived: true,
        fieldValues: { nodes: valuesOf(line, cfg) },
        content: {
          number: line.number,
          title: line.title,
          body: '',
          state: 'CLOSED',
          closedAt: line.closedAt ?? null,
          repository: { nameWithOwner: cfg.repo },
          parent,
          subIssues: { totalCount: kids.get(line.number)?.length ?? 0 },
          blockedBy: { nodes: [] },
        },
      };
    });
  return [...items, ...archived];
}

/** The rounds and the cost of every card of the boards. */
export function boardTotals(boards) {
  const cards = boards.flatMap((b) => b.children);
  const sum = (key) => cards.reduce((total, card) => total + (typeof card[key] === 'number' ? card[key] : 0), 0);
  return { rounds: sum('rounds'), cost: Math.round(sum('cost') * 100) / 100 };
}

function cardOf({ content, fieldValues }, cfg) {
  const value = (field) => fieldValues.nodes.find((v) => field && v.field?.id === field.id);
  const { status, planned, rounds, cost } = cfg.fields;
  const unit = unitOf(content);
  return {
    n: content.number,
    title: content.title,
    state: content.state,
    status: value(status)?.name ?? null,
    planned: plannedName(value(planned)?.name ?? null),
    rounds: value(rounds)?.number ?? null,
    cost: value(cost)?.number ?? null,
    blockedBy: content.blockedBy.nodes.map((b) => b.number),
    ...(unit && { unit }),
  };
}

/** The items as boards: one per parent, and one with no parent for the open loose tickets. */
function grouped(items, cfg) {
  const cards = new Map(items.map((i) => [i.content.number, cardOf(i, cfg)]));
  const boards = new Map();
  const loose = [];
  for (const { content } of items) {
    const card = cards.get(content.number);
    const { parent } = content;
    if (parent) {
      const head = { n: parent.number, title: parent.title, state: parent.state, closedAt: parent.closedAt };
      const board = boards.get(parent.number) ?? {
        parent: { ...head, status: cards.get(parent.number)?.status ?? null },
        children: [],
      };
      board.children.push(card);
      boards.set(parent.number, board);
    } else if (content.subIssues.totalCount === 0 && card.state === 'OPEN' && card.planned !== 'Parent') {
      loose.push(card);
    }
  }
  const list = [...boards.values()];
  for (const b of list) {
    b.children.sort((x, y) => x.n - y.n);
  }
  return [...list, { parent: null, children: loose }];
}

/** The newest PR of each head branch. */
async function pulls(root, { output }) {
  const fields = 'number,url,state,headRefName,baseRefName,headRefOid';
  const args = ['pr', 'list', '--state', 'all', '--limit', '500', '--json', fields];
  const list = JSON.parse(await output('gh', args, { cwd: root, timeout: 60e3 }));
  const newest = list.toSorted((a, b) => a.number - b.number);
  return new Map(newest.map((p) => [p.headRefName, p]));
}

/** True when `base` holds the commit `sha`; false also when the commit is not present here. */
async function holds(root, sha, { output, base }) {
  try {
    await output('git', ['-C', root, 'merge-base', '--is-ancestor', sha, base]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The warning of a PR that targets another branch than the default one, while it is open or its merged commits
 * are missing from the default branch; else null.
 */
async function warningOf(root, pr, tools) {
  const expected = tools.base.replace(/^origin\//u, '');
  if (!pr?.baseRefName || pr.baseRefName === expected) {
    return null;
  }
  const missing = pr.state === 'MERGED' && !(await holds(root, pr.headRefOid, tools));
  if (pr.state !== 'OPEN' && !missing) {
    return null;
  }
  return { pr: pr.number, url: pr.url, target: pr.baseRefName, expected };
}

/** The commits of the default branch that `branch` does not hold; null when there is no such branch. */
async function behindOf(root, branch, { git, base }) {
  for await (const ref of [`origin/${branch}`, branch]) {
    const count = await git(root, 'rev-list', '--count', `${ref}..${base}`);
    if (count.trim() !== '') {
      return Number(count);
    }
  }
  return null;
}

/**
 * The boards of every parent of the project; none with no board config.
 * @param {string} root
 * @param {Tools} tools
 * @returns {Promise<FeatureBoard[]>}
 */
export async function readFeatures(root, tools) {
  if (!existsSync(configPath(root))) {
    return [];
  }
  const cfg = loadConfig(root);
  const [items, prs] = await Promise.all([cachedItems(root, cfg, tools), pulls(root, tools)]);
  const boards = grouped(withHistory(items, readHistory(historyPath(root)), cfg), cfg);
  await Promise.all(
    boards
      .filter((b) => b.parent)
      .map(async ({ parent }) => {
        const branch = `parent/${parent.n}`;
        const behind = parent.state === 'OPEN' ? await behindOf(root, branch, tools) : null;
        const found = prs.get(branch);
        const pr = found ? { n: found.number, url: found.url, state: found.state } : null;
        const warning = await warningOf(root, found, tools);
        Object.assign(parent, { base: branch, behind, pr, warning });
      }),
  );
  return boards;
}
