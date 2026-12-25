import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { codeRepo, readMark, scrubShared } from '../../../update-gh-board/board.mjs';
import { ghTracker } from '../optimizer/optimizer-apply.mjs';
import { readLanding, writeLanding } from './landing.mjs';

export const CI_LOOPS = 2;

const LABEL = 'ci-fix';
const TAIL_LINES = 60;
const TAIL_CHARS = 4000;

const JOB = /\/actions\/runs\/\d+\/job\/(?<job>\d+)/u;

function ghText(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 256 << 20 });
  return r.status === 0 ? (r.stdout ?? '') : '';
}

export function logTail(text) {
  const lines = stripVTControlCharacters(String(text))
    .split(/\r?\n/u)
    .map((line) => line.replace(/^[^\t]*\t[^\t]*\t(?:\uFEFF)?(?:\d{4}-\S+Z )?/u, '').trimEnd())
    .filter(Boolean);
  return lines.slice(-TAIL_LINES).join('\n').slice(-TAIL_CHARS);
}

function failureOf({ name, link }, { cfg, read }) {
  const job = JOB.exec(link ?? '')?.groups.job;
  const log = job ? logTail(read(['run', 'view', '--repo', codeRepo(cfg), '--job', job, '--log-failed'])) : '';
  const title = link && !readMark(cfg.root) ? `### [${name}](${link})` : `### ${name}`;
  const shown = scrubShared(cfg.root, log).replaceAll('```', "'''");
  return log ? `${title}\n\n\`\`\`text\n${shown}\n\`\`\`` : title;
}

function bodyOf({ cfg, parent, head, failed, read, marker }) {
  const what =
    `CI fails on the pull request of \`parent/${parent}\` at \`${head.slice(0, 8)}\`. ` +
    'Find the cause and fix it in the code. Do not skip, weaken or delete a check or a test.';
  return [
    `## Parent\n\n#${parent}`,
    `## What to build\n\n${what}`,
    ...failed.map((check) => failureOf(check, { cfg, read })),
    `## Acceptance criteria\n\n${failed.map((c) => `- [ ] The check "${c.name}" passes`).join('\n')}`,
    marker,
  ].join('\n\n');
}

export function fixCi({ cfg, parent, head, failed }, { tracker = ghTracker(cfg), read = ghText } = {}) {
  const loops = readLanding(cfg.root, parent)?.ciLoops ?? [];
  if (loops.filter((sha) => sha !== head).length >= CI_LOOPS) {
    return null;
  }
  const marker = `<!-- swarm-ci ${parent} ${head} -->`;
  const n =
    tracker.findIssue(marker) ??
    tracker.createIssue({
      title: `CI fails: ${failed.map((c) => c.name).join(', ')}`.slice(0, 120),
      body: bodyOf({ cfg, parent, head, failed, read, marker }),
      labels: [LABEL],
    });
  tracker.addSubIssue(parent, n);
  tracker.setPlanned(n, 'Tier 2');
  tracker.setStatus(n, 'Ready');
  writeLanding(cfg.root, parent, { ciLoops: [...new Set([...loops, head])] });
  return n;
}
