# Overnight report, 2026-12-18

**Headline: D refutes the cheap pick.** On 20 fresh repos, tier1@low fails the bars on Passport (0.741) and UI (0.671). It is worse than tier2 on Passport (0.855). On UI it fails non-inferiority to tier2 (0.786) but is not shown worse at n 14. The tier1 map fails the gate (0.75). Passport and UI end undetermined.

## Study (branch `feat/discovery-benchmark`, PR #433 left unmerged)

| Step                                                            | State | Commit    |
| --------------------------------------------------------------- | ----- | --------- |
| 1. Addendum arms on A, B, C (effort, swarms, map high/compact)  | done  | 0b825a36  |
| 2. Scoring, the pick and the A ∪ B ∪ C table, instrument hashed | done  | 0b825a36  |
| 3. D drawn, D truth written by Sonnet agents and committed      | done  | ec3f2582  |
| 3. Pick, tier1 and tier2 run on D and scored raw                | done  | f20f5d6f  |
| 4. `docs/DISCOVERY-PAPER.md`, reviewed, raw run files committed | done  | see below |

### Picks (A ∪ B ∪ C) and D

| Axis     | Prereg rule                                     | Committed pick            | On D                                                         |
| -------- | ----------------------------------------------- | ------------------------- | ------------------------------------------------------------ |
| Passport | undetermined (best tier2@medium 0.893)          | tier1@low (0.866, $0.009) | fails: 0.741, 9 of 20 under 0.70; tier2 0.855                |
| UI       | undetermined (best tier1 0.852)                 | tier1@low (0.783, $0.006) | fails: 0.671, 7 of 14 under 0.70; tier2 0.786                |
| Arch     | tier3, the only arm passing the gate (26 of 26) | tier1, by a post hoc read | fails: gate 0.75, 16 missing paths; tier2 gate 0.80, 2 paths |
| UX       | undetermined; reading cannot answer it          | none; moved to walking    | not run                                                      |

What it means for production (paper §12):

- No effort setting.
- No swarm.
- Passport: tier2 leads on both drawn sets (B ∪ D 0.870 against tier1's 0.816), at about $0.10 a repo.
- UI: no stable winner. tier1 led on B, tier2 led on D (B ∪ D: tier1 0.770, tier2 0.712), so tier1 stays the cheap default.
- Map: the tier is your call. tier3 is the only one that passes the gate; it costs about 40× tier1 and stays under $7 a map.
- Codebook v4 is the cheapest likely gain.

### Spend

Every view stayed far under your $15 per view per repo. The most expensive was the tier3 map: $2.40 on average, $6.77 at most.

| Work                    | $     |
| ----------------------- | ----- |
| Addendum claims + story | 16.20 |
| Addendum maps           | 17.73 |
| D (pick, tier1, tier2)  | 10.47 |
| Tonight, from run files | 44.40 |

Earlier study work: prereg claims $33.81, prereg maps $71.77, judge controls $5.68.

## Container walk (branch `feat/container-walk`, 6684f0e7, pushed)

- **Parent feature and tickets:** #434 to #442 are on board 5.
- **MixpostApp proof** (Laravel, MySQL, Redis), done in WSL Docker:
  - Isolation: no /mnt/c, no Docker socket, egress cut after the build.
  - Coverage: built, seeded and walked 2 of 98 routes; 14 PHP files covered.
  - Network: 61 requests, none failed.
  - Speed: LCP 108 to 200 ms.
  - Assets used: 76% of the JS, 43% of the CSS.
  - Rerun: identical in 43 s with cached images. The cold builds took 207 s (app) and 573 s (walker).
  - Model spend: $0.

## Left for you

1. **#441, the login wall.** The walk stops there. It needs a login, so it is yours by the rules.
2. **Spot check of judge calibration items 7, 9, 11, 6 and 8.** The calibration failed 9 of 12, so adjudication is report-only.
3. **mirroir-mcp UI truth.** It says terminal; every arm said screen (its Astro website). The truth stays frozen until you rule.
4. **Arch answer.**
   - The prereg rule gives tier3.
   - The committed pick was tier1, by a post hoc reading (paper deviation 13).
   - Either way, D says the tier1 map is not good enough.
5. **Production tickets.** Not filed, since `skills/` and `bin/` are frozen for the study.
   - Codebook v4.
   - Passport model: tier2 or tier1.
   - Map tier.
6. **PR #433:** left unmerged, as asked.

## Review

The peer reviewer reproduced every D number from the run files. It raised 11 problems, and all 11 are fixed in the paper:

- the like-for-like B comparison;
- "worse" against "not non-inferior";
- pooled B ∪ D;
- the scope of findings 2 and 3;
- threat 2 on D;
- no scripts on D;
- "no measurable effect" for low effort;
- the raw runs, now in `docs/discovery-study/runs.tar.gz` (1993 files, 12 MB unpacked, scanned for email and tokens: none; packed because two map files name the deleted v1 page and trip the doc scan test);
- the D disclosures;
- the best prereg arm.
