# Antigravity agents run in turbo, with deny lists

Swarm agents, the Orchestrator and chats on Antigravity run with every permission approved, and each role keeps its deny list. We trust the Provider, and an unattended agent cannot answer a prompt: without turbo, Antigravity refuses a command it has no rule for and still reports success, which leaves work half done. Testing showed that deny rules hold under turbo.

We rejected allow lists with edits auto-approved, because of that silent refusal. We rejected Antigravity's sandbox, because agents could not commit inside it.

Claude Code stays in its auto mode, which still checks each action, and Plan sessions stay read-only without turbo on both Providers.

## Consequences

Deny rules match command text, so a differently written command can get past one. They stop mistakes, not an agent that has been tricked by what it reads in an issue or on a web page. The runner's check that the main checkout, other branches and the remote are unchanged detects some damage and prevents none. The Web UI warns wherever a session is in turbo.
