# As an owner who follows a swarm from a phone, I want every step of the Inbox, Codebase and long lane stories to have a way that works on Mobile web, so that I can answer agents, read findings and open a feature without going back to a PC.

Category: answer

## Stories

- extend: Answer what an agent asks. Mobile web only: the Inbox tab replaces the bell, and the Inbox view also lists what is for information. Covers the answer, question, deny and allow-tray journeys. PC web keeps the bell and the tray.
- extend: See the repo as one world. Mobile web only: the findings list shows under the map, with its groups, filter, Plan a fix and Copy the fix, and scrolls together with the outline. PC web has it beside the map already.
- extend: Walk the stories on a target of the app. A test fails when a step of the six stories is not walked on Mobile web and has no written reason.

## Places

- extend: Inbox. Mobile web only: gains the For information section with Mark all read, at the end of the page under the detail of the open item, also when nothing needs the owner. No change on PC web, where the tray has it.
- extend: Codebase. Mobile web only: the map keeps 45% of the height. Below it, the findings and then the outline scroll as one area, and the outline loses its own Findings section. No change on PC web.
- extend: A finding. Mobile web only: a finding can be opened from the findings list. No change on PC web.
- extend: The groups of findings. Mobile web only: the groups of findings show and fold. No change on PC web.
- extend: A long group. Mobile web only: Show more of a long group can be tapped. No change on PC web.

## Ways

- new: map to inbox (Mobile web only: taps the Inbox tab (question, deny and allow-tray stories))
- new: busy to feature (Mobile web only: taps the lane head, in place of the folded node)
- new: inbox to feature (Mobile web only: taps a merged feature or an optimizer under For information)
