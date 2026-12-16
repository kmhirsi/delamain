// The proof record of a demo: `.claude/swarm/proofs/p<parent>/<milestone>-<k>/proof.json`, with its media
// files beside it. `<k>` counts the attempts of a milestone from 1.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { listFiles, readJson, writeAtomic } from '../files.mjs';
import { tierKey } from '../ladder/ladder.mjs';

const VERDICTS = ['PASS', 'GAPS', 'BLOCKED'];
const STATUSES = ['shown', 'not-present', 'failed'];
const SIZES = ['small', 'large'];
const PLANNED = ['Tier 1', 'Tier 2', 'Tier 3'];

/** What the runner keeps out of Git: the proof folders and the throwaway clones of a demo. */
const EXCLUDED = ['.claude/swarm/proofs/', '.tmp-demo/'];

const milestoneDir = (root, parent) => path.join(root, '.claude', 'swarm', 'proofs', `p${parent}`);

export const proofDir = (root, parent, milestone, attempt) =>
  path.join(milestoneDir(root, parent), `${milestone}-${attempt}`);

/** The attempt numbers of a milestone that have a folder, newest first. */
function attempts(root, parent, milestone) {
  const prefix = `${milestone}-`;
  return listFiles(milestoneDir(root, parent))
    .filter((name) => name.startsWith(prefix) && /^\d+$/u.test(name.slice(prefix.length)))
    .map((name) => Number(name.slice(prefix.length)))
    .toSorted((a, b) => b - a);
}

export const nextAttempt = (root, parent, milestone) => (attempts(root, parent, milestone)[0] ?? 0) + 1;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isCount = (v) => Number.isInteger(v) && v > 0;
const isOptionalText = (v) => v === undefined || v === null || typeof v === 'string';

/** Adds `<field>: <what>` to `errors` unless `ok`. */
const expect = (errors, ok, field, what) => {
  if (!ok) {
    errors.push(`${field}: ${what}`);
  }
};

const oneOf = (errors, value, list, field) =>
  expect(errors, list.includes(value), field, `must be one of ${list.join(', ')}`);

const text = (errors, value, field) => expect(errors, isText(value), field, 'must be a non-empty string');

/** Checks each object of the list `value` with `check`. */
function each(errors, value, field, check) {
  if (!Array.isArray(value)) {
    errors.push(`${field}: must be a list`);
    return;
  }
  for (const [i, item] of value.entries()) {
    if (isObject(item)) {
      check(item, `${field}[${i}]`);
    } else {
      errors.push(`${field}[${i}]: must be an object`);
    }
  }
}

function checkSide(errors, side, field) {
  if (!isObject(side)) {
    errors.push(`${field}: must be an object`);
    return;
  }
  oneOf(errors, side.status, STATUSES, `${field}.status`);
  expect(
    errors,
    Array.isArray(side.files) && side.files.every((f) => isText(f)),
    `${field}.files`,
    'must be a list of file names',
  );
  expect(errors, isOptionalText(side.text), `${field}.text`, 'must be a string');
}

/** The faults of a proof record, one `<field>: <what>` each; none when it is valid. */
export function validateProof(obj) {
  if (!isObject(obj)) {
    return ['proof: must be an object'];
  }
  const errors = [];
  expect(errors, obj.version === 1, 'version', 'must be 1');
  expect(errors, isCount(obj.parent), 'parent', 'must be an issue number');
  expect(errors, /^(pr|human-\d+)$/u.test(obj.milestone), 'milestone', 'must be pr or human-<n>');
  expect(errors, isCount(obj.attempt), 'attempt', 'must be a number from 1');
  for (const field of ['head', 'base', 'startedAt', 'endedAt']) {
    text(errors, obj[field], field);
  }
  oneOf(errors, obj.verdict, VERDICTS, 'verdict');
  if (obj.verdict === 'BLOCKED') {
    text(errors, obj.reason, 'reason');
  } else {
    expect(errors, isOptionalText(obj.reason), 'reason', 'must be a string');
  }
  each(errors, obj.scenarios, 'scenarios', (s, at) => {
    for (const field of ['id', 'story', 'title']) {
      text(errors, s[field], `${at}.${field}`);
    }
    checkSide(errors, s.before, `${at}.before`);
    checkSide(errors, s.after, `${at}.after`);
    expect(errors, isOptionalText(s.note), `${at}.note`, 'must be a string');
  });
  each(errors, obj.gaps, 'gaps', (g, at) => {
    for (const field of ['id', 'story', 'problem', 'evidence']) {
      text(errors, g[field], `${at}.${field}`);
    }
    oneOf(errors, g.size, SIZES, `${at}.size`);
    expect(errors, tierKey(g.planned) !== null, `${at}.planned`, `must be one of ${PLANNED.join(', ')}`);
  });
  expect(errors, isOptionalText(obj.script), 'script', 'must be a file name');
  expect(errors, obj.cost === undefined || obj.cost === null || Number.isFinite(obj.cost), 'cost', 'must be a number');
  return errors;
}

export function writeProof(dir, proof) {
  mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
}

/** The record in `dir`, not validated; null when it is missing or unreadable. */
export const readProof = (dir) => readJson(path.join(dir, 'proof.json'));

/** The valid proof of the newest attempt of a milestone, of commit `head` when given; null with none. */
export function latestProof(root, parent, milestone, { head } = {}) {
  for (const attempt of attempts(root, parent, milestone)) {
    const proof = readProof(proofDir(root, parent, milestone, attempt));
    if (proof && validateProof(proof).length === 0 && (head === undefined || proof.head === head)) {
      return proof;
    }
  }
  return null;
}

/** The PR comment of a valid proof: text only, so it names no media file. */
export function proofPrText(proof) {
  const lines = [
    `## Proof: ${proof.verdict}`,
    '',
    `Milestone \`${proof.milestone}\`, attempt ${proof.attempt}, head \`${proof.head.slice(0, 7)}\``,
  ];
  if (proof.reason) {
    lines.push('', proof.reason);
  }
  if (proof.scenarios.length > 0) {
    lines.push('', '### Scenarios', '');
    for (const s of proof.scenarios) {
      lines.push(`- **${s.title}** (before: ${s.before.status}, after: ${s.after.status})`, `  Story: ${s.story}`);
    }
  }
  if (proof.gaps.length > 0) {
    lines.push('', '### Gaps', '');
    for (const g of proof.gaps) {
      lines.push(`- ${g.problem} (${g.size}, ${g.planned})`, `  Story: ${g.story}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Add the proof folders and demo clones to the repo's own exclude file, so no tracked file changes. Nothing
 * happens outside a Git repo, and a failed write is ignored: it must never stop a run.
 */
export function excludeProofs(root) {
  const git = spawnSync('git', ['-C', root, 'rev-parse', '--show-prefix', '--git-path', 'info/exclude'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (git.status !== 0) {
    return;
  }
  const [prefix, target] = git.stdout.split(/\r?\n/u);
  const file = path.resolve(root, target);
  try {
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const lines = new Set(existing.split(/\r?\n/u));
    const missing = EXCLUDED.map((entry) => `/${prefix}${entry}`).filter((line) => !lines.has(line));
    if (missing.length > 0) {
      mkdirSync(path.dirname(file), { recursive: true });
      const start = existing && !existing.endsWith('\n') ? '\n' : '';
      appendFileSync(file, `${start}${missing.join('\n')}\n`);
    }
  } catch {
    // The next run writes them.
  }
}
