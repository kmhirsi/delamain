# The quality grade runs locally on jscpd and oxc-parser

`health/quality/quality.mjs` grades each source file and the repo from A to F the way Code Climate does: issues cost remediation minutes, a file's size gives its development minutes, and the debt ratio picks the grade. It runs on the user's machine, with no cloud service and no network call. Two packages do the reading: `jscpd` (MIT) finds duplicated blocks in every language it knows, and `oxc-parser` (MIT, pinned to one exact version, since its tree shape changes between releases) gives the syntax tree of JS and TS files, on which the engine counts the other checks itself. Both are `dependencies`, since the engine runs in the repos of users, and both load only when the engine runs: when one cannot load, the other checks still run and `note` names the missing part.

`jscpd` 5 tells identical from similar blocks: with `--ignore-identifiers` it reports a block with the same text as `exact` and one with renamed names as `renamed`. So the engine keeps two checks, `identical-code` and `similar-code`, and needs no single `duplicate-code` check.

We rejected Code Climate and Qlty themselves, because they need a cloud service or a separate binary outside npm. We rejected ESLint with complexity plugins, because it brings many packages and a config into the user's repo. We added no other package.

## Consequences

The thresholds follow Qlty for complexity, arguments, boolean logic, nesting, returns and duplication, and Code Climate for line and method counts; a repo overrides any of them under `health.quality` of `board.json`. Files that are not JS or TS get only `file-lines` and duplication. Vendored, generated, ignored and binary files are skipped. The cognitive complexity is counted by the engine, so it can differ a little from Qlty's on unusual code.
