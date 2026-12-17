# Pre-registration: which model tier and which scripts production Delamain should use for discovery

Version 5, 2026-12-17. v1 to v4 (`prereg-v1.md` to `prereg-v4.md`) were reviewed by an independent reviewer (Fable) before any arm ran on held-out repos. The tables at the end list each objection and what changed.

**Disclosure**: before v1 was frozen, one smoke run per axis (Passport and Arch, tier1) ran on the held-out repo hextris to test the harness. Those runs (`hextris--tier1--smoke.json`) are not scored and did not change any rule. Hextris stays in A and is marked.

**Disclosure 2**: while writing truth A, the languages rule was rewritten from extension counting to "what a file is written in". Its worked cases come from A repos: a C++ project's `.h` headers (sqlitebrowser), `vendor/` (lazygit), build-system files (flutter-wonderous-app) and fixtures in other languages (bat). Languages on those 4 repos is reported but left out of every decision mean. The codebook is frozen before B is drawn; hard cases in B and C get any-of truth and a log line, never a rule change.

## 1. Question

For each discovery axis, which method should production use: the scripts Delamain ships, or a model at tier1, tier2 or tier3? The judges are accuracy against truth, cost, wall time and stability.

| Axis     | Output                                         | Today                                                 |
| -------- | ---------------------------------------------- | ----------------------------------------------------- |
| Passport | kind, devices, OS, ships, languages, about     | scripts                                               |
| UX       | what a walk of the UI needs (codebook classes) | scripts (`journeys/explore`, `next-step.mjs`)         |
| UI       | ui, stack, styling, themes, token files        | scripts (`design-spec`)                               |
| Arch     | the map: parts, surfaces, outside systems      | one tier3 run (`mapRun`), scripts for files and wires |

Tiers on the Claude provider: tier1 = haiku, tier2 = sonnet, tier3 = opus.

## 2. Arms

- **S**: the scripts at commit `8d5c0d30`. Run time check, before every batch: `git diff --quiet 8d5c0d30 -- skills bin` succeeds and `git status --porcelain -- skills bin` is empty (the harness imports the working tree).
- **M1, M2, M3**: Delamain's own provider path, `cheapRun` with model tier1, tier2 or tier3. Read-only tools (Read, Grep, Glob), no web.
  - The prompt (`harness/codebook.mjs`, `questionOf`) pastes, for each field of the axis, its header line (with the value list) and every Rule, Tie-break, Single system, None, Install procedure, Host and Containers line, verbatim. Score and Truth lines are not shown.
  - The JSON schema has the codebook's fields plus `evidence`. Values are free strings: the prompt asks for a listed value, or `Other: <text>` when none fits.
  - The Claude CLI version and the resolved model id are logged per run.
- **Arch**: M1, M2 and M3 run the production `mapRun({ mode: 'first', dryRun: true })` with only the model overridden. S is the no-map fallback (parts are top folders), scored as a floor.
- **Isolation**: every arm run works on a fresh copy of the pristine clone, without `node_modules`, `.venv`, `.claude` or `.delamain`. The UX script arm's copy gets the codebook's install procedure first (`install()` in `harness/arms.mjs`: every ecosystem, in the root and in top-level app folders; compiled code builds in its start command). UX truth runs call the same `install()`. Tracked files the copy leaves out are logged per run. A copy is deleted after its run.
- **Host**: one Windows 11 machine, its toolchain recorded by `toolchain()` at the freeze and pasted into the UX prompt (codebook, Host). No Docker. UX truth is this machine's truth.

## 3. Repos

- **Dev (20)**: the repos the scripts were tuned on in this session. Reported apart, never used for the decision.
  - **Rehearsal and pilot**, after the bars are signed and before the freeze: codebook truth for 6 dev repos (ignite, flameshot, next-commerce, fastapi-template, excalidraw, httpie). Truth runs, every arm, adapters, scorer, judge and the decision table run end to end on them, and every S blank is checked by hand.
  - On this dev evidence, rule wording, prompts, adapters, install and scorer may change until the freeze commit. Each change is logged with the dev repo that caused it. Bars, strata and the judge plan do not change.
