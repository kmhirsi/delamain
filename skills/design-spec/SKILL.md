---
name: design-spec
description: Infer a repo's design spec (tokens, palette, scales, type, themes, contrast, parts, command line output) by script, grade its UI hygiene, and write a report with the failure points and next steps. Use when the user wants the UI section for a repo, to know how clean a repo's design is, or to start bringing any codebase (web, mobile, desktop, CLI) to one design system.
---

# Design spec

One command reads a whole repo and writes two files. Run it from the repo root of delamain:

```sh
node skills/design-spec/spec.mjs <repo> --out <dir>    # writes <dir>/design-spec.json and <dir>/DESIGN-REPORT.md
node skills/design-spec/spec.mjs <repo> --json         # prints the spec
node skills/design-spec/spec.mjs <repo> --strict       # exits 1 when the verdict is failing
```

The Web UI runs the same thing from the UI view of any repo that is not delamain (`POST /design-spec`), and `delamain design <repo>` runs it from the CLI.

## What it reads

- **Surfaces.** Web (CSS, HTML, JSX/TSX, Vue, Svelte, Tailwind classes), Android XML and Compose, Swift and colorsets, XAML and C#, Python (Qt, Tk), Flutter, Go and Rust TUIs, design token JSON, and command line output (chalk and its kin, rich, click, colorama, termcolor, lipgloss, tput, raw escape codes).
- **Scope.** Docs, tests, fixtures, examples, mocks and vendored code are left out (`NOT_PRODUCT` in `spec.mjs`), and so is every `exclude` line in the repo's `ui-census.json`. The report gives the count left out.
- **Kind.** `visual`, `cli`, `mixed`, or no UI at all.

## How it grades

Each check scores 0 to 1 against a weight. The checks: the code can be read, tokens are declared, colours go through tokens, palette size and near-duplicates, lengths on a scale, copy-pasted rules, inline styles, themes, text contrast, font families. A command line tool has its own checks: NO_COLOR and pipes, raw escape codes, styles in one place, status symbols, output colours.

- **Gate.** When almost every colour is written by hand (colour use under `GATE`), or no tokens are declared, the grade is capped at 49 and the verdict is `failing`, whatever the rest scores. The report says which check capped it.
- **Verdicts.** `clean` (B or better), `needs-work`, `failing`, `unreadable`, `unstyled` (a UI on the toolkit's defaults, nothing to grade), `no-ui`.

## Reading the report

The banner at the top is the answer: the verdict, what fails, and the top three next steps. Below it are the failure points with `file:line` and the next steps with the score each one would gain. The rest is the spec itself: colour tokens, palette, hand-written colours with the token to use in their place, scales, type, themes, contrast, command line output, parts and assets.

## Rules

- Report the verdict and the banner's failure points to the owner as they are. A `failing` repo is said to fail, loudly.
- A suggestion of the form `→ use <token>` is a guess by colour distance. Check it before a mass replace.
- When a repo's grade looks wrong, find the reader or check that is wrong, fix it with a test in `spec.test.mjs`, and run the repo again. Never tune a threshold for one repo.
