# The terminal of the Web UI is a real one, and each browser is allowed once

The Web UI has a terminal: the shells of the machine, in tabs and side by side, at the foot of every view. It is a real pseudo-terminal, so full-screen programs, colours, resize and `Ctrl C` work as in any other terminal. The server holds it, so it lives on when the page reloads and ends when Delamain ends.

## What we chose

| Part                 | Choice                                                                | On disk after install | Licence                                                 |
| -------------------- | --------------------------------------------------------------------- | --------------------- | ------------------------------------------------------- |
| Pseudo-terminal      | `@lydell/node-pty` 1.2.0-beta.19, optional                            | 12 MB on Windows      | MIT                                                     |
| Drawing in the page  | `@xterm/xterm` 6 with WebGL, search, links, images, graphemes and fit | 11 MB                 | MIT                                                     |
| Screen in the server | `@xterm/headless`, with a small serialiser of our own                 | 2 MB                  | MIT                                                     |
| Socket               | `ws`, no dependency of its own                                        | 0.2 MB                | MIT                                                     |
| Icons                | Symbols Nerd Font Mono as WOFF2, in the package                       | 1.2 MB                | MIT, with the licences of its sets in `fonts/NOTICE.md` |

- **`node-pty` itself** is 64 MB, for it has the files of every system, and it compiles on Linux when it is installed. `@lydell/node-pty` is the same code with one small package per system and no install script. Its price: another person packs it, and its version is a beta. It is an optional dependency, so a system it does not know still installs Delamain, with no terminal.
- **`ghostty-web`** draws well and is smaller, but it has no WebGL, search, link or image add-on yet.
- **On Windows we use the ConPTY that comes with the package**, not the one of Windows. That one moves the marks of a prompt before its text, and drops images.
- **Our own serialiser (`terminal-screen.mjs`)**: that of xterm.js drew wrapped lines and colours of a full-screen program wrongly after a reload.
- **WebSocket, not `/events` and `POST`.** One ordered stream both ways, and one place to check who may ask.

## Shell integration

Delamain starts a shell with a file of its own (`terminal/integration/`). It loads the profile of the owner first, then adds a prompt and marks: an escape sequence of its own number (6973) with a secret per terminal, so that a file that is shown cannot forge one. It writes to no profile. History goes to files of Delamain (`~/.claude/swarm/terminal/history/`); the history files of the shells are read, never written. A line that starts with a space or looks like it has a secret is not kept.

The Bash of macOS is 3.2, of 2007, and has none of what the marks need. A Bash before 4.4 opens as a basic shell: it works, with no prompt of Delamain, no exit codes and no suggestions, and the list of shells says so. A newer Bash on the `PATH` is used in its place. Zsh, the shell of macOS, has all of it.

## Who may use it

A terminal is every power the owner has. What we guard against:

| Attack                                                                             | Answer                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A web page opens the socket (CORS does not stop that)                              | The origin must be the address of this server, and it must be there                                                                                                                                                                     |
| DNS rebinding                                                                      | The host must be the address of this server                                                                                                                                                                                             |
| Another user, a container or a sandbox reaches `127.0.0.1` and forges both headers | A key of 256 bits per browser. Only its hash is on the disk. A browser gets one with a code that is in a file of the owner's home, or in the link that Delamain opens itself. Both work once; after five wrong codes there is a new one |
| Someone on the tailnet, or a proxy in front                                        | All of Remote control (ADR-0015), and off until the owner turns **Allow it on your phone** on, at the PC                                                                                                                                |
| Access that was taken back                                                         | Each socket is checked again every 5 s, and at once when a setting changes                                                                                                                                                              |
| Text that is shown (a log, a file) sends escape sequences                          | Marks need the secret. A folder on another machine (`\\host\share`) is never read. The clipboard can be written, with a notice, and not read. Links open with `Ctrl` click, `http` and `https` only                                     |
| A pasted text runs at once                                                         | Several lines are asked about when the shell cannot tell a paste from typing                                                                                                                                                            |

**A button that starts a program** (**In a terminal** of the Chat menu) goes through the same socket. The page sends the name of an agent, and the server types the word it knows for that name into a new shell. There is no message or route with a command line.

What is left: a script that runs inside the page of Delamain (XSS) could use the terminal, as it could start an agent before. A program that runs as the owner can read the code, but it needs no terminal of ours. `DELAMAIN_TERMINAL=off` keeps it off for one start.
