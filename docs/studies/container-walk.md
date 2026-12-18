# Study: run a stranger's repo in a container and walk it

December 2026. Full write-up and recipe: [container-walk/README.md](../container-walk/README.md). Parent feature: #434 on board 5.

## Conclusions

- **A repo we did not write can be built and walked without touching the host.** MixpostApp (Laravel, MySQL, Redis) built from source at a pinned commit in WSL Docker, with no `/mnt/c` mount and no Docker socket. The run had no network: an egress check from inside the app showed DNS and HTTPS both fail.
- **A login wall does not have to stop the walk.** Seeding one account inside the container, with a password made for the run, took the walk from 2 to 23 of 98 routes. The change is logged in `changes.json` and never leaves the container.
- **Coverage can be measured from outside.** A PHP ini file and a prepend script in the image recorded server coverage with no change to the repo: 23 PHP files ran, 15 of them in the app.
- **It is cheap and repeatable.** Model spend was $0. With cached images a rerun takes 43 to 163 s; the cold builds took about 207 s (app) and 573 s (walker).
- **Most of the work was getting the app to run**, not walking it. Six faults had to be fixed on the way: the legacy builder, Faker dropped by `--no-dev`, a pcov crash, an HSTS-preloaded host name, a stale env, a dead container.

## What it gives the UX view

For each walked page: status, time to first byte, largest paint, layout shift, four screenshots (desktop and phone, light and dark), a video of the walk, failed requests, and the share of JS and CSS used.

## Open

- The walk covered 23 of 98 routes. Most of Mixpost's code sits in a vendor package that the coverage count does not read.
- One repo so far. The next proofs need other stacks.
