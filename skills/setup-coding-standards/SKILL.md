---
name: setup-coding-standards
description: Set up pedantic, enforced coding standards for every language in the repo (lint, types, format, dead code, architecture, spelling, secrets, commits), baseline the existing violations, gate new code, and ticket the burn-down. Rerun when a language is added.
disable-model-invocation: true
---

# Setup coding standards

Agents write most of the code, so the standards can be **pedantic**: the strictest preset of each tool, errors not warnings, and no rule disabled for taste. A rule earns an exception only when it contradicts another tool (a formatter conflict) or the language's own idiom. The gate stays **green on old code and red on new violations** through a **baseline** that only shrinks.

Tool choices per language and per concern: [TOOLS.md](TOOLS.md). Read the rows for the languages you find.

It works for any language and any mix: Node, Rust, Go, Python, C++, and repos with several of them. Do not assume Node: a Rust or Go repo needs no `package.json`.

Bundled script (this folder, also run by `npx @kmhirsi/delamain check`):

- `check.mjs [--fix] [--only <name,name>]`: runs every `check:*` script of `package.json` in parallel (after every `fix:*` sequentially with `--fix`; `--only` limits to the listed gate names) and prints one line per gate. With no `check:*` script it runs the commands of `swarm.checks` in `docs/agents/board.json` instead, so a repo without Node gets the same one-line report.

In a Node repo, name each gate `check:<gate>` and each fixer `fix:<name>`, then wire `check` and `fix` to `check.mjs`. In any other repo, use the repo's own runner (`Makefile`, `justfile`, `cargo xtask`, a script in `scripts/`) or list the commands in `swarm.checks` directly.

### Where the gates go

Delamain reads the gates from `swarm.checks` in `docs/agents/board.json` (written by `delamain setup`). The swarm runs each entry on every merge, and Health's row "Gates cover format, lint, tests and types" passes only when the entries reach a real tool for each concern. Health follows `npm run <script>` into `package.json`, so `"npm run check"` counts when its scripts call the tools. It does not read a `Makefile`, so in a repo without Node list each command itself.

Commands Health counts, one per concern, by language (Types is needed only where a `tsconfig.json` exists or `jsconfig.json` sets `checkJs`):

| Language   | Format                                    | Lint                                                    | Tests                             | Types                  |
| ---------- | ----------------------------------------- | ------------------------------------------------------- | --------------------------------- | ---------------------- |
| JavaScript | `prettier --check .`                      | `oxlint --deny-warnings .`                              | `node --test`, `vitest`           | `tsc -p jsconfig.json` |
| TypeScript | `prettier --check .`                      | `oxlint --deny-warnings .`, `eslint --max-warnings 0 .` | `vitest run`                      | `tsc --noEmit`         |
| Python     | `ruff format --check .`                   | `ruff check .`                                          | `pytest`                          | `mypy .`, `pyright`    |
| Go         | `golangci-lint fmt --diff`                | `golangci-lint run`                                     | `go test ./...`                   | the compiler           |
| Rust       | `cargo fmt --all --check`                 | `cargo clippy --all-targets -- -D warnings`             | `cargo test`, `cargo nextest run` | the compiler           |
| C / C++    | `clang-format --dry-run --Werror <files>` | `clang-tidy <files> -- <flags>`                         | `ctest --preset <name>`           | the compiler           |
| Protobuf   | `buf format --diff --exit-code`           | `buf lint`                                              |                                   |                        |

A mixed repo lists the gates of each language: a Rust core with a TypeScript UI has both `cargo fmt --all --check` and `prettier --check .`. Every command must fail on a real problem: `gofmt -l .` prints the files but exits 0, so use `golangci-lint fmt --diff` (or a script that fails when the list is not empty).

Baselines are not handled by a bundled script: use each tool's native baseline mechanism from [TOOLS.md](TOOLS.md), or add a small repo-local baseline script (counting violations per file and rule in `.baseline/<name>.json`, failing on new or stale counts) for tools that lack one.

## Steps

### 1. Inventory

- Languages: `git ls-files | sed -n 's/.*\.\([^./]*\)$/\1/p' | sort | uniq -c | sort -rn`. Count config files (YAML, JSON, workflows, Dockerfiles) as languages too.
- Toolchains on this machine (`node`, `python`, `uv`, `go`, `cargo`, ...) and package managers in use.
- Existing standards: linter and formatter configs, type checker flags, `.editorconfig`, git hooks, CI jobs, scripts named `lint`, `format`, `check`.
- The repo's agent docs (`CLAUDE.md` / `AGENTS.md`): which commands agents already run, and any rule a tool would contradict.

Done when every tracked file type maps to a row in TOOLS.md or to "no tool" with a reason.

### 2. Plan and confirm

Show one table: concern, tool, preset, files covered, baseline mechanism. Tighten an existing tool before you replace it. Name any extra tool that needs a binary outside the package manager. Check each tool's peer dependencies against the repo's compiler version before you propose it (TOOLS.md names known gaps). Exclude vendored or imported material (design packages, generated files). Ask the user to confirm or cut rows.

