# Tests run on other machines, behind the lock

Gates and the test files of agents can run in a container on other hardware, reached with SSH over Tailscale. The seam is `swarm.mjs lock`, which every test run already goes through: it picks a machine where it used to take a local slot. Agents, git and tokens stay on this PC.

Only containers are reached, never their hosts (except once, when the owner asks Delamain to sign in and set a machine up), so a test that breaks something breaks a container. The container cannot reach private or Tailscale addresses. A machine joins a repo only after a dry run on it, which also proves that a failing command comes back as failed.

We rejected agents on the machines: they need tokens and git access there, and their time goes to the model, not the CPU. We rejected hosted CI runners: a gate would wait for a push and a start. We rejected a pool service that several PCs share: it would be one more thing to run and to secure. Each PC keeps its own list and queue.

## Consequences

The files a test writes stay on the machine, so a command whose output files are needed must not go through the lock. A gate runs on Linux there, whatever this PC runs, so a fault that only Windows shows is no longer found by a gate. Two PCs that use one machine do not count each other's runs. When no machine answers, the run falls back to this PC and says so loudly.
