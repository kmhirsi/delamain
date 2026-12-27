# Install Delamain once per computer

Delamain is one program for all repos: `npm install -g @kmhirsi/delamain`, then `delamain init --global` puts the skills and agents in the home folder. A repo holds only its own docs and its board config. Before this, each repo had a copy of the skills, and the skills called `node .claude/skills/ticket-swarm/swarm.mjs` in that copy, so every repo had its own version to update.

- **The skills call `delamain swarm` and `delamain board`.** A session that Delamain starts always finds that command, in the same version: `bin/cli.mjs` puts a folder with a `delamain` command in front of the PATH of everything it starts (`bin/on-path.mjs`).
- **An agent definition the repo lacks comes from the package.** `.claude/agents/` of the repo wins, then `agents/`, then the package. An edit in the Agents view of an agent of the package writes a copy in the repo.
- **`delamain setup` copies no skill when the home folder has them**, unless the repo has its own copy already, which it then updates.
- **The guided setup of the app fills the home folder itself** (`delamain setup --skills-home`), so a new user types one command, and a new project does not start with 1,700 files of skills.
- **A new version updates the home folder on the next `delamain webui` or `delamain setup`.** `~/.claude/swarm/user-install.json` keeps a hash of each folder Delamain wrote. A folder that changed since is the user's, and is kept and named.

We do not link the home folder to the package, because Homebrew and Scoop put each version in a folder of its own, and an update would break the links. A copy in the repo (`delamain setup` with nothing in the home folder, or `delamain init`) and a dev dependency still work, for a team that wants one version for everyone.
