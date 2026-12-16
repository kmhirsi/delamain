# One stack for every target

Status: accepted.

Delamain is the example repo: what it learns, other repos take over. So it names one stack per target: languages agents write well, that run fast, and that test and build fast. The pick follows what large engineering teams run in production: TypeScript for every UI, Go for servers and tools, Rust where speed or native work counts, protobuf for contracts.

| Target                             | Language                                     | Framework or shell                                             | Tests                                  | Build            |
| ---------------------------------- | -------------------------------------------- | -------------------------------------------------------------- | -------------------------------------- | ---------------- |
| Web, on a PC and a phone           | TypeScript                                   | React with Vite, React Router 7, connect-query                 | Vitest, Playwright (WebKit included)   | Vite, pnpm       |
| Web server and APIs                | Go                                           | net/http with Connect RPC; serves the built front end          | go test                                | go build         |
| Server rendering, only when needed | TypeScript                                   | Node 24 LTS with React Router 7 server rendering               | Vitest                                 | Vite             |
| Hot-path services                  | Rust                                         | axum                                                           | cargo nextest                          | cargo            |
| Desktop, by default                | TypeScript UI, Rust                          | Tauri 2                                                        | Playwright, `tauri build` per system   | cargo, Vite      |
| Desktop, same Chromium everywhere  | TypeScript UI, TypeScript main               | Electron                                                       | Playwright                             | electron-builder |
| Phone                              | TypeScript                                   | an installable web app first, then Tauri 2 mobile or Capacitor | Playwright phone viewports, simulators | —                |
| Command-line tools                 | Go; Rust where speed is critical             | cobra, clap                                                    | go test, cargo nextest                 | static binaries  |
| Native libraries                   | Rust; C++ only to wrap a library that exists | —                                                              | cargo test, GoogleTest                 | cargo, CMake     |
| Contracts                          | protobuf                                     | Buf                                                            | buf breaking                           | Buf              |
| Apple builds                       | —                                            | macOS CI runners, Developer ID signing and notarisation        | —                                      | —                |

## The decision

- **One UI language.** Every UI is TypeScript and React, in the browser, in Tauri and in Electron; a target never gets UI code of its own.
- **Servers are Go.** A web server or API is Go, with Connect RPC over contracts in protobuf; it serves the built front end itself. Node runs only where a page must be rendered on the server.
- **Rust for speed and native work.** Rust is for hot paths, for the backend of a Tauri app and for native libraries. C++ only wraps a library that exists.
- **Tauri by default, Electron when the same Chromium must run everywhere.**
- **Phones start as an installable web app.** A store app comes after, from the same front end.

## Consequences

- Delamain itself stays plain JavaScript, with no comments and so no JSDoc types (`docs/agents/coding-standards.md`); this ADR does not start a migration.
- The passport says how well Delamain supports a repo, by the standards pack of each language (`docs/STACKS.md`). TypeScript, JavaScript and Python have verified packs; Go, Rust, C++ and protobuf are verified next. Python is not in the table, but a repo in it can be Supported.
- A new repo that takes Delamain over starts on this stack.
