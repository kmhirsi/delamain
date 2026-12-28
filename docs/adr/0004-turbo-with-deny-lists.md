# Antigravity agents run in turbo, with deny lists

The chats of the agent of the Web UI no longer do: see ADR 0013.

Swarm agents, the Orchestrator and chats on Antigravity run with every permission approved, and each role keeps its deny list. We trust the Provider, and an unattended agent cannot answer a prompt: without turbo, Antigravity refuses a command it has no rule for and still reports success, which leaves work half done. Testing showed that deny rules hold under turbo.

We rejected allow lists with edits auto-approved, because of that silent refusal. We rejected Antigravity's sandbox, because agents could not commit inside it.

Claude Code stays in its auto mode, which still checks each action, and Plan sessions stay read-only without turbo on both Providers.

## Consequences

Deny rules match command text, so a differently written command can get past one. On Claude Code a hook reads each command first and applies the same lists to swarm agents and Orchestrators (`skills/ticket-swarm/private/tool-guard.mjs`): options, quotes, full paths, nested shells and `send-pack` are seen through. An Orchestrator on Claude Code may push the branch of its parent and open its pull request, because its skill tells it to. It also refuses what the lists cannot name (`skills/ticket-swarm/private/remote-rules.mjs`): a write with `gh api`, a `gh` command it does not know, the GitHub token, and a change of the git settings that stop a push. Antigravity has no hook, so it gets patterns for the plain spellings (`skills/ticket-swarm/providers/antigravity-remote.mjs`). A command put together at run time, or a write to GitHub from a script, still gets past both. They stop mistakes, not an agent that has been tricked by what it reads in an issue or on a web page. The runner's check that the main checkout, other branches and the remote are unchanged detects some damage and prevents none. It leaves out only three moves that plainly came from others: a local branch or `HEAD` moved forward only by commits the runner landed; a local branch or `HEAD` moved forward only to commits already on the remote default branch (a pull); and the remote default branch moved forward where every new first-parent commit has the committer `GitHub <noreply@github.com>` (a merge or squash made on GitHub). What it cannot show to be one of these it reports. The Web UI warns wherever a session is in turbo.
