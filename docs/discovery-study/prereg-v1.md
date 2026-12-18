# Pre-registration: which model tier and which scripts production Delamain should use for discovery

Version 1, written 2026-12-17, before any model arm has run and before any held-out repo is cloned.

## 1. Question

Delamain discovers a repo on four axes. For each axis, which method should production use: the deterministic scripts it ships today, a model at one of three tiers, or scripts plus a model? Judge each by **accuracy against ground truth**, **cost**, **wall time** and **run-to-run stability**.

| Axis     | What it produces                                                                                                                                | Today                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Passport | kind (Web app, CLI, Library, Desktop app, Mobile app...), devices, OS and CPU it targets, languages, one-line about, support level              | scripts (`webui-passport.mjs`, `stacks.mjs`)                                                    |
| UX       | can the explorer walk the app from a fresh clone, and if not, the next step (env key, login, database, native build, emulator, nothing to walk) | scripts (`journeys/explore`, `next-step.mjs`)                                                   |
| UI       | the UI stack, the styling method, whether there are themes (light/dark), where the tokens live                                                  | scripts (`skills/design-spec`)                                                                  |
| Arch     | boxes (parts) and wires (imports between files)                                                                                                 | scripts for files and wires; **one tier3 agent run** writes the first `docs/MAP.md` (the parts) |

Tiers on the Claude provider: tier1 = haiku, tier2 = sonnet, tier3 = opus (`providers/claude.mjs` MODEL_MAP).

## 2. Arms

- **S**: the scripts, as committed on `feat/discovery-benchmark` at the time of the held-out run (commit hash recorded).
- **M1, M2, M3**: `claude -p --model <haiku|sonnet|opus> --output-format json`, cwd = the clone, read-only tools only (Read, Glob, Grep, and `git ls-files`), no web. The prompt gives the **same closed vocabulary** the scripts use (the enum of kinds, device names, OS names, next-step classes), so a model is not marked wrong for wording. Output: one JSON object against a fixed schema. Cost from `total_cost_usd`, time from wall clock.
- **S+M**: only where the scripts leave a field empty or weak (Passport `about`, Arch parts): the script output is given to the model, which fills the gap. Run only at the cheapest tier that passes on its own, to keep cost down.
- **Arch**: the arms run the **production code path**: `mapRun({ root, mode: 'first', dryRun: true })` from `webui-codebase-map.mjs`, with `run` wrapped to override `model` to tier1, tier2 or tier3. Same prompt, skill (`map-codebase`), schema and timeout as production. The script arm for Arch is the parts `codebaseOf` derives with no map doc.

## 3. Repos

- **Dev set (20)**: the repos the scripts were tuned on in this session: todomvc, 2048, clumsy-bird, excalidraw, svelte-realworld, react-realworld, nuxt-movies, next-commerce, microblog, bakerydemo, fastapi-template, ripgrep, httpie, commander, electron-quick-start, marktext, flameshot, nowinandroid, ignite, flutter-ui. The scripts have **seen** these repos, and their dev truth (passport) was written after seeing script output, so dev results are reported but **never used for the decision**.
- **Held-out set (11)**: never opened, cloned or run before this pre-registration. One per kind of repo: satnaing/astro-paper (Astro static site), sharkdp/bat (Rust CLI), jesseduffield/lazygit (Go TUI), psf/requests (Python library), iamkun/dayjs (JS library), sqlitebrowser/sqlitebrowser (C++ Qt desktop), android/sunflower (Android Kotlin Compose), gskinnerTeam/flutter-wonderous-app (Flutter mobile), hovancik/stretchly (Electron desktop), hextris/hextris (web game, static), django/djangoproject.com (Django site with database). Clone with `--depth 1`, record the HEAD.
- **Freeze rule**: no script changes between the first held-out run and the report. A fix made after seeing held-out output is allowed only as a separate, labeled "post-hoc" result, and a claim that it helps needs a fresh held-out batch it was not fixed on.

## 4. Ground truth