- **Held-out A (11, picked)**: astro-paper, bat, lazygit, requests, dayjs, sqlitebrowser, sunflower, flutter-wonderous-app, stretchly, hextris, djangoproject.com. Picked by hand, one per kind; several are twins of dev repos. Reported as a stratum of its own.
- **Held-out B (20, drawn)**: drawn by procedure **after** the freeze commit.
  - Languages: TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, C++, C#, Ruby, Swift, Dart, PHP, HCL, Jupyter Notebook.
  - Query per language: `gh search repos --language <L> --stars 100..2000 --archived=false --sort updated --limit 50`. Each listing is saved as JSON to `docs/discovery-study/draw/`.
  - Drop forks, mirrors, awesome-lists, docs-only repos, and repos over 5000 tracked files. Every drop is logged with its reason.
  - Order by sha256(`<full_name>` + `delamain-2026-12-17`) and take the first. That gives 15.
  - Plus 5 **post-cutoff** repos: at least 100 stars, at least 50 tracked source files, and a first commit after 2026-08-01 (checked on the full history, not the creation date), by the same order over a saved `gh search repos --created >2026-08-01 --stars >=100` listing. These postdate the models' training, so they are the memorization check.
  - Kind repeat: after B's truth is written, if a kind appears more than 5 times in B, the later ones in sha order are replaced by the next admissible repo of another kind in the same language's order, and the replacement gets truth before any arm runs. With no admissible replacement, the original stays. B is kind-balanced, not weighted by how common each kind is.
- **Held-out C (2)**: a Firmware repo and a kernel repo, the two kinds neither A nor B is likely to draw: `gh search repos --topic firmware` and `--topic kernel`, `--stars 100..2000`, same order, under 5000 tracked files, first that builds for a board or boots as a kernel. Reported as a stratum of their own.
- **UX web set**: every web app of A, B and C, plus repos drawn to reach 2 per class.
  - Draw: `gh search repos --topic <t> --stars 100..2000 --sort updated` for topics nextjs, sveltekit, nuxt, remix, django, rails, laravel, express; listings saved; same seeded order.
  - The class is decided by the truth run, never by what an arm says. Every truth-run repo is kept, whatever its class.
  - At most 30 candidates are truth-run. A class still under 2 at the cap is reported as such, with its n; `web-needs-login` is expected to be rare.
  - Results are reported per class.
- All clones are `--depth 1`, except post-cutoff checks; HEAD is recorded.

## 4. Truth

- Written by hand with the codebook (`codebook.md`), before any arm runs on that repo. Each claim cites the file that proves it.
- Real ties are fixed in truth beforehand as any-of lists (codebook, kind and stack).
- UX truth for web apps is by running (codebook, UX).
- Truth A is rewritten from v1's shape to the codebook.
- Arch truth lists entry files (one per surface) and outside systems (any-of names).
- Commit order:
  1. Codebook, prereg, prompts, schemas, adapters, scorer, judge and truth A are committed under `docs/discovery-study/`, with the bars signed (section 6).
  2. B, C and the UX web set are drawn.
  3. Their truth is committed.
  4. Then arms run.

## 5. Judge

The judge is Gemini, the Antigravity provider's tier3, through the same `cheapRun`, with read access to the repo. It is a different model family from the arms and from the truth writer.

- **Controls first**, before any arm output reaches it:
  - 20 planted claims: 10 true and 10 false, on A repos, written by the author and committed before the judge sees them. The judge must label them right.
  - 3 map pairs: a tier3 map of a dev repo against the same map with 20% of its paths moved to wrong parts; and against the S folder map. The judge must prefer the intact map in both orders.
  - Calibration is per role. Claims: at least 18 of 20 planted claims right, else Gemini leaves the claim role. Maps: every map control right in both orders, else Gemini leaves the map role. A role Gemini leaves goes to the owner alone.
- **Claims**: every claim where any arm differs from truth, and every `Other:` answer, goes to the judge. Set fields go per element. It sees the codebook rule and the distinct candidate values, unlabeled and in random order (truth is one of them), and says which are correct. Where it overrules truth, the adjudicated truth applies to every arm. Raw and adjudicated scores are both reported, with every overruled claim listed.
- **about** is scored only by the judge (codebook).
- **Map pairs**: each pair is judged in both orders. A win counts only when both orders agree; otherwise it is a tie. If ties are over 60% of pairs, the judge's preference is void and the owner's map pairs decide.
- **Owner pack**: 6 map pairs and 6 claims the judge overruled truth on, drawn by sha order, plus the 3 map controls, sent blind to the owner. Where the owner and the judge differ, the owner is final for that item, and the rate of difference is reported. If they differ on more than 3 of the 12, the judge's unchecked rulings do not decide: claims fall back to raw truth, and the owner's map pairs decide preference.
- **Cut order** if the judge budget runs out: controls, then claim disagreements in sha order of repo, then map pairs.

