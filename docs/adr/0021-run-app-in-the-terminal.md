# Run app starts a known command in a terminal, and shows it first

The title bar starts and stops the app of the repo. A command that a web page can start is a way into the PC, so where the command comes from and who may start it is decided once, here.

- **It is a terminal.** Each command runs in a terminal of ADR-0018, and every act of Run app is a message on the socket of the terminal. So it has the same rules: this server's own page, a browser that was allowed once, and a phone only after the owner turned that on. There is no HTTP route that starts an app.
- **The page sends an id, never a command.** The server looks the id up in what it found in the repo or in what the owner saved. An unknown id, or a worktree that `git worktree list` does not name, is refused.
- **A command of the repo is shown first.** The server answers a first start with the command and what its script runs. The start needs the digest of what was shown. A script that changed since, also in the worktree of an agent, is shown again. To open a repo starts nothing.
- **A command of Delamain is an offer.** The tool `offer_run_app` checks it and starts nothing. The owner adds it from a card, and starts it with the button.
- **Commands are per user and per repo**, in `~/.claude/swarm/run-app/`, not in the repo: they can hold variables that are secret, and a repo must not bring a command that counts as the owner's own.
- **Stop ends the tree that was started, and only that.** It lists the processes below the terminal with their time of birth, sends `Ctrl C`, waits, and ends what is left of that list. A number that another process took since is left alone.

What is left: what a script calls can change without the script changing (`node server.js`). The owner is shown the script, not every file it reads. A process that leaves the tree on purpose (a service, a container of Docker) is not ended by Stop.
