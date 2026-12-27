# Remote control: use Delamain from your phone

Remote control opens the Delamain that runs on your PC on your phone. You see the same pages and you can do the same things: follow a run, answer a question, start a feature, stop one. Nothing is copied to a server of ours. Delamain keeps running on your PC, and your phone is a second screen for it.

It uses [Tailscale](https://tailscale.com), a free app that joins your own devices in a private network, wherever they are. Tailscale calls that network a **tailnet**.

> [!WARNING]
> **Never use Tailscale Funnel for Delamain.** Funnel is another feature of Tailscale: it opens an address to the whole internet. Delamain can run commands on your PC, so it must never be there. Remote control does not use Funnel, and it turns itself off when it finds Funnel on one of its addresses.

**What is proven, and what is not.** The code was tested with a stand-in for Tailscale, and the pages in Chrome at the size of a phone. It has not been checked yet with the real Tailscale and a real iPhone or Android phone. That check is ticket [#503](https://github.com/kmhirsi/delamain/issues/503).

## Set it up once

You need a Tailscale account. Delamain never installs Tailscale, never signs in for you and never changes your account. It only looks at how far you are and shows the next step.

1. On your PC, start Delamain in your repo: `delamain webui` (or `npx @kmhirsi/delamain webui`).
2. Press the small PC and phone in the title bar. Or press `Ctrl K` and choose **Go to Remote control**.
3. If something is missing, the page says **Set up Tailscale first** and lists four steps. Each step ticks by itself, a few seconds after you did it:

| Step               | What you do                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tailscale on PC    | Install it from [tailscale.com/download](https://tailscale.com/download). The step ticks when Delamain finds it.                                                                                                                                                                                                             |
| Sign in            | Sign in to Tailscale on the PC. If the page shows the command `tailscale up`, run it in a terminal.                                                                                                                                                                                                                          |
| HTTPS certificates | Press **Allow HTTPS**. It opens the DNS page of the Tailscale admin console, where you turn on HTTPS certificates. A certificate lets the browser of your phone check that it talks to your PC. Tailscale then publishes the name of the PC in a public list, so first rename the PC in Tailscale if its name says too much. |
| Your phone         | Install the Tailscale app from the app store, sign in with **the same account**, and turn it on. Delamain does not wait for this step, but the address does not open on the phone without it.                                                                                                                                |

4. When the first three are done, turn on the **Remote control** switch. The page then says **Remote control is on** and shows a QR code.

5. Scan the QR code with the camera of your phone and open the link. The page on the PC changes to **Your phone is connected**.

### Put it on the home screen

Delamain then opens like an app, with no address bar.

- **iPhone:** in Safari, tap Share, then **Add to Home Screen**.
- **Android:** in Chrome, open the ⋮ menu, then tap **Add to Home screen**.

Each repo has an address of its own, so the icon opens the repo you were in when you added it.

## Every day

Remote control is one switch for the whole PC. It stays as you left it: after a restart it is on again as soon as Delamain runs.

**Addresses.** Each repo that is open in Delamain has its own address, and keeps it. The first is `https://studio-pc.example.ts.net/`. The next ones have a number at the end, from 8443: `https://studio-pc.example.ts.net:8443/`. The QR code opens the repo you look at; below it you can choose another repo that runs. An address changes only when something else on your PC took its number in Tailscale.

**On the phone:**

- Tap the **Delamain mark** at the top left. A sheet opens, **Where you are**: the repo, the branch, the runs, the agents, the spend, the last event and Remote control. Tap the repo to go to another one, or to start one.
- Use **two fingers** to zoom and move a map or a graph.
- A **file link** opens the file inside Delamain. Of a very long file you see the first part, and a line says so.
- **Open in terminal on your PC** opens the terminal on the PC, not on the phone.
- When the phone wakes up, the page connects again by itself.
- A new question shows only while Delamain is open on the phone. It sends no notification to a locked phone.

**The PC must be awake.** A sleeping PC cannot be reached. **Keep this PC awake** is on from the start: while Remote control is on and Delamain runs, the PC does not fall asleep because nobody touches it. The screen may still turn off. **Closing the lid or choosing Sleep still puts it to sleep.** If Delamain could not keep the PC awake, the page says **Not held** and why.

**When the PC cannot be reached**, a bar under the title says **Your PC cannot be reached**. You can still read the last state, but nothing you press is sent. Delamain keeps trying; **Try now** tries at once. After 5 minutes the bar turns red.

## Turn it off

- **On the PC:** turn off the switch. This closes the address of every repo.
- **On the phone:** turn off the switch and confirm with **Turn it off**. The phone then loses Delamain, and you can turn it on again only at the PC.

Runs go on in both cases.

It also turns itself off when it finds Tailscale Funnel on an address of Delamain. The page then shows a red warning: **Remote control was turned off because Funnel was on**. Turn Funnel off, then turn Remote control on again.

**You lost your phone?** Turn off Remote control on the PC. Or remove the phone on the [Machines page](https://login.tailscale.com/admin/machines) of the Tailscale admin console, which works from any computer. Whoever can unlock a phone that is signed in to your Tailscale account can use Delamain, so keep a screen lock on it.

## Why it is safe

- **Delamain itself is not on any network.** It answers only to programs on the PC it runs on (the address `127.0.0.1`). Someone on the same Wi-Fi cannot reach it, with Remote control on or off.
- **There is one door, and it is private.** When you turn on Remote control, Delamain asks Tailscale to pass on requests from your tailnet to it. This feature of Tailscale is called Serve. It is not on the public internet.
- **Only your account gets in.** Tailscale writes on each request which account it comes from, and removes any such note that a visitor wrote. Delamain compares it with the account of the PC, on every request: pages, pictures and actions alike. Another person in your tailnet, or someone you shared the PC with in Tailscale, is refused. So is a device that carries a Tailscale tag, since it belongs to no person.
- **A web page cannot act for you.** Delamain takes an action only from its own page, at its own address.
- **It is encrypted all the way**, from your phone to your PC.
- **If Funnel is ever on**, a visitor from the internet has no account on the request, so Delamain refuses it. Delamain looks every 30 seconds, and then closes the address and turns Remote control off.

What it does not protect you from: a person who can use your unlocked phone or your Tailscale account, and a program that already runs on your PC. A program on your PC could always reach Delamain; Remote control does not change that.

The reasons for this design are in [ADR 0015](adr/0015-remote-control-through-tailscale-serve.md).

## When it does not work

| What you see                                                                                  | What it means, and what to do                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Tailscale is not installed on this PC**, but it is                                          | Stop Delamain and start it again.                                                                                                                                                                                                                                        |
| **Tailscale is not running on this PC**, or **No account is signed in on this PC**            | Open Tailscale and sign in, or run `tailscale up` in a terminal.                                                                                                                                                                                                         |
| **This PC has a tag, so it is a device, not your PC**                                         | Remove the tag on the Machines page of the Tailscale admin console. With a tag, the PC has no owner that Delamain could compare with.                                                                                                                                    |
| **Turn on HTTPS certificates in the admin console**                                           | Press **Allow HTTPS** and turn them on. If you cannot, ask the person who manages the tailnet.                                                                                                                                                                           |
| **This user has no rights to change Tailscale serve**                                         | This is mostly on Linux. Run the command that the page shows, once: `sudo tailscale set --operator=$USER`.                                                                                                                                                               |
| **403**, `Remote control is off.`                                                             | Turn it on at your PC.                                                                                                                                                                                                                                                   |
| **403**, `Only the owner can open Delamain through Tailscale.`                                | The phone is signed in to Tailscale with another account, or has a tag. Sign in with the account of the PC.                                                                                                                                                              |
| **403**, `The request does not come from the address of Remote control.`                      | Open the address that Remote control shows at your PC.                                                                                                                                                                                                                   |
| **502**                                                                                       | Tailscale answers, but Delamain does not run behind this address. Start Delamain again on the PC. This happens when Delamain was cut off, for example by a restart of the PC. When you stop it with `Ctrl C`, it closes its address, and then the address does not open. |
| **Your PC cannot be reached**, or the address does not open                                   | Check that the PC is on and awake, that Delamain runs there with Remote control on, and that Tailscale is on on the phone.                                                                                                                                               |
| **remote did not run**, and its output says `Remote control is not available in this Web UI.` | Delamain was started with `DELAMAIN_REMOTE=off`. Start it without that setting.                                                                                                                                                                                          |

`DELAMAIN_REMOTE=off` in the environment keeps one Delamain out of Remote control: it does not look for Tailscale and does not run it. The tests of this repo use it.

## Optional: start Delamain when you sign in

After a restart of the PC, the phone finds Delamain only once it runs. You can let your system start it each time you sign in. One repo is enough: you can open the others from the phone.

Change the path in each example to the folder of your repo. These commands follow the documentation of each system and have not been tried on a real PC yet.

### Windows: Task Scheduler

Run this in PowerShell. If it says **Access is denied**, run it once in a PowerShell that you opened as administrator.

```powershell
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c npx --yes @kmhirsi/delamain webui --no-open --root "C:\code\my-app"'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Delamain' -Action $action -Trigger $trigger -Settings $settings
```

A window stays open while Delamain runs, and closing it stops Delamain. Without the zero time limit, Windows would stop it after three days.

To remove it: `Unregister-ScheduledTask -TaskName 'Delamain'`.

### macOS: a launch agent

Save this as `~/Library/LaunchAgents/delamain.webui.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>delamain.webui</string>
    <key>ProgramArguments</key>
    <array>
      <string>/bin/zsh</string>
      <string>-lic</string>
      <string>exec npx --yes @kmhirsi/delamain webui --no-open --root "/Users/you/code/my-app"</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
  </dict>
</plist>
```

It goes through your shell (`zsh -lic`), so it finds `npx`, `git`, `gh` and `claude` where your terminal finds them. Then run:

```sh
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/delamain.webui.plist
```

To remove it, run `launchctl bootout "gui/$(id -u)/delamain.webui"` and delete the file.

### Linux: a systemd user unit

Save this as `~/.config/systemd/user/delamain.service`:

```ini
[Unit]
Description=Delamain Web UI

[Service]
ExecStart=/bin/bash -lic 'exec npx --yes @kmhirsi/delamain webui --no-open --root "/home/you/code/my-app"'

[Install]
WantedBy=default.target
```

Then run:

```sh
systemctl --user daemon-reload
systemctl --user enable --now delamain.service
```

Stopping this service also stops the agents that were started from this Delamain.

To remove it, run `systemctl --user disable --now delamain.service` and delete the file.
