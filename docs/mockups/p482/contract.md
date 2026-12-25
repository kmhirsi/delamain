# Contract of #482: Remote control: use all of Delamain from the phone, over Tailscale

The owner signed this contract before Create. It holds while #482 is open: each ticket of #482 fulfils its part, and a change of it goes through the owner.

Weight: full, 5 screens, 9 component mockups.
Signed: UX yes, Architecture yes, UI yes.

Changed by the owner during the build: the tunnel of the artwork is a thin cable, not the thick tube of the first mockup, and the words of the state stand above the artwork, so turning Remote control on moves nothing on the page.

Files: story.md, impact.json, checks.json, remote-on.html, remote-off.html, remote-setup.html, remote-phone.html, phone-sheet.html, component-remote-mark.html, component-tunnel-artwork.html, component-qr-code.html, component-setup-checklist.html, component-remote-switch.html, component-delamain-sheet.html, component-lost-pc-message.html, component-buttons.html, component-orb.html.

## Story

As the owner of agent swarms, I want to turn on Remote control and use all of Delamain from my phone over my own tailnet, so that I can follow, answer and steer my agents away from my desk without putting anything on the public internet.

Category: The Web UI

## Stories

- new: Turn on Remote control and open Delamain on the phone. The owner opens Remote control from the title bar, turns it on, sees that it is safe and scans the QR code.
- new: Set up Tailscale for Remote control. A checklist checks itself, step by step. Delamain never installs Tailscale or signs in.
- new: Use Delamain from the phone. The sheet of the Delamain mark, a switch to another repo, the reconnect after an unlock, and turning Remote control off with a confirm.
- extend: Open the Web UI. A normal start brings Remote control back when it was on, at the same address for the repo.
- extend: Talk to the orchestrator of a feature. On the phone, Open in terminal stays and says that it opens on your PC. The chat reconnects after an unlock.
- extend: Read the rounds of a ticket. On the phone, a file link opens the file inside Delamain, not in VS Code.
- extend: Run a command from the command box. Remote control is one of the views that the box can open.
- extend: See the repo as one world. Two fingers zoom and move the map, also where a plan or a feature shows it.
- extend: Walk a story on the map of the app. Two fingers zoom and move the canvas, and the name of a place shows without hover.
- modify: Walk the stories on a target of the app. The phone walk covers every story, not six.

## Places of the app

- new: Remote control [only on web-pc]. The tunnel artwork, one switch, the safety facts, the address and QR code of each repo, Keep PC awake, and the setup checklist.
- new: Remote control [only on web-mobile]. As the connected phone sees it: this phone, the PC it is joined to, the opened repos, Keep PC awake, and Turn off.
- new: Turn off Remote control? [only on web-mobile]. The confirm before it is turned off from the phone: this phone loses Delamain, and only the PC can turn it on again.
- new: Delamain sheet [only on web-mobile]. Opens from the Delamain mark: repo, branch, live runs, agents, spend, last event, log and Remote control.
- new: File viewer [only on web-mobile]. A file opened from a link, shown inside Delamain with its line numbers.
- extend: Home [only on web-pc]. A small phone-and-PC mark in the title bar shows whether Remote control is on, and opens it.
- extend: Home [only on web-mobile]. The Delamain mark opens the sheet, the bars keep clear of the notch and the home bar, and a message says when the PC cannot be reached.
- extend: Repo menu [only on web-mobile]. The list opens from the sheet, and each repo opens at its own tailnet address.
- extend: Feature [only on web-mobile]. Two fingers zoom and move the canvas, stub names show without hover, and the full note of an agreed item can be read without hover.
- extend: Codebase [only on web-mobile]. Two fingers zoom and move the map of the code, also where Plan and Execution show it.
- extend: Design [only on web-mobile]. Two fingers zoom and move the map of the app, also where Plan and Execution show it, and a tap shows the name of a far place.
- extend: Orchestrator window [only on web-mobile]. Open in terminal says that it opens on your PC, and the tools of a message show without hover.
- extend: Ticket: Changes [only on web-mobile]. A file opens inside Delamain. The link to a worktree folder follows the decision on it.
- extend: Ticket: Transcripts [only on web-mobile]. A transcript opens inside Delamain.
- extend: Settings of an agent [only on web-mobile]. Open file shows the agent file inside Delamain.
- extend: UI. The motion rules name the slow glow and the light of the tunnel, and say that both stand still with reduced motion.

