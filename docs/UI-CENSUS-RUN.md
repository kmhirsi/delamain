# UI census run of delamain, December 2026

The full exploration of `skills/ui-census/SKILL.md`, steps 1 to 6, on delamain itself. The UI view is `skills/ticket-swarm/webui/v2/views/ui/ui.mjs`. This page is the judgment (step 6). It builds no UI: what the UI view should gain is for the owner to decide.

## The run

| Step     | Result                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Census   | 180 files, 3945 items, weight 2448: 711 components, 75 variant maps, 19 stylesheets, 49 assets, 2657 rules, 170 literals, 45 inline styles, 219 duplicates |
| Shard    | 68 shards, every shard, no `--budget`                                                                                                                      |
| Explore  | 75 Haiku explorer runs: 68 shards, 2 reruns (shards 36 and 37 after a rate limit), 5 retries                                                               |
| Rows     | 68 of 68 answered, 3945 labelled, 20 items sent to retry once, none left after the retry                                                                   |
| Verdicts | ok 2422, variant 777, duplicate 467, digression 197, exception 70, dead 12                                                                                 |

The explorer prompt is the skill's prompt with one line added: save the JSON lines to `shard-NN.rows.jsonl` with the Write tool, and reply only with the line count. This kept the 68 answers out of the coordinator's context. Each explorer still changed no file of the repo.

## Miss rate

The miss rate is the share of answered shards with at least one `missed` line.

- **Before teaching:** 0.65. 44 of 68 shards had misses, with 264 `missed` lines.
- **After teaching (replayed, not re-explored):** 0.38. Each `missed` file:line was checked against the new census. 170 of the 264 lines now have an item, 94 do not, and 26 shards still hold at least one. The shards were not sent out again, so 0.38 is an estimate from the old answers.

Most of the 94 lines left are not patterns the census should learn:

| Lines    | What                                                                                                                                                                                                                                                                                                                                                              | Judgment                                                                                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 35       | Regions inside a static HTML page: `journeys/board.html` (23), `journeys/index.html` (6), `shell/index.html` (6: titlebar, command, New feature, activity rail, panel, status bar)                                                                                                                                                                                | An HTML page is one whole-file part by design. The journeys pages are excused, and the shell page's regions are drawn by the shell's own parts |
| about 30 | Pieces inside a function: `ui.mjs` sections' inner blocks, `design.mjs` (`seg`, `said`, `way`, `show`, `speed`), `plan-lenses.mjs` (`step`, `rows`, `fixRow`, `said`), `orch-composer.mjs` `drawThumbs`, `repo-menu.mjs` `row`, the codebase layout page's inner groups                                                                                           | The census lists top-level parts. A nested helper is part of the part it sits in                                                               |
| 5        | The DOM builder helpers themselves: `dom.mjs` `h` and `s`, `hive.mjs` `element`, the board page's `el` and `svg`                                                                                                                                                                                                                                                  | Helpers, not parts. The census now finds every part they build                                                                                 |
| about 12 | Parts with no tag of their own: `home.mjs` `mark` (clones the brand mark), `gate-mark.mjs` `updateGateMark`, `orch-cell.mjs` `bringBack` and `toggleChat`, `viz.mjs` `marked`, `pipeline-editor.mjs` `pipelineBar`, `agents.mjs` `drawInspector`                                                                                                                  | They change or return a node made elsewhere. Teaching this would list many non-parts too                                                       |
| about 12 | Not UI, or out of reach: `webui-shot.mjs` `shootHere` (server), `codebase-paint.mjs` `paintWorld` (canvas), maps inside functions (`codebase.mjs`, `catch-up.mjs` `bannerTone`, `lanes.mjs` `chipOf`), hue formulas (`design-canvas.mjs`, `design.mjs`), a reduced-motion `@media` in `map.css`, a selector cut in `inspector.css`, `journeys/capture.mjs` `fill` | Judged as not needing an item                                                                                                                  |

Three of the 94 (`ui-parts.mjs` `section`, `tile`, `check`) are already found: the explorer pointed at a line inside the function, and the census lists the function's first line.

## What was taught

All in `skills/ui-census/census.mjs`, each with a test in `census.test.mjs`:

1. **DOM builder helpers.** A function that calls `createElement(tag)` with a variable tag is a builder (`buildersOf`). Here it finds `h`, `s`, `element`, `el` and `svg`. A call `h('span', ...)` now counts as a tag, and a script that calls a builder counts as UI. This was the largest miss: most of the Web UI builds its DOM through `h`.
2. **Parts made of parts.** A top-level function with no tag of its own is a part when it calls a part of the same file, or a part it imports by name from another file. The old name filter (render, view, card, row and so on, with fewer than two tags) is gone: any top-level function with a tag is a part.
3. **Keyframes.** Each `@keyframes` is a rule item. Its steps stay out.
4. **Set and Map variant maps.** `const TONES = new Set([...])` and `new Map([...])` are variant maps. More visual names count: legend, filter, range, scope, view, width, shade, path, effect, logo, orb.
5. **Key counts.** A comma inside a string no longer counts as a key (`CAP_HINTS` was 7, is 4), and a spread `...NAME` or `...Object.values(NAME)` adds the keys of that map (`ORB_PATTERNS` was 3, is 9).
6. **Named groups.** `$<label>` in a replacement string is not markup. This removed a false part (`webui-passport.mjs` `plain`) and its excuse line in `ui-census.json`.

