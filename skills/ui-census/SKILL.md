---
name: ui-census
description: List every piece of a repo's UI by script, have Tier 1 read-only explorers label it in weighted shards, and gate the UI view's coverage. Use when the user wants a UI brought to one design system, a UI view or style guide completed, or to know that no component, variant, asset or hand-written style was missed.
---

# UI census

The method is in `docs/UI-CENSUS.md`; read it once. These are the steps. Scripts are in this folder; run them from the repo root of delamain, with the target repo as an argument.

1. **Census.** `node census.mjs <repo> --out <scratch>/inventory.json`. Read the totals and the heaviest files. Write `<repo>/ui-census.json` with an `exclude` line, with its reason, for each file that is not the product's UI (mockups, fixtures, vendored code), and run the census again.
2. **Pilot.** `node shard.mjs <scratch>/inventory.json <scratch>/shards [--view <the UI view's file>]`. Spawn a Tier 1 read-only explorer on two shards, each with the prompt: "Repo root: <repo>. Follow the brief in <scratch>/shards/shard-NN.md exactly. Your final answer must be only the JSON lines it asks for." Save each answer as `<scratch>/shards/shard-NN.rows.jsonl`.
3. **Teach.** For each `missed` line, find the pattern the census did not know and teach it to `census.mjs` (with a test), or add a config line. Go back to 1 while the pilot misses things.
4. **Explore.** Run every other shard the same way, in parallel, on Tier 1. Never on a larger tier: the brief needs no judgment.
5. **Rows.** `node rows.mjs <scratch>/shards`. While it exits 1, send each shard in `retry.json` out again with only its items. Stop after two retries of the same items and label those yourself.
6. **Judge.** One Tier 2 or 3 agent reads `labels.json` and decides: the tokens, the parts, which duplicates fold together, what the UI view must show. Show the owner this before building anything.
7. **Gate.** Write `shown` and `excused` lines into `ui-census.json` for every inventory item, and `baseline` at today's finding counts. `node coverage.mjs <repo>` must exit 0. Add it to the repo's tests.

Rules:

- Never ask an explorer to find UI; give it items. What it finds outside its items goes in `missed`, and only teaches the census.
- Every `excused` line has a reason a person can check. Never write a broad `shown` line to make the gate pass: a line says where the view shows those items.
- Report the shards left out by `--budget` by name.
