# Container walk: run a stranger's repo and walk it

The UX view drives the running app. For a repo we did not write, the app runs in WSL Docker and never on the host. This page records the first proof, MixpostApp (Laravel, MySQL, Redis), and the recipe it used. The product work is the parent feature on board 5.

## Rules the walk keeps

- The app builds from source at a pinned commit.
- No container mounts `/mnt/c` or the Docker socket.
- The build has network. The run does not: app, database, cache and walker share one `--internal` Docker network, and the walk ends with an egress check from inside the app.
- Services the app needs (MySQL, Redis) are stand-in containers with throwaway passwords.
- A login wall stops the walk. Signing in is the owner's call.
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
    H->>A: start, setup.sh (env, key, migrate, seed), restart
    H->>W: walk: pages, 4 views, video, perf, network, JS/CSS coverage
    H->>A: copy server coverage, logs, egress check
    H->>H: docker stats sampled every 2 s
```

`summarize.mjs` folds `out/` into `summary.json`.

## MixpostApp result

Commit `b2d8b5df`. Model spend $0. The UX view's budget bar is $15 per repo.

Seconds from the start of `run.sh`, with the images already cached. The first, cold builds took about 207 s (app) and 573 s (walker) on their own.

| Step                        | Run 1 | Run 2 |
| --------------------------- | ----- | ----- |
| App image built             | 14    | 2     |
| Walker image built          | 23    | 9     |
| MySQL and Redis up          | 44    | 24    |
| Seeded                      | 49    | 29    |
| App up                      | 50    | 30    |
| Walk done                   | 59    | 41    |
| Coverage and logs collected | 61    | 43    |

Run 2 used the committed `walk.mjs` (lint fixes only). It gave the same pages, statuses, LCP, transfer, JS and CSS bytes and server lines as run 1.

| Page               | Status | TTFB (ms) | LCP (ms) | CLS     | Transfer |
| ------------------ | ------ | --------- | -------- | ------- | -------- |
| `/login`           | 200    | 71        | 200      | 0.00006 | 902 KB   |
| `/forgot-password` | 200    | 20        | 108      | 0.00002 | 899 KB   |

- **Login wall** at `/login`. The seeded user exists. The walk stops there and leaves sign-in to the owner.
- **Network:** 61 requests, none failed. Console: 2 info lines (autofocus).
- **Browser coverage:** JS 519 KB of 686 KB used; CSS 117 KB of 270 KB.
- **Server coverage:** 21 PHP files ran, 14 of them in the app, 267 lines. 2 of 98 routes were walked.
- **Peak use** (sampled every 2 s, so a 9 s walk gives 3 to 5 samples): app 5.8 % CPU and 76 MiB; MySQL 452 MiB; Redis 4 MiB.
- **Images:** walker 3.73 GB, app 1.18 GB, MySQL 1.1 GB, Redis 58.5 MB.
- **Egress:** DNS and HTTPS both fail from inside the app.

![Login, desktop, light](mixpost/evidence/shots/login--pc-light.png)

The four views (desktop and phone, light and dark) of both pages are in [mixpost/evidence/shots](mixpost/evidence/shots/), and the walk's video is [login-walk.webm](mixpost/evidence/video/login-walk.webm).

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
