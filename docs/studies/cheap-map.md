# Study: a codebase map from many cheap runs

December 2026. Plan and bar: [plan-cheap-map-swarm.md](../discovery-study/plan-cheap-map-swarm.md). Held-out result: [e-score.md](../discovery-study/e-score.md). Full paper, with related work: [DISCOVERY-PAPER.md](../DISCOVERY-PAPER.md) §8 and §9.

## Conclusions

- **Many small Haiku runs make a better map than one Opus run, at half the price.** On 20 fresh repos (set E) the shard arm passed the gate on all 20, against tier3's 13. It also scored higher on entries (0.848 against 0.739), matched tier3 on outside systems (0.910 against 0.907), and cost $1.08 a map against $2.25.
- **A blind judge agrees.** It preferred the shard map on 11 of 20 pairs and the Opus map on 5; 4 were ties.
- **It passes the bar written before the draw** on every count: gate ≥ 0.95, entry and outside within 0.05 of tier3, judge preferring tier3 on ≤ 60% of pairs.
- **The gain comes from checking, not from a bigger model.** Each run reads only 40 to 80 files, and a script checks every answer: files left off the map go to a retry shard, paths the repo does not track are dropped, and the product's repair loop fixes what is left. Opus's map failed the gate on 7 repos for things a script catches: brace patterns, wildcards, files the repo does not track, and coverage under 95%.
- **Repair alone is not enough.** One Haiku map plus repair passed the gate on dev but fell short on outside systems (0.804 against tier3's 0.943).

## Weak spots

- **Small repos whose entry is a set of root files.** On terraform-hcloud-kubernetes the shard map gave no entry (0) where tier3 got it right. The shard cut follows folders, so root config files end up as plain files.
- **Many small areas.** A shard map has about 387 areas, against tier3's 66. It is not a catch-all (the largest area holds 16% of files), but a reader gets a long list.
- **Large repos cost more.** Past about 4,000 source files the shard map can cost more than tier3 (yak-ops: $3.65 against $3.22). Shards whose prompt passes 100k tokens pay Haiku's higher price.
- **One fresh draw.** The plan keeps tier3 as the other choice in Write the map until a second draw agrees.

## Results

| Set                | Arm            | Gate | Entry | Outside | Judge prefers tier3 | $/map |
| ------------------ | -------------- | ---: | ----: | ------: | ------------------: | ----: |
| dev (26, tuned on) | tier3          | 1.00 | 0.847 |   0.943 |                   – |  2.40 |
| dev                | tier1+repair   | 1.00 | 0.819 |   0.804 |                   – |  0.06 |
| dev                | shards7+repair | 1.00 | 0.976 |   0.976 |            12 of 26 |  0.63 |
| E (20, held out)   | tier3          | 0.65 | 0.739 |   0.907 |                   – |  2.25 |
| E                  | shards7+repair | 1.00 | 0.848 |   0.910 |       5 of 20 (25%) |  1.08 |

Dev numbers were tuned on and decide nothing. Set E's truth was committed before any arm ran on it. The whole E run cost $113.99, about $5.70 a repo; the judge was the largest line after the tier3 control.

## What it changes in the product

By the plan's rule, the shard arm goes into Write the map as a choice beside tier3, and tier3 stays the other choice until a second fresh draw agrees. It is wired in: with no map, the Codebase view offers **Write the map** (one Tier 3 run, the default) and **Write the map in shards** (`POST /codebase/map` with `way: 'shards'`). The shard, merge and top functions are in `skills/ticket-swarm/webui/codebase/webui-codebase-shards.mjs`; `webui-codebase-map.mjs` runs them, then at most 2 Tier 1 Update runs on the files they left off or named wrongly. **Update the map** stays one Tier 3 run.

## Files

| File                                                                   | What it holds                     |
| ---------------------------------------------------------------------- | --------------------------------- |
| [plan-cheap-map-swarm.md](../discovery-study/plan-cheap-map-swarm.md)  | arms, measures and the bar        |
| [e-score.md](../discovery-study/e-score.md)                            | set E scores, failures and spend  |
| [e-final.json](../discovery-study/e-final.json)                        | per-repo scores for both arms     |
| [runs-e.tar.gz](../discovery-study/runs-e.tar.gz)                      | every set E map and judge verdict |
| [truth/](../discovery-study/truth/), [draw/](../discovery-study/draw/) | set E truth and its draw          |
