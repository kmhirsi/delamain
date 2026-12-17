# Addendum: cheap swarms and effort (2026-12-18)

Written after held-out A, B and C were scored raw, and before any arm below has run on a held-out repo. Everything in `prereg.md` and `dev-changes.md` still holds; this adds arms, one question and one confirmation set. Reviewed by the peer reviewer (round 6) before any run; its blocking points are folded in.

## 1. Question

The owner wants the cheapest setup that clears the frozen bars. Is it one larger model at its default effort, or many runs of the smallest model at lower effort, combined?

Measured mean cost per run on A, B and C, before this addendum:

| Axis     | tier1 (Haiku) | tier2 (Sonnet) | tier3 (Opus) |
| -------- | ------------- | -------------- | ------------ |
| Passport | $0.013        | $0.086         | $0.316       |
| UI       | $0.009        | $0.063         | $0.267       |
| UX       | $0.008        | $0.048         | $0.215       |
| Arch map | $0.064        | $0.218         | $2.401       |

tier3 is dropped from the new arms. Its runs already made stay in the tables.

What the B triage (30 top misses) says before any run: 12 are arm errors, 3 truth errors and 15 codebook gaps, and at least 7 are made by all three tiers. A vote only removes errors that differ between runs, so this addendum expects no new arm to clear 0.90 on its own, and writes the rule for that case now (section 4).

## 2. New arms

- **Effort**: `cheapRun` with the CLI's `--effort` added through its `exec` hook (`scratchpad/effort-arm.mjs`); product code is unchanged. An arm is named `<tier>@<effort>`. With no effort it is the existing arm, at the CLI's default effort (not verified; the API reference gives Haiku 5.5 `medium` and Sonnet 5.5 `high`).
- **Claims axes** (Passport and UI), on every repo of A, B and C:
  - `tier1@low`: 10 runs per repo.
  - `tier2@low` and `tier2@medium`: 1 run per repo each.
- **Swarms**: `tier1@low×k` combines the first k runs, k in 3, 5 and 10. Only k 3 and 5 can be picked; k 10 is reported as an accuracy-against-k curve.
  - **Kind first**: the Passport `kind` (UI: `ui`) is voted first. The other fields are voted only among the runs that gave the winning value, so the swarm cannot assemble an answer no run's reading supports.
  - One-value field: the value most of those runs give; a tie goes to the value of the earliest run among the tied.
  - Set field: an element is kept when at least ceil(m/2) of those m runs give it.
  - Values are compared after trim and lower case. Every `Other: <text>` counts as the one value `Other`; the swarm keeps the text of the earliest run that gave it.
  - A swarm with fewer than ceil(k/2) answered runs is a failed swarm, not an empty answer.
  - Its cost is the sum of its k runs; its time is the slowest of them (they run in parallel).
  - **Medoid**, reported beside it and never picked: the one run whose answer is closest to the others by mean field score. It costs no new call.
- **Arch**: `mapRun` as frozen, with `--effort` added the same way. tier1's misses are coverage (it stops reading early), so the arms push it to read more, not less:
  - `tier1@high`: 2 maps per repo.
  - `tier1@high+compact`: 2 maps per repo, with `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=30`, so the context is compacted early and each turn re-sends less. First checked on one dev repo: if its trace shows no compaction, the arm is dropped as a no-op and that is logged.
  - Map merging is out of scope.
- **UX** gets no new arm here. B's UX is 0 to 0.25 for every tier on 4 repos, which is not run-to-run noise. UX moves to a second phase with walks of the built app (its own preregistration).

## 3. Diagnostics, fixed now

- Per field and arm: agreement between the k runs, and the oracle rate (any of the k runs right). Where runs agree and are wrong together, the error is reported as systematic. No search over k beyond the three values above.
- The judge rules on the swarm's combined answer only, not on each run.

## 4. Decision

- The bars of `prereg.md` section 6 are unchanged. Selection uses the scoring mode D will use: adjudicated where the judge passed calibration, raw otherwise. The judge matched 9 of 12 (`dev-changes.md`, judge calibration), so both are raw.
- **Exploratory on A ∪ B ∪ C**: these arms were designed after B's raw scores were seen, so no claim rests on them there.
- **The pick**, per axis: the cheapest arm, old or new, that passes on A ∪ B ∪ C; ties break by time. If none passes: the cheapest arm whose A ∪ B ∪ C mean is within 0.02 of tier2's at default effort.
- **Frozen before D**: one named arm per axis (tier, effort, k, combiner), committed with the A ∪ B ∪ C table before D's truth is committed. The instrument is frozen by hash through D: codebook, prompt rule lines, harness, scorer, judge and its calibration result. D's runs record `modelId` and CLI version; any change from A to C (the `haiku` and `sonnet` aliases move) is logged. A codebook v4 from the B triage is out of scope here.
- **Confirmation set D**: 20 repos, by the procedure of `prereg.md` section 3 as a whole (15, one per language, plus 5 post-cutoff), with seed `delamain-2026-12-18-D`, skipping any repo of dev, A, B, C or the UX web set. Truth for D is written and committed before any arm runs on D. D is single use: if the picked arm fails, no other arm is tried on D.
- On D run the picked arm, `tier1` and `tier2` at default effort, scored with the same bars.
- **Claims**:
  - Primary, as frozen: the picked arm passes the bars on D.
  - Secondary, non-inferiority against `tier2` at default effort, paired per repo on D: the one-sided 90% lower bound of the mean difference is above -0.05, and the picked arm has no more repos under 0.70 than tier2 plus one.
  - Scope: D shows the picked arm passes, or is not worse than tier2, on fresh repos. It does not show the pick is the cheapest that passes, since the other new arms do not run on D. B ∪ D may be pooled for `tier1` and `tier2` only, which were registered before B.
  - At n = 20 a pass is a replication check, not a sharp test: a repo-level accuracy of 0.80 still passes an 18-of-20 bar about 21% of the time. Where an interval crosses a bar, the result is labelled a pilot.
- **Production gap**: a pick with `--effort` or k parallel runs needs a product change (`cheapRun` has no effort today). The paper says so.

## 5. Budget

| Item                         | Budget |
| ---------------------------- | ------ |
| Claims effort and swarm, A–C | $15    |
| Arch effort maps, A–C        | $12    |
| D, all arms and maps         | $15    |

Runs go in sha256(`<full_name>` + `delamain-2026-12-17`) order of repo, so a budget cut is not chosen by result.
