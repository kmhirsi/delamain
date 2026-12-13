# UX smells

Things found while the journey stories (`skills/ticket-swarm/journeys/`) pressed every control of the Web UI. Each line says where it is and what is wrong. Fixed: `[x]`. Open: `[ ]`. Keep this list: take a line out only when it is fixed and a story or test shows it.

## Actions and feedback

- [x] **Failed jobs show raw errors.** A Provider pick or a settings save that fails shows `settings (exit 500) ENOENT: … board.json` in the Output panel, with a file path, and the pick silently does not happen. Where: Output panel, `POST /settings`. Fixed: a failed job shows a short red toast with a "Show output" button, and the Output panel no longer opens by itself (`stopped` story).
- [ ] **Stale red text.** "A slots action of this run still runs." stays on screen a long time after a stepper press, and says nothing about what failed. Where: hive bar (`shell/hive.mjs`).
- [ ] **A stepper locks while its job runs** (about 15 s when the job fails slowly) with no progress shown. Where: slots, gates and files steppers.
- [x] **No visible feedback** after Pause now, Drain, Retry, Ask for a split: the ticket or run looks unchanged and the result is only in the Output panel. Where: Feature head, ticket inspector. Fixed: a green toast says what was taken (Paused, Draining, Resumed, Retry started, Split asked for, Catching up).
- [ ] **The notifications button gives no feedback** when the browser stays at "default" or denies: the button stays and nothing explains it. Where: Inbox header.
- [ ] **The backup switch** looks ignored when its job fails: the checkbox stays unchecked, no error shows. Where: lane Provider picker.
- [ ] **No confirmation after Save file** beyond the file bar changing. Where: Agents view.
- [ ] **The Pipeline header can still say "no file: this is the default"** right after Save. Where: Agents view.

## Menus, popovers and panels that stay in the way

- [ ] **A native select list can stay open** after a pick. Where: Agents settings, Provider select.
- [ ] **Duplicate and "Ask an agent…" close the agent editor.** Where: Agents view.
- [ ] **On a phone, adding a stage opens a settings panel that covers the pipeline**, and Escape does not reliably close it. Where: Agents view.
- [ ] **The Save… bar covers the Units card** while its dialog is open. Where: Agents view.

> Checked and not smells: the Provider popover and the "Test files at once" menu close on a real click (the stories only drew the click, or navigated by address, which dismisses nothing). A number typed into "Split a diff above" appended only because the story typed without clearing.

## Layout

- [x] **The orchestrator chat form is cramped:** the Permission select is cut to "Accept e…" and the Model select wraps its text. Where: orchestrator chat, `.chat` header. Fixed: the header and bar wrap and the selects shrink (`steer/chat-start`).
- [ ] **The agent settings open on the Limits tab, but the Provider select is on the Prompt tab.** Easy to miss.
- [ ] **The Pause menu card overlaps its arrow's "no change" label.** Where: Design map.
- [ ] **A stray "null" line** at the bottom of the Design stories rail.
- [ ] **The Agents group of the Design map is still a long strip.**

## Fields and validation

- [ ] **A small number in Autocompact makes the whole pipeline invalid** ("must be auto or at least 100000") with no message beside the field. Where: Agents limits.
- [ ] **"Use the default" shows only after the first edit,** so it is invisible in the opening state. Where: Agents settings.
- [ ] **Provider-specific settings and notes** ("claude only", "cut by the runner") do not say why a setting is Provider-specific.
- [ ] **"Ladder"** is the first value of Model and Effort in the Debug dialog and is not explained.

## Names and accessibility

- [x] **The Debug dialog's Role, Model and Effort selects had no accessible name** (the sweep read them as `codertestermerger`). Fixed: `aria-label` on each (`ticket-actions.mjs`).
- [x] **Text inputs of the stage and agent settings have no accessible name,** so a screen reader and the sweep call them all "input". Where: `views/agents/pipeline-fields.mjs`. Not found by a new sweep of the Large scene: stale.
- [ ] **The Default button of the unit picker** has the title "The pipeline as written" and the text "Default": one control, two names. Where: `views/agents/pipeline-picker.mjs`.
- [ ] **"New unit" and "New agent"** have the accessible names "Ask an agent for a new unit / agent": the visible text and the name differ. Where: Agents header.
- [ ] **The plus button of the unit picker is an icon only,** with a long aria-label ("New unit: its name, about and when").
- [ ] **A control found by the same words under several names:** the hive and the Provider buttons are listed once per place; the sweep and the journeys name some controls differently ("claude codedefault" and "Claude Code default").

## Navigation

- [x] **Two links of the docs index (`claude.md`, `docs/map.md`) are opened by no control:** a page reached only by its address. Fixed: the bare docs address opens the Rules page, so the index (a second copy of the nav) is gone.
- [ ] **The "0" counter of the Feature head** is listed as a control but has no effect of its own.
- [ ] **The Inbox header offers "Allow desktop notifications"** even in a browser that cannot grant it.
- [ ] **On a phone, notes of the stories anchor to controls a phone does not show** (stale pins): the Codebase lists and findings, the Map legend and bell, the Inbox bell and tickets. The phone needs a way to the same things, or the story needs its own notes.

- [x] **The folded node of a long lane ("+5 done") took the focus and did nothing:** it is now a link to the Feature view of its lane (a lane of no feature keeps the plain group).

## Demo data (not the app)

- [ ] **A feature shows "live 50m" while its orchestrator says "not started".** Where: the `running` scene.