- Written **per held-out repo, before any arm (script or model) runs on it**, by reading its files by hand (manifests, entry files, README, CI, folder layout). No model run is used to write truth.
- Every truth claim names the **file that proves it** (path, and line where it helps), so a reviewer can audit any claim in a minute.
- Claims are facts with one right answer, not judgments:
  - Passport: kind; each device in and out; each OS ruled out; languages present and absent; 1 to 3 any-of keywords the about must contain; support level.
  - UX: the next-step class from a closed list (walkable as is, needs env or API key, needs login, needs database or server, needs native build, needs emulator or device, nothing to walk), plus what makes it so.
  - UI: UI stack name; styling method (Tailwind, CSS modules, plain CSS, CSS-in-JS, platform widgets, canvas); themes (none, light and dark, more); token source file, or none.
  - Arch: the **boundary partition**: each tracked source file goes to one unit that the repo itself declares (workspace package, crate, Gradle module, Go package folder, Python package, top-level src folder). This is not "the right map", only the coarse cut that any good map must respect.
- After all arms run, a sample of 20% of truth claims, chosen at random, is audited again against the files. The error rate of truth is reported.

## 5. Metrics

- **Claims axes (Passport, UX, UI)**: share of truth claims right, per repo, then the mean across repos (each repo weighs the same, so a big repo with many claims does not dominate).
- **Arch**, per map:
  - Coverage: share of tracked source files placed on a part (the production check `readMap(...).unmapped`).
  - Hallucination: paths the map names that do not exist (`goneOf`).
  - Boundary agreement: adjusted Rand index between the map's file-to-part assignment and the truth partition, over source files. Reported with the part count, since a map with one part per unit scores 1 and one part per file scores near 0.
  - Format: does the production parser read every part (`readMap` parts > 0, no parse errors).
- **Cost**: USD per repo from `total_cost_usd` (scripts: 0). **Time**: wall seconds. **Stability**: model arms run **3 times per held-out repo**; report the per-repo spread, and the share of claims on which the 3 runs agree.

## 6. Decision rule (fixed now)

For each axis, take the arm with the best held-out mean accuracy (best). Choose the **cheapest** arm whose accuracy is not worse than best by more than **5 points**, judged by a paired bootstrap over held-out repos (10 000 resamples, 95% interval of the difference; the arm passes if the lower bound is above -5 points). Ties in cost (scripts are all 0) break by time, then stability. If no model tier passes on an axis where the scripts also fail, the paper says so and names the script work needed; it does not pick a model by default.

For Arch, "accuracy" is boundary agreement, and an arm must also reach coverage of at least 95% and zero hallucinated paths in the majority of its runs to be eligible.

## 7. Budget

At most **$120** of reported `total_cost_usd` across all model runs. If the run plan would pass it, cut in this order: dev-set model runs first (they do not decide anything), then the third repeat on the largest repos.

## 8. Threats I know of

1. **Truth written by the same model family as the M3 arm.** Truth is file-cited facts written by reading, not model output, and the audit checks it; still, if my sense of "the right kind" matches Opus's, M3 gains. I report agreement of each arm with truth on claims where truth was hard to call, separately.
2. **Memorization**: these are popular repos; models may know them from training and answer from memory, not from the files. That would favor models over scripts on held-out and not hold on private repos. Check: a perturbed copy of 3 held-out repos (README deleted and project names changed in manifests) run through every arm.
3. **Scripts tuned on the dev set**: hence the held-out set and the freeze rule.
4. **Small n (11)**: intervals will be wide; the rule says "not worse than", which favors the cheaper arm when data is thin. I state that bias.
5. **Closed vocabulary helps models**: without it they would lose on wording. Production would give them the same schema, so this is fair to production.
6. **One provider**: only the Claude tiers are measured. The Antigravity tiers (gemini) are not; the result says "tier" in Claude terms only.
7. **The Arch map prompt is long and writes two docs**: a lower tier may fail on length rather than skill. That is a real production failure and counts.

## 9. What gets written

`docs/DISCOVERY-PAPER.md`: question, method (this file, with any changes from review marked), held-out results per axis with intervals, dev results apart, cost and time, the decision per axis, threats, and what production should change. Raw runs and truth go in a folder the paper links.
