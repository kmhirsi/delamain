# A ticket attempt uses one Provider; a swarm may move to a backup between attempts

A swarm has a priority Provider, picked at start, and an optional backup, off unless switched on. Every agent in one attempt at a ticket runs on the same Provider. When the Provider in use is out of usage for long enough, the swarm moves to the backup: a ticket cut off mid-way starts again from the base branch with a fresh ladder, and new tickets go back to the priority once it has usage. The Orchestrator follows the swarm to the other Provider. Chats and Plan sessions keep the Provider they started with.

We first fixed the Provider for a whole run, which left a run stuck when one Provider ran out. We rejected carrying a half-done ticket's commits over to the other Provider, because one ticket's permissions, usage and work would then come from two. We rejected mixing Providers by role for the same reason.

## Consequences

Restarting a cut ticket spends usage a second time. Only running out of usage moves a swarm; crashes, sign-in errors and failed tickets do not.