The census now finds 950 components (+239), 92 variant maps (+17), 2673 rules (+16 keyframes) and 244 duplicates (+25). Literals (170) and inline styles (45) are unchanged. The new duplicates are parts with the same tag fingerprint (for example `hive.mjs` `stepper` and `gatesStepper`, `insights-charts.mjs` `dayColumn`, `toolColumn` and `waitColumn`, `delegate.mjs` `switchRow` and `provider-pick.mjs` `backupSwitch`). **The duplicate baseline in `ui-census.json` rises from 219 to 244 for this reason alone.** `coverage.mjs` exits 0.

## Tokens

The explorers marked 126 literals as digressions. 73 are in the journeys pages and 16 in the codebase layout page, which are excused tools outside the design system. In the Web UI itself the same three gaps come back:

- **Caps tracking.** `letter-spacing: 0.06em` for uppercase labels is typed by hand in about 12 rules (`shell.css` `.caps`, inspector, plan, health, design, agent editor, passport). One tracking token fits all of them. The wordmark's 0.14em and the hero's -0.01em are separate cases.
- **A third line weight.** 2px edges and rings are typed by hand: the command box's selected row, the running landing ring, `.ui-flash`, the failed file row in the pipeline flow, the selected row bar, the 3px failing stripe. The tokens have 1px lines only. One edge token (2px) would cover them.
- **em sizes on small chips.** `0.25em`, `0.5em`, `0.8em`, `0.85em` and `0.4em` on chips, gaps and notes, where the space and type scales have tokens.

Other digressions: `.bee.still` turns in 12s where the UI view's rule is a tenth of the speed, `.commit .num` uses tabular numbers instead of the mono face, some icons are 12px off the 16px grid, the landing bars are a second parts bar, and `.end-sub` has a fallback where the token is always set.

The branch `feat/ui-census-findings-zero` already brings tokens for tracking and edges. This run was made before that branch merged, so these findings may already be paid down there.

## Parts

Of the 711 parts the explorers labelled, they judged 615 ok, 29 variants of another part, 46 duplicates, 13 digressions, 7 exceptions and 1 dead (`agent-new.mjs` `newAgentButton`). The shared parts of the shell (`shell/**`) number 35. The UI view draws 25 of them, and 18 of those only in some of their states (see the gaps below).

Dead rules: `.badge[data-tone='blue']` in `shell.css` (never set), `.provider-pick img` in `map.css`, `.lens-table th`, `.lens .pass` and `.lens-legend` in `plan.css`, and the journeys board's step arrows.

## Duplicates that fold together

The 467 duplicate verdicts, after folding the pairs, come down to these groups:

- **One button.** `pipeline-fields.mjs` `button` is copied as `ticket-actions.mjs` `button`, `codebase-canvas.mjs` `control`, `codebase-map.mjs` `action`, `plan-ticket.mjs` `warnButton` and `plan-ui.mjs` `button`. `plan-rail.mjs` `button` is copied in `plan-mockups`, `plan-session`, `plan-lenses`, `plan-frame` and `plan-history`. `codebase.mjs` `button` = `design-canvas.mjs` `control`. `chat.mjs` `button` = `orch-tab.mjs` `button`. `plan-takes-view.mjs` `button` = `plan-stages.mjs`. These want one shared button part.
- **One field.** `ticket-actions.mjs` `field` = `delegate.mjs` `field`; `ticket-tabs.mjs` `field` = `agent-form.mjs`; `pipeline-picker.mjs` `input` and `labelled` = `pipeline-fields.mjs` `input` and `agent-new.mjs`.
- **One note line.** `orch-tab.mjs` `note` = `ticket-tabs.mjs` `note` = `agents-rows.mjs` `muted`; `.source-pending` = the agent editor's head paragraph; `.stat > p` = `agent-editor.css:83`.
- **Markdown twice.** `ticket-markdown.mjs` `span`, `item` and `DRAW` repeat `shell/markdown.mjs` `piece`, `list` and `block`.
- **Marks twice.** `marks.mjs` `ICONS` and `icon` repeat `dom.mjs`; `inspector.mjs` `STATE_NAMES` and `STATE_TONES` repeat `marks.mjs` `STATES`; `agents-marks.mjs` `pill` and `chip` repeat `marks.mjs` and the UI view's chip; `timeline.mjs` `verdictChip` = `agents-marks.mjs` `chip`.
- **Toasts.** `choreography.mjs` `toast` = `shell.mjs` `notice`.
- **Rows and tables.** `agents-ladder.mjs` `row` = `agents-rows.mjs` `row`; `inbox-tray.mjs` `entry` = `notice`; `ui.mjs` `wordsTable` = `grid`, and in `ui.css` `.ui-words` = `.ui-grid` (table, header cells and caption).
- **Rules.** `.ui-row` and `.ui-exc-head` = `pipeline.css` `.pipe-tools`; `.ui-assets` = `inspector.css` `.uic-checks`; `.caps` = `inspector.css:362`; `.sr-only` = `insights.css:355`; `span.stepper` = `inspector.css:750`; `.usage-window` = `plan-frame.css:84`; `.seg :is(img, svg)` = `.provider-tag img`; `.card > header :is(img, svg)` = `agents.css:25`; `.unit-picker label` = the pipeline changes list item. The heaviest files for repeated rules are `inspector.css` (31), `plan-frame.css` (26), `plan.css` (23) and `agent-editor.css` (12).
- **Maps.** `agent-form.mjs` `PROVIDER_LABEL` = `agent-settings.mjs`; `chat.mjs` `MODES` = `orch-compose.mjs`; `retro.mjs` `SPANS` = `insights.mjs` `RANGES`; `plan-checks.mjs` `KINDS` = `webui-checks.mjs`.