## Ways between places

- new: home to Remote control [only on web-pc] (Remote control mark in the title bar)
- new: command to Remote control (Go to Remote control)
- new: home to Delamain sheet [only on web-mobile] (Delamain mark)
- new: Delamain sheet to Remote control [only on web-mobile] (Remote control)
- new: Delamain sheet to repos [only on web-mobile] (Repo name)
- new: Remote control to Turn off Remote control? [only on web-mobile] (Turn off)
- new: t-streams to File viewer [only on web-mobile] (Transcript link)
- new: t-diff to File viewer [only on web-mobile] (File link)
- new: agent-settings to File viewer [only on web-mobile] (Open file)

## Files

- new: skills/ticket-swarm/webui/server/webui-trust.mjs (UI view), tickets trust. The one trust set: the local page, or the owner's login through Tailscale. Refuses a tagged device and any other login.
- new: skills/ticket-swarm/webui/server/webui-trust.test.mjs (UI view), tickets trust. Local, owner, other login, tagged device, forged header, wrong origin.
- new: skills/ticket-swarm/webui/server/webui-tailscale.mjs (UI view), tickets tailscale. Finds the CLI, reads the status and serve entries, adds and removes one port, sees a Funnel. Never runs a Funnel command and never resets the config.
- new: skills/ticket-swarm/webui/server/webui-tailscale.test.mjs (UI view), tickets tailscale. Reads saved CLI output and checks which commands may run.
- new: skills/ticket-swarm/webui/server/webui-remote.mjs (UI view), tickets control. The switch of the PC, the lasting port of each repo, the restore at start, the sweep of dead servers, and the turn-off when a port is funnelled.
- new: skills/ticket-swarm/webui/server/webui-remote.test.mjs (UI view), tickets control. On, off, restart, taken port, dead server, funnelled port.
- new: skills/ticket-swarm/webui/server/webui-remote-routes.mjs (UI view), tickets control, awake. The state, the switch and Keep PC awake over HTTP.
- new: skills/ticket-swarm/webui/server/webui-remote-routes.test.mjs (UI view), tickets control, awake. Checks the arguments, and the confirm that a turn-off from the phone needs.
- new: skills/ticket-swarm/webui/server/webui-awake.mjs (UI view), tickets awake. Keeps the PC awake through a hidden child process on Windows, macOS and Linux, and ends it with the server.
- new: skills/ticket-swarm/webui/server/webui-awake.test.mjs (UI view), tickets awake. The command per system, and that the child ends.
- new: skills/ticket-swarm/webui/v2/shell/remote-panel.mjs (Shell), tickets view. The body of the view: on, off, setup, and as seen from the phone. The thin views/remote/remote.mjs, in a new folder, shows it.
- new: skills/ticket-swarm/webui/v2/shell/remote-panel.test.mjs (Shell), tickets view. Each state of the view.
- new: skills/ticket-swarm/webui/v2/shell/remote.css (Shell), tickets view, artwork. The layout and the motion of the artwork, still with reduced motion.
- new: skills/ticket-swarm/webui/v2/shell/tunnel.mjs (Shell), tickets artwork. The artwork as SVG: phone, tunnel and PC in three states.
- new: skills/ticket-swarm/webui/v2/shell/qr.mjs (Shell), tickets qr. Draws a QR code with no dependency.
- new: skills/ticket-swarm/webui/v2/shell/qr.test.mjs (Shell), tickets qr. Compares with known codes.
- new: skills/ticket-swarm/webui/v2/shell/device.mjs (Shell), tickets pc-acts. Says whether this page is open away from the PC.
- new: skills/ticket-swarm/webui/v2/shell/remote-mark.mjs (Shell), tickets bars. The phone-and-PC mark of the title bar, on or off.
- new: skills/ticket-swarm/webui/v2/shell/here-sheet.mjs (Shell), tickets bars. The sheet of the Delamain mark.
- new: skills/ticket-swarm/webui/v2/shell/here-sheet.test.mjs (Shell), tickets bars. Nothing that the bars hide is missing from the sheet.
- new: skills/ticket-swarm/webui/v2/shell/pinch.mjs (Shell), tickets pinch. Two-finger zoom and move, shared by the four canvases.
- new: skills/ticket-swarm/webui/v2/shell/pinch.test.mjs (Shell), tickets pinch. One finger, two fingers, and one lifted.
- new: skills/ticket-swarm/webui/v2/shell/stream.mjs (Shell), tickets reconnect. An event stream that connects again on unlock and says when the PC cannot be reached.
- new: skills/ticket-swarm/webui/v2/shell/stream.test.mjs (Shell), tickets reconnect. Error, hidden page, unlock and return.
- new: skills/ticket-swarm/webui/v2/shell/app.webmanifest (Shell), tickets home-icon. Name, colours, start address and icons for the home screen.
- new: skills/ticket-swarm/fixtures/tailscale-stand-in.mjs (Fixtures), tickets tailscale, phone-guard. A stand-in for the CLI and its proxy, so no test touches the real tailnet.
- new: skills/ticket-swarm/webui/server/webui-remote.e2e.test.mjs (UI view), tickets phone-guard. The whole app through the stand-in tunnel: who may enter, and every page at phone size.
- new: skills/ticket-swarm/journeys/stories/remote.mjs (Journeys), tickets stories. The three new stories. The journeys find the file by its folder.
- new: docs/REMOTE.md (UI census), tickets docs, real-proof. Setup, safety, and the check on a real phone.
- new: docs/adr/0014-remote-control-through-tailscale-serve.md (Decisions and words), tickets docs. Why serve is the only way in, and why never Funnel.
- edit: skills/ticket-swarm/webui.mjs (Swarm and Web UI commands), tickets control. Passes remote in for a normal start only, never for a shot or a recorded root.
- edit: skills/ticket-swarm/webui/server/webui-server.mjs (Server and actions), tickets trust, control, home-icon. The trust check moves to the front of route(), since static files have none today. Adds the remote routes, the remote state in the model, and the manifest type.
- edit: skills/ticket-swarm/webui/server/webui-http.mjs (Server and actions), tickets trust. ownHost and guard ask the trust set.
- edit: skills/ticket-swarm/webui/server/webui-http.test.mjs (Server and actions), tickets trust. Tests of the guard; today only listenOn has them.
- edit: skills/ticket-swarm/webui/server/webui-routes.mjs (Server and actions), tickets trust. Drops five hand-built origins.
- edit: skills/ticket-swarm/webui/server/webui-control.mjs (Server and actions), tickets trust. Calls the guard with no origin of its own.
- edit: skills/ticket-swarm/webui/server/webui-design-spec.mjs (UI view), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/server/webui-journeys.mjs (Server and actions), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/server/webui-proof-routes.mjs (Server and actions), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/server/webui-repo-acts.mjs (Server and actions), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/agents/webui-agent-file.mjs (Agents and pipeline), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/agents/webui-agent-new.mjs (Agents and pipeline), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/agents/webui-pipeline-routes.mjs (Agents and pipeline), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/codebase/webui-codebase.mjs (Codebase), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/codebase/webui-codebase-map.mjs (Codebase), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/codebase/webui-codebase-review.mjs (Codebase), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/codebase/webui-codebase-stories.mjs (Codebase), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/codebase/webui-codebase-runs.mjs (Codebase), tickets trust. Drops two hand-built origins.
- edit: skills/ticket-swarm/webui/home/webui-passport.mjs (Home), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/insights/webui-lesson-routes.mjs (Insights and retro), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/orchestrators/webui-chat.mjs (Orchestrators), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/plan/webui-plan-routes.mjs (Plan session and draft), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/plan/webui-plan-turn.mjs (Plan session and draft), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/pet/pet-routes.mjs (Agent), tickets trust. Drops the hand-built origin.
- edit: skills/ticket-swarm/webui/home/webui-repos.mjs (Home), tickets trust, repos. Drops three hand-built origins, and answers the tailnet address of a repo to a phone; today it answers 127.0.0.1.
- edit: skills/ticket-swarm/webui/home/webui-repos.test.mjs (Home), tickets repos. The address for the PC and for the phone.
- edit: skills/ticket-swarm/webui/server/webui-post.test.mjs (Server and actions), tickets trust. Every POST refuses a stranger and takes the owner through the tunnel.
- edit: skills/ticket-swarm/webui/model/webui-git.mjs (View model), tickets control, view. A recorded repo reads its remote state from webui-data.json. The view ticket also adds that file in four new folders of fixtures/webui: remote-on, remote-off, remote-setup, remote-phone; not listed, because the check takes no file in a new folder.
- edit: skills/ticket-swarm/webui/pet/pet-look.mjs (Agent), tickets pc-acts. A file over the size limit shows its first part; today it says to open your editor.
- edit: skills/ticket-swarm/webui/pet/pet-look.test.mjs (Agent), tickets pc-acts. The first part of a large file.
- edit: skills/ticket-swarm/webui/pet/pet-prompt.mjs (Agent), tickets view. The chat knows the new view.
- edit: skills/ticket-swarm/mcp/home-mcp.mjs (Home), tickets view. The new view is in the list that the chat can show.
- edit: skills/ticket-swarm/webui/v2/shell/index.html (Shell), tickets view, bars, home-icon. The title bar mark, the new styles, viewport-fit, the manifest and the touch icon.
- edit: skills/ticket-swarm/webui/v2/shell/shell.mjs (Shell), tickets bars, reconnect. Draws the mark, opens the sheet, and uses the stream that reconnects.
- edit: skills/ticket-swarm/webui/v2/shell/shell.css (Shell), tickets bars, reconnect. The mark, and the message for a lost PC.
- edit: skills/ticket-swarm/webui/v2/shell/phone.css (Shell), tickets bars, touch. The sheet, safe areas, touch sizes, and the phone on its side.
- edit: skills/ticket-swarm/webui/v2/shell/chat.css (Agent), tickets touch. The head of a code block shows where there is no hover.
- edit: skills/ticket-swarm/webui/v2/shell/orbit.css (Agent), tickets touch. The names of the orbs show where there is no hover.
- edit: skills/ticket-swarm/webui/v2/shell/router.mjs (Shell), tickets view. Adds the view remote. The view ticket also makes the new folder views/remote with the thin remote.mjs and remote-context.mjs; not listed, because the check takes no file in a new folder.
- edit: skills/ticket-swarm/webui/v2/shell/shell.test.mjs (Shell), tickets view, home-icon. The view list and the served types.
- edit: skills/ticket-swarm/webui/v2/shell/branch-menu.mjs (Shell), tickets view. The name of the view; its test asks one for each view.
- edit: skills/ticket-swarm/webui/v2/shell/pet-model.mjs (Agent), tickets view. The name and the starter questions of the view.
- edit: skills/ticket-swarm/webui/v2/shell/transition.mjs (Shell), tickets view. The place of the view in the page motion.
- edit: skills/ticket-swarm/webui/v2/shell/dom.mjs (Shell), tickets bars. The phone-and-PC icon.
- edit: skills/ticket-swarm/webui/v2/shell/repo-menu.mjs (Shell), tickets repos, bars. Opens from the sheet, and goes to the tailnet address.
- edit: skills/ticket-swarm/webui/v2/shell/repo-menu.test.mjs (Shell), tickets repos. Open a repo from the phone.
- edit: skills/ticket-swarm/webui/v2/shell/status.mjs (Shell), tickets bars. Gives its facts to the sheet as well.
- edit: skills/ticket-swarm/webui/v2/shell/file-viewer.mjs (Agent), tickets pc-acts. A link opens the viewer on the phone and VS Code on the PC.
- edit: skills/ticket-swarm/webui/v2/views/inspector/branches.mjs (Ticket parts and chats), tickets pc-acts. File links through the device check, and the worktree link.
- edit: skills/ticket-swarm/webui/v2/views/inspector/ticket-folds.mjs (Ticket parts and chats), tickets pc-acts. Transcripts open inside Delamain on the phone.
- edit: skills/ticket-swarm/webui/v2/views/inspector/chat.mjs (Ticket parts and chats), tickets pc-acts, reconnect. The second event stream reconnects, and Open in terminal says where it opens.
- edit: skills/ticket-swarm/webui/v2/views/inspector/orch-tab.mjs (Ticket parts and chats), tickets pc-acts. Open in terminal says that it opens on your PC.
- edit: skills/ticket-swarm/webui/v2/views/agents/agent-editor.mjs (Agents view), tickets pc-acts. Open file uses the viewer on the phone.
- edit: skills/ticket-swarm/webui/v2/views/execution/hands.mjs (Execution view), tickets pinch. Two-finger zoom of the features and tickets.
- edit: skills/ticket-swarm/webui/v2/views/feature/canvas.mjs (Graph of the tickets), tickets pinch. Two-finger zoom of the ticket graph in Plan.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase.mjs (Codebase view), tickets pinch. Two-finger zoom of the Architecture map. Plan and Execution seat this same view, so they get it too.
- edit: skills/ticket-swarm/webui/v2/views/design/design.mjs (Design view), tickets pinch. Two-finger zoom of the UX map. Plan and Execution seat this same view, so they get it too.
- edit: skills/ticket-swarm/webui/v2/views/execution/execution.css (Execution view), tickets touch. Stub names show where there is no hover.
- edit: skills/ticket-swarm/webui/v2/views/design/design.css (Design view), tickets touch. The name of a far place shows on a tap.
- edit: skills/ticket-swarm/webui/v2/views/contract/contract-box.mjs (Feature contract), tickets touch. The full note of an agreed item is only in a hover text today; the picked row shows it.
- edit: skills/ticket-swarm/webui/v2/views/guide/guide.mjs (Guide view), tickets view, docs. The guide names the view and its icon.
- edit: skills/ticket-swarm/webui/v2/views/home/home-status.test.mjs (Home view), tickets view. Leaves remote out of the pages that need a status on Home.
- edit: skills/ticket-swarm/webui/v2/views/ui/ui.mjs (UI view), tickets artwork. The motion rules name the glow and the tunnel light; today they say that nothing loops on an idle thing.
- edit: skills/ticket-swarm/webui/server/webui-v2-phone.e2e.test.mjs (Server and actions), tickets phone-guard. Every view at 360 px and on its side, with nothing cut or out of reach. Today it opens eight addresses at 390 px. Its tests at 899 and 900 px follow the decision on the layout.
- edit: skills/ticket-swarm/journeys/phone-walk.e2e.test.mjs (Journeys), tickets phone-guard. Walks every Web UI story on the phone, not six.
- edit: skills/ticket-swarm/journeys/places.mjs (Journeys), tickets stories. Puts the new places on the app map under the names agreed here. An unknown place shows its id today, and the check after the build finds a place only when the map uses the agreed name.
- edit: skills/ticket-swarm/journeys/coverage.mjs (Journeys), tickets stories. Lists what the new stories show: Remote control, its setup and the Delamain sheet.
- edit: skills/ticket-swarm/journeys/stories/home.mjs (Journeys), tickets bars, stories. On the phone the repo menu is reached through the sheet; a caption says today that the title bar has no name.
- edit: docs/STORIES.md (Specifications), tickets stories. Three new stories and the seven changed ones.
- edit: docs/MAP.md (Specifications), tickets docs. The Remote control area of the server and of the pages, and Tailscale under Outside.
- edit: docs/SPEC.md (Specifications), tickets docs. The view, the trust set, the phone layout, the motion rule and the routes.
- edit: GLOSSARY.md (Decisions and words), tickets docs. Remote control, tailnet, tunnel.
- edit: README.md (UI census), tickets docs. How to use Delamain from the phone.
- edit: skills/ticket-swarm/SKILL.md (Swarm skill), tickets docs. Remote control in the Web UI section.