## 6. Decision rule (absolute, fixed now)

The owner signs these bars in a commit before the dev pilot. They do not move after.

- **Claims axes** (Passport, UX web set, UI). An arm passes when all of these hold on the **adjudicated** scores:
  - Its mean is at least **0.90**, on stratum B alone and on A ∪ B ∪ C.
  - Passport and UI: at most 10% of repos score under **0.70**.
  - Key fields at least **0.90** each: kind (Passport), stack (UI).
  - Passport is decided twice, with and without languages. If the two differ, the paper's answer for languages is "fix the counter", not "use a model".
  - UX is scored on the UX web set as a whole ("B alone" does not apply): the mean over its repos is at least 0.90, and the arm is right on at least 1 of the first 2 repos of each class (by sha order) that has 2. Per-class means are reported.
- Production uses the **cheapest** passing arm: S, then tier1, tier2, tier3. Cost ties break by time. If none passes, the axis is "undetermined": the paper reports the best arm and its gap, and picks nothing.
- **Arch**. An arm is eligible when its map passes the gate (no missing path, the production rule) on at least 90% of repos. If tier3's rehearsal maps fail it on paths the code writes at run time, a tolerance is set from those maps before any held-out map is read, with one path definition and no zero-denominator pass. Production uses the cheapest eligible tier with:
  - entry at least **0.90** (mean over repos with a truth entry);
  - outside at least **0.80** (mean over repos with a truth outside system);
  - preference: the repos where tier3 wins both orders over it are at most **20%** of repos.
  - If none qualifies, the answer is tier3 if it passes the gate, else "undetermined".
- n is about 33 on claims axes. UX web n is reported per class. Results are labeled a pilot where an interval crosses a bar.
- No multiplicity control. Every number is published, including the full cost and accuracy table.

## 7. Metrics

- **Claims axes**: a repo's score is the mean of its field scores (codebook). An arm's score is the mean over repos. Also reported:
  - Wrong rate (an answer given and scored 0) and blank rate (no answer) apart.
  - Per-field scores, per stratum.
  - Evidence that exists.
  - Every discordant claim, per repo.
- **Script adapters** (`harness/adapters.mjs`), frozen before runs:
  - Passport: the passport rows as written, and `madeOf.languages` with share at least 0.05, minus the codebook's non-languages. Out-of-list values go to the judge, like any arm's.
  - UX: the explore result. A walked app is `web`, or `web-needs-login` behind a login wall. An app that stops on its database is `web-needs-database`; on a setting or `.env`, `web-needs-env`; on anything else, `web-needs-other`. With no app, by kind: Command-line tool → terminal, Mobile app → emulator, Desktop app → electron when Electron is named, else screen-capture, Library, Service or kernel → none. Any other result is blank.
  - UI: `designSpec` and the app's framework mapped to the codebook's names (`FRAMEWORK`, `SURFACE` in `adapters.mjs`).
- **Arch**: gate pass rate, with the 2% tolerance as a sensitivity line; missing paths per arm (count and share); entry and outside scores; surplus surfaces; part count; cost.
- **Scorer control**: each tier3 dev map is degraded by script (the entry file moved to a part with no surface, 3 invented paths, the outside systems folded into one "Services" bullet). A metric that passes a degraded map leaves the decision rule.
- **Cost**: USD from the provider's reported cost; scripts are 0. **Time**: wall seconds.
- **Stability**: one run per repo per arm; 3 runs on a seeded subset of 8 repos (the first 8 of A ∪ B by sha order). Reported as the share of claims on which all 3 agree.

## 8. Budget

Measured on the provider's reported cost, per axis:

| Axis           | Budget |
| -------------- | ------ |
| Passport       | $15    |
| UI             | $15    |
| UX             | $10    |
| Arch           | $70    |
| Judge (Gemini) | $10    |

Arch runs on all held-out repos at tier1 and tier2. It runs at tier3 on every repo while the budget holds, in sha order, so a cut is not chosen by result. Repeats run only on the 8-repo subset.

