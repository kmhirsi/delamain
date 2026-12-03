# The provider is chosen per run and fixed for its life

Each swarm run picks its Provider when it starts, defaulting to the repo's `swarm.provider`, and its Orchestrator, agents, restarts and retries all keep it. We rejected a repo-only setting, which forces a config edit to use the other Provider and changes it under existing runs and chats. We also rejected mixing Providers by ticket or role, which would mix permissions, usage and cost within one run.

## Consequences

A run that hits one Provider's usage limit cannot move to the other; only runs started afterwards can.
