# A UI view is complete when every census item is shown or excused

Epic #402 brought the Web UI to one system: every length a token (ADR 0010), and a UI view that shows every part and variant. We found the gaps by reading, and a reader misses things: one sample of the orb hid eight patterns. Delamain is the example repo, so the way it reached its standard has to work again on another repo, cheaply, and say what it did not cover.

## The decision

- **A script finds; agents only label.** The UI census (`skills/ui-census/census.mjs`) lists every component, variant map, stylesheet, rule and asset of a repo, and every finding (hand-written value, inline style, copy), by what a file holds, not by its folder. Tier 1 read-only explorers get short lists of items and return one row per item; a script checks that every item came back. A Tier 2 or 3 agent then judges from the rows, not the code.
- **Shards follow weight, not folders.** An explorer's brief is cut by the weight of its items (findings weigh more) and the lines it must read, and files that import each other stay together. Over budget, the heaviest shards run and the rest are named as not covered.
- **The gate is coverage.** `ui-census.json` says where the UI view shows each inventory item, or why it is excused. The gate (`coverage.mjs`) fails on an uncovered item, on a config line that takes nothing, and on a finding count that is not its baseline, so the count only goes down.

## Consequences

- A new piece of UI fails the gate until it is shown in the UI view or excused, so the view stays complete without anyone re-reading the repo.
- `ui-census.json` lists, in one file, what the UI view does not show and why: the approved gaps are visible, not silent.
- The census reads patterns, so it can miss a styling library it does not know. Each run starts with a pilot of two or three shards whose `missed` lines teach the census before the full run (`docs/UI-CENSUS.md`).