### 3. Install and configure

- Pin every tool where the language pins tools: a dev dependency in `package.json`, `[dependency-groups]` or `[tool.uv]` in `pyproject.toml`, a `tool` directive in `go.mod`, `rust-toolchain.toml` with `components = ["rustfmt", "clippy"]`. A tool with no such home (`golangci-lint`, `gitleaks`) is pinned by version in CI and named in the doc.
- Say what you install and why before you install it. Install only what a gate runs.
- Configs live at the repo root, one per tool, in the tool's preferred format (`rustfmt.toml`, `clippy.toml`, `.golangci.yml`, `[tool.ruff]` in `pyproject.toml`, `.oxlintrc.json`).
- Add two entry points to the repo's script runner (`package.json` scripts, `Makefile`, `justfile`, ...):
  - `check`: every gate below, read-only, non-zero exit on any failure. Fast gates first.
  - `fix`: every auto-fixer and formatter, then `check`.
- Write the gates into `swarm.checks` in `docs/agents/board.json` (see Where the gates go). Run each one once. A gate that fails on today's code stays: baseline it (step 5) or report it, never weaken the command or the config so it passes.

### 4. Format once

Run the formatter over the whole repo twice (Prettier is not idempotent on long member chains; the second pass settles them), then until `format --check` passes. Then run the full test suite, slow tiers included: tests that read source files as text break on a reformat. Fix such a test to read statements, not lines (collapse whitespace, accept either quote style), never the source back to its old layout. Commit the format alone ("format only, no behaviour change") and add its hash to `.git-blame-ignore-revs`. Formatting is never baselined.

This step changes layout only. Auto-fixers that change code (lint `--fix`) belong to the burn-down, behind the test suite.

### 5. Baseline

For each linter, record today's violations with the baseline mechanism in TOOLS.md. The baseline file is committed. The gate must fail when:

- new code adds a violation, and
- a baselined violation is gone but still recorded (the baseline must be pruned, so it only shrinks).

Type checker flags: turn on every strict flag in TOOLS.md now, and baseline the errors (using the tool's native baseline, or a repo-local baseline script when the tool lacks one, such as `tsc`). Any script that ran the bare checker (`typecheck`, `build`) must call the baselined gate instead, or it fails on day one.

Inline suppressions need a reason (`-- <why>` or the tool's equivalent), enforced by a rule where the tool has one.

### 6. Enforce

- **Pre-commit hook**: format the staged files, then the fast baselined gates (types, lint) on the whole repo, since a baseline is per file and rule, not per staged line. Commit-message rules on `commit-msg`. It must finish in seconds; the full `check` belongs in CI.
  - In a Node repo use `lefthook` (a dev dependency, installed by the `prepare` script, so `npm install` sets the hook up in every clone).
  - In any other repo commit the hook as `.githooks/pre-commit` (a POSIX `sh` script, executable: `git update-index --chmod=+x .githooks/pre-commit`; Git for Windows runs it too), then run `git config core.hooksPath .githooks`. Git does not copy that setting into a clone: write the command into the README's setup steps and `docs/agents/coding-standards.md`, and into the repo's setup task if it has one (`make setup`, `just setup`). Health's row "Git hooks" reads `core.hooksPath`. Add `.githooks/* text eol=lf` to `.gitattributes`, or Git on Windows may check the hook out with CRLF. Make the hook fail on a formatter's output as well as on its exit code: `rustfmt --check` reading stdin exits 0 when the file differs.
- **CI**: one job runs `check` on every push and pull request.
- **Agents**: add `check` (or the fast part of it) to the commands the repo's agent docs make agents run before a commit, and to the swarm reviewer's checks (`docs/agents/board.md` repo notes when a board exists).

### 7. Burn down

Group the baseline by rule, then by folder, into tickets small enough for one agent context. Each ticket: remove its slice from the baseline and fix the code. Plan mechanical rules on Tier 1 and type-level rules on Tier 2. Publish them under one parent issue with `to-tickets` conventions (when the repo has a tracker).

### 8. Document

Write `docs/agents/coding-standards.md`: what `check` and `fix` run, the commands of `swarm.checks`, how a fresh clone gets the hook, where each config lives, how the baseline works, how to add a reasoned suppression, and the rule exceptions with their reason. Point to it from the repo's agent docs in one line.

## Done when

- `check` passes on a clean tree, or each gate that fails is reported with its first errors and left as it is.
- `npx @kmhirsi/delamain health` passes the rows "Gates cover format, lint, tests and types", "Lint rules not weakened", "Git hooks" and "Coding standards doc".
- For each gate, a planted violation in a scratch change makes `check` fail. Plant, run, revert. Report the gates that stayed green as broken.
- The hook, the CI job, the baseline files, the docs and the burn-down tickets exist and are committed.