## 9. Threats

1. **Truth written by the model family of the arms**, by the author of the scripts. The calibrated Gemini judge and the owner's pack check this; raw and adjudicated scores are both shown.
2. **Memorization**: B's 5 post-cutoff repos are reported apart. A model arm much better on famous repos than on post-cutoff ones is flagged.
3. **Scripts tuned on dev, and A has twins of dev repos**: B is drawn by procedure and the bars must hold on B alone.
4. **Scripts run code, models only read**. That is how production would use each. Walkability truth is by running.
5. **Small n**: about 33, and UX per class is small. "Undetermined" is allowed.
6. **One provider family under test** (Claude tiers). Model aliases can drift; resolved ids are logged.
7. **Script upkeep cost** is not counted.
8. **Hextris smoke runs** before the freeze (disclosure above).
9. **S is more than the scripts** for UI and UX: it is the scripts plus a study-written adapter and install harness.
10. **Hybrids are not tested**: S failing and a model passing says nothing about scripts with a model for their gaps.
11. **The codebook and the bars are judgments**; another codebook could reorder arms. Per-field scores let a reader decide again.
12. **Judge-widened truth favours arms that answer more**; every overrule is listed.
13. **UX truth is one machine's truth**; `web-needs-other` can credit S for failing for the wrong reason; classes have n near 2.
14. **Scope**: public GitHub repos, 100 to 2000 stars, under 5000 files, mostly English, kind-balanced. No claim for private, huge or non-English repos.
15. **Arch**: tier3 is the reference, not shown to be good; preference rests on an LLM judge.
16. **Post-cutoff n is 5** and may skew to AI tooling. The 8-minute model timeout and the prompt are study choices, not production's.
17. **The Arch scorer was shaped on Delamain's own map**, which no arm wrote. Its changes are provisional until the rehearsal's tier3 maps and the scorer control confirm them.
18. **Entry is recall-only**: surplus surfaces are reported, not ruled.
19. **A is a seen stratum**: writing its truth changed a rule, though no arm ran there. B is the only clean stratum, and the decision rule requires B alone.

## 10. Output

`docs/DISCOVERY-PAPER.md`, with method (this file), results per stratum and axis, cost, time, the decision per axis, threats, and production changes. Raw runs, truth, codebook, prompts, draw listings and harness go under `docs/discovery-study/`.

## Changes from v4 (review round 3, final)

| #   | Objection                                                                        | Change                                                                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | 2% path gate looser than production, two path definitions, zero-denominator pass | Gate is zero missing paths; one definition (production `isPath`); 2% is a sensitivity line.                                                                                                             |
| M2  | Outside judge fallback only raises scores                                        | Removed. Whole-word, case-blind match within one `Outside` bullet; truth carries any-of names.                                                                                                          |
| m3  | Entry metric unchecked                                                           | Scorer control: degraded tier3 maps must fall under the bars.                                                                                                                                           |
| M4  | Languages rule's examples come from A                                            | Disclosure 2; languages left out of the decision on 4 A repos; Qt example swapped; Passport decided with and without languages; codebook frozen before B. Adapter drops SQL, GraphQL, Protocol Buffers. |
| m5  | Code behind v4                                                                   | Judge reads list fields per element; empty truth leaves the mean (null).                                                                                                                                |

## Changes from v3 (review round 3)

| #   | Objection                                         | Change                                                                                                                                                                                     |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B   | No end-to-end rehearsal; adapter mis-scores S     | Rehearsal on 6 dev repos with codebook truth, every S blank checked by hand. Adapter: Django and Flask stacks, bundlers fall to the surface stack, `unread` UI is screen.                  |
| B   | Install root-only, first match only; poetry venv  | `install()` runs every ecosystem in the root and top-level app folders; poetry's venv in the repo; truth runs call it.                                                                     |
| M1  | UX truth depends on an unpinned machine           | Host toolchain recorded and pasted into the prompt (codebook, Host); Containers rule for `docker compose` starts.                                                                          |
| M2  | Judge calibration pooled; ties favour cheap tiers | Per-role calibration (18 of 20 claims; every map control in both orders). Ties over 60% void preference. Owner pack fixed at 6 + 6; over 3 differences void the judge's unchecked rulings. |
| M3  | B's kind cap unmeetable                           | Cap 5, original kept when nothing admissible, B stated as kind-balanced.                                                                                                                   |
| m   | Freeze check compared commits only                | Working-tree check (`git diff --quiet`, `git status --porcelain`).                                                                                                                         |
| m   | Open definitions                                  | UX bar on the UX web set; Arch means over repos with truth; set fields judged per element; SQL and Protocol Buffers not languages; C under 5000 files.                                     |
| m   | Pilot wording too tight                           | Rule wording, prompts, adapters and scorer may change on dev evidence until the freeze, logged; bars do not.                                                                               |
| m   | Stripped tracked files                            | Logged per run.                                                                                                                                                                            |

