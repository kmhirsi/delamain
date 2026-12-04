# Coding Standards

Enforced gates for `kodawari-gh/delamain`.

## Commands

- `npm run check`: Run all read-only gates (`check:format`, `check:lint`) in parallel via `skills/setup-coding-standards/check.mjs`.
- `npm run fix`: Auto-format with Prettier (`fix:format`), then run `npm run check`.
- `npm test`: Run the `node --test` suite across `bin/**/*.test.mjs` and `skills/**/*.test.mjs`.

## Tools & Configs

- **Formatter**: Prettier (`.prettierrc.json`, `.prettierignore`), plus `.editorconfig` and `.gitattributes` (`eol=lf`). Formatting is never baselined.
- **Linter**: `oxlint` (`.oxlintrc.json`), with `correctness`, `suspicious`, and `perf` categories set to `error`.
- **Git hooks**: `lefthook` (`lefthook.yml`), installed via `npm run prepare`. Pre-commit formats staged files and runs `npm run check:lint`.
- **CI**: `.github/workflows/ci.yml` runs `npm run check` and `npm test` on pushes to `main` and pull requests.

## Exceptions

- `skills/ticket-swarm/vendor/**` is excluded from Prettier and `oxlint` because it contains vendored third-party code (`thinking-orbs`).
- `no-await-in-loop` is on. A loop that awaits on purpose (polling, sequential `gh`/git calls) is a `for await` loop; `loopWhile` (`skills/ticket-swarm/runner/loop-while.mjs`) gives the turns of a `while` or counted loop.
- `skills/ticket-swarm/fixtures/**` is excluded from Prettier so test fixtures retain their exact byte layout.
