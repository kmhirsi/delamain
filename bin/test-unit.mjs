// `npm run test:unit -- [files...]`: every test file that is not end-to-end (`*.e2e.test.mjs`), plus the files given.
// The files go to `node:test` in process: on Windows a command line through the shell is cut at 8191 characters.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { pathToFileURL } from 'node:url';

// The test files of `npm test`.
const TEST = /^(?:bin|skills)\/.*\.test\.mjs$/u;
const E2E = /\.e2e\.test\.mjs$/u;
const SLOW_MS = 60e3;

const slashed = (f) => f.replaceAll('\\', '/').replace(/^\.\//u, '');

/** The files to run: the unit test files of `tracked` (paths from the repo root), then those of `extra`. */
export function unitFiles(tracked, extra = []) {
  const unit = tracked.map(slashed).filter((f) => TEST.test(f) && !E2E.test(f));
  return [...new Set([...unit, ...extra.filter(Boolean).map(slashed)])];
}

/** The note that a run with test files prints: it also runs every unit test. '' when no files are given. */
export function filesNote(extra) {
  return extra.some(Boolean)
    ? 'note: this also runs every unit test; to run only these files, use: node --test <file>'
    : '';
}

function main(extra) {
  const root = path.resolve(import.meta.dirname, '..');
  process.chdir(root);
  const note = filesNote(extra);
  if (note) {
    console.log(note);
  }
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    // A tracked file deleted in the worktree does not run.
    .filter((f) => f && existsSync(f));
  const files = unitFiles(tracked, extra).map((f) => path.resolve(root, f));
  const slow = [];
  const stream = run({ files, concurrency: true });
  stream.on('test:fail', (data) => {
    if (!data.todo) {
      process.exitCode = 1;
    }
  });
  // The test of a whole file is named by its path, and takes the time of its process.
  stream.on('test:complete', ({ name, file, nesting, details }) => {
    if (nesting === 0 && file && path.resolve(name) === file && details.duration_ms > SLOW_MS) {
      slow.push(`${slashed(path.relative(root, file))} (${Math.round(details.duration_ms / 1000)}s)`);
    }
  });
  const report = stream.compose(spec);
  report.pipe(process.stdout);
  report.on('end', () => {
    for (const file of slow) {
      console.log(`warning: over ${SLOW_MS / 1000}s, make it an end-to-end test: ${file}`);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2));
}
