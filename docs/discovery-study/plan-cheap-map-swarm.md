# Plan: a map from many cheap runs

The product writes the map on tier3 (commit 5dc8617f on feat/discovery-in-product), because tier3 is the only arm that passed the Arch gate (26 of 26). It costs $2.40 a map on average and $6.77 at most. This plan tests whether many tier1 or tier2 runs, with free checks between them, can pass the same gate for less. Nothing here has run.

## What failed, and why it looks fixable

From `addendum-pick.md` (33 repos) and the D run:

| Arm                | Gate | Coverage | Entry | Outside | $/map |
| ------------------ | ---: | -------: | ----: | ------: | ----: |
| tier1              | 0.76 |     0.94 |  0.79 |    0.78 | 0.064 |
| tier2              | 0.73 |     0.97 |  0.82 |    0.73 | 0.218 |
| tier3              | 1.00 |     1.00 |  0.85 |    0.94 | 2.401 |
| tier1@high         | 0.62 |     0.88 |  0.75 |    0.86 | 0.221 |
| tier1@high+compact | 0.14 |     0.51 |  0.47 |    0.69 | 0.048 |

The cheap maps fail the gate on two things: files left off the map (coverage under 95%) and paths the map names that do not exist. On D, the tier1 map had 16 missing paths and tier2 had 2. Both are exact checks a script already runs (`readMap` gives the unmapped files, `goneOf` the missing paths). Entry and outside are close to tier3 on tier2. Making one cheap run read more did not help: tier1@high was worse, and compacting its context was much worse. So the plan gives each run less to read, and checks every run's output with the script.

## Arms

All arms write the production `docs/MAP.md` format and are read by the production parser.

1. **Repair (R).** One tier1 first map, then up to two Update runs on tier1. The product's Update mode already gives a run the unmapped and missing paths and nothing else (`updatePrompt` in `webui-codebase-map.mjs`). There is no new prompt: this measures what the existing loop gets.
2. **Shards (S).** Four steps:
   1. **Skeleton** (script, free): the tracked source files, the import wires the Codebase view already reads (JS, Python imports, TS path aliases), the surfaces a script can find (package `bin`, routers, manifests), and a first cut into candidate parts by folder and by how densely files import each other.
   2. **Shard runs** (tier1, in parallel): one run per 40 to 80 files, with the skeleton's part list and only its own files. Each run gives the areas of its files with a line each, a `Surface:` line for each entry it holds, and the outside calls in its files with their operations. Each file is listed in its run's prompt, so leaving it out is the run's choice, not a reading limit.
   3. **Merge** (script): the union of the shard answers. A path not in `git ls-files` is dropped. A file no shard placed goes into one retry shard.
   4. **Top run** (tier2, one run): it reads the merged areas, not the code. It names the parts, writes the `Interface:`, `Contract:` and `Tier:` lines and orders the map from the user inward, then drafts the stories doc from the surfaces and the order of the wires.
3. **Shards plus repair (S+R)**: S, then the R loop on what is left.
4. **Control**: tier3, as frozen.

No voting. The claims addendum found no gain from voting (`addendum-swarm.md`), and on a map the extra runs pay for coverage, not for agreement.

## Measures

- The Arch measures as frozen: gate (and gate at 2%), coverage, entry, outside, and the blind pairwise preference against the tier3 map of the same repo.
- Cost and wall time per map, and the cost of each step: skeleton, shards, merge retries, top run, repair rounds.
- For S, how many files the merge's retry shard had to place, and how many invented paths it dropped.

## Repos and bar

- Dev: the A, B and C repos that already have a tier3 map, to tune shard size and the skeleton cut. There is no bar on dev.
- Test: a fresh held-out draw. D is spent (single use, truth frozen). The draw follows `harness/draw.mjs`, with Arch truth written before any arm runs.
- Bar, written before the test runs: an arm passes when its gate rate is at least 0.95, its entry and outside are not worse than tier3's by more than 0.05, and the judge does not prefer tier3 on more than 60% of pairs. Among the arms that pass, the cheapest is picked. If none passes, the product stays on tier3.
- Budget: $15 per repo for all arms together. The tier3 control is the largest line: at most $7 a repo.

## Order

1. Arm R first. It needs no new code, only a harness loop around the product's own Update mode. If R passes the bar on dev, run it on the test draw before building S.
2. Then the skeleton and the merge as plain functions, with tests, in `skills/ticket-swarm/webui/codebase/`. The Codebase view can use the skeleton even without a model run.
3. Then the shard and top-run prompts, behind the same `run` seam that `propose` uses today, so the harness and the product call one code path.
4. If an arm is picked, it goes into the product as a choice in Write the map. Today's tier3 stays as the other choice until a second draw agrees.

## Risks

- A shard sees too little to cut areas well. The top run can merge areas, but it cannot see the code to split one.
- The skeleton's part cut favours folders, and the map skill says to cut by what the code does. Measure entry and preference, not only the gate.
- Repair can pass the gate by dumping files into a catch-all area. Report the largest area's share of files for every arm.
