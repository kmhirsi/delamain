# Private mode keeps your files out of a shared repo and publishes a rebuilt history

One person can use Delamain in a repo that others share. Tickets and the board live in a private repo of theirs. The files Delamain reads and writes (`CLAUDE.local.md`, the map, the stories, the glossary, `docs/agents/`) are ignored on this machine only, kept in a second git repo under `.git/delamain/store`, and backed up to the `delamain-files` branch of the private repo. A file the shared repo tracks stays theirs and is used as it is.

A feature is not pushed as it was built. The publish builds a new chain, one commit per ticket with your files and the ticket numbers taken out, checks it for leaks, and shows it. Only the owner's approval of that exact chain pushes it and opens the pull request. We rejected filtering at push time: the owner could not read what leaves before it leaves.

We rejected a fork or a private mirror of the whole code as the place to work: colleagues' commits would have to be carried over by hand, and company code would be copied into a personal account.

## Consequences

The pre-push check and the tool hook of agents stop mistakes. They are not a sandbox: a command written to get around them can, and `npm install` in a husky repo can overwrite the check, which Health then says. Health counts nothing that only a change of the shared repo could fix.