## Changes from v2 (review round 2)

| #   | Objection                                            | Change                                                                                                                                                                                  |
| --- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Arch entry could match any listed file               | Entry counts only as an area's `entry` with a surface on the area or its part; surplus surfaces reported.                                                                               |
| B2a | Tie-breaks not shown to models                       | The prompt pastes every Rule, Tie-break, Single system, None and Install procedure line (section 2).                                                                                    |
| B2b | Closed sets miss real values                         | ships extended (gem, NuGet, Maven, Dart, Swift, Composer, Terraform, Release binary, Desktop installer). Free strings with `Other: <text>`; out-of-list answers go to the judge, not 0. |
| B2c | Rules were script heuristics                         | Rules rewritten by meaning: Server means deployed as a server, not a Dockerfile; kind ties are any-of in truth; one-system CI has its own line; ships means what is published.          |
| B3  | Install was Node only; no class for other failures   | Install per ecosystem (Node, Python, Ruby, PHP), same for truth and S. Class `web-needs-other` added.                                                                                   |
| B4  | Bars could pass on A, mean hid weak repos and fields | Bars hold on B alone; at most 10% of repos under 0.70; kind and stack at least 0.90 each; UX per class.                                                                                 |
| M1  | Judge uncalibrated                                   | Controls first (20 planted claims, 3 map pairs), 90% or Gemini is dropped. Pairs judged in both orders. Owner pack of 12 plus controls; owner final.                                    |
| M2  | Arch preference rule loose                           | tier3's both-order wins over the tier at most 20% of repos.                                                                                                                             |
| M3  | Bars not owned                                       | The owner signs the bars in a commit before the pilot; the pilot changes prompts only.                                                                                                  |
| m1  | UX draw                                              | Every truth-run repo kept, cap of 30, per-class report, rare login class stated.                                                                                                        |
| m2  | B draw                                               | Listings saved, drops logged, kind repeat after truth, C stratum added, post-cutoff by first commit.                                                                                    |
| m3  | Judge budget                                         | Fixed cut order.                                                                                                                                                                        |
| Cut |                                                      | cpu, straddle, UX routing set.                                                                                                                                                          |

## Changes from v1 (review round 1)

| #   | Objection                                        | Change                                                                                                                      |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | Arch ARI is circular, scripts' parts are folders | ARI dropped. Gate, entry, outside and blind preference replace it. S is a floor, not a competitor.                          |
| 2   | Truth schema is the scripts' ontology            | Frozen codebook used for truth, pasted into prompts, Jaccard per field, `about` judged blind. Negatives dropped.            |
| 3   | UX and UI barely tested                          | UX web set with 2 per web class, truth by running, install step defined, frozen adapter. UI scored only on repos with a UI. |
| 4   | Decision rule underpowered                       | Absolute bars, "undetermined" allowed, 3 repeats on 8 repos only.                                                           |
| 5   | Held-out twins of dev                            | Stratum B of 20 drawn by procedure after the freeze, 5 post-cutoff, perturbation cut.                                       |
| 6   | Freeze holes                                     | S pinned at `8d5c0d30`; prompts tuned on dev only; everything committed before the draw.                                    |
| 7   | Truth by the family under test                   | Blind Gemini adjudication and the owner's pack.                                                                             |
| 8   | Arms share a clone                               | Fresh copy per arm per run; CLI version and model ids logged.                                                               |
| 9   | Blank equals wrong                               | Reported apart; evidence paths checked.                                                                                     |
| 10  | S+M adaptive                                     | Cut.                                                                                                                        |
| 11  | Budget                                           | Per axis, with a fixed cut order.                                                                                           |
