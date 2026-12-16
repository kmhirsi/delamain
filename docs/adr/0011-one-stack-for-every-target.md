# One stack for every target

Status: proposed. The front end is still to be picked and validated (below).

Delamain is the example repo: what it learns, other repos take over. So it supports one stack, and that stack must reach every target we care about:

| Target                          | How it is reached                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| Web on a computer and on mobile | the web front end, served by Node, responsive                                        |
| Desktop: Windows, Linux, macOS  | the same front end in a Tauri 2 shell, Rust backend                                  |
| Mobile app: Android, iOS        | the same front end in a Tauri 2 mobile shell, if one is needed beyond the mobile web |

## The decision

- **TypeScript and Node first.** All web code is TypeScript (or JavaScript with JSDoc types, as delamain is today) on Node: servers, tooling, scripts and front ends.
- **Rust only for a desktop backend.** Rust is used where a desktop app needs native work behind its window, through Tauri 2. It is not used for web servers or tooling.
- **One front end for every target.** The same TypeScript front end runs in the browser and inside Tauri; a target never gets its own UI code.

## The front end to validate

The pick is open. The proposal is **React with Vite**, because agents write it most reliably, it has the largest set of parts to take, and the UI census (`docs/UI-CENSUS.md`) reads JSX and TSX as it is. Svelte and Solid are the alternatives if React's weight shows up on mobile.

The pick is validated, not argued: one real screen (the Health view) is built in the candidate and shipped to the web, to the three desktops and to Android, with CI building each target. The pick is made when:

- every target builds in CI and opens the screen;
- the screen keeps the design tokens and passes the UI rule test (ADR 0010);
- the mobile web and the Tauri mobile shell both stay usable on a phone.

## Consequences

- The current Web UI stays plain JavaScript modules until the pick is validated; this ADR does not start a migration.
- A new repo that takes delamain over starts on this stack, and a repo on another stack is not one delamain's skills promise to support.
- When the front end is validated, this ADR is updated to accepted, with the pick and the evidence.
