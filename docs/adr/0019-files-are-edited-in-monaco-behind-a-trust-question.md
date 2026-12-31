# Files are edited in Monaco, and the tools of a repo run after one question

A file of the repo opens in an editor beside the map, not in a box over it. The page may now write files, so this record holds the engine, the question about trust and the threat model.

## The engine is Monaco, vendored

- **Monaco is the editor of VS Code** (0.58.0, MIT). Multiple cursors, find, folding, sticky scroll, the minimap, peek, rename, quick fixes and the diff editor come with it, with the keys the owner knows.
- **CodeMirror 6 was the other choice** (MIT, about a tenth of the size). It is better on a phone and simpler to theme. It has no peek, no quick fix menu, no sticky scroll and no minimap, so we would write and keep them ourselves.
- **There is no build step in the app.** `bin/build-editor.mjs` builds one bundle from a locked recipe in `bin/editor-build/`, and `--check` says whether the vendored files are the ones the recipe builds. It is loaded when the first file opens.
- **On a phone** Monaco has no official support. Reading and a small edit work; long edits belong on the PC.
- **Language help comes over the Language Server Protocol**: the TypeScript 7 package for JS and TS, and the servers already on the PATH for other languages (`LANGUAGES` of `editor-language.mjs`). Nothing is installed.

## One question of trust

A lint or format config is code of the repo, and it runs with the rights of the owner. The first file that a tool could help with asks **Do you trust this repo?** once. The answer is kept in the home folder (`~/.claude/swarm/editor-trust.json`), never in the repo, so a repo cannot answer for itself. Before a yes, no linter, no formatter and no agent run starts. Language servers for JS and TS run no code of the repo and start without the question. A program on the PATH that lies inside the repo is never used.

## Threat model

What is protected: the files of the owner outside the repo, git itself, the unsaved and saved work, and the PC from code that a repo brings.

| From                                   | How                                                                         | What stops it                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Another web page in the same browser   | posts to the port of the app                                                | the origin, host and content type checks that every route of the app has                            |
| A path in a request or a repo          | `..`, absolute, drive and device paths, streams, `.git` and its short names | `relativeOf` refuses the words, before the disk is read                                             |
| A link or junction in the repo         | leads out of the repo or into `.git`                                        | `placeIn` compares the real path with the real root                                                 |
| A remote device (Tailscale)            | reads the files as before, and writes                                       | a remote page may read, compare and search; every route that writes or starts a program answers 403 |
| A repo that was cloned                 | a config or a plugin that runs code                                         | the trust question; tools of the repo start only after a yes                                        |
| An agent at work in a worktree         | two writers on one file                                                     | such a file opens read-only with the reason, and a save answers 423                                 |
| Someone else who saved first           | a save over their work                                                      | a save sends the hash it read; another hash is refused, and both texts can be merged                |
| Text in a file that talks to the agent | asks for more than the change                                               | the agent has no tools, answers with text alone, and the text waits as a diff for the owner         |

What stays open: between the check of a path and the write, another program with the rights of the owner can swap a folder for a link. Such a program can write the file itself, so nothing is gained. After a yes, the tools of the repo have the rights of the owner, as they have in any editor.