## Interfaces

- add: GET /remote. On or off, the address of each repo, the setup steps, the connected phone, and the reason for a turn-off.
- add: POST /remote. Turns Remote control on or off for the whole PC. A turn-off from the phone needs a confirm.
- add: POST /remote/awake. Turns Keep PC awake on or off.
- add: webui.remote in the view model. The state that the title bar, the sheet and the view read, sent live on /events.
- add: remote option of startServer. Only a normal start passes it. Tests and --shot never do.
- add: ~/.claude/swarm/remote.json. The switch, Keep PC awake and the lasting port of each repo, shared by all servers of the PC.
- add: remote field of webui-data.json. The recorded state of a fixture.
- add: #remote and #home?sheet=here. The addresses of the view and of the sheet.
- add: GET /v2/shell/app.webmanifest. Lets the phone keep Delamain on the home screen.
- change: guard and ownHost of webui-http.mjs. They ask one trust set, so callers pass no origin.
- change: POST /repos/open. Answers an address that the asking device can reach.
- change: GET /pet/file. Gives the first part of a file over the size limit.

## Assets

- new: skills/ticket-swarm/webui/v2/shell/logos/tailscale-light.svg (logo), used by Tunnel artwork, Setup checklist. The published Tailscale mark for the light theme.
- new: skills/ticket-swarm/webui/v2/shell/logos/tailscale-dark.svg (logo), used by Tunnel artwork, Setup checklist. The published Tailscale mark for the dark theme.
- new: skills/ticket-swarm/webui/v2/shell/logos/delamain-180.png (icon), used by skills/ticket-swarm/webui/v2/shell/index.html. The home-screen icon of an iPhone, drawn from delamain.svg on a solid ground.
- new: skills/ticket-swarm/webui/v2/shell/logos/delamain-192.png (icon), used by skills/ticket-swarm/webui/v2/shell/app.webmanifest. The home-screen icon of Android.
- new: skills/ticket-swarm/webui/v2/shell/logos/delamain-512.png (icon), used by skills/ticket-swarm/webui/v2/shell/app.webmanifest. The large icon for the start screen of Android.

