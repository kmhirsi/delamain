// Apply the answer of the swarm-optimizer to the issue tracker. A second apply of the same answer repeats nothing.
import { comment, getIssue, gh, setPlanned, setStatus } from '../../../update-gh-board/board.mjs';
import { TIERS, tierKey, tierTitle } from '../ladder/ladder.mjs';
import { checkSplit } from './optimizer.mjs';

/** @typedef {import('./optimizer.mjs').Child & { title?: string, what?: string }} SubTicket */

/** @typedef {{ action: 'split' | 'replan' | 'keep', reason: string, model?: string, children?: SubTicket[] }} Answer */

/**
 * The tracker the apply step writes to. `addSubIssue` and `addBlockedBy` do nothing when the link exists.
 * `findIssue` returns the number of the issue whose body has the text, or null. `createIssue` adds `labels` to
 * `ready-for-agent`, and makes the ones the repo lacks.
 * @typedef {{
 *   getIssue: (n: number) => { title: string, body: string },
 *   findIssue: (text: string) => number | null,
 *   createIssue: (issue: { title: string, body: string, labels?: string[] }) => number,
 *   addSubIssue: (parent: number, child: number) => void,
 *   addBlockedBy: (n: number, blocker: number) => void,
 *   setPlanned: (n: number, model: string) => void,
 *   setStatus: (n: number, status: string) => void,
 *   comments: (n: number) => string[],
 *   comment: (n: number, body: string) => void,
 *   closeIssue: (n: number) => void,
 *   reopenIssue: (n: number) => void,
 * }} Tracker
 */

/**
 * The list items of the "Acceptance criteria" section of an issue body.
 * @param {string} body
 */
function acceptanceOf(body) {
  const items = [];
  let inside = false;
  let open = false;
  for (const line of body.split(/\r?\n/u)) {
    const item = /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?<text>.+)$/u.exec(line)?.groups?.text;
    if (/^#+\s/u.test(line)) {
      inside = /^#+\s+Acceptance criteria\s*$/iu.test(line);
      open = false;
    } else if (inside && item) {
      items.push(item.trim());
      open = true;
    } else if (open && /^\s+\S/u.test(line)) {
      items.push(`${items.pop()} ${line.trim()}`); // a wrapped item
    } else {
      open = false;
    }
  }
  return items;
}

/** The hidden line that finds a sub-issue of an earlier apply. */
const markerOf = (source, id) => `<!-- swarm-split ${source} ${encodeURIComponent(String(id))} -->`;

const titleOf = (name) => tierTitle(name) ?? name[0].toUpperCase() + name.slice(1).toLowerCase();

/**
 * @param {number} source
 * @param {SubTicket} child
 */
function childBody(source, child) {
  return [
    `## Parent\n\n#${source}`,
    `## What to build\n\n${child.what?.trim() || child.title || String(child.id)}`,
    `## Acceptance criteria\n\n${(child.acceptance ?? []).map((item) => `- [ ] ${item}`).join('\n')}`,
    `## Test seam\n\n${child.testSeam}\n\nFiles owned: ${(child.files ?? []).map((f) => `\`${f}\``).join(', ')}.`,
    markerOf(source, child.id),
  ].join('\n\n');
}

/**
 * @param {Answer} answer
 * @param {{ title: string, body: string }} issue the source
 * @returns {string[]} why the answer cannot be applied
 */
function errorsOf(answer, issue) {
  const errors = answer.reason?.trim() ? [] : ['the answer has no reason'];
  if (answer.action === 'split') {
    const acceptance = acceptanceOf(issue.body);
    if (!answer.children?.length) {
      errors.push('the split has no children');
    }
    if (acceptance.length === 0) {
      errors.push('the source has no acceptance items');
    }
    errors.push(...checkSplit({ acceptance }, answer.children ?? []));
  } else if (answer.action === 'replan') {
    if (!tierKey(answer.model)) {
      errors.push(`the new planned model "${answer.model ?? ''}" is not one of: ${TIERS.join(', ')}`);
    }
  } else if (answer.action !== 'keep') {
    errors.push(`unknown action "${answer.action}"`);
  }
  return errors;
}

/**
 * Make the sub-issues, their links and their planned models, then make the source a Parent.
 * @param {Tracker} tracker
 * @param {{ source: number, title: string, children: SubTicket[] }} split
 * @returns {Map<string | number, number>} the issue number of each child id
 */
function applySplit(tracker, { source, title, children }) {
  const numbers = new Map();
  for (const child of children) {
    const n =
      tracker.findIssue(markerOf(source, child.id)) ??
      tracker.createIssue({ title: child.title?.trim() || `${title}: ${child.id}`, body: childBody(source, child) });
    tracker.addSubIssue(source, n);
    numbers.set(child.id, n);
  }
  for (const child of children) {
    for (const id of child.blockedBy ?? []) {
      tracker.addBlockedBy(numbers.get(child.id), numbers.get(id));
    }
    tracker.setPlanned(numbers.get(child.id), titleOf(String(child.model)));
  }
  tracker.setPlanned(source, 'Parent');
  return numbers;
}

/** The comment on the source: what was decided, why, and the numbers that led to it. */
function report({ answer, numbers, made }) {
  const heading = {
    split: 'split the ticket',
    replan: `set the planned model to ${titleOf(String(answer.model || '-'))}`,
    keep: 'keeps the ticket as it is',
  }[answer.action];
  const children = (answer.children ?? [])
    .filter((c) => made.has(c.id))
    .map((c) => `- #${made.get(c.id)} (${titleOf(String(c.model))}) ${c.title ?? c.id}`);
  const facts = Object.entries(numbers).map(([name, value]) => `- ${name}: ${value}`);
  return [
    `Swarm optimizer: ${heading}.`,
    `Reason: ${answer.reason.trim()}`,
    facts.length > 0 ? `Numbers:\n${facts.join('\n')}` : '',
    children.length > 0 ? `Sub-tickets:\n${children.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Check the answer, then apply it. An invalid answer changes nothing: its errors go to the log.
 * A tracker failure throws; apply the same answer again to finish it.
 * @param {{ source: number, answer: Answer, numbers?: Record<string, string | number>,
 *   tracker: Tracker, log: (line: string) => void }} input
 * @returns {{ applied: boolean, errors: string[], children: number[] }}
 */
export function applyAnswer({ source, answer, numbers = {}, tracker, log }) {
  const issue = tracker.getIssue(source);
  const errors = errorsOf(answer, issue);
  if (errors.length > 0) {
    for (const error of errors) {
      log(`#${source}: optimizer answer not applied: ${error}`);
    }
    return { applied: false, errors, children: [] };
  }
  let made = new Map();
  if (answer.action === 'split') {
    made = applySplit(tracker, { source, title: issue.title, children: answer.children });
  } else if (answer.action === 'replan') {
    tracker.setPlanned(source, titleOf(answer.model));
  }
  const body = report({ answer: answer.action === 'split' ? answer : { ...answer, children: [] }, numbers, made });
  const same = (text) => text.replaceAll('\r\n', '\n').trim() === body;
  if (!tracker.comments(source).some((text) => same(text))) {
    tracker.comment(source, body);
  }
  log(`#${source}: optimizer ${answer.action}: ${answer.reason.trim()}`);
  return { applied: true, errors: [], children: [...made.values()] };
}

