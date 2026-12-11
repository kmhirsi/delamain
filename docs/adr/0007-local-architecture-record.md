# The architecture record is local and keeps the last snapshot only

`health/architecture/architecture.mjs` makes the snapshot that the Codebase view draws (SPEC 5.10): the parts and areas of `docs/MAP.md`, the stories of `docs/STORIES.md`, the glossary terms of each place, each tracked file with its lines, and the findings. It runs on the user's machine, like the quality grade (ADR-0005), with no cloud service and no network call. It reads the tracked files of a commit from git, so it needs no checkout, and it runs with the quality record (`recordQuality`) in `local` mode of the repo gates and on each new HEAD of main in `ci` mode, there without coverage.

For the parse of the code (the imports and exports of each file, the uses and interfaces of later tickets) it uses the same two packages as the quality engine, `oxc-parser` and `jscpd`, and adds none. One parse serves both records.

It keeps the snapshot of the last HEAD of main only, in `.claude/swarm/architecture.json`, overwritten for each new HEAD. `GET /codebase` returns it, and makes it when the HEAD has none; a second call on the same HEAD does not make it again.

We rejected a history of snapshots, like `quality.jsonl`: the view draws one HEAD, the trend of the code is in the quality history, and a snapshot of a large repo is too big to keep per commit. We rejected dependency-cruiser and madge, because they bring many packages and a config into the user's repo.

## Consequences

A change in the layout of a part over time is not kept; the commits of the map doc hold it. A restart of the Web UI reads the snapshot from disk when main has not moved.
