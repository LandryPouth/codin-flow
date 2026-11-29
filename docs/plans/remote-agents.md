# Remote agent control (herdr + Tailscale + Coding Flow)

> Drive the coding agents from anywhere (a Linux terminal or an Android phone) and open dev apps privately, with nothing exposed to the Internet.

Decided 2026-11-28 by the maintainer. **Nothing is installed yet**: this file
describes the target and the setup to follow on the day the main machine moves
to Ubuntu. A French copy for the maintainer lives in their personal docs
(`pilotage-distant-agents.md`).

## Architecture

```
 Android phone                               Other Linux machines
 ├ herdr-mobile ──── Tailscale SSH ───┐      (WSL on Windows included)
 └ ntfy (push) ◄── tailnet HTTPS ──┐  │      └ herdr --remote lp
                                   │  │           or ssh lp, then herdr
                                   │  ▼           │
 ┌─────────── Main machine (native Ubuntu) ───────┴─────────────────┐
 │ herdr server (TUI)  ← every agent (Claude Code, Codex) runs here │
 │   └ herdr-host (dropped by herdr-mobile on first connection)     │
 │ flow-ntfy watch  ← listens to agent states → ntfy                │
 │ ntfy (127.0.0.1:2586) ← published on the tailnet at :8443        │
 │ ai-flow (Coding Flow) → notify.command = flow-ntfy send          │
 │ dev servers: ai-flow serve → 127.0.0.1:<worktree port>           │
 │   └ --tailnet option → https://<machine>.<tailnet>.ts.net:<port> │
 │ ufw: deny all incoming except on tailscale0                      │
 └──────────────────────────────────────────────────────────────────┘
```

One source of truth: **the herdr server of the main machine**. The Linux
terminal, the phone and the other machines are only windows on the same
agents. Nothing is published on the Internet.

| Piece | Role |
|---|---|
| herdr (TUI) | Runs and arranges the agents; the maintainer works in it from the keyboard |
| herdr-mobile (tuan3w) | Android app: agents by state, one-tap answers, real terminal, files, open ports; over SSH |
| Tailscale | Private network between the maintainer's devices; SSH without managed keys; private HTTPS |
| ntfy (self-hosted) | Push notifications on the phone, even with the app closed |
| flow-ntfy (to write, Go, open source) | Companion of Coding Flow, kept apart from it: turns Coding Flow events, Claude Code hooks and herdr or `hc` agent states into ntfy pushes |
| Coding Flow (`ai-flow`) | Stories, proof, worktrees; calls the notifier and serves dev apps |

## Prerequisites

- Main machine on native Ubuntu, always on when plugged in.
- herdr ≥ 0.9.5 (TUI), Claude Code, Codex, `ai-flow` already installed.
- A Tailscale account; every device (phone, other machines) in the same tailnet.
- Android: herdr-mobile (APK from its GitHub releases, checked against
  `SHA256SUMS`) and the ntfy app.

## Setup (on the day of the move)

### 1. A machine that stays available

```bash
sudo loginctl enable-linger "$USER"          # user services without an open session
systemctl --user enable --now herdr.service  # unit running `herdr server` (to write; check that `herdr` attaches to it)
```

On a laptop: `HandleLidSwitchExternalPower=ignore` in
`/etc/systemd/logind.conf`, and no sleep on AC power.

### 2. Network

```bash
sudo tailscale set --operator="$USER"   # serve without sudo
tailscale set --ssh                     # Tailscale SSH (no OpenSSH to install)
sudo ufw default deny incoming
sudo ufw allow in on tailscale0
sudo ufw enable
```

In the Tailscale admin console:

- enable MagicDNS and **HTTPS certificates**;
- **disable key expiry** for machines that run agents;
- SSH rules: `accept` for the maintainer's own devices. `check` mode
  (periodic re-authentication) must be tested with herdr-mobile before it is
  required;
- sharing with a guest: a grant that opens **only** the dev port concerned
  (`autogroup:shared` → `tcp:<port>`).

Windows client machines: the Tailscale Windows client is enough to connect
from WSL. Tailscale *inside* WSL only when that machine must be reachable
itself.

### 3. Phone

1. Install Tailscale and join the tailnet.
2. Install herdr-mobile and add the machine over Tailscale SSH.
3. Start agents **in herdr panes**, not in the app's "Chat (ACP)" mode: those
   agents run apart and would not show in the TUI.

### 4. Notifications

