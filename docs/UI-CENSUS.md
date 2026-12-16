# UI census

How to bring the UI of any repo to delamain's standard, and know that nothing was missed, on a fixed budget of cheap read-only agents. Delamain did it by hand for epic #402; the census makes it a method. The scripts are in `skills/ui-census/`, and agents follow `skills/ui-census/SKILL.md`.

The rule it enforces (ADR 0012): **the UI view is complete when every census item is shown by it or excused with a reason, and every finding is held to a ratchet that only goes down.**

## Why scripts find and agents only label

An agent that is asked to "find all the UI" finds what it happens to read, and a cheap one reads less. So the census never relies on agents to discover. A script lists every item first; each Tier 1 explorer then gets a short list of items to label, and a gate checks that every item came back. An item an explorer skips or judges badly is still in the census, and still uncovered until the config names it.

## The phases

```text
census     script   every UI item of the repo, with its weight           census.mjs
crawl      script   what the running app renders, per route and scheme  crawl.mjs
shard      script   the items cut into explorer briefs by weight         shard.mjs
explore    Tier 1   one read-only explorer per brief: a row per item     (agents)
rows       script   check every row came back valid; retry the rest      rows.mjs
judge      Tier 2/3 the digressions, duplicates and the system to keep   (one agent)
gate       script   coverage + ratchet, in the repo's tests and CI       coverage.mjs
```

1. **Census.** `node skills/ui-census/census.mjs <repo> --out inventory.json`. It reads every file git knows, without a framework: a file is UI by what it holds, not by its folder. A script counts only when it has markup, classes, styles or a canvas. Each item has a kind:

   | Kind         | What it is                                                                                                     | Sort      |
   | ------------ | -------------------------------------------------------------------------------------------------------------- | --------- |
   | `component`  | an exported part that draws markup (JSX, templates, `createElement`), or a whole `.vue`/`.svelte`/`.html` file | inventory |
   | `variantMap` | a constant map of looks: modes, tones, sizes, states (by name, by its values, or read in a template)           | inventory |
   | `stylesheet` | a CSS or SCSS file                                                                                             | inventory |
   | `rule`       | one CSS rule                                                                                                   | inventory |
   | `asset`      | a picture, icon or font                                                                                        | inventory |
   | `literal`    | a colour or length written by hand where a token belongs                                                       | finding   |
   | `inline`     | a style set in markup or from script                                                                           | finding   |
   | `duplicate`  | the same rule or component shape in two places                                                                 | finding   |

2. **Crawl.** `node skills/ui-census/crawl.mjs <repo> <base-url> <route>... --out crawl/` visits each route in light and dark, records every class rendered (open shadow roots too) and screenshots each page. It reports the classes defined but never rendered (dead or unreached) and the classes rendered but defined nowhere. Skip it when the app does not run.

3. **Shard.** `node skills/ui-census/shard.mjs inventory.json shards/ [--view <UI view file>]` writes one brief per explorer.

4. **Explore.** One Tier 1 read-only agent per brief. Its answer is one JSON row per item: `verdict` (ok, variant, digression, duplicate, exception, dead), what it is, its variants, a use, and with `--view` where the UI view shows it and which variants it leaves out. It may add `missed` lines for what no item names.

5. **Rows.** `node skills/ui-census/rows.mjs shards/` reads the answers (`shard-NN.rows.jsonl`, written by whoever runs the explorers), checks that each item has one valid row, and writes `labels.json` and `retry.json`. It exits 1 while anything is to retry: send those items out again in a smaller brief.

6. **Judge.** One Tier 2 or 3 agent reads `labels.json` (not the code) and decides the system: which tokens, which parts, which duplicates fold together, what the UI view must show. This is the only step that needs judgment, and it reads labels, so it is cheap.

7. **Gate.** `node skills/ui-census/coverage.mjs <repo>` fails when an item is uncovered, a config line takes nothing, or a finding count is not its baseline. Run it from a unit test so CI holds it.

## Sizing: shards by weight, not by folder

