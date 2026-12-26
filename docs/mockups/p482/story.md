# As the owner of agent swarms, I want to turn on Remote control and use all of Delamain from my phone over my own tailnet, so that I can follow, answer and steer my agents away from my desk without putting anything on the public internet.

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

## Places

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

## Ways

- new: home to Remote control [only on web-pc] (Remote control mark in the title bar)
- new: command to Remote control (Go to Remote control)
- new: home to Delamain sheet [only on web-mobile] (Delamain mark)
- new: Delamain sheet to Remote control [only on web-mobile] (Remote control)
- new: Delamain sheet to repos [only on web-mobile] (Repo name)
- new: Remote control to Turn off Remote control? [only on web-mobile] (Turn off)
- new: t-streams to File viewer [only on web-mobile] (Transcript link)
- new: t-diff to File viewer [only on web-mobile] (File link)
- new: agent-settings to File viewer [only on web-mobile] (Open file)

## Decisions

- The layout changes at 900 px of width. An upright tablet is narrower than that and a large phone on its side can be wider, so both would get the wrong layout. What should choose the layout? Chosen: The shorter side of a touch screen: under 600 px is a phone either way up, and a tablet always gets the desktop layout.
- Open in VS Code on a worktree opens a folder, which the file viewer cannot show. What should it do on the phone? Chosen: List the changed files of the worktree, each opening inside Delamain.
- Each repo has its own address. Which one does the QR code open? Chosen: The repo you are in, with the others listed below it to switch the code.
- How should the phone show that the PC cannot be reached? Chosen: A bar under the title: the last state stays readable, and acts are off until it is back.