```bash
# self-hosted, private ntfy
#   /etc/ntfy/server.yml: listen-http: "127.0.0.1:2586", auth-default-access: "deny-all"
tailscale serve --bg --https=8443 http://127.0.0.1:2586
# then the Android ntfy app subscribes to https://<machine>.<tailnet>.ts.net:8443/agents
systemctl --user enable --now flow-ntfy.service   # once flow-ntfy exists
```

The user's Coding Flow config (`~/.config/coding-flow/config.json`):

```json
{ "notify": { "command": ["flow-ntfy", "send"] } }
```

## Day to day

| Situation | What happens |
|---|---|
| Working on the main machine | `herdr` in the terminal, as usual |
| On another Linux machine | `herdr --remote lp` (same agents, local keybindings) |
| Away | herdr-mobile: agents by state, one-tap answer or terminal |
| An agent waits or finishes | `flow-ntfy watch` sees it and pushes an ntfy notification |
| A story lands (`worktree land`) | Coding Flow sends `story.landed` to `flow-ntfy send` |
| The autonomous run blocks or ends | It calls `ai-flow notify needs-you / blocked / run.end` |
| Open a story's app | `ai-flow serve -- pnpm dev` in the worktree, then herdr-mobile's Ports view |
| Show it to someone | `ai-flow serve --tailnet -- …` plus a Tailscale grant limited to that port |
| One-off public demo | Funnel on 443/8443/10000, no `--bg`, on a production build only, stopped right after. Never for herdr or ntfy |

## In Coding Flow (planned 2026-11-28)

Next free slots of the autonomous run ([`autonomous-run.md`](autonomous-run.md),
wave 2), one at a time:

| Story | Brings |
|---|---|
| 35-01 (to ship) | Worktrees show in herdr's sidebar |
| 26-10 | User global config, `notify.command`, `ai-flow notify <event>`, `story.landed` sent by `land` |
| 35-02 | `ai-flow serve`: stable port per worktree on `127.0.0.1`, URL printed, `{port}`/`{host}` tokens, stopped on `remove` / `land`, `serve --list` |
| 35-03 | `--tailnet` (explicit opt-in): `tailscale serve` of the same port, closed with the server; never Funnel |

Unchanged:

- epic 20's engine runs each story as a headless `claude -p`; it is followed
  with `ai-flow run --watch` (26-05) in a herdr pane, and questions are
  answered with `ai-flow answer` (27-06);
- 24-02 adds `run.maxAgents` to the same global config. The cap stays 2 agents
  while the maintainer works on another project, 4 when the machine is free.

The Go notifier is its own repository, `~/dev/tools/flow-ntfy`: its README
presents it, its `docs/setup.md` is the full setup guide (ntfy, phone, each
source), and its epic 01 holds 7 stories (`send`, Claude Code hooks, herdr
watch, `hc` watch, quiet hours, install and doctor, releases). It stays out of
Coding Flow: Go, a resident `watch`, and tied to herdr, `hc` and ntfy.

## Rejected, and why

| Option | Why not |
|---|---|
| wherdr (v2 and v3), herdr-mobile-relay, ovis, collie, roamgate | Interfaces judged poor when tried; wherdr v3 and the official herdr app only see `hc`, not the TUI |
| Moving the agents to herdr-core (`hc`) and the official app | The maintainer prefers the terminal: agents stay in the TUI |
| Forking the relay to redo its interface | ~11 MB of code mostly for a transport useless with Tailscale, a Svelte UI (not Go), weekly releases, AGPL |
| A PWA or a home-made dashboard | herdr-mobile already does it; on Windows the terminal (WSL + `ssh` + `herdr`) is enough |
| OpenSSH and keys | Tailscale SSH does the same without a daemon or keys to manage |
| Tailscale Services (one name per app) | Needs a tagged machine, which changes its SSH identity |
| Running epic 20's stories in herdr panes | Breaks the driven run's budget and time caps; `run --watch` is enough |
| Funnel, ngrok, public tunnels for the agents | Remote access to a shell: never public |

## Resuming the discussion

The whole reasoning (the study, the rejected options, this plan) lives in the
maintainer's Claude Code session of 2026-11-28. To reopen it:

```bash
cd ~ && claude --resume 015eea01-62c9-4485-b416-3c82068d6ef2
```

The session was started from `~`: `--resume` only finds it from that folder.
Without the id, `claude --resume` in `~` lists the sessions.

## To check during setup

- Tailscale SSH `check` mode with herdr-mobile.
- `herdr server` as a systemd service, then attaching with `herdr`.
- herdr-mobile's Ports view with `next dev` (HMR; `allowedDevOrigins` when the
  app is opened through a `ts.net` address).
