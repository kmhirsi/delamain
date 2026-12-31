# The Git view keeps a copy first and never forces

The Git view (`#git`) can discard files, delete branches, drop stashes and remove worktrees. Several agents work in the same repo at the same time, and on Windows the `node_modules` of a swarm worktree is a junction to an install that others share. So a wrong press must not cost work, and a delete must not pass through a link.

- **A copy comes first.** Every act that can lose something writes a commit under `refs/delamain/kept/` before it changes anything: the files as they are, what was staged, and the commits that are found nowhere else. If the copy cannot be written and read back, the act stops. The copies are in **Kept copies** for 30 days. They are refs of the repo, so git's own clean-up leaves them, they are shared by all worktrees, and a push does not send them. Only `git push --mirror`, which Delamain never runs, sends every ref, so these too, with small ignored files such as `.env` in them.
- **No act forces git.** `git worktree remove --force` deletes through a junction. A removal takes the links off one by one, puts the folder back to its commit, and lets plain `git worktree remove` do the rest; when git refuses, its words are shown and the folder stays. A push that replaces the branch on origin needs the typed name, and stops when origin has moved since it was read.
- **Someone at work comes before everything.** A worktree where an agent works, where a paused run will go on, where a session is open, or that a living program locked is in use, and the clean-up never offers it. This is read again just before the removal. No act changes the files of a folder where an agent works.
- **Names are arguments.** Branches, paths and commits come from the page. They go to git as arguments and never through a shell, a name that starts with a dash is refused, and each must be found in its own space (`refs/heads/`, `refs/remotes/`, `refs/tags/`) first.
- **Git runs in threads beside the server**, one for reading, one for acts and one for disk sizes, so acts come one after the other and measuring 40 folders delays no page.

We do not use the stash for the copies: it is one list for all worktrees, and another session can pop it. We do not use the reflog alone: it does not hold uncommitted files, and the one of a branch goes with the branch.

Undo of a clean-up brings back the branch, and the uncommitted files through Kept copies. It does not bring back the folder, nor ignored files over 5 MB and ignored folders such as `node_modules`; the confirmation names them.