## Screens

- Remote control, on with a phone connected: remote-on.html, version 1, picture remote-on.png, 50 checks, at Remote control (new place)
- Remote control, off: remote-off.html, version 2, picture remote-off.png, 27 checks, at Remote control (new place)
- Remote control, first-time setup: remote-setup.html, version 2, picture remote-setup.png, 42 checks, at Remote control (new place)
- Remote control on the phone: remote-phone.html, version 2, picture remote-phone.png, 42 checks, at Remote control (new place)
- The sheet of the Delamain mark on a phone: phone-sheet.html, version 1, picture phone-sheet.png, 37 checks, at Delamain sheet (new place)

## Components

- new: Remote mark. Phone and PC in the title bar, lit when on.. Mockup: component-remote-mark.html, version 1, picture component-remote-mark.png, 21 checks
- new: Tunnel artwork. Off is still and grey, on glows slowly, and light runs through only while a phone is connected.. Mockup: component-tunnel-artwork.html, version 2, picture component-tunnel-artwork.png, 24 checks
- new: QR code. Dark on light in both themes, so a camera can read it.. Mockup: component-qr-code.html, version 1, picture component-qr-code.png, 22 checks
- new: Setup checklist. Steps that check themselves, each open step with one button or link.. Mockup: component-setup-checklist.html, version 1, picture component-setup-checklist.png, 50 checks
- new: Remote switch. One large on and off control, also used small for Keep PC awake.. Mockup: component-remote-switch.html, version 1, picture component-remote-switch.png, 33 checks
- new: Delamain sheet. Rises from the bottom like the boxes on a phone do today.. Mockup: component-delamain-sheet.html, version 1, picture component-delamain-sheet.png, 42 checks
- new: Lost PC message. Says that the PC cannot be reached and that Delamain tries again.. Mockup: component-lost-pc-message.html, version 1, picture component-lost-pc-message.png, 24 checks
- extend: Buttons. Touch size on a phone, and a line for an act that opens on your PC.. Mockup: component-buttons.html, version 1, picture component-buttons.png, 39 checks
- extend: Orb. Its name shows without hover on a touch screen.. Mockup: component-orb.html, version 1, picture component-orb.png, 36 checks
- reused: State marks. The setup steps and the safety facts.
- reused: Chips. The repo and its address.
- reused: Toasts. Turned on, turned off, address copied.
- reused: Section label. The groups of the view and of the sheet.

