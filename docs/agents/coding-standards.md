# Coding Standards

Enforced gates for `kmhirsi/delamain`.

## Commands

- `npm run check`: Run all read-only gates (`check:format`, `check:lint`) in parallel via `skills/setup-coding-standards/check.mjs`.
- `npm run fix`: Auto-format with Prettier (`fix:format`), then run `npm run check`.
- `npm test`: Run the `node --test` suite across `bin/**/*.test.mjs` and `skills/**/*.test.mjs`.
- `npm run test:unit -- [files...]`: Run every test file that is not end-to-end, plus the files given (`bin/test-unit.mjs`). Each file runs in a process of its own, at below-normal priority so that the machine stays usable, up to `SWARM_TEST_JOBS` at once (default 80% of the CPUs, or every CPU when `CI` is `true` or `1`). A local run also holds itself, and every process it starts, to 80% of the CPUs by their affinity (Windows and Linux; macOS has none), so it never takes the whole machine, and runs at most one end-to-end file per 6 CPUs together (`SWARM_TEST_E2E`; no limit on CI). The cap starts full and never falls for a slow file: no file starts while the CPUs are over 80% busy (95% on CI) (read from `os.cpus()` each second), a timeout halves the cap, and at most 4 files that launch a browser run together (`SWARM_TEST_BROWSERS`). Runs going on at the same time on one machine, each in its own worktree, split both caps between them. A file is stopped and fails with its name when it runs 60 s over three times its expected time: the longest of the last 5 passing runs of its current content (kept in `.claude/swarm/test-times.json` of the main checkout, shared by every worktree), else 5 min for a unit file and 15 min for an end-to-end file. A stopped file runs again alone with twice the limit. `--budget <seconds>` stops the run when the time is out, runs the files quickest first (those named after `--first` before the rest), prints an `OUT OF TIME` banner, and exits 3 when no test failed. A local run (not CI) stops at the first failed file, stops any file at 10 min, and does not run a timed-out file again. With `--budget-passes`, a run that ends out of time with no failed test exits 0 and prints a loud line that the gate log repeats. The ticket check and the full gate of this repo each have a budget of 480 s and pass when out of time, and a failed check is not run again (`swarm.retryFailed`). The ticket check runs the end-to-end files the ticket touched first. It warns about each unit file that took over 60 s: make it an end-to-end test. `npm run test:unit -- --only <files...>` runs just those files, with the same limits (`swarm.retest`).

## Test levels

- A test that runs the whole runner or app, or takes over 60 s, is end-to-end. Its file is named `*.e2e.test.mjs`.
- Every other test is a unit test, in a `*.test.mjs` file.
- A ticket round runs format, lint and suppressions, then the review, then the affected unit tests and the end-to-end files the ticket added or changed (`swarm.ticketChecks`, `swarm.affected`, `swarm.e2e`; the order is in `docs/agents/pipeline.json`). The full gates (`swarm.checks`) run at the end of a feature, and in this repo they cover as many test files as 480 s allow, quickest first; CI runs every test (`docs/adr/0006-unit-per-ticket-full-gates-per-feature.md`).

## Tools & Configs

- **Formatter**: Prettier (`.prettierrc.json`, `.prettierignore`), plus `.editorconfig` and `.gitattributes` (`eol=lf`). Formatting is never baselined.
- **Linter**: `oxlint` (`.oxlintrc.json`), with `correctness`, `suspicious`, and `perf` categories set to `error`, and `no-undef`, so a name with no import fails.
- **Git hooks**: `lefthook` (`lefthook.yml`), installed via `npm run prepare`. Pre-commit formats staged files and runs `npm run check:lint`.
- **Pre-push**: `git push` runs the unit tests that the push affects (`bin/pre-push.mjs`, `affectedTests`; every unit test when that cannot be told or more than 100 files are affected), never the end-to-end ones, for at most 5 minutes (`DELAMAIN_PREPUSH_SECONDS` changes it). It refuses the push when the branch is behind `origin/main` (merge `origin/main` first) or when a test fails. A run that ends out of time prints a loud `OUT OF TIME` banner and lets the push go, for CI runs the rest. `DELAMAIN_SKIP_PREPUSH_TESTS=1 git push` skips the run, and the output says so.
- **CI**: `.github/workflows/ci.yml` runs `npm run check` and `npm test` on pushes to `main` and pull requests. Each system splits the test files over four machines (`npm test -- --share 1/4`), with at most 2 browser files at once on each: more than that overloads them, and browser tests then run out of time.

## Exceptions

- `docs/vendor/**` is excluded from Prettier and `oxlint` because it contains vendored third-party code: `thinking-orbs`, which `docs/mock.html` loads, and `monaco`, the built editor that the Web UI serves. `node bin/build-editor.mjs` writes `monaco` from `bin/editor-build/` (a locked recipe), and `node bin/build-editor.mjs --check` builds it again and compares every byte. Never edit it by hand.
- `no-await-in-loop` is on. A loop that awaits on purpose (polling, sequential `gh`/git calls) is a `for await` loop; `loopWhile` (`skills/ticket-swarm/runner/loop/loop-while.mjs`) gives the turns of a `while` or counted loop.
- `skills/ticket-swarm/fixtures/**` is excluded from Prettier so test fixtures retain their exact byte layout.

## Zero suppressions

This repo carries no suppression. Do not add one of these, in a file, in the lint config or in a lint, test or hook command:

- a lint disable comment (`eslint-disable`, `oxlint-disable`, `biome-ignore`), or a type bypass (`@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`);
- a coverage ignore comment (`istanbul ignore`, `c8 ignore`, `node:coverage ignore`);
- a test skip call or option (`.skip(`, `.only(`, `.todo(`, `skip:`, `only:`, `todo:`);
- a script or hook bypass flag (`--no-verify`, `--passWithNoTests`), or a lowered lint setting (a rule or category set below `error`).

## No comments

Code carries no comment either: no line or block comment, no JSDoc, no file header, in JavaScript, CSS, HTML (markup, `<script>` and `<style>`), shell and YAML. A comment is most often written to justify a bad practice ("kept for old boards", "a workaround until…", "this is safe because…"); do the work properly instead. What a comment would say goes into a name, a test, `docs/` or an ADR.

Not comments: a shebang on the first line, and a comment token inside a string, a template or a regex. `vendor/` and `fixtures/` are not scanned, so a fixture repo keeps the comments its test needs (the `// lint-flaw:` markers of the broken stack fixtures, the comments of fixture repos in other languages).

The `suppressions` health check (`skills/ticket-swarm/health/suppressions.mjs`) scans the tracked files and blocks Start when it finds a suppression or a comment. Fix the code, or ask for a decision; do not suppress.
