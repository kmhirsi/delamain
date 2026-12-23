# Antigravity chats ask the owner through a guard

The chat of the agent runs Antigravity as `agy acp`, one process for the whole chat, and every tool call passes a hook of ours first (`skills/ticket-swarm/webui/pet/agy-guard.mjs`). With it a chat on Antigravity asks first, takes a message while it works, shows its background commands and helpers, and stops one of them, as a chat on Claude Code does. This replaces ADR 0004 for these chats only: swarm agents and the Orchestrator still run in turbo with deny lists.

The hook is needed because, in agy 1.5.24, `acp` ignores `--settings`, so deny lists do not hold there, and its default mode asks before a command but not before it writes a file. The hook makes it ask before an edit in **Ask first**, before a command in every mode but **Acts alone**, and, in **Edits alone**, before an edit outside the repo or of a file that gives rights (`docs/agents/board.json`, `.git/`, `.claude/`, `.agents/`, the hooks and the editor settings). It refuses edits and commands in **Plan only**, and enforces the deny list of the Orchestrator in every mode. It lives in the folder of the chats (`.claude/swarm/pet/`, which git ignores) and is given with `--add-dir`, so no tracked file changes. It also covers helpers, and it reads its rules at each call, so a change of mode counts at once.

We rejected one process per turn with `--settings` (what the chat had before): it cannot ask, and a message has to wait for the end of the turn.

## Consequences

The hook and the events it writes depend on how agy behaves, not on a promise of its makers. If the hook does not run, an edit could happen with no question: the chat compares each finished edit with what it was asked, and when one was not asked for, it ends the chat and says so in red. **Acts alone** asks nothing, so there a missing hook shows only in what the chat still checks itself: each command agy asks about goes through the deny list again. If the hook cannot read its rules, it refuses the call. The deny list matches the text of a command, with the limits ADR 0004 names.
