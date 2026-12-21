# Contract of #452: Six stories walk to their end on Mobile web

The owner signed this contract before Create. It holds while #452 is open: each ticket of #452 fulfils its part, and a change of it goes through the owner.

Weight: lean, no screen.
Signed: Story yes, Code yes.

Files: story.md, impact.json.

## Story

As an owner who follows a swarm from a phone, I want every step of the Inbox, Codebase and long lane stories to have a way that works on Mobile web, so that I can answer agents, read findings and open a feature without going back to a PC.

Category: answer

## Stories

- extend: Answer what an agent asks. Mobile web only: the Inbox tab replaces the bell, and the Inbox view also lists what is for information. Covers the answer, question, deny and allow-tray journeys. PC web keeps the bell and the tray.
- extend: See the repo as one world. Mobile web only: the findings list shows under the map, with its groups, filter, Plan a fix and Copy the fix, and scrolls together with the outline. PC web has it beside the map already.
- extend: Walk the stories on a target of the app. A test fails when a step of the six stories is not walked on Mobile web and has no written reason.

## Places of the app

- extend: Inbox. Mobile web only: gains the For information section with Mark all read, at the end of the page under the detail of the open item, also when nothing needs the owner. No change on PC web, where the tray has it.
- extend: Codebase. Mobile web only: the map keeps 45% of the height. Below it, the findings and then the outline scroll as one area, and the outline loses its own Findings section. No change on PC web.
- extend: A finding. Mobile web only: a finding can be opened from the findings list. No change on PC web.
- extend: The groups of findings. Mobile web only: the groups of findings show and fold. No change on PC web.
- extend: A long group. Mobile web only: Show more of a long group can be tapped. No change on PC web.

## Ways between places

- new: map to inbox (Mobile web only: taps the Inbox tab (question, deny and allow-tray stories))
- new: busy to feature (Mobile web only: taps the lane head, in place of the folded node)
- new: inbox to feature (Mobile web only: taps a merged feature or an optimizer under For information)

## Files

- new: skills/ticket-swarm/webui/v2/views/inbox/notices.mjs (Inbox view), tickets inbox-information. trayNotices, the read time and Mark all read, moved out of the tray so that both the tray and the Inbox view use them. A direct import from the tray would be circular, because the tray imports inbox.mjs.
- edit: skills/ticket-swarm/webui/v2/shell/inbox-tray.mjs (Shell), tickets inbox-information. Imports the notices from the shared module and exports trayNotices again. The tray looks and works as before on PC web.
- edit: skills/ticket-swarm/webui/v2/shell/inbox-tray.test.mjs (Shell), tickets inbox-information. Tests that the Inbox view draws the notices with items, with none, and after Mark all read.
- edit: skills/ticket-swarm/webui/v2/views/inbox/inbox.mjs (Inbox view), tickets inbox-information. Draws For information after the detail of the open item, and in the empty state. Adds the notices to the seen key so that a new one redraws the view.
- edit: skills/ticket-swarm/webui/v2/views/inbox/inbox.css (Inbox view), tickets inbox-information. Hides the section from 900 px, so PC web does not change, and lays it out as the last row of the page below that. The 40vh cap of the list stays.
- edit: skills/ticket-swarm/webui/server/webui-v2-phone.e2e.test.mjs (Server and actions), tickets inbox-information. At 390 px the section shows under the detail and Mark all read empties it. From 900 px it does not show.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase.css (Codebase view), tickets findings-list. Styles the new block that holds the findings and the outline. Below 900 px the map keeps its 45% of the height and the block is the only scroll area, full width. From 900 px it is the side column, as today.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase.mjs (Codebase view), tickets findings-list. The outline is a sibling of the map block today, with the draft and Agents at work between them. It moves into one block with the findings so that both scroll together. The redraw of the outline finds it at its new place, and it no longer takes the findings of the lens.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase-outline.mjs (Codebase view), tickets findings-list. Drops the Findings group and its helpers, which would repeat the list just above it. The outline only displays below 900 px, so the PC layout loses nothing.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase-outline.test.mjs (Codebase view), tickets findings-list. The two tests on the findings of a lens become one: the outline has no findings. The other calls lose the lens argument.
- edit: skills/ticket-swarm/webui/v2/views/codebase/codebase.e2e.test.mjs (Codebase view), tickets findings-list. On a phone the map keeps its height, the list is under it and above the outline, one scroll moves both, and a finding opens with Plan a fix and Copy the fix.
- edit: skills/ticket-swarm/journeys/stories/answer.mjs (Journeys), tickets inbox-stories. The tray step gets a Mobile web way through the Inbox tab. The item step taps the tab today, so it must now follow on from there.
- edit: skills/ticket-swarm/journeys/stories/question.mjs (Journeys), tickets inbox-stories. Mobile web taps the tab and reads the notice in the Inbox view. Its last step taps the first answer instead of the key A.
- edit: skills/ticket-swarm/journeys/stories/deny.mjs (Journeys), tickets inbox-stories. Mobile web taps the tab, then Deny in the Inbox view, with the Inbox as the place of the step.
- edit: skills/ticket-swarm/journeys/stories/allow-tray.mjs (Journeys), tickets inbox-stories. Mobile web taps the tab, then Allow in the Inbox view, with the Inbox as the place of the step.
- edit: skills/ticket-swarm/journeys/stories/lanes.mjs (Journeys), tickets lane-story. Mobile web settles on the lane head and taps it. It lands on the same Feature view. The lane itself does not change.
- edit: skills/ticket-swarm/journeys/stories/codebase.mjs (Journeys), tickets codebase-story. Removes the phone-only settle of the first step, closes the part panel before the breadcrumb on Mobile web, and gives any later gap a way or a reason. The panel itself does not change.
- new: skills/ticket-swarm/journeys/phone-walk.e2e.test.mjs (Journeys), tickets walk-guard. Walks the six stories with --target web-mobile into a temporary folder, reads each journey.json, and fails on a step that failed, diverged or was not reached without a written reason.
- edit: docs/SPEC.md (Specifications), tickets inbox-information, findings-list. Where For information goes on a phone, the place of the findings list under To look at, the Without the canvas paragraph, and section 9.
- edit: docs/MAP.md (Specifications), tickets inbox-information. Names notices.mjs in the Inbox view area, on a line that exists.
- edit: docs/STORIES.md (Specifications), tickets inbox-stories, codebase-story. Says how the phone does it in the two stories, on lines that exist.

## Interfaces

- change: trayNotices (export of shell/inbox-tray.mjs). Moves to views/inbox/notices.mjs with the same arguments and result. inbox-tray.mjs exports it again.
- add: views/inbox/notices.mjs. The notices, the stored read time and Mark all read, shared by the tray and the Inbox view.
- change: outlineOf(snapshot, lens) of codebase-outline.mjs. Loses the lens argument and the Findings group.

## Tickets

- commit-base: Commit the pending story changes to main
- inbox-information: The Inbox view on a phone lists what is for information (8 files)
- findings-list: The findings list of Codebase shows on a phone (6 files)
- inbox-stories: The four Inbox stories walk on a phone through the Inbox tab (5 files)
- lane-story: The long lane story walks on a phone through the lane head (1 file)
- codebase-story: The Codebase story walks to its end on a phone (2 files)
- walk-guard: A test walks the six stories on Mobile web and fails on a gap (1 file)
- owner-look: Look at the phone screens and accept them
- map-design: Recapture the Design map
- map-code: Refresh the Codebase map (docs/MAP.md)
