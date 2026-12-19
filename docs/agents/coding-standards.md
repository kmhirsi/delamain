# Coding Standards

Enforced gates for `kmhirsi/delamain`.

## Commands

- `npm run check`: Run all read-only gates (`check:format`, `check:lint`) in parallel via `skills/setup-coding-standards/check.mjs`.
- `npm run fix`: Auto-format with Prettier (`fix:format`), then run `npm run check`.
- `npm test`: Run the `node --test` suite across `bin/**/*.test.mjs` and `skills/**/*.test.mjs`.
- `npm run test:unit -- [files...]`: Run every test file that is not end-to-end, plus the files given (`bin/test-unit.mjs`). Each file runs in a process of its own, the slowest expected first, up to `SWARM_TEST_JOBS` at once (default CPUs − 1, or every CPU when `CI` is `true` or `1`); the cap starts at half that (at all of it on CI, where nothing else shares the machine), rises by one each time a file ends within its expected time, falls by one when one ends late and halves when one times out; no file starts while a running file is past its expected time or the CPUs are over 85% busy (read from `os.cpus()` each second, so other work on the machine and other gates hold it back), but one file always runs, and the summary prints the most that ran at once, the lowest cap and how many files timed out. A file is stopped and fails with its name when it runs 30 s over its expected time: the longest of the last 5 passing runs of its current content (kept in `.claude/swarm/test-times.json` of the main checkout, shared by every worktree, so the runs of another branch's copy of a file set no limit for this one), else 5 min for a unit file and 15 min for an end-to-end file (a file runs 3 to 5 times slower in the full suite than alone, so only full runs record). So a hung test does not hold the gates lock. It warns about each unit file that took over 60 s. `npm run test:unit -- --only <files...>` runs just those files, with the same limits (`swarm.retest`).

## Test levels

- A test that runs the whole runner or app, or takes over 60 s, is end-to-end. Its file is named `*.e2e.test.mjs`.
- Every other test is a unit test, in a `*.test.mjs` file.
- A ticket round runs the unit tests and the end-to-end files the ticket added or changed (`swarm.ticketChecks`, `swarm.e2e`). The full gates (`swarm.checks`) run every test at the end of a feature (`docs/adr/0006-unit-per-ticket-full-gates-per-feature.md`).

## Tools & Configs

- **Formatter**: Prettier (`.prettierrc.json`, `.prettierignore`), plus `.editorconfig` and `.gitattributes` (`eol=lf`). Formatting is never baselined.
- **Linter**: `oxlint` (`.oxlintrc.json`), with `correctness`, `suspicious`, and `perf` categories set to `error`.
- **Git hooks**: `lefthook` (`lefthook.yml`), installed via `npm run prepare`. Pre-commit formats staged files and runs `npm run check:lint`.
- **Pre-push**: `git push` runs the unit tests that the push affects (`bin/pre-push.mjs`, `affectedTests`; every unit test when that cannot be told or more than 100 files are affected), never the end-to-end ones, for at most 5 minutes (`DELAMAIN_PREPUSH_SECONDS` changes it). It refuses the push when the branch is behind `origin/main` (merge `origin/main` first) or when a test fails. A run that ends out of time prints a loud `OUT OF TIME` banner and lets the push go, for CI runs the rest. `DELAMAIN_SKIP_PREPUSH_TESTS=1 git push` skips the run, and the output says so.
- **CI**: `.github/workflows/ci.yml` runs `npm run check` and `npm test` on pushes to `main` and pull requests.

## Exceptions

- `skills/ticket-swarm/vendor/**` is excluded from Prettier and `oxlint` because it contains vendored third-party code (`thinking-orbs`).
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
