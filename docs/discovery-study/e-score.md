# E: the cheap map against tier3, raw

Set E: 20 repos drawn by `harness/draw.mjs` with a new seed. Truth was written by Opus agents and committed in a294deef before any arm ran. The bar is the one in [plan-cheap-map-swarm.md](plan-cheap-map-swarm.md), written before the draw. Scores per repo: [e-final.json](e-final.json). Raw maps and judge verdicts: [runs-e.tar.gz](runs-e.tar.gz).

## Arch

| Arm                    | Gate | Coverage | Entry | Outside | Judge prefers tier3 | $/map | s/map |
| ---------------------- | ---: | -------: | ----: | ------: | ------------------: | ----: | ----: |
| tier3 (control)        | 0.65 |    0.961 | 0.739 |   0.907 |                   – | 2.245 |   378 |
| shards7+repair (arm S) | 1.00 |    1.000 | 0.848 |   0.910 |       5 of 20 (25%) | 1.084 |   467 |

Outside is the mean over 19 repos: pandapipes' truth names no outside system.

**Arm S passes the bar** on every count: gate 1.00 (bar 0.95), entry +0.109 and outside +0.003 against tier3 (bar −0.05), judge 25% (bar 60%). The judge preferred arm S on 11 pairs, tier3 on 5, and called 4 ties; no call failed.

## Largest area

The plan's guard against a catch-all area: the share of files in each map's largest area.

| Arm            | Mean largest share | Most | Areas per map |
| -------------- | -----------------: | ---: | ------------: |
| tier3          |              0.172 | 0.89 |            66 |
| shards7+repair |              0.161 | 0.89 |           387 |

The 0.89 is hermit in both maps. Arm S has no catch-all, but it cuts about six times as many areas as tier3.

## Where each lost

- **tier3 fails the gate on 7 repos.** These are codebook misses, not harness faults: brace patterns such as `test/app/{a,b}_test.dart` (BiliSail), wildcards (yak-ops), files the map names that the repo does not track (degenbot logs, an s23 build zip, a purchases-android snapshot folder, lodestar `@lodestar/native`, H3 task files), and coverage under 95% (BiliSail 0.71, H3 0.64, yak-ops 0.91). Arm S's repair loop runs the same gate check and fixes these.
- **Arm S misses entries on two small repos.** terraform-hcloud-kubernetes: entry 0, outside 0.44; its entry is the root `.tf` files, and the shard cut leaves them as plain files, not a surface. s23-ultra-tweaks: entry 0.36. The judge preferred tier3 on terraform, hermit, lodestar, nekodrop and dsh-plugin-index.
- **Cost crossover.** Arm S cost more than tier3 on one repo: yak-ops, 4,310 source files, $3.65 against $3.22.

## Spend

| Work                                               |      $ |
| -------------------------------------------------- | -----: |
| tier3 control, 20 maps                             |  44.90 |
| Arm S, 20 maps                                     |  21.68 |
| Arm S runs cut short by a usage limit, then re-run |   3.62 |
| Blind judge, 20 pairs                              |  43.79 |
| **Total**                                          | 113.99 |

About $5.70 a repo, under the $15 budget. The truth agents (Opus) ran in the session and are not metered apart. The judge cost $2.19 a pair, more than the arm it judged.

## Notes

- After the session's 5-hour usage window, 7 arm S runs had every tier1 call refused in 3 to 5 s at $0. Their files are in `runs/stale-e/` of the archive. Those repos were re-run from scratch once the limit lifted, with no change to the code or prompts.
- lodestar's clone has 3,237 of 3,309 files: the 72 left out are fuzz-corpus files whose names hold a colon, which Windows cannot write. Both arms read the same clone.
