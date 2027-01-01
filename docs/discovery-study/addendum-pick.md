# Addendum pick: one arm per axis, on A ∪ B ∪ C

The arms are those in [addendum-swarm.md](addendum-swarm.md), run on A, B and C in sha order. The scores are raw, because the judge calibration failed at 9 of 12. The pick follows the addendum's §4 rule:

1. The cheapest arm that passes.
2. Else, the cheapest whole arm whose mean is within 0.02 of tier2's. For arch, that is tier2's gate rate.

Only k = 3 or 5 is pickable among the swarm arms, and a medoid is never picked.

| Axis     | Pick      | Rule                          | Mean or gate | tier2 | $/repo |
| -------- | --------- | ----------------------------- | ------------ | ----- | ------ |
| Passport | tier1@low | none passes; within 0.02      | 0.866        | 0.877 | 0.0093 |
| UI       | tier1@low | none passes; within 0.02      | 0.783        | 0.731 | 0.0058 |
| Arch     | tier1     | none passes; within 0.02 gate | 0.76         | 0.73  | 0.064  |

Spend on A ∪ B ∪ C:

- claims arms: $13.68;
- new maps: $17.74;
- story variant: about $3.

Every repo stayed far under the $15 per view budget.

The UI table counts 33 repos with runs. 28 of them have a UI and are scored.

## Instrument, frozen by sha256 (first 16 hex)

`scratchpad/` files are copied into [addendum-scripts/](addendum-scripts/). For the release of 0.6.0, the name of the home folder in their paths became `owner`. Nothing else changed. The hashes are those of the files as they ran, so a file with such a path no longer matches its hash.

| File                                            | sha256             |
| ----------------------------------------------- | ------------------ |
| `docs/discovery-study/codebook.md`              | `56dab1e605881721` |
| `docs/discovery-study/addendum-swarm.md`        | `0c94593cf4fadef3` |
| `docs/discovery-study/harness/adapters.mjs`     | `31422188666daa87` |
| `docs/discovery-study/harness/arms.mjs`         | `09f01835dbf7b8ea` |
| `docs/discovery-study/harness/codebook.mjs`     | `6b2f70fa355c1654` |
| `docs/discovery-study/harness/controls.mjs`     | `c3aa7fe28a0ff330` |
| `docs/discovery-study/harness/draw.mjs`         | `6a04e3b78823e37e` |
| `docs/discovery-study/harness/judge.mjs`        | `28ddf92fcd639447` |
| `docs/discovery-study/harness/map-controls.mjs` | `0e7ffbf5368de5be` |
| `docs/discovery-study/harness/rehearse.mjs`     | `9590b36e85c8c173` |
| `docs/discovery-study/harness/score.mjs`        | `45fe37fdb652ab9a` |
| `docs/discovery-study/harness/tally.mjs`        | `32dc4c93b6a8c9b5` |
| `docs/discovery-study/harness/ux-truth.mjs`     | `b021977ed54710c9` |
| `scratchpad/swarm-score.mjs`                    | `b0de567e3970f81a` |
| `scratchpad/effort-arm.mjs`                     | `417d8a37405b13aa` |
| `scratchpad/map-effort.mjs`                     | `163c87513020ea6e` |
| `scratchpad/story-arm.mjs`                      | `2af67988eb8c84f3` |
| `scratchpad/heldset.mjs`                        | `950739320ae0e03d` |
| `scratchpad/claims-run.mjs`                     | `e8d33163d95c1ed8` |
| `scratchpad/arch-run.mjs`                       | `ee47fd877001bb22` |
| `scratchpad/story-run.mjs`                      | `2ba186c6cb4340a6` |
| `scratchpad/d-run.mjs`                          | `deb63c21f31b583e` |
| `scratchpad/check-truth.mjs`                    | `128725e94d934437` |

## Tables (output of `swarm-score.mjs`)

## passport (n=33 repos common to every pickable arm)

| Arm                           |  Mean | Under 0.70 | Key field | $/repo | s/repo | Pass |
| ----------------------------- | ----: | ---------: | --------: | -----: | -----: | ---- |
| script                        | 0.568 |      23/33 |      0.61 | 0.0000 |      7 | no   |
| tier1@low                     | 0.866 |       3/33 |      0.97 | 0.0093 |     25 | no   |
| tier1                         | 0.851 |       4/33 |      0.97 | 0.0133 |     50 | no   |
| tier1@low×3                   | 0.880 |       2/33 |      0.97 | 0.0273 |     28 | no   |
| tier1@low×3 medoid            | 0.881 |       2/33 |      0.97 | 0.0273 |     28 | no   |
| tier1@low×5                   | 0.882 |       2/33 |      0.97 | 0.0456 |     30 | no   |
| tier1@low×5 medoid            | 0.882 |       2/33 |      0.97 | 0.0456 |     30 | no   |
| cascade×5→tier2 (exploratory) | 0.882 |       2/33 |      0.97 | 0.0456 |     30 | no   |
| tier2@low                     | 0.867 |       1/33 |      0.97 | 0.0663 |     12 | no   |
| tier2@medium                  | 0.893 |       3/33 |      0.97 | 0.0843 |     13 | no   |
| tier2                         | 0.877 |       2/33 |      0.97 | 0.0856 |     17 | no   |
| tier1@low×10                  | 0.882 |       2/33 |      0.97 | 0.0925 |     34 | no   |
| tier1@low×10 medoid           | 0.877 |       2/33 |      0.97 | 0.0925 |     34 | no   |
| tier3                         | 0.875 |       3/33 |      0.97 | 0.3164 |     24 | no   |

