# Files are edited in Monaco, and the tools of a repo run after one question

A file of the repo opens in an editor beside the map, not in a box over it. The page may now write files, so this record holds the engine, the question about trust and the threat model.

## The engine is Monaco, vendored

- **Monaco is the editor of VS Code** (0.58.0, MIT). Multiple cursors, find, folding, sticky scroll, the minimap, peek, rename, quick fixes and the diff editor come with it, with the keys the owner knows.
- **CodeMirror 6 was the other choice** (MIT, about a tenth of the size). It is better on a phone and simpler to theme. It has no peek, no quick fix menu, no sticky scroll and no minimap, so we would write and keep them ourselves.
- **There is no build step in the app.** `bin/build-editor.mjs` builds one bundle from a locked recipe in `bin/editor-build/`, and `--check` says whether the vendored files are the ones the recipe builds. It is loaded when the first file opens.
- **On a phone** Monaco has no official support. Reading and a small edit work; long edits belong on the PC.
- **Language help comes over the Language Server Protocol**: the TypeScript 7 package for JS and TS, the servers already on the PATH for other languages, and the ones the owner installs from the editor (`LANGUAGES` of `editor-languages.mjs`).

## One question of trust

A lint or format config is code of the repo, and it runs with the rights of the owner. The first file that a tool could help with asks **Do you trust this repo?** once. The answer is kept in the home folder (`~/.claude/swarm/editor-trust.json`), never in the repo, so a repo cannot answer for itself. Before a yes, no linter, no formatter and no agent run starts. Language servers for JS and TS run no code of the repo and start without the question. A program on the PATH that lies inside the repo is never used.

## Language servers are installed on a press, into the home folder

- **Where.** `~/.claude/swarm/language-servers/<language>/<version>-<random>/`. Never globally, never in the repo. A server on the PATH wins, unless it does not start.
- **What.** `servers.lock.json` pins every file of every server, the dependencies of npm packages included: its address, size and checksum. `bin/pin-servers.mjs` writes it from the npm registry, the releases of the projects on GitHub, HashiCorp, Eclipse, NuGet and SchemaStore. An update of a server is a new lock in a release of Delamain. gopls is the one exception: the `go` of the owner builds the pinned version, and the checksum database of Go checks it.
- **How.** Delamain downloads and unpacks the files itself and runs no package manager, so no install script runs. The server is started once before the folder is marked `ready`; only a `ready` folder is used, and a half made one is cleared at the next start.
- **Not offered.** Toolchains (Go, Cargo, Java, .NET, PHP) are named, not installed. SQL has no solid server without a live database. Kotlin, Ruby, Swift and Zig are used from the PATH.

## Threat model

What is protected: the files of the owner outside the repo, git itself, the unsaved and saved work, and the PC from code that a repo brings.

| From                                        | How                                                                         | What stops it                                                                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another web page in the same browser        | posts to the port of the app                                                | the origin, host and content type checks that every route of the app has                                                                                    |
| A malformed address                         | ends the server with an error nobody catches                                | the address is read by one function, and one that cannot be read answers 400                                                                                |
| A path in a request or a repo               | `..`, absolute, drive and device paths, streams, `.git` and its short names | `relativeOf` refuses the words, before the disk is read                                                                                                     |
| A link or junction in the repo              | leads out of the repo or into `.git`                                        | `placeIn` compares the real path with the real root                                                                                                         |
| A remote device (Tailscale)                 | reads the files as before, and writes                                       | a remote page may read, compare and search; every route that writes or starts a program answers 403, and a file it opens does not look for language servers |
| A repo that was cloned                      | a config or a plugin that runs code                                         | the trust question; tools of the repo start only after a yes                                                                                                |
| An agent at work in a worktree              | two writers on one file                                                     | such a file opens read-only with the reason, and a save answers 423                                                                                         |
| A repo that wants its own server            | names a command, a version or a source                                      | nothing is read from the repo: the table and the lock are part of Delamain, and a press sends a name                                                        |
| A download that was changed                 | a source or the network gives another file                                  | the pinned size and checksum; another file is refused and nothing is kept                                                                                   |
| An archive with a hostile path              | `..`, absolute or drive paths, links                                        | such a path stops the install, and links are never made                                                                                                     |
| A name in the repo made to look like a link | text in the hover that runs a command                                       | only the line that Delamain writes may run its two commands, and names are escaped in it                                                                    |
| Another web page or a remote device         | presses Install                                                             | the checks above; the routes of the installs answer 403 to a remote page                                                                                    |
| Someone else who saved first                | a save over their work                                                      | a save sends the hash it read; another hash is refused, and both texts can be merged                                                                        |
| Text in a file that talks to the agent      | asks for more than the change                                               | the agent has no tools, answers with text alone, and the text waits as a diff for the owner                                                                 |

What stays open: a server that was already bad when its version was pinned passes the checksum, and it runs with the rights of the owner. The pinned version, the official source and the press of the owner are what limits that. Between the check of a path and the write, another program with the rights of the owner can swap a folder for a link. Such a program can write the file itself, so nothing is gained. After a yes, the tools of the repo have the rights of the owner, as they have in any editor.
