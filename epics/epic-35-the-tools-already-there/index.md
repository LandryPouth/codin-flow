# Epic 35 — The tools already there

## Intent

- Problem: a worktree `ai-flow` creates never shows in Herdr's sidebar, and a story's dev server has no address of its own: it fights for port 3000, outlives the worktree, and cannot be opened from the maintainer's phone or other machines (user-stated, binah-shelf and remote setup, 2026-11-28).
- Actors: the maintainer (terminal on Linux, herdr-mobile on Android, over Tailscale SSH), the agents running stories, Herdr, Tailscale.
- Success signal: inside Herdr, `worktree add` / `place` make the story appear in the sidebar; `ai-flow serve` prints the story's local address and, when asked, its tailnet address; `remove` / `land` take all of it away.
- Appetite: 4 stories (35-04 added 2026-11-29, maintainer: a removed worktree must not stay shown).
- No-gos: no dependency, no required tool, no change of the worktree layout (siblings stay), never a public exposure (no Funnel, no tunnel). Must not change: everything outside Herdr and Tailscale behaves exactly as before.
- Assumptions: Herdr's CLI (`herdr worktree open`, `workspace close`) is stable enough to call best-effort — feasibility, tested by story 01. A dev server can be held to `127.0.0.1` through env and argv tokens — feasibility, tested by story 02 (it warns when it cannot).

Coding Flow stays independent and dependency-free, and it integrates with the tools it meets when they are there (user-stated, 2026-11-28).

## Backbone

Backbone: a worktree is created → it shows where the maintainer works → its app is served with an address → that address reaches the maintainer's other devices on request → it is removed → all of it goes away.

```text
s1

s2
└── s3
```

s1 and s2 both touch `releaseWorktree` in `bin/lib/worktree.js`: s2 runs after
s1 has landed (no parallel). s3 also needs story 26-10 (the user global
config) landed before it starts.

## Stories

1. [story-35-01-worktrees-show-in-herdr](story-35-01-worktrees-show-in-herdr/story.md) — inside Herdr, worktrees open in its sidebar and close with them *(STANDARD)*
2. [story-35-02-a-served-app-has-an-address](story-35-02-a-served-app-has-an-address/spec.md) — `ai-flow serve`: a stable port per worktree on `127.0.0.1`, the URL printed, stopped on remove and land *(STRICT — stops processes)*
3. [story-35-03-the-address-reaches-your-tailnet](story-35-03-the-address-reaches-your-tailnet/spec.md) — opt-in `tailscale serve` of that port, closed with the server, never Funnel *(STANDARD — opens a private port on request)*
4. [story-35-04-a-removed-worktree-leaves-herdr](story-35-04-a-removed-worktree-leaves-herdr/story.md) — a worktree removed by any route (`git worktree remove`, a deleted folder) leaves Herdr's sidebar on the next `ai-flow` command *(STANDARD)*

## Decisions

- **`serve` moves here from 24-01** (maintainer, 2026-11-28): the remote
  setup (herdr TUI on Linux, herdr-mobile, Tailscale SSH) needs story apps on
  stable local addresses now; 24-01 keeps the rest of the worktree lifecycle.
- **Local first, tailnet on request**: the phone reaches `127.0.0.1` ports
  through herdr-mobile's SSH Ports view; the tailnet address is for other
  machines and invited people, and only when the user asks.
- **No Herdr pane per server, no Tailscale Services**: see the story plans.

## Dependencies outside this epic

Story 26-10 (user global config) before s3. 24-01 and 25-01 build on s2's
`bin/lib/serve.js`.

## Readiness

ready — no open question would change implementation.
