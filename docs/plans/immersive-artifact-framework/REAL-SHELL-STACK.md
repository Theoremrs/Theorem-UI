# The real-shell stack: a Theorem you can sign in to and prompt

This is the runnable stack for testing the Immersive Artifact Framework with real
models — the user's own prompts, in the current shell, not a story fixture. It
serves **this worktree's UI**, production-built (no hot reload to race whoever is
editing), against the end-to-end backend, with the machine's own provider keys.

## What is up

|            |                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| URL        | **http://localhost:3108**                                                                                                              |
| Sign in    | press _Sign in_ → login `claude-e2e` → any password (the local OpenID provider checks none) → _Continue_                               |
| Model keys | `~/.theorem/provider-keys.env` (`OPENROUTER_API_KEY`, `OPENAI_API_KEY`), read by `scripts/e2e/stack.mjs` and passed to the server only |
| Data       | `~/.theorem/e2e-release-live` (store, secrets, logs). Delete it to start clean                                                         |
| Logs       | `~/.theorem/e2e-release-live/logs/{server,ui,identity}.log`                                                                            |
| Ports      | UI 3108, API 8402, identity 8408, Neon stand-in 8407, provider stand-in 8409, scripted model 8406, IDE host 8410                       |

Verified on this machine: sign-in through the real sign-up flow, a real model
call (`openrouter/minimax/minimax-m3`, catalog model) answering a prompt, and the
reply rendering in the thread.

## Starting it yourself

```bash
cd Theorem-UI
bun run build                      # one production build of the UI (~20 s)
E2E_UI_BUILT=1 \
E2E_DATA_DIR="$HOME/.theorem/e2e-release-live" \
E2E_UI_PORT=3108 E2E_API_PORT=8402 E2E_IDENTITY_PORT=8408 \
E2E_NEON_PORT=8407 E2E_STANDIN_PORT=8409 E2E_SCRIPTED_PORT=8406 \
E2E_IDE_HOST_PORT=8410 \
E2E_SERVER_BIN="$HOME/.theorem/e2e/bin/rustyred-thg-server" \
node scripts/e2e/stack.mjs
```

It prints `Stack is up. Sign in at http://localhost:3108 as claude-e2e.` Stop it
with Ctrl-C in that terminal. `E2E_UI_BUILT=1` serves `.output/server/index.mjs`
under Bun (the crossws adapter needs Bun); without it the same command serves the
Vite dev server, which reloads under a running scenario.

