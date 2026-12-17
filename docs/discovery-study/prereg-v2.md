# Pre-registration: which model tier and which scripts production Delamain should use for discovery

Version 2, 2026-12-17. v1 (`prereg-v1.md`) was reviewed by an independent reviewer (Fable) before any arm ran on held-out repos. The table at the end lists each objection and what changed.

## 1. Question

For each discovery axis, which method should production use: the scripts Delamain ships, or a model at tier1, tier2 or tier3? The judges are accuracy against truth, cost, wall time and stability.

| Axis     | Output                                          | Today                                                 |
| -------- | ----------------------------------------------- | ----------------------------------------------------- |
| Passport | kind, devices, OS, CPU, ships, languages, about | scripts                                               |
| UX       | what a walk of the UI needs (codebook classes)  | scripts (`journeys/explore`, `next-step.mjs`)         |
| UI       | ui, stack, styling, themes, token files         | scripts (`design-spec`)                               |
| Arch     | the map: parts, surfaces, outside systems       | one tier3 run (`mapRun`), scripts for files and wires |

Tiers on the Claude provider: tier1 = haiku, tier2 = sonnet, tier3 = opus.

## 2. Arms

- **S**: the scripts at commit `8d5c0d30`. Run time check: `git diff 8d5c0d30 HEAD -- skills bin` is empty.
- **M1, M2, M3**: Delamain's own provider path, `cheapRun` with model tier1, tier2 or tier3. Read-only tools (Read, Grep, Glob), no web. The prompt is the codebook's Rule lines for the axis, pasted verbatim, and a JSON schema whose fields and value sets are the codebook's, plus `evidence`. The Claude CLI version and the resolved model id are logged per run.
- **Arch**: M1, M2 and M3 run the production `mapRun({ mode: 'first', dryRun: true })` with only the model overridden. S is the no-map fallback (parts are top folders), scored as a floor.
- Cut from v1: S+M.
- **Isolation**: every arm run works on a fresh copy of the pristine clone, without `node_modules`, `.claude` or `.delamain`. The UX script arm's copy gets the codebook's install procedure first. A copy is deleted after its run.

## 3. Repos

- **Dev (20)**: the repos the scripts were tuned on in this session. These are reported apart and never used for the decision. Prompts may be tuned here only: one pilot on 3 dev repos (ignite, flameshot, next-commerce) before the freeze.
- **Held-out A (11, picked)**: astro-paper, bat, lazygit, requests, dayjs, sqlitebrowser, sunflower, flutter-wonderous-app, stretchly, hextris, djangoproject.com. These were picked by hand, one per kind, and several are twins of dev repos. They are reported as a stratum of their own.
- **Held-out B (20, drawn)**: drawn by procedure **after** the freeze commit.
  - Languages: TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, C++, C#, Ruby, Swift, Dart, PHP, HCL, Jupyter Notebook.
  - Query per language: `gh search repos --language <L> --stars 100..2000 --archived=false --sort updated --limit 50`. Drop forks, mirrors, awesome-lists, docs-only repos, and repos over 5000 tracked files. Order by sha256(`<full_name>` + `delamain-2026-12-17`) and take the first. That gives 15.
  - Plus 5 repos created after 2026-08-01, with at least 100 stars and at least 50 tracked source files, by the same order over a `gh search repos --created >2026-08-01 --stars >=100` listing. These postdate the models' training, so they are the memorization check.
  - If the procedure yields a repo of a kind already present 3 or more times, take the next in order.
- **UX web set (at least 12)**: the web apps of A and B, plus repos drawn to have at least 2 per web class (web, web-needs-database, web-needs-env, web-needs-login).
  - Draw: `gh search repos --topic <t> --stars 100..2000 --sort updated` for topics nextjs, sveltekit, nuxt, remix, django, rails, laravel, express.
  - Same seeded order, taking repos until each class has 2.
  - The class is decided by the truth run, never by what an arm says.
- All clones are `--depth 1`; HEAD is recorded.

## 4. Truth

- Written by hand with the codebook (`codebook.md`), before any arm runs on that repo. Each claim cites the file that proves it.
- Hybrid any-of answers are fixed in truth beforehand.
- UX truth for web apps is by running (codebook, UX).
- Truth A is rewritten from v1's shape to the codebook.
- Commit order:
  1. Codebook, prereg, prompts, schemas, adapters, scorer and truth A are committed under `docs/discovery-study/`.
  2. B and the UX web set are drawn.
  3. Their truth is committed.
  4. Then arms run.
- **Blind adjudication**: every claim where any arm differs from truth goes to a judge from another model family: Gemini, the Antigravity provider's tier3 through the same `cheapRun`, with read access to the repo.
  - The judge sees the codebook rule and the distinct candidate values, unlabeled and in random order (truth is one of them).
  - It says which are correct.
  - Where it overrules truth, the adjudicated truth applies to every arm.
  - Raw and adjudicated scores are both reported, with every overruled claim listed for the owner to check.
- **about** is scored only by that blind judge.

## 5. Metrics

- **Claims axes**: per-repo score is the mean of its field scores (codebook). An arm's score is the mean over repos. These are also reported:
  - Wrong rate (an answer given and scored 0) and blank rate (no answer) apart.
  - Per-field scores.
  - Evidence that exists.
  - Every discordant claim, per repo.
