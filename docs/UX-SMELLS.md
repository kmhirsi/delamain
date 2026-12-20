# UX smells

Things found while the journey stories (`skills/ticket-swarm/journeys/`) pressed every control of the Web UI. Each line says where it is and what is wrong. Fixed: `[x]`. Open: `[ ]`. Keep this list: take a line out only when it is fixed and a story or test shows it.

## Actions and feedback

- [x] **Failed jobs show raw errors.** A Provider pick or a settings save that fails shows `settings (exit 500) ENOENT: … board.json` in the Output panel, with a file path, and the pick silently does not happen. Where: Output panel, `POST /settings`. Fixed: a failed job shows a short red toast with a "Show output" button, and the Output panel no longer opens by itself (`stopped` story).
- [x] **Stale red text.** "A slots action of this run still runs." stays on screen a long time after a stepper press, and says nothing about what failed. Where: hive bar (`shell/hive.mjs`). Fixed: a refusal reads "Not changed: the last change is still being applied. Press again in a moment." and clears after 8 s (`shell/hive.mjs`).
- [x] **A stepper locks while its job runs** (about 15 s when the job fails slowly) with no progress shown. Where: slots, gates and files steppers. Fixed: the stepper shows "applying…" while its job runs.
- [x] **No visible feedback** after Pause now, Drain, Retry, Ask for a split: the ticket or run looks unchanged and the result is only in the Output panel. Where: Feature head, ticket inspector. Fixed: a green toast says what was taken (Paused, Draining, Resumed, Retry started, Split asked for, Catching up).
- [x] **The notifications button gives no feedback** when the browser stays at "default" or denies: the button stays and nothing explains it. Where: Inbox header. Fixed: a blocked browser shows a chip that says to allow notifications in the browser settings; a dismissed prompt says so.
- [x] **The backup switch** looks ignored when its job fails: the checkbox stays unchecked, no error shows. Where: lane Provider picker. Fixed: the checkbox goes back to the real value when the job is refused, and the toast says it did not run.
- [x] **No confirmation after Save file** beyond the file bar changing. Where: Agents view. Fixed: the status line says where the file was saved and that it is not committed.
- [x] **The Pipeline header can still say "no file: this is the default"** right after Save. Where: Agents view. Fixed: a save sets the file flag, so the header drops "no file".

## Menus, popovers and panels that stay in the way

- [x] **A native select list can stay open** after a pick. Where: Agents settings, Provider select. Not an app smell: the story helper `press` only drew the click.
- [x] **Duplicate and "Ask an agent…" close the agent editor.** Where: Agents view. Fixed: the open agent stays, so the editor is back when the assistant closes.
- [x] **On a phone, adding a stage opens a settings panel that covers the pipeline**, and Escape does not reliably close it. Where: Agents view. Fixed: the stage panel takes focus and Escape closes it.
- [x] **The Save… bar covers the Units card** while its dialog is open. Where: Agents view. Fixed: the page keeps room below for the Save bar.

> Checked and not smells: the Provider popover and the "Test files at once" menu close on a real click (the stories only drew the click, or navigated by address, which dismisses nothing). A number typed into "Split a diff above" appended only because the story typed without clearing.

## Layout

- [x] **The orchestrator chat form is cramped:** the Permission select is cut to "Accept e…" and the Model select wraps its text. Where: orchestrator chat, `.chat` header. Fixed: the header and bar wrap and the selects shrink (a journey of the orchestrator window).
- [x] **The agent settings open on the Limits tab, but the Provider select is on the Prompt tab.** Easy to miss. Fixed: the Limits tab starts with a note and a button to the Prompt tab, where the Provider select is.
- [x] **The Pause menu card overlaps its arrow's "no change" label.** Where: Design map. Fixed: a way label moves to the nearest point of its curve that no card covers.
- [x] **A stray "null" line** at the bottom of the Design stories rail. Fixed: an empty list adds no node (it wrote the text "null").
- [x] **The Agents group of the Design map is still a long strip.** Fixed: a long group is repacked into a grid.

## Fields and validation

- [x] **A small number in Autocompact makes the whole pipeline invalid** ("must be auto or at least 100000") with no message beside the field. Where: Agents limits. Fixed: every field shows its own error under it.
- [x] **"Use the default" shows only after the first edit,** so it is invisible in the opening state. Where: Agents settings. Fixed: the button is always there, disabled until a list is set.
- [x] **Provider-specific settings and notes** ("claude only", "cut by the runner") do not say why a setting is Provider-specific. Fixed: each Provider-specific mark has a title that says why.
- [x] **"Ladder"** is the first value of Model and Effort in the Debug dialog and is not explained. Fixed: the first option reads "ladder: the ticket's own".

## Names and accessibility

- [x] **The Debug dialog's Role, Model and Effort selects had no accessible name** (the sweep read them as `codertestermerger`). Fixed: `aria-label` on each (`ticket-actions.mjs`).
- [x] **Text inputs of the stage and agent settings have no accessible name,** so a screen reader and the sweep call them all "input". Where: `views/agents/pipeline-fields.mjs`. Not found by a new sweep of the Large scene: stale.
- [x] **The Default button of the unit picker** has the title "The pipeline as written" and the text "Default": one control, two names. Where: `views/agents/pipeline-picker.mjs`. Fixed: the title is "Default: the pipeline as written".
- [x] **"New unit" and "New agent"** have the accessible names "Ask an agent for a new unit / agent": the visible text and the name differ. Where: Agents header. Fixed: the name is the visible text; the title says what the press does.
- [x] **The plus button of the unit picker is an icon only,** with a long aria-label ("New unit: its name, about and when"). Fixed: the name is "Add a unit", with the longer title.
- [x] **A control found by the same words under several names:** the hive and the Provider buttons are listed once per place; the sweep and the journeys name some controls differently ("claude codedefault" and "Claude Code default"). Fixed: the gate treats glued and spaced words as one name.

## Navigation

- [x] **Two links of the docs index (`claude.md`, `docs/map.md`) are opened by no control:** a page reached only by its address. Fixed: the bare docs address opens the Rules page, so the index (a second copy of the nav) is gone.
- [x] **The "0" counter of the Feature head** is listed as a control but has no effect of its own. Not a control: the counter is a plain text; the gate skips it.
- [x] **The Inbox header offers "Allow desktop notifications"** even in a browser that cannot grant it. Fixed with the notifications chip: the offer is hidden where the browser cannot grant it.
- [x] **On a phone, notes of the stories anchor to controls a phone does not show** (stale pins): the Codebase lists and findings, the Map legend and bell, the Inbox bell and tickets. The phone needs a way to the same things, or the story needs its own notes. Fixed: on a phone, notes whose anchor the screen does not show are dropped (`targets.mjs` `notesFor`).

- [x] **The folded node of a long lane ("+5 done") took the focus and did nothing:** it is now a link to the Feature view of its lane (a lane of no feature keeps the plain group).

## Demo data (not the app)

- [x] **A feature shows "live 50m" while its orchestrator says "not started".** Where: the `running` scene. Fixed: the orchestrator says "no orchestrator" when the run has none.
