// The structured results the agents return.

const PERMISSION_FIELD = {
  type: 'string',
  description:
    'empty, or the exact command or tool you need that the permission rules refused, and why. Fill it only when no allowed way exists; the runner asks the user to allow it.',
};

export const WORK_SCHEMA = {
  type: 'object',
  properties: {
    commit: { type: 'string', description: 'hash of your one commit this round, or empty' },
    summary: { type: 'string', description: 'one line: what changed, or what failed' },
    unmet: {
      type: 'array',
      items: { type: 'string' },
      description: 'per item not met: the item, why, the next action',
    },
    blocker: {
      type: 'string',
      description: 'empty, or what blocks the ticket and the decision or change that unblocks it',
    },
    permission: PERMISSION_FIELD,
  },
  required: ['commit', 'summary', 'unmet', 'blocker', 'permission'],
};
export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['PASS', 'FAIL'] },
    kind: {
      type: 'string',
      enum: ['', 'blocked'],
      description:
        'blocked: FAIL only, when your instructions say to block: you cannot review at all (no screenshot command, or it fails); else empty',
    },
    reason: { type: 'string', description: 'kind blocked: why you cannot review; else empty' },
    commands: { type: 'array', items: { type: 'string' }, description: 'per check: the command and pass or fail' },
    skipped: {
      type: 'array',
      items: { type: 'string' },
      description: 'per check of the ticket that you could not run (a screenshot with no browser): the check and why',
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', enum: ['coder', 'tester'], description: 'whose branch must fix it' },
          file: { type: 'string' },
          line: { type: 'integer' },
          problem: { type: 'string', description: 'what is wrong and the fix, at most 2 sentences' },
          acceptance: { type: 'string' },
          size: {
            type: 'string',
            enum: ['small', 'large'],
            description:
              'small: a local fix (a few lines, a moved test, a removed export); large: a design or behavior fix',
          },
        },
        required: ['role', 'file', 'problem', 'size'],
      },
    },
    unfinished: {
      type: 'boolean',
      description:
        'FAIL only: true when work is left undone because the ticket is too big for one agent run; false when the done work is wrong, forgotten or poor',
    },
    permission: PERMISSION_FIELD,
  },
  required: ['verdict', 'commands', 'findings', 'permission'],
};
const TEXT_LIST = { type: 'array', items: { type: 'string' } };
export const OPTIMIZER_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['split', 'replan', 'keep'],
      description: 'split into sub-tickets, set one new planned model, or change nothing',
    },
    reason: { type: 'string', description: 'why this action and these models, at most 3 sentences' },
    model: { type: 'string', enum: ['', 'haiku', 'sonnet', 'opus'], description: 'replan: the new model; else empty' },
    children: {
      type: 'array',
      description: 'split: the sub-tickets; else empty',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'short unique name inside this split' },
          title: { type: 'string' },
          what: { type: 'string', description: 'the behaviour this sub-ticket makes work' },
          acceptance: { ...TEXT_LIST, description: 'checkable items' },
          covers: {
            ...TEXT_LIST,
            description: 'source acceptance items, word for word, that `acceptance` states in other words',
          },
          testSeam: { type: 'string', description: 'module paths, exported signatures and test files' },
          files: { ...TEXT_LIST, description: 'the files this sub-ticket owns' },
          model: { type: 'string', enum: ['haiku', 'sonnet', 'opus'] },
          blockedBy: { ...TEXT_LIST, description: 'ids of the sibling sub-tickets that must finish first' },
        },
        required: ['id', 'title', 'what', 'acceptance', 'covers', 'testSeam', 'files', 'model', 'blockedBy'],
      },
    },
    permission: PERMISSION_FIELD,
  },
  required: ['action', 'reason', 'model', 'children', 'permission'],
};
export const MERGE_SCHEMA = {
  type: 'object',
  properties: {
    resolved: { type: 'boolean' },
    summary: { type: 'string', description: 'one line: what you settled, or the decision still needed' },
    permission: PERMISSION_FIELD,
  },
  required: ['resolved', 'summary', 'permission'],
};