Repos at 0.9 or better: pick 20/33; some arm at $15 or less (oracle, not deployable) 28/33. Cascade escalated 0/33 repos to tier2.

Pick: **tier1@low** (none passes: cheapest within 0.02 of tier2 mean). Field means: kind 0.97, devices 0.83, os 0.80, ships 0.87, languages 0.86

Diagnostics, tier1@low ×10 (33 repos):

| Field     | Mean agreement | Oracle (any run right) | Modal right | Systematic errors |
| --------- | -------------: | ---------------------: | ----------: | ----------------: |
| kind      |           0.98 |                   0.97 |        0.97 |                 1 |
| devices   |           0.92 |                   0.95 |        0.85 |                 0 |
| os        |           0.85 |                   0.93 |        0.80 |                 0 |
| ships     |           0.91 |                   0.96 |        0.89 |                 0 |
| languages |           0.92 |                   0.92 |        0.87 |                 0 |

## ui (n=33 repos common to every pickable arm)

| Arm                           |  Mean | Under 0.70 | Key field | $/repo | s/repo | Pass |
| ----------------------------- | ----: | ---------: | --------: | -----: | -----: | ---- |
| script                        | 0.664 |      11/28 |      0.57 | 0.0000 |     18 | no   |
| tier1@low                     | 0.783 |       8/28 |      0.61 | 0.0058 |     16 | no   |
| tier1                         | 0.852 |       6/28 |      0.71 | 0.0086 |     29 | no   |
| tier1@low×3                   | 0.805 |       8/28 |      0.61 | 0.0174 |     18 | no   |
| tier1@low×3 medoid            | 0.805 |       8/28 |      0.61 | 0.0174 |     18 | no   |
| tier1@low×5                   | 0.829 |       8/28 |      0.68 | 0.0288 |     19 | no   |
| tier1@low×5 medoid            | 0.836 |       8/28 |      0.68 | 0.0288 |     19 | no   |
| tier2@low                     | 0.776 |       8/28 |      0.68 | 0.0454 |     12 | no   |
| cascade×5→tier2 (exploratory) | 0.783 |       8/28 |      0.64 | 0.0457 |     24 | no   |
| tier2@medium                  | 0.745 |       8/28 |      0.57 | 0.0518 |     13 | no   |
| tier1@low×10                  | 0.798 |       8/28 |      0.64 | 0.0587 |     21 | no   |
| tier1@low×10 medoid           | 0.805 |       8/28 |      0.64 | 0.0587 |     21 | no   |
| tier2                         | 0.731 |       8/28 |      0.64 | 0.0627 |     16 | no   |
| tier3                         | 0.798 |       7/28 |      0.71 | 0.2665 |     20 | no   |

Repos at 0.9 or better: pick 13/28; some arm at $15 or less (oracle, not deployable) 22/28. Cascade escalated 7/33 repos to tier2.

Pick: **tier1@low** (none passes: cheapest within 0.02 of tier2 mean). Field means: ui 0.89, stack 0.61, styling 0.82, themes 0.81, tokens 0.90

Diagnostics, tier1@low ×10 (28 repos):

| Field   | Mean agreement | Oracle (any run right) | Modal right | Systematic errors |
| ------- | -------------: | ---------------------: | ----------: | ----------------: |
| ui      |           0.97 |                   1.00 |        0.89 |                 1 |
| stack   |           0.90 |                   0.86 |        0.68 |                 7 |
| styling |           0.92 |                   0.96 |        0.79 |                 4 |
| themes  |           0.97 |                   0.90 |        0.90 |                 2 |
| tokens  |           0.78 |                   1.00 |        0.95 |                 0 |

## arch (n=33 repos with every tier1/tier2 arm; tier3 where it ran)

| Arm                | Maps | Gate | Gate 2% | Coverage | Entry | Outside | $/map | s/map | Compacted | Pass |
| ------------------ | ---: | ---: | ------: | -------: | ----: | ------: | ----: | ----: | --------: | ---- |
| tier1              |   33 | 0.76 |    0.76 |     0.94 |  0.79 |    0.78 | 0.064 |   195 |         0 | no   |
| tier2              |   33 | 0.73 |    0.88 |     0.97 |  0.82 |    0.73 | 0.218 |    48 |         0 | no   |
| tier3              |   26 | 1.00 |    1.00 |     1.00 |  0.85 |    0.94 | 2.401 |   279 |         0 | no   |
| tier1@high         |   66 | 0.62 |    0.76 |     0.88 |  0.75 |    0.86 | 0.221 |   370 |        19 | no   |
| tier1@high+compact |   66 | 0.14 |    0.21 |     0.51 |  0.47 |    0.69 | 0.048 |   161 |        65 | no   |

Pick: **tier1** (none passes: cheapest within 0.02 of tier2 gate rate).

## story variant (exploratory, not pickable): map → passport → UI and UX, each tier1@low, against independent tier1@low on the same rep

| Axis     | Runs | Repos | Story mean | Solo mean | Story − solo | Story better / worse / same | Story $/run | Solo $/run |
| -------- | ---: | ----: | ---------: | --------: | -----------: | --------------------------- | ----------: | ---------: |
| passport |   99 |    33 |      0.874 |     0.865 |        0.009 | 25 / 17 / 57                |      0.0124 |     0.0091 |
| ui       |   84 |    28 |      0.819 |     0.798 |        0.021 | 14 / 10 / 60                |      0.0065 |     0.0061 |
| ux       |   21 |     7 |      0.619 |     0.619 |        0.000 | 1 / 1 / 19                  |      0.0079 |     0.0078 |

The story runs read the tier1@high+compact map (mean $0.048 per map, paid once per repo and rep and shared by the three views).
