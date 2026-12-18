# Container walk: run a stranger's repo and walk it

The UX view drives the running app. For a repo we did not write, the app runs in WSL Docker and never on the host. This page records the first proof, MixpostApp (Laravel, MySQL, Redis), and the recipe it used. The product work is the parent feature on board 5.

## Rules the walk keeps

- The app builds from source at a pinned commit.
- No container mounts `/mnt/c` or the Docker socket.
- The build has network. The run does not: app, database, cache and walker share one `--internal` Docker network, and the walk ends with an egress check from inside the app.
- Services the app needs (MySQL, Redis) are stand-in containers with throwaway passwords.
- A login wall does not stop the walk. The walk may change the app inside its container to get past it: seed an account, set a known password, switch off a check. Each change is written to `changes.json` as it is made, is listed in the result, and never leaves the container or goes upstream. The repo's class stays `web-needs-login`.
- The walk account's password is made fresh for each run and is not saved.
- No code is added to the repo. Coverage is switched on from outside, by a PHP ini file and a prepend script in the image.

## Flow

```mermaid
sequenceDiagram
    participant H as run.sh (WSL)
    participant B as docker build
    participant N as internal network
    participant A as app
    participant W as walker (Playwright)
    H->>B: app image from src at the pinned sha, walker image
    H->>N: mysql, redis stand-ins
    H->>A: start, setup.sh (env, key, migrate, seed, walk account), restart
    H->>W: guest walk, sign in at the wall, signed-in walk
    H->>W: 4 views of each phase, video, perf, network, JS/CSS coverage
    H->>A: copy changes.json
    H->>A: copy server coverage, logs, egress check
    H->>H: docker stats sampled every 2 s
```

`summarize.mjs` folds `out/` into `summary.json`.

## MixpostApp result

Commit `b2d8b5df`. Model spend $0. The UX view's budget bar is $15 per repo.

Seconds from the start of `run.sh`, with the images already cached. The first, cold builds took about 207 s (app) and 573 s (walker) on their own.

| Step                        | Run 1 | Run 2 | Run 3 |
| --------------------------- | ----- | ----- | ----- |
| App image built             | 14    | 2     | 22    |
| Walker image built          | 23    | 9     | 39    |
| MySQL and Redis up          | 44    | 24    | 62    |
| Seeded                      | 49    | 29    | 69    |
| App up                      | 50    | 30    | 71    |
| Walk done                   | 59    | 41    | 159   |
| Coverage and logs collected | 61    | 43    | 163   |

Runs 1 and 2 stopped at the login wall. Run 3 signed in.

### Run 3: past the login wall

The one change made to the app:

| Kind | What                                                          | How                                                                                                |
| ---- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| data | an account `walk@walk.test`, with a password made for the run | `User::updateOrCreate` in [seed-user.php](mixpost/walk/seed-user.php), after the repo's own seeder |

No code changed. Mixpost needs only a signed-in user: its `viewMixpost` gate always allows, and two-factor sign-in is off by default. The walker filled the form at `/login` and landed on `/`.

| Phase     | Pages | Status  | TTFB (ms) | LCP (ms)   | CLS, worst  |
| --------- | ----- | ------- | --------- | ---------- | ----------- |
| Guest     | 2     | all 200 | 24 to 133 | 160 to 412 | 0.00006     |
| Signed in | 21    | all 200 | 18 to 59  | 268 to 516 | 0.104 (`/`) |

Signed-in pages: `/`, `/posts`, `/posts/create`, `/calendar`, `/media`, `/analytics`, `/accounts`, five `/admin` pages and nine Horizon pages. The walk kept skipping links that log out, delete or destroy.

- **Network:** 673 requests, 10 failed. The Horizon pages ask for an outside asset, and the internal network refuses it (`ERR_NAME_NOT_RESOLVED`), as it should.
- **Browser coverage:** JS 1.44 MB of 2.88 MB used; CSS 9 KB of 4.8 MB.
- **Server coverage:** 2,892 requests recorded, 23 PHP files ran, 15 of them in the app, 270 lines. 23 of 98 routes were walked. Most of Mixpost's code is in `vendor/inovector/mixpost`, outside the app folders this count reads.
- **Peak use:** app 11.6 % CPU and 90 MiB; MySQL 472 MiB; Redis 6 MiB.
- **Egress:** DNS and HTTPS both fail from inside the app.
- **Dark views** look the same as light ones: Mixpost does not follow the system's dark setting.

![Home, signed in, desktop, light](mixpost/evidence/shots/signed-in--root--pc-light.png)

The four views of the 2 guest pages and the first 12 signed-in pages are in [mixpost/evidence/shots](mixpost/evidence/shots/). The changes are in [changes.json](mixpost/evidence/changes.json), the summary in [summary.json](mixpost/evidence/summary.json), and the walk's video is [signed-in-walk.webm](mixpost/evidence/video/signed-in-walk.webm).

### Runs 1 and 2: stopped at the wall

| Page               | Status | TTFB (ms) | LCP (ms) | CLS     | Transfer |
| ------------------ | ------ | --------- | -------- | ------- | -------- |
| `/login`           | 200    | 71        | 200      | 0.00006 | 902 KB   |
| `/forgot-password` | 200    | 20        | 108      | 0.00002 | 899 KB   |

61 requests, none failed. JS 519 KB of 686 KB used; CSS 117 KB of 270 KB. 21 PHP files ran, 14 in the app, 267 lines; 2 of 98 routes. Images: walker 3.73 GB, app 1.18 GB, MySQL 1.1 GB, Redis 58.5 MB.

## What broke on the way

| Symptom                            | Cause                                                           | Fix                                       |
| ---------------------------------- | --------------------------------------------------------------- | ----------------------------------------- |
| `ADD --chmod` refused              | WSL Docker has the legacy builder, no BuildKit                  | `chmod +x` in the next `RUN`              |
| Seeder: `fake()` undefined         | `composer install --no-dev` dropped Faker                       | Install dev packages                      |
| App exits 139 on the first request | pcov `collect` with the inclusive filter in a shutdown function | `start`, then `stop`, then `collect(all)` |
| Walker: `ERR_CONNECTION_CLOSED`    | `app` is an HSTS-preloaded TLD, so Chromium forced HTTPS        | Network alias `mixpost-web`               |
| 500 `MissingAppKeyException`       | `artisan serve` kept the env it started with                    | Restart the app after setup               |
| Walker: `ERR_NAME_NOT_RESOLVED`    | The app container had died                                      | `run.sh` stops when `/up` does not answer |

## Run it again

From WSL: `bash docs/container-walk/mixpost/run.sh`, then `node summarize.mjs` on the `out/` folder it writes under `~/walk/mixpost`. A rerun reuses the cached images.
