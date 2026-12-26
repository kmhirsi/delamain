# Test machines: run the tests on your other computers

Delamain can send its test runs to a container on another computer of yours. Gates and the test files of agents then run there, and your PC stays free. Agents, git and your tokens stay on your PC.

**What is proven, and what is not.** It ran the whole test suite of this repo on a second computer over Tailscale (Windows on ARM, set up with the word `always`), and three gates at once on two machines. It has not been checked yet on a Linux server or a Mac.

## What you need

- [Tailscale](https://tailscale.com/download) on both computers, signed in with the same account.
- On the other computer:

| System  | What must be there                                                                        |
| ------- | ----------------------------------------------------------------------------------------- |
| Windows | WSL with Ubuntu (`wsl --install -d Ubuntu`). The setup installs Docker inside it.         |
| Linux   | Nothing on Debian and Ubuntu: the setup installs Docker. Elsewhere, install Docker first. |
| macOS   | Docker Desktop, started.                                                                  |

No size of computer is refused. The dry run shows whether it can do the work.

## Set one up

1. On your PC, open Delamain in your repo and go to **Machines**. Press **Add a machine** and pick the computer.
2. Set it up in one of two ways: **sign in** from the page, or **run the setup file** there yourself.
3. Wait for the dry run. It starts by itself, runs the tests of your repo there, and the machine joins when they pass. You can leave the page.

### Sign in from the page

Give your user name on that computer and press **Set it up**. Delamain signs in over SSH with your own SSH keys, and asks for a password when none of them opens it. It then runs the setup file there and shows each step.

| System  | Turn SSH on                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux   | Most servers have it. Else: `sudo apt install openssh-server`                                                                                     |
| macOS   | System Settings, General, Sharing, **Remote Login**. Docker Desktop must run.                                                                     |
| Windows | In PowerShell as administrator: `Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0; Start-Service sshd`. You must be signed in there. |

The login is for the setup only. The password stays in the memory of Delamain until the setup ends, and is never saved. After the setup Delamain reaches the container, never the computer, so you can turn SSH off again.

Proven on Linux. Not checked yet on a Mac, or on Windows.

### Run the setup file yourself

Delamain sends the file `delamain-worker.sh` through Tailscale. If it does not arrive, press **Download the setup file** and copy it there. Then run the command that the page shows:

| System               | Command                                               |
| -------------------- | ----------------------------------------------------- |
| Windows (PowerShell) | `cd ~/Downloads; wsl bash delamain-worker.sh always`  |
| Linux                | `sudo tailscale file get . ; bash delamain-worker.sh` |
| macOS                | `cd ~/Downloads && bash delamain-worker.sh`           |

Wait for `READY`. The first time takes several minutes.

**Keep it on.** On Linux and macOS the container starts again by itself. On Windows the word `always` starts it when you sign in to Windows, with no window. Without the word, the window must stay open.

A machine joins for one repo. For another repo, open that repo and start a dry run from the menu of the machine.

## Which repos work

Any repo whose tests run on Linux without a screen. One container serves all your repos, and Delamain installs what each one needs, once.

| Needs                                                                | What you do                                                                                                                         |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Node, C or C++                                                       | Nothing, they are there. A `.nvmrc` chooses another Node.                                                                           |
| Python, Go, Rust, Java, Kotlin, .NET, Ruby, Bun or Deno              | Nothing. The language and its version come from the files of the repo, such as `go.mod`, `rust-toolchain.toml` or `pyproject.toml`. |
| Another language, or another version                                 | Name it in `mise.toml` or `.tool-versions` in the repo, or in `tools` below. [mise](https://mise.jdx.dev) installs it.              |
| A Debian package: a database, a library                              | Name it in `packages` below. A database does not start by itself: your test command starts it.                                      |
| Docker inside the tests, a macOS or Windows program, a screen, a GPU | These do not work there. The tests of that repo stay on your PC.                                                                    |

In `docs/agents/board.json` of the repo:

```json
{
  "swarm": {
    "install": "go mod download",
    "machine": {
      "tools": { "go": "1.24" },
      "packages": ["postgresql"],
      "env": ["API_URL"]
    }
  }
}
```

These settings come from the worktree that asks for the run, so a branch can change them and test the change. Your environment variables do not leave your PC, because they can hold tokens. `env` names the ones that the tests need, and only those are sent.

If something is missing, the dry run names it and the machine stays out for that repo. Its tests then run on your PC, as before.

## When a gate fails there

Delamain finds out whether the machine or the change is the cause. It first runs the tests that failed again on the same machine: if they pass now, they are flaky, and the output says so. Then it runs them on the last commit that passed there.

- **They fail there too:** the machine changed. It is set aside, the Machines page says why, and the run starts again on another machine or on your PC. Start a dry run when it is fixed.
- **They pass:** the change broke them. The output says so, and names what the change does to the tools, the packages, the install command or the lock files.

When the tests grow too large for a machine, Health says so under **Tests**, with a button that asks an agent for a plan to trim them.

## From the terminal

```bash
npx @kmhirsi/delamain swarm machines setup            # writes delamain-worker.sh here
npx @kmhirsi/delamain swarm machines add <name> <address>
npx @kmhirsi/delamain swarm machines dry-run <name>
npx @kmhirsi/delamain swarm machines list
npx @kmhirsi/delamain swarm machines remove <name>
```

## The setup file

`delamain-worker.sh` is not in the repo, because Delamain makes it for your PC: it carries the public key of your PC, and the container lets in only that key. There is no secret in it. Its parts are in [`skills/ticket-swarm/runner/machines/worker/`](../skills/ticket-swarm/runner/machines/worker/). After an update of Delamain that changes them, get the file again and run it again.

## Why it is safe

- Delamain reaches the container only, never the computer that holds it. The one exception is a sign-in from the page, which you ask for, and which ends with the setup.
- The container has no folder of that computer, no Docker socket and no privileged mode. It may change its own network only, for its firewall. The tests run without root. For the packages above they can call one script, which installs Debian packages by name and does nothing else.
- It is reached over your Tailscale network only, and it cannot reach your private network or your other Tailscale devices.

## Take one off

Choose **Remove** in the menu of the machine. Then, on that computer, run `bash delamain-worker.sh remove` (on Windows, `wsl bash delamain-worker.sh remove`). It deletes the container and its data, and leaves Docker installed.

How it works in detail: [SPEC 5.20](SPEC.md). Why it is built so: [ADR 0016](adr/0016-tests-run-on-machines-behind-the-lock.md).
