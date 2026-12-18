# Studies

What Delamain learned by measuring, conclusions first. Each page links the raw files it rests on.

The full write-up of the discovery and cheap-map studies, with method, deviations, threats, related work and cost, is the paper: [DISCOVERY-PAPER.md](../DISCOVERY-PAPER.md).

| Study                                         | Question                                                                  | Answer                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [Discovery benchmark](discovery-benchmark.md) | Should Delamain read a repo with its scripts or a model, and which model? | Models beat the scripts. Sonnet for Passport, Haiku for UI; no arm reaches 0.90. Only Opus passed the map gate. |
| [Cheap map](cheap-map.md)                     | Can many Haiku runs make the codebase map instead of Opus?                | Yes: on 20 fresh repos, the gate on all 20, better entries, a judge that prefers it, at half the price.         |
| [Container walk](container-walk.md)           | Can Delamain run and walk a repo it did not write, safely?                | Yes, in WSL Docker with no host mount and no network at run time; a seeded account gets past the login wall.    |