## Gaps in the UI view

`ui-census.json` says the UI view shows every part of `shell/**`. The explorers disagree for 156 of 391 shell rules, 10 of 35 shell parts and 6 of 11 shell inline styles, and for some states of 18 more parts. That `shown` line is broader than the truth. It is left as it is: narrowing it fails the gate until the UI view grows or the owner excuses the rest.

### States of shared parts that the UI view does not draw

- **Segmented control:** hover, disabled segment, filled row (`data-fill`), small size, icon or logo inside a segment.
- **Switch:** disabled, keyboard focus, invalid, filled row.
- **Stepper:** button at its limit, busy count, skipped step.
- **Progress bar:** amber and red tones.
- **Card:** link card hover, lit link card, icon in a card header.
- **Badge and stat:** blue badge (dead), setback stat in red.
- **Tabs:** muted count in a tab label, the close button.
- **Fields and controls:** focus ring, invalid field, the sent state and its spinner (and its reduced-motion form), disabled button, keyboard hint in a primary button, the two-pixel focus outline.
- **Banner:** the bold lead word and the muted paragraph.
- **Toast (`shell.mjs` `notice`):** red and green tones, the Show output button. The toast stack itself.
- **Command box (`command-box.mjs` `build`, `fill`):** the dialog, its backdrop, input, result rows, hover and selected row, the No match line.
- **Lead status message:** red, amber, blue and grey tones. Refresh button failed state.
- **Markdown (`markdown.mjs`):** links (web, in-page, unsafe as text, autolinks), tables, fenced code, ordered and nested lists, wrapped items, headings other than h3, the rule, emphasis by asterisk and underscore.
- **Pending sources:** `pendingNote` and `.source-pending` (stale, board).
- **Unit picker and unit chip:** `.unit-picker`, `.unit-about`, `.unit-name`.
- **Hive:** free-slot ring, ring away, waiting pill, refused change, ask dot, the lock-waiting line, the capitals label, the reduced-motion slot bar.
- **Flights (`stamps.mjs` `fly`, `.flight`):** the optimizer and orchestrator orbs, and the stamp placement (left, top, max width). The pass dot on a map part.
- **Marks:** `effortBars` with 1 and 2 bars, `modeMark` plain mode, icons in `ICONS` that no state uses, the neutral `provider-<id>` icon, the tier colour classes `.c-tier-1` to `.c-tier-3`.
- **Menus and panels:** the repo menu's cannot-read-repo-list banner, the branch menu's empty list and the checkout note without a reason, the usage panel's empty reading line and its tabs with fewer than two providers, the provider change disclosure, the provider mode separator, the usage badge fill tones (red, amber, blue).
- **Inbox:** the kinds stop, died, cleanup, flaky and orch, the proof answer, a notice with no time, the stale-source note.
- **Orchestrator cell:** hover and focus wash on a button cell, the ask dot moved in.

### Shell chrome

The titlebar (repo button, tool buttons, badge, command button), the activity rail (links, separators, current bar, badge), the main column, the inspector, the side panel and the status bar (agents dot, pipeline and origin, last refresh, provider badge and logo, usage readout, provider menu). They frame every view, the UI view included, but the UI view draws no specimen of them or of their states.

### Phone layout

`phone.css` (40 rules, under 900px and under 480px): the bottom tab bar, the command button, the full-screen inspector, the menus under the title bar, the stacked lanes, the hidden legend and mini graphs, the wrapped commits and feature heading. The UI view shows no phone layout.

### Not needed

The base resets (`*`, `em`, `[hidden]`, `body`) need no specimen.
