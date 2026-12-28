# Stacks and support

Delamain says, on the passport of every repo, how well it supports that repo: **Supported**, **Best effort** or **Unsupported**. The level comes from the languages the repo is made of and from the standards packs Delamain has verified. The code is `skills/ticket-swarm/health/stacks.mjs`; it is pure, and the passport (`webui/home/webui-passport.mjs`) and Health read it.

## Support levels

| Level       | When                                                                                                                   | What runs                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Supported   | Every language with at least 10% of the code files has a verified standards pack.                                      | Every check: the checks of every repo and each language pack.                   |
| Best effort | Any other git repo.                                                                                                    | The checks of every repo; a language with no verified pack has none of its own. |
| Unsupported | A folder that is not a git repo, or a repo whose main language builds only in a GUI tool (LabVIEW, Simulink, Scratch). | Nothing Delamain can promise.                                                   |

**The 10% rule.** A language counts when it has at least 10% of the code files of the repo. A smaller language (a build script, a few config files) does not lower the level; the passport names it under "Under 10% of the code, not counted". The share is of all the languages, not of the five the passport line shows.

**Companions.** HTML, CSS, Vue and Svelte are checked by the TypeScript and JavaScript packs. They need no pack of their own when the repo has TypeScript or JavaScript.

## Standards packs

A standards pack names the tools that gate one language, one per gate: format, lint, types, tests, coverage and security.

| Pack             | Format           | Lint               | Types                 | Tests                 | Coverage         | Security    | Verified |
| ---------------- | ---------------- | ------------------ | --------------------- | --------------------- | ---------------- | ----------- | -------- |
| TypeScript       | Prettier         | oxlint             | tsc strict            | Vitest, Playwright    | V8 to lcov       | osv-scanner | yes      |
| JavaScript       | Prettier         | oxlint             | tsc --checkJs (JSDoc) | node --test           | V8 to lcov       | osv-scanner | yes      |
| Python           | ruff format      | ruff check         | mypy                  | pytest                | coverage.py      | pip-audit   | yes      |
| Go               | gofmt, goimports | golangci-lint      | the compiler          | go test -race         | go test -cover   | govulncheck | yes      |
| Rust             | rustfmt          | clippy -D warnings | the compiler          | cargo nextest         | cargo llvm-cov   | cargo deny  | yes      |
| C++ and C        | clang-format     | clang-tidy         | -Wall -Werror         | GoogleTest with ctest | llvm-cov (gcovr) | ASan        | yes      |
| Protocol Buffers | buf format       | buf lint           | buf breaking          |                       |                  |             | yes      |

**Verified.** A pack is verified when its fixture repo proves, in CI on Linux, Windows and macOS, that every gate runs and fails when it should. Each verified pack has `skills/ticket-swarm/fixtures/stacks/<pack>/clean` (every gate passes) and `broken` (every gate fails), and the `stacks` job of `.github/workflows/ci.yml` runs `skills/ticket-swarm/health/stacks-proof.mjs` on the three systems; `npm test` does not run it, since it needs the tools of every pack. The lint flaw of a broken fixture is a `// lint-flaw:` line that the proof turns into a `debugger` statement on copy, so Delamain's own lint passes on the repo. The Go and Rust fixtures carry their flaws as they are, since Delamain's lint does not read them. The `typed` package of each holds its type flaw, so the other gates still build the rest; in the C++ fixture it is the `typed` library, which the test targets do not build. The C++ fixture builds with clang and CMake presets, fetches GoogleTest at a pinned hash, and its security gate runs the tests under AddressSanitizer. UBSan is not part of the gate: clang for Windows has no standalone UBSan runtime. The Protocol Buffers fixture has a `baseline/` module that `buf breaking` compares against; it has no tests, coverage or security gate. A pack is marked verified in `stacks.mjs` only with that job green; `stacks.test.mjs` fails when a verified pack has no fixture or no job.

Every pack in the table is verified.

**Ways in and out.** Each pack also says how its languages take input from outside, how they call out, and which calls are dangerous, for the Security lens of the architecture (`docs/SPEC.md`). The names are in `health/stacks-ways.mjs` and the rules of each language in `health/ways/`. `fixtures/ways/` has, for each language, files whose marked lines must be found and files that must stay quiet.

| What is found                    | JavaScript, TypeScript | Python | Go           | Rust         | C, C++         | Protocol Buffers |
| -------------------------------- | ---------------------- | ------ | ------------ | ------------ | -------------- | ---------------- |
| Opens a port                     | yes                    | yes    | yes          | yes          | yes            |                  |
| Answers requests                 | yes                    | yes    | yes          | yes          | yes            |                  |
| Answers messages                 | yes                    | yes    | yes          | yes          | yes            |                  |
| Offers a service call            | yes                    | yes    | its `.proto` | its `.proto` | its `.proto`   | yes              |
| Takes arguments                  | yes                    | yes    | yes          | yes          | yes            |                  |
| Opens files                      | yes                    | yes    | yes          | yes          | yes            |                  |
| Reads settings                   | yes                    | yes    | yes          | yes          | yes            |                  |
| Calls other servers              | yes                    | yes    | yes          | yes          | yes            |                  |
| Uses saved logins                | yes                    | yes    | yes          | yes          | yes            |                  |
| Runs shell commands              | yes                    | yes    | yes          | yes          | yes            |                  |
| Runs other programs              | yes                    | yes    | yes          | yes          | yes            |                  |
| Runs text as code                | yes                    | yes    | none         | none         | none           |                  |
| Unpacks data into objects        | none                   | yes    | yes          | none         | none           |                  |
| Builds a query from text         | yes                    | yes    | yes          | yes          | yes            |                  |
| Puts text in the page as HTML    | yes                    | yes    | yes          | yes          | not looked for |                  |
| Takes a file path from a request | yes                    | yes    | yes          | yes          | yes            |                  |
| Opens archives                   | yes                    | yes    | yes          | yes          | yes            |                  |
| Skips the certificate check      | yes                    | yes    | yes          | yes          | yes            |                  |
| Unchecked memory                 | none                   | none   | yes          | yes          | yes            |                  |
| Format taken from a variable     | none                   | none   | none         | none         | yes            |                  |

`none` means that the language has no such thing in its own library. The templates of a page (`.html`, `.jinja`, `.njk`, `.ejs` and `.hbs`) are read for HTML put in without escaping.

What the rules leave out on purpose:

- **Weak hashes.** `md5` and `sha1` are nearly always fine where they stand, so they would be noise.
- **A path built over several lines.** A file path from a request is found only when the request is named in the call itself.
- **A fixed name.** A file named by a literal is no way in.
- **How the address is made.** A call to a fixed address and one to an address from outside look the same in the list.

## Checks of every repo

These run on any git repo, whatever it is made of:

| Check                 | Tool                           |
| --------------------- | ------------------------------ |
| Secrets               | gitleaks                       |
| Known vulnerabilities | osv-scanner                    |
| Suppressions          | comment patterns               |
| Coverage              | an lcov or Cobertura report    |
| CI state              | the CI runs                    |
| Docs and board        | the README, docs and the board |

## On the passport

The passport line has the level as a badge after the kind. The passport panel has a **Support** section: the level and its reason, one row per counted language (its logo, its share, its level and its pack's tool for each gate), the languages under 10%, the checks that do not run and why, and the checks of every repo.
