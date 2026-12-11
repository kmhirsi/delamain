// The review of a context doc: a cheap agent judges it against the skill that covers it. The run happens only on
// demand; the checks read the cached verdict of the current content, and run nothing.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { STANDARDS } from '../standards/cheating.mjs';
import { adrFiles, healthConfig, rulesName } from './context.mjs';
import { cacheKey, probeRunner, readCache, skillText } from './probe.mjs';

/** The skill that judges each kind of doc; `health.reviewSkills` of the board config replaces any of them. */
export const REVIEW_SKILLS = {
  rules: 'writing-for-agents',
  map: 'codebase-design',
  glossary: 'domain-modeling',
  adr: 'domain-modeling',
  standards: 'setup-coding-standards',
  // The review of a part or an area in the Codebase view, not of a doc.
  architecture: 'improve-codebase-architecture',
};

/** The kind of doc of each row with a review, by check id. */
const ROWS = {
  'claude-md': 'rules',
  'map-doc': 'map',
  glossary: 'glossary',
  adr: 'adr',
  'coding-standards-doc': 'standards',
};

/** The kind of the cache key of a review verdict. */
const KIND = 'review';
const STATUSES = new Set(['pass', 'warn', 'fail']);
/** The most characters of one doc the prompt holds. */
const DOC_MAX = 100_000;
const SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: [...STATUSES] },
    detail: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { message: { type: 'string' }, file: { type: 'string' }, line: { type: 'integer' } },
        required: ['message'],
      },
    },
  },
  required: ['status', 'detail', 'findings'],
};

/** The doc names that `health.reviewSkills` takes beside a kind. */
const KIND_OF_DOC = {
  'CLAUDE.md': 'rules',
  'AGENTS.md': 'rules',
  'MAP.md': 'map',
  'docs/MAP.md': 'map',
  'GLOSSARY.md': 'glossary',
  ADRs: 'adr',
  'docs/adr': 'adr',
  'coding-standards.md': 'standards',
  ...Object.fromEntries(STANDARDS.map((name) => [name, 'standards'])),
};

/** The skills that `health.reviewSkills` of the repo `root` names, by kind of doc. */
export function ownSkills(root) {
  const own = healthConfig(root).reviewSkills ?? {};
  const valid = Object.entries(own)
    .filter(([, skill]) => typeof skill === 'string' && /^[\w-]+$/u.test(skill))
    .map(([name, skill]) => [Object.hasOwn(KIND_OF_DOC, name) ? KIND_OF_DOC[name] : name, skill]);
  return Object.fromEntries(valid);
}

/** The skill of each kind of doc in the repo `root`. */
export const reviewSkills = (root) => ({ ...REVIEW_SKILLS, ...ownSkills(root) });

/** The docs of `kind` that exist, as paths from the repo root with `/`. */
function filesOf(root, kind, provider) {
  if (kind === 'adr') {
    return adrFiles(root)
      .map((file) => path.relative(root, file).replaceAll('\\', '/'))
      .toSorted();
  }
  const names = {
    rules: [rulesName(root, provider)],
    map: ['docs/MAP.md'],
    glossary: ['GLOSSARY.md'],
    standards: STANDARDS,
  }[kind];
  return names.filter((name) => existsSync(path.join(root, name))).slice(0, 1);
}

/** What the row `id` reviews: its skill, its docs and the hash of their content; null with no doc. */
function targetOf(root, id, provider) {
  if (!Object.hasOwn(ROWS, id)) {
    return null;
  }
  const kind = ROWS[id];
  const files = filesOf(root, kind, provider);
  if (files.length === 0) {
    return null;
  }
  const texts = files.map((file) => readFileSync(path.join(root, file), 'utf8'));
  const hash = createHash('sha256');
  for (const [at, text] of texts.entries()) {
    // One doc: the hash of its content. More docs: their names count too.
    hash.update(files.length > 1 ? `${files[at]}\0${text}\0` : text);
  }
  return { skill: reviewSkills(root)[kind], files, texts, hash: hash.digest('hex').slice(0, 12) };
}

/**
 * `checks` with the reviews: a row with a doc gets `review` with its skill and docs. The cached verdict of the
 * current content replaces its status and detail, and adds the findings and the cost.
 */
export function withReviews(root, checks, { provider } = {}) {
  const cache = readCache(root);
  return checks.map((check) => {
    let target;
    try {
      target = targetOf(root, check.id, provider);
    } catch {
      return check;
    }
    if (!target) {
      return check;
    }
    const review = { skill: target.skill, files: target.files };
    const hit = cache[cacheKey(KIND, check.id, target.hash)];
    if (!hit || !STATUSES.has(hit.status)) {
      return { ...check, review };
    }
    const { findings = [], costUsd = 0, at } = hit;
    return {
      ...check,
      status: hit.status,
      detail: hit.detail || 'reviewed',
      review: { ...review, findings, costUsd, at },
    };
  });
}

const numbered = (text) =>
  text
    .slice(0, DOC_MAX)
    .split('\n')
    .map((line, at) => `${at + 1}: ${line.replace(/\r$/u, '')}`)
    .join('\n');

function promptOf({ skill, files, texts }) {
  const docs = files.map((file, at) => `<doc path="${file}">\n${numbered(texts[at])}\n</doc>`);
  return [
    `Judge the document below against the skill "${skill}" above. You may read the repo to check what it says.`,
    'Change nothing.',
    'Answer with status "pass", "warn" or "fail", one line in detail, and in findings each problem with its message,',
    'the file path and the line number (the number before the colon).',
    ...docs,
  ].join('\n');
}

/** The finding with a text message, a file path with `/` and a line only when it is a line number. */
function findingOf(finding, files) {
  const message = typeof finding === 'string' ? finding : String(finding?.message ?? '');
  const named = String(finding?.file ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\//u, '');
  const file = named || (files.length === 1 ? files[0] : '');
  const line = Number(finding?.line);
  return { message, ...(file && { file }), ...(Number.isInteger(line) && line > 0 && { line }) };
}

/** One review per key at a time: a second request for a running one joins it. */
const runner = probeRunner();

/**
 * Reviews the docs of the row `id` now, also with a cached verdict, and caches the verdict. `provider` is an adapter
 * or an id; else the config's.
 * @param {{ root: string, id: string, provider?: any, exec?: Function }} options
 */
export async function reviewDoc({ root, id, provider, exec }) {
  const target = targetOf(root, id, provider?.id ?? provider);
  if (!target) {
    throw new Error(`The row "${id}" has no doc to review.`);
  }
  if (!skillText(root, target.skill)) {
    throw new Error(`The skill "${target.skill}" has no SKILL.md.`);
  }
  return runner({
    root,
    provider,
    ...(exec && { exec }),
    prompt: promptOf(target),
    skill: target.skill,
    schema: SCHEMA,
    judge: ({ verdict }) => ({ ...verdict, findings: verdict.findings.map((f) => findingOf(f, target.files)) }),
    fresh: true,
    kind: KIND,
    id,
    hash: target.hash,
  });
}