## Decisions

- The layout changes at 900 px of width. An upright tablet is narrower than that and a large phone on its side can be wider, so both would get the wrong layout. What should choose the layout? Chosen: The shorter side of a touch screen: under 600 px is a phone either way up, and a tablet always gets the desktop layout.
- Open in VS Code on a worktree opens a folder, which the file viewer cannot show. What should it do on the phone? Chosen: List the changed files of the worktree, each opening inside Delamain.
- Each repo has its own address. Which one does the QR code open? Chosen: The repo you are in, with the others listed below it to switch the code.
- How should the phone show that the PC cannot be reached? Chosen: A bar under the title: the last state stays readable, and acts are off until it is back.

## Tickets

- trust: One trust set decides who may ask: every route module reads it (27 files)
- trust-gate: The server refuses every remote request that is not the owner through Tailscale
- control-server: The server takes part in Remote control: joins as it was left, answers the switch, names the devices
- tailscale: Read and run Tailscale: status, serve entries, the four setup steps (3 files)
- control: The switch: one setting for the whole PC, one lasting port per repo, and true serve entries (7 files)
- awake: Keep the PC awake while Remote control is on (4 files)
- repos: Switch, open and stop repos from the phone (4 files)
- qr: Draw a QR code on the page with no new package (2 files)
- artwork: The artwork: the PC, the private tunnel and the phone, in three states (3 files)
- view: The Remote control view: switch, setup steps, QR code and why it is safe (14 files)
- bars: The Remote control mark in the title bar, and the Delamain sheet on a phone (11 files)
- pinch: Follow two fingers on an element: zoom, middle point and move (6 files)
- pinch-maps: Two fingers zoom and move every map and graph
- touch: Nothing hidden behind hover, the keyboard or the notch on a phone (6 files)
- pc-acts: File links open inside Delamain on the phone, and Open in terminal says it opens on your PC (9 files)
- home-icon: Delamain opens from the home screen of the phone like an app (4 files)
- reconnect: The page comes back when the phone unlocks, and says when the PC cannot be reached (5 files)
- stories: The stories of Remote control: three new ones, and seven that change (5 files)
- phone-guard: A test walks every story on a phone, and one opens the app through a stand-in tunnel (4 files)
- docs: Docs: Remote control, how to set it up and why it is safe (8 files)
- real-proof: Use it on your real PC and phone, and accept it (1 file)
- map-design: Recapture the Design map
- map-ui: Update the UI view
- map-code: Refresh the Codebase map (docs/MAP.md)