Pick any free port set; nothing here may collide with another stack (`3102` is
the parent's).

### If it will not come up

`stack.mjs` stops the whole stack when any child exits. The usual cause is a
child left behind by an earlier run still holding its port — the identity
provider is the one that fails first, with `EADDRINUSE`, and the stack then
exits while the UI it started answers for a moment:

```bash
for port in 3108 8402 8408 8409 8407 8406 8410; do
  lsof -nP -iTCP:$port -sTCP:LISTEN | awk 'NR>1 {print $2}'
done | xargs kill
```

Then start it again. Nothing is lost: the store is on disk.

## What the backend binary serves now

`~/.theorem/e2e/bin/rustyred-thg-server` was rebuilt from this fork on
**2026-12-02** (lean release profile in the pooled slot `slot-2`). Measured from
the signed-in shell and by `scripts/e2e/immersive-release.mjs`:

| Route                                                         | Needed for                                                                                                                         | Answer                                                                                                                                                                                              |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET/POST /api/apps/v1/artifacts/{runs,blobs,chunks,results}` | durable construction state (AC-16 real-backend save/reopen, durable-ack budget)                                                     | 200 — an 805,725-byte save was acknowledged in 257 ms, read back with its digest matching, and read back again after the stack was killed and restarted over the same store                          |
| `POST /api/compute/v1/calls` (`discover`, `submit`, …)        | AC-09 discovery from a real turn; the scientific-Python half of AC-10/AC-15                                                        | 200 — 4 targets listed                                                                                                                                                                              |
| `GET/PUT /api/artifacts/v1/{capabilities,libraries/*}`        | the capability/library records the current UI reads and writes                                                                     | 200 for a tenant that has published them; a fresh tenant's first read is 404 until its publication lands                                                                                            |
| `POST /api/chat/v1/threads/*/messages` with `capabilities`    | the current UI sends `clientSurface.capabilities`; the old server refused the field (`422 unknown field capabilities`)              | not re-measured in that run                                                                                                                                                                         |

So: **prompting, authoring Apps, full-bleed construction presentation, the
floating composer, manipulation, asking while the scene stays, close/reopen
continuity, agent-driven controls, wide/narrow and light/dark, the durable save
and its read-back across a process death, and compute discovery all work** (see
`scripts/e2e/immersive-release.mjs`, whose run against this binary passes every
check).

Two defects stood between the rebuilt binary and that save, both fixed in the
trees this stack comes from:

- The Apps route family re-tested the literal `tenant:read`/`tenant:write` scope
  names, so every `/api/apps/v1/*` route answered `403 app_operation_forbidden`
  to a signed-in person while chat, compute and capabilities answered the same
  token. A person's OAuth token holds `run:*`, which the server's own rule
  (`theorem_chat::scope_allows`) reads as tenant read and write; the family now
  defers to that rule and keeps only its own boundaries (public audience,
  read-only operator, visitor, principal).
- The reference workload's run was not a whole `RunRef`: no `engine.adapter`,
  `observation` or `capabilities`, and its observations were recorded in
  `x-construction` while the run declared `domains: ['event']`, so the store
  refused them. The host writer also reported only `http_422` for the backend's
  own refusal; it now reports what the backend said.

### Rebuilding the server

```bash
cd "<Theorem worktree>"
CARGO_TARGET_DIR="<the pooled slot leased to this checkout>" \
CARGO_PROFILE_RELEASE_DEBUG=0 CARGO_PROFILE_RELEASE_LTO=off \
CARGO_PROFILE_RELEASE_STRIP=symbols CARGO_BUILD_JOBS=4 \
  cargo build --locked --release -p rustyred-thg-server \
  --manifest-path rustyredcore_THG/Cargo.toml
cp "$CARGO_TARGET_DIR/release/rustyred-thg-server" ~/.theorem/e2e/bin/rustyred-thg-server
```

`scripts/cargo-slot.sh status` names the slot leased to the checkout. The lean
profile is the one to use while the disk is tight; an incremental build of this
crate takes about four minutes, a cold one much longer.

## Driving it

1. Open http://localhost:3108 and sign in.
2. Pick a model in the composer's picker (the catalog is OpenRouter's; the
   default is the operator's configured front model).
3. Ask for an artifact: _“Show me a gradient descent on a loss landscape and let
   me drag the iterate.”_ The agent writes an App with `write_app`; a live main
   answer's App takes the workspace full-bleed and the composer floats over it.
4. Keep asking from that composer: the scene stays mounted while the turn runs.
5. Close the workspace with _Show conversation_ and reopen the artifact from the
   reply; it is the same runtime, with what it showed.

## Evidence this stack came from this worktree

- `scripts/e2e/immersive-release.mjs` — the signed-in journey above, 20 checks,
  run against a stack **this script starts itself** on the built UI, including a
  kill and restart of the whole stack mid-scenario.
- `scripts/e2e/immersive-performance.mjs` — the AC-24 profile on the reference
  workload (100 bodies, 100 constraints, 10 annotations, 1 trace) written into a
  conversation by an agent turn; report JSON beside the screenshots in
  `docs/plans/evidence/immersive-1.0/`.
- The blocks above are printed as `UNAVAILABLE` by both scripts, with the route
  and the reason, instead of being counted as passes.

## Measured once, on this machine (2026-12-02)

`scripts/e2e/immersive-performance.mjs` against this stack (production build,
scripted agent turn, headless Chrome 158), reference workload of 100 bodies /
100 constraints / 10 annotations / 1 trace of 1024, 1440×900:

|                           | budget                    | measured                                                    |
| ------------------------- | ------------------------- | ----------------------------------------------------------- |
| input → feedback          | p95 ≤ 50 ms, p99 ≤ 100 ms | **p95 0.2 ms, p99 0.3 ms** (1500 inputs, 300 s)             |
| frame interval            | p95 ≤ 25 ms               | **p95 16.7 ms** (18001 frames; p50 16.7, p99 16.8 = 60 Hz)  |
| durable ack (≤ 1 MiB)     | p95 ≤ 2 s                 | **blocked**: `/api/apps/v1/artifacts` is 404 on this binary |
| 100 create/dispose cycles | back to baseline          | **+3.73 % heap** (82,069 → 85,132 KB), 1 runtime, 1 frame   |

Report: `docs/plans/evidence/immersive-1.0/perf-56.json`.

Read it for what it is: an **M1 Max, 32 GB** machine, not the profile's M1-class
8 GB reference device, and headless. The two passed budgets are therefore an
upper bound for that device, not a measurement of it; the durable budget was not
measured at all, and the **30-minute soak was not run** (the flag exists:
`--seconds=1800`).

The signed-in journey itself is `scripts/e2e/immersive-release.mjs`; its run
through the built UI is `docs/plans/evidence/immersive-1.0/release-run5.json`,
with the screenshots beside it (`release-wide-dark.png`, `release-narrow.png`,
`release-light.png`, `release-revised.png`). Twenty checks pass there; the four
blocks name the route that stops them.