A folder count says nothing about how much UI is in it: a bad codebase puts a whole design system in one `utils` file, or a stray colour in a server script. So the shards follow the census, not the tree:

```text
weight(item) = component 1 · variantMap 1 · stylesheet 1 · asset 0.5 · rule 0.2
             + literal 2 · inline 2 · duplicate 3          (findings weigh more: each needs a judgment)

shard  ≤ 40 weight (--per)   and   ≤ 1,500 lines to read (--lines)
```

- Files that import each other stay in one shard, so an explorer sees a part and the parts it uses.
- A group over the caps splits by file, and a file over the caps into line ranges.
- Shards are packed heaviest first. With `--budget N` the N heaviest run, and the rest are listed as **not covered**, by name, never silently dropped.

As a guide, delamain's census is about 2,000 weight once the mockups are excluded, so about 50 Tier 1 explorers cover the whole repo.

## The pilot and the miss rate

Before a full run, run two or three shards and read their `missed` lines. A missed line is a thing the census did not find. `rows.mjs` reports the **miss rate**: the share of answered shards with at least one missed line.

- Teach the census each pattern behind a miss (a new kind of variant map, a styling library), then run the census again.
- Run the full exploration when the pilot's miss rate is low. Each missed line in the full run is either taught to the census or written into the config.

### What the first pilots taught

- **On delamain's shell**, the explorers found that parts which are not exported (helpers such as `fullCell` that build markup) were missed. The census now counts every top-level declaration, so components went from 233 to 702. The explorers also found six gaps in the UI view: icons, the `held` state, the runner words, the orchestrator states, a stamp kind and four popovers. Every one is shown now. Before the brief said what is not UI, the explorers listed constants as missed.
- **On eight sibling repos**, the census ran in seconds on each one. What it got wrong was taught to it:
  - unions that are not looks are now dropped;
  - CLI flags were read as CSS variables;
  - `${list.length}` was read as a variant;
  - stories, tests and fixtures are now skipped;
  - vendored `.claude` copies are now skipped;
  - dotted JSX names and three.js tags were not seen.

### Known gaps

- The census reads web files only: HTML, CSS, JS/TS, JSX/TSX, Vue and Svelte. A desktop GUI in Python (Qt, Tk) or another native toolkit is invisible to it, and its census comes out empty. Such a repo needs its own scanner, or a full read by agents.
- A route or entry file that only wires pages together is found only through what it renders, so a page that is reached by no route still counts as covered when its view is shown.

## The config: `ui-census.json`

At the repo root, beside the code it describes:

```json
{
  "exclude": [{ "match": "docs/mockups/**", "reason": "Design mockups, not the product" }],
  "shown": [{ "match": "src/ui/marks.ts#*_PATTERNS", "kinds": ["variantMap"], "where": "UI view, Orbs section" }],
  "excused": [{ "match": "tools/report.html", "reason": "A report page outside the app; follow-up #123" }],
  "baseline": { "literal": 12, "inline": 30, "duplicate": 4 }
}
```

- `match` is a glob over the path (`*` within a folder, `**` across), with `#name` to match item names too. `kinds` limits a line to those kinds.
- `exclude` takes files out of the census: mockups, fixtures, vendored code.
- `shown` says where the UI view shows an inventory item; `excused` approves an exception, with its reason. A line that takes no item fails the gate, so lines cannot outlive what they were written for.
- `baseline` holds the count of each finding kind. Over it fails. Under it fails too, asking for the lower number, so a paid-down finding cannot come back. A finding can be excused by an `excused` line that names its kind.

## Adopting it in another repo

1. Run the census and look at the heaviest files: exclude what is not the product.
2. Pilot two shards with `--view` pointing at the UI view, if the repo has one. Fix the census on what they missed.
3. Run every shard on Tier 1, retry until `rows.mjs` passes, then one Tier 2/3 judgment over `labels.json`.
4. Build or complete the UI view from that judgment: every token, part and variant, as delamain's `#ui` view does (ADR 0010).
5. Write `ui-census.json` and the baseline at today's counts, add the gate to the tests, and pay the findings down to 0.

The supported stack for a new repo is in ADR 0011.
