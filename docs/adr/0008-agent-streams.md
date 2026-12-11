# Agent streams sit below Providers and the Runner

A Provider reads what its agent CLI writes: the stream-json lines, their cost and turn state, the usage probe, the agent definition files, and the names of the owner's ask server it hands the CLI. These lived in the Runner (`runner/stream.mjs`, `runner/usage.mjs`, `runner/agent-files.mjs`, the constants of `runner/commands/ask.mjs`), and the Runner starts agents through the Providers, so the two parts imported each other in a ring. `providers/model-list.mjs` also imported `runner/run-files/proc.mjs` to run a CLI.

We moved those readers into a new part, Agent streams, in `skills/ticket-swarm/agent-streams/`: `stream.mjs`, `usage.mjs`, `agent-files.mjs` and `ask-server.mjs`, the last holding the ask server's name, launch and tool names split out of `runner/commands/ask.mjs`. It imports neither Providers nor the Runner; both import it. The model list takes the function that runs the CLI as `exec` from its caller (the Web UI server and Health checks pass `listExec` from `runner/run-files/proc.mjs`), so Providers import nothing from the Runner.

We rejected moving the readers into Providers: the Runner, the Web UI server and Health checks read streams and usage of every Provider, and a Provider's folder is for one CLI. We rejected keeping them in the Runner with an exception in the findings, because the ring would stay in the code.

## Consequences

A new reader of an agent CLI's output goes in `agent-streams/` when a Provider needs it, and must not import the Runner. A caller of `cachedModels` that wants a fresh list passes `exec`; without it the list stays empty.