- **UX**: reported on the web set and the routing set apart. Only the web set decides.
- **Script adapters**, frozen before runs:
  - Passport: the passport rows and `madeOf.languages` with share at least 0.05, minus the codebook's non-languages.
  - UX: `explore.json`:
    - `kind` Command-line tool → terminal.
    - Mobile app → emulator.
    - Desktop app with electron → electron; other Desktop app → screen-capture.
    - Library, Service, kernel or Firmware → none.
    - Web: places walked → web; a DATABASE or migrate step → web-needs-database; an env or key step → web-needs-env; a login wall → web-needs-login.
    - Any other stop is blank.
  - UI: `designSpec` stacks and verdict mapped to the codebook's names, with the map written in `adapters.mjs` before runs.
- **Arch**: gate pass rate; entry and outside scores; straddle; part count; cost.
  - **Preference**: per repo, the judge compares the M1 and M3 maps, and the M2 and M3 maps, blind, in random order. It has the repo, and is asked "which map lets a new engineer find where each feature lives, with fewer wrong statements?". The answer is A, B or tie.
  - The owner gets the same pairs as a blind pack.
- **Cost**: USD from the provider's reported cost; scripts are 0. **Time**: wall seconds.
- **Stability**: one run per repo per arm; 3 runs on a seeded subset of 8 repos (the first 8 of A ∪ B by the same sha256 order). Reported as the share of claims on which all 3 agree.

## 6. Decision rule (absolute, fixed now)

The owner may move these bars before the first arm runs, never after.

- **Claims axes** (Passport, UX web set, UI): an arm passes if its adjudicated mean is at least **0.90** and no repo is under **0.70**. Production uses the **cheapest** passing arm (S first, then tier1, tier2, tier3). Ties in cost break by time. If none passes, the axis is "undetermined": the paper reports the best arm and the gap, and picks nothing by default.
- **Arch**: an arm is eligible if its map passes the gate on at least 90% of repos. Production uses the cheapest eligible tier with entry at least 0.90, outside at least 0.80, and preference against tier3 of at least 40% wins plus ties. If none qualifies, the answer is tier3 if it passes the gate, else "undetermined".
- n is about 31 on claims axes and at least 12 on UX web. Results are labeled a pilot where an interval crosses a bar.
- No multiplicity control. Every number is published, including the full cost and accuracy table.

## 7. Budget

Measured on the provider's reported cost, per axis:

| Axis           | Budget |
| -------------- | ------ |
| Passport       | $15    |
| UI             | $15    |
| UX             | $10    |
| Arch           | $70    |
| Judge (Gemini) | $10    |

Arch runs on all held-out repos at tier1 and tier2. It runs at tier3 on every repo while the budget holds, and the order is fixed (sha256 order) so a cut is not chosen by result. Repeats run only on the 8-repo subset.

## 8. Threats

1. **Truth written by the model family of the arms**, by the author of the scripts. Blind adjudication by Gemini and the owner's pack check this; raw and adjudicated scores are both shown.
2. **Memorization**: stratum B's 5 post-cutoff repos are reported apart. A model arm much better on famous repos than on post-cutoff ones is flagged.
3. **Scripts tuned on dev, and A has twins of dev repos**: B is drawn by procedure, and A and B are reported apart.
4. **Scripts run code, models only read**. That is how production would use each, and is stated as such. Walkability truth is by running.
5. **Small n**: about 31 and at least 12. An "undetermined" result is allowed.
6. **One provider family under test** (Claude tiers). Model aliases can drift; resolved ids are logged.
7. **Script upkeep cost** is not counted.

## 9. Output

`docs/DISCOVERY-PAPER.md`, with method (this file), results per stratum and axis, cost, time, the decision per axis, threats, and production changes. Raw runs, truth, codebook, prompts and harness go under `docs/discovery-study/`.

## Changes from v1 (review round 1)

| #   | Objection                                        | Change                                                                                                                                                             |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Arch ARI is circular, scripts' parts are folders | ARI dropped. Gate, entry, outside and blind preference replace it. Straddle is reported only. S is a floor, not a competitor.                                      |
| 2   | Truth schema is the scripts' ontology            | Frozen codebook used for truth, pasted into prompts, Jaccard per field, `about` judged blind. Negatives dropped.                                                   |
| 3   | UX and UI barely tested                          | UX web set of at least 12 with 2 per web class, truth by running, install step defined, frozen adapter. Routing reported apart. UI scored only on repos with a UI. |
| 4   | Decision rule underpowered                       | Absolute bars (0.90, no repo under 0.70), "undetermined" allowed, n about 31, 3 repeats on 8 repos only.                                                           |
| 5   | Held-out twins of dev                            | Stratum B of 20 drawn by procedure after the freeze, 5 post-cutoff, perturbation cut.                                                                              |
| 6   | Freeze holes                                     | S pinned at `8d5c0d30`; prompts tuned on dev only; everything committed before the draw.                                                                           |
| 7   | Truth by the family under test                   | Blind Gemini adjudication of every disagreement, and the owner's pack.                                                                                             |
| 8   | Arms share a clone                               | Fresh copy per arm per run; CLI version and model ids logged.                                                                                                      |
| 9   | Blank equals wrong                               | Reported apart; evidence paths checked.                                                                                                                            |
| 10  | S+M adaptive                                     | Cut.                                                                                                                                                               |
| 11  | Budget                                           | Per axis, with a fixed cut order.                                                                                                                                  |
