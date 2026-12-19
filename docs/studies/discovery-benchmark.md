# Study: how Delamain should read a repo it did not write

December 2026. Full paper: [DISCOVERY-PAPER.md](../DISCOVERY-PAPER.md). Raw files: [docs/discovery-study/](../discovery-study/).

## Conclusions

- **Models beat the shipped scripts** on Passport and UI on every stratum where the scripts ran. On the drawn set B, Passport went from 0.51 (scripts) to 0.85–0.88 (any model tier), and UI from 0.61 to 0.65–0.83.
- **No arm reaches the 0.90 bar** on Passport or UI. The best are 0.89 and 0.85 on the first held-out sets, and 0.86 and 0.79 on the fresh set D.
- **The cheap pick fails on fresh repos.** One Haiku run at low effort (tier1@low) looked close to Sonnet on the first sets. On D it scored 0.741 on Passport and 0.671 on UI, and it is worse than Sonnet (0.855) on Passport.
- **Opus does not buy claim accuracy.** On Passport and UI, tier3 is no better than tier2, at 4 to 30 times the cost.
- **Maps are the exception.** Only the Opus map (tier3) passed the gate (≥ 95% of source files, no missing paths) on every repo of the first sets, at about $2.40 a map. On D the Haiku map passed 15 of 20 and named 16 missing paths; the Sonnet map passed 16 of 20.
- **The codebook is the cheapest gain.** Of the 30 worst misses on B, 15 were codebook gaps, 12 model errors and 3 truth errors. Codebook v4 came from them.
- **UX cannot be read; it has to be walked.** Delamain walks the owner's own trusted repos on the host; walking strangers' repos in containers was dropped.

## What it changed in the product

| Axis     | Decision                                                      |
| -------- | ------------------------------------------------------------- |
| Passport | tier2 (Sonnet), about $0.10 a repo; default effort; no swarm  |
| UI       | tier1 (Haiku) stays the cheap default; no stable winner       |
| Arch     | default effort, no compaction; the tier is the owner's choice |
| UX       | moved from reading to walking the running app                 |

Effort settings and swarms of cheap runs did not earn their cost. Low effort's gain was small and mixed, and gone on D. Swarms of 3 or 5 Haiku runs added 0.01 to 0.05 at 3 to 5 times the cost and still missed the bars.

## How it was run

- **Arms**: the shipped scripts, and Delamain's own model path at tier1 (Haiku), tier2 (Sonnet) and tier3 (Opus), read-only.
- **Truth**: written from the codebook before any arm ran on a set, each claim citing a file.
- **Sets**: dev (tuning only), A (hand-picked), B and D (drawn by seed), C (firmware and kernel).
- **Bars**: set and signed before the held-out runs; every number is raw. The judge's calibration failed (9 of 12), so judged adjudication is report-only.

## Files

| File                                                | What it holds                     |
| --------------------------------------------------- | --------------------------------- |
| [prereg.md](../discovery-study/prereg.md)           | the preregistration, v5           |
| [codebook-v4.md](../discovery-study/codebook-v4.md) | the current codebook              |
| [dev-changes.md](../discovery-study/dev-changes.md) | every change to the method, dated |
| [d-score.md](../discovery-study/d-score.md)         | the raw scores on D               |
| [overnight.md](../discovery-study/overnight.md)     | the run report and its spend      |
| [runs.tar.gz](../discovery-study/runs.tar.gz)       | every raw run file, sets A to D   |