/**
 * Take an applied answer back: a split closes its new `children` and reopens the source; both a split and a replan
 * restore the `planned` model. The children close last, so a failure on the way leaves the split waiting.
 * A tracker failure throws; call again to finish it.
 * @param {{ source: number, action: 'split' | 'replan', children?: number[], planned?: string | null,
 *   tracker: Tracker, log: (line: string) => void }} input
 */
export function undoAnswer({ source, action, children = [], planned, tracker, log }) {
  if (planned) {
    tracker.setPlanned(source, titleOf(planned));
  }
  if (action === 'split') {
    tracker.reopenIssue(source);
  }
  const body = `Swarm optimizer: the ${action} was undone.`;
  if (!tracker.comments(source).some((text) => text.trim() === body)) {
    tracker.comment(source, body);
  }
  if (action === 'split') {
    for (const child of children) {
      tracker.closeIssue(child);
    }
  }
  log(`#${source}: optimizer ${action} undone`);
}

/**
 * The tracker on GitHub Issues and the project board.
 * @param {{ repo: string }} cfg the board config
 * @returns {Tracker}
 */
export function ghTracker(cfg) {
  const api = `repos/${cfg.repo}/issues`;
  const databaseId = (n) => gh(['api', `${api}/${n}`, '--jq', '.id']);
  /** Add issue `n` to a link list of an issue, unless it is there. */
  const link = (list, { field, n }) => {
    const linked = gh(['api', '--paginate', `${api}/${list}`, '--jq', '.[].number']).split(/\s+/u);
    if (!linked.includes(String(n))) {
      gh(['api', '--method', 'POST', `${api}/${list}`, '-F', `${field}=${databaseId(n)}`]);
    }
  };
  return {
    getIssue: (n) => getIssue(cfg, n),
    findIssue(text) {
      // A list, not a search: the search index is late for a new issue.
      const fields = 'number,body,stateReason';
      const args = ['issue', 'list', '--repo', cfg.repo, '--state', 'all', '--limit', '300', '--json', fields];
      // An undone sub-ticket was closed as not planned: a later split makes a new one.
      const live = JSON.parse(gh(args)).filter((issue) => issue.stateReason !== 'NOT_PLANNED');
      return live.find((issue) => issue.body.includes(text))?.number ?? null;
    },
    createIssue({ title, body, labels = [] }) {
      for (const label of labels) {
        gh(['label', 'create', label, '--repo', cfg.repo, '--force']);
      }
      const args = ['issue', 'create', '--repo', cfg.repo, '--title', title, '--body', body];
      const url = gh([...args, ...['ready-for-agent', ...labels].flatMap((label) => ['--label', label])]);
      return Number(url.split('/').pop());
    },
    addSubIssue: (parent, child) => link(`${parent}/sub_issues`, { field: 'sub_issue_id', n: child }),
    addBlockedBy: (n, blocker) => link(`${n}/dependencies/blocked_by`, { field: 'issue_id', n: blocker }),
    setPlanned: (n, model) => void setPlanned(cfg, n, model),
    setStatus: (n, status) => void setStatus(cfg, n, status),
    comments(n) {
      const out = gh(['issue', 'view', String(n), '--repo', cfg.repo, '--json', 'comments']);
      return JSON.parse(out).comments.map((c) => c.body);
    },
    comment: (n, body) => comment(cfg, n, body),
    closeIssue(n) {
      if (getIssue(cfg, n).state === 'OPEN') {
        gh(['issue', 'close', String(n), '--repo', cfg.repo, '--reason', 'not planned']);
      }
    },
    reopenIssue(n) {
      if (getIssue(cfg, n).state !== 'OPEN') {
        gh(['issue', 'reopen', String(n), '--repo', cfg.repo]);
      }
    },
  };
}
