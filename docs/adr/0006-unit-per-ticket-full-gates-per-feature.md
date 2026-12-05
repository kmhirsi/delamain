# A ticket runs the tests it needs; the full gates run at the end of a feature

Ticket gates ran the whole suite, one run at a time, so queued tickets waited for each other. Selecting the affected tests helped little where the slow tests depend on nearly every part of the code. The time is in a few end-to-end tests. This is part of how the swarm works, for every repo that uses Delamain:

- While a feature is being built, a ticket runs only the tests it needs: the small unit tests.
- The big gates, end-to-end tests included, run at the end of the feature.
- A codebase should have both levels. It decides itself which tests are unit and which are end-to-end.

Delamain defines the two levels and when each runs; the repo defines what belongs to each, in the `swarm` block of `docs/agents/board.json`:

- `checks`: the full gates. The final merge of a split ticket and the end of a `ticket` run use them.
- `ticketChecks`: the ticket gates, run in each ticket round and by catch-up (a merge of main into a parent, at the unit level). Without it they are `checks`. The commands of a `gates` stage in a pipeline file win over both for ticket rounds.
- `e2e`: a regular expression for the paths of end-to-end test files. `{e2e}` in a ticket gate command becomes the quoted paths of the matching files that the ticket added or changed against its base, so a ticket runs the end-to-end tests it touches. When the diff cannot be read, the round runs `checks`.

The gate log line says whether a ticket gate or a full gate ran.

## Consequences

A ticket can land on the integration branch with a break that only an end-to-end test sees. The full gates find it at the end of the feature, where a failure stops the run for a person. A repo that wants every test in every round leaves `ticketChecks` out.
