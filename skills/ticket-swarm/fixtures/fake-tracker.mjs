// The fake tracker (`gh`) of the end-to-end harnesses of the runner: the issues of a board and their field writes.
import { boardWrite } from './board-write.mjs';

const BODY = '## What to build\n\nOne file.\n';

/** The GraphQL answer for issue `number`: `{ state, title, body, status, planned }`, on board item `I<number>`. */
export function graphqlOf(number, issue) {
  const select = Object.entries({ S: issue.status, M: issue.planned }).filter(([, v]) => v);
  const node = {
    id: `I${number}`,
    project: { id: 'P' },
    fieldValues: { nodes: select.map(([id, name]) => ({ name, field: { id } })) },
  };
  const data = {
    id: `N${number}`,
    number,
    state: issue.state,
    title: issue.title,
    body: issue.body,
    projectItems: { nodes: [node] },
    blockedBy: { nodes: [] },
    subIssues: { nodes: [] },
  };
  return JSON.stringify({ data: { repository: { issue: data } } });
}

/** Applies a board field write to `item`: a status write sets its status. Returns the answer of GitHub. */
export function applyWrite(item, write) {
  if (write.fieldId === 'S') {
    item.status = write.value;
  }
  return write.answer;
}

/** The `gh issue` verbs of the multi-issue tracker. */
const ISSUE_VERBS = {
  close: (issue) => {
    issue.state = 'CLOSED';
    return '';
  },
  view: (issue, number) => JSON.stringify({ ...issue, number, title: 'One file', comments: [] }),
};

/**
 * Fake `gh`: open Sonnet issues "One file" with no children, each made when first named. `issue <verb> <n>` names
 * its issue, a board write its item `I<n>`, a GraphQL query its `number=` or `n=` argument; else it is `n`.
 */
export function ticketTracker(n) {
  const issues = new Map();
  const issueOf = (number) => {
    if (!issues.has(number)) {
      issues.set(number, { state: 'OPEN', status: 'Ready', body: BODY });
    }
    return issues.get(number);
  };
  const graphql = (args) => {
    const number = Number(/(?:number|n)=(\d+)/u.exec(args.join(' '))?.[1] ?? n);
    return graphqlOf(number, { ...issueOf(number), title: 'One file', planned: 'Sonnet' });
  };
  return (args) => {
    const write = boardWrite(args);
    const named = Number(write ? write.itemId.slice(1) : args[0] === 'issue' ? args[2] : n) || n;
    if (write) {
      return applyWrite(issueOf(named), write);
    }
    if (args[0] === 'api') {
      return args[1] === 'graphql' ? graphql(args) : '';
    }
    if (args[0] === 'issue') {
      return ISSUE_VERBS[args[1]]?.(issueOf(named), named) ?? '';
    }
    return args[0] === 'project' ? '' : '[]';
  };
}

/** The `gh issue` verbs of the one-issue tracker, on its issue `is`. */
const commentVerbs = (n, is) => ({
  view: () => JSON.stringify({ ...is, number: n, comments: is.comments.map((b) => ({ body: b })) }),
  comment: (args) => {
    is.comments.push(args[args.indexOf('--body') + 1]);
    return '';
  },
  close: () => {
    is.state = 'CLOSED';
    return '';
  },
  list: () => JSON.stringify([{ number: n, body: is.body, state: is.state }]),
  edit: () => '',
});

/**
 * Fake `gh`: one open Sonnet issue `n` titled `title` that keeps its comments. Returns `{ is, gh }`: `is` is the
 * issue, with its board fields in `is.item`.
 */
export function issueTracker(n, { body, title }) {
  const item = { status: 'Ready', planned: 'Sonnet' };
  const is = { n, title, body, state: 'OPEN', item, comments: [] };
  const verbs = commentVerbs(n, is);
  const gh = (args) => {
    const write = boardWrite(args);
    if (write) {
      return applyWrite(item, write);
    }
    if (args[0] === 'api') {
      if (args[1] === 'graphql') {
        return graphqlOf(n, { ...is, ...item });
      }
      return /issues\/\d+$/u.test(args.find((a) => a.startsWith('repos/')) ?? '') ? String(n + 10_000) : '';
    }
    if (args[0] === 'issue' && verbs[args[1]]) {
      return verbs[args[1]](args);
    }
    return args[0] === 'project' ? '' : '[]';
  };
  return { is, gh };
}
