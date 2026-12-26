# Remote control goes through Tailscale Serve, and only the owner's login may enter

Delamain can be used from the owner's phone. The Web UI server still listens on `127.0.0.1` only. When the owner turns on Remote control, Delamain runs `tailscale serve --bg --https=<port> http://127.0.0.1:<port of the server>`, so Tailscale takes the requests of the owner's tailnet over HTTPS and passes them on. That is the only door. There is no password, no account and no server of Delamain's own.

Delamain can run commands on the PC, so being in the tailnet is not enough. The first line of `route()` asks `webui-trust.mjs` about every request, static files included. A request with a header of a proxy, a foreign host or a foreign origin is remote. A remote request passes only while Remote control is on, when Tailscale names the login that owns the PC (`Tailscale-User-Login`, which Tailscale sets itself and strips from what a client sends), and when its host and origin are the address of this server. A tagged device has no login, so it is refused.

The switch is one for the whole PC (`~/.claude/swarm/remote.json`), and every Delamain server follows it. Each repo has its own server, so it also has its own address: a port of the tailnet name, 443 for the first repo and then from 8443, kept in `~/.claude/swarm/remote/<port>.json` so that a bookmark and a home screen icon stay right.

## What we rejected

- **Tailscale Funnel.** It puts the address on the public internet. Delamain never runs a Funnel command. When it sees Funnel on a port it holds, it removes the entry, turns Remote control off and says so in red.
- **Listening on the Wi-Fi or on the tailnet address.** The server would then have to do its own encryption and its own sign-in, and a mistake there would open the PC to everyone near it.
- **One front server for all repos**, with one address. Delamain has one server per repo, and the page and its routes are written for the root of an address. A front server would be one more process that has to run and be trusted, and when it stops, every repo is gone from the phone. The price is that each repo has its own address and its own icon on the home screen.

## Consequences

The safety rests on Tailscale: its sign-in, its encryption and its login header. Whoever holds an unlocked device of the owner's login holds Delamain.

Delamain changes the Serve entries of the ports it holds and leaves all others alone; it never resets the Serve settings. A server that ends in order removes its entry. One that is cut off leaves it, and Tailscale answers 502 there until it starts again, or until another Delamain server finds no answer twice, 30 seconds apart, and removes it. Until then, another program that takes the same local port could be reached from the tailnet at that address.

Tests never touch the real Tailscale: they use `fixtures/tailscale-stand-in.mjs`, and `remoteAllowed` is false under `node --test` and with `DELAMAIN_REMOTE=off`. So the real Tailscale and a real phone are proven by hand, in #503. That proof also records which Host header Tailscale sends: the tailnet name or `127.0.0.1`. Both pass today, once the login is checked.
