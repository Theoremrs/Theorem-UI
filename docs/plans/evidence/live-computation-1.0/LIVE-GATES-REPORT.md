# Live Computation 1.0 — Live Backend, Paid-Provider & Multi-Principal Authority Report

- **Recorded at:** `2026-12-04T22:08:24.669Z`
- **Authority mode:** `local-live-diagnostic` (`officialAcceptance: false`, `humanAcceptance: "not-assessed"`)
- **Runner:** [live-computation-live-gates.mjs](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/scripts/e2e/live-computation-live-gates.mjs)
- **Machine report:** [live-gates-report.json](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/live-gates-report.json)
- **Summary:** **38/38 live checks passed** (0 failures) against the real `rustyred-thg-server-1.1` binary, real OAuth PKCE sign-in (`identity.mjs`), real pinned `~/.theorem/python/envs/scientific` Python 3.13.12 runtime, and a strictly bounded real paid OpenAI `gpt-image-2` invocation (`THEOREM_IMAGE_GEN_MAX_CALLS=1`).

---

## 1. Host Changes Landed for Live Gates

1. **Durable artifact bridge on pinned Apps** ([document-app.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/lib/blocks/document-app.ts), [app-revision-frame.tsx](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/components/artifacts/app-revision-frame.tsx), [app-artifacts.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/lib/theorem/app-artifacts.ts), [app-dossier.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/lib/theorem/app-dossier.ts)):
   - Wired `artifacts: appArtifacts(...)` alongside `compute: appCompute()` on `pinnedAppHost` / `PinnedAppFrame` using the compiled App's real SHA-256 `contentDigest`.
   - Fixed a lifecycle bug in `PinnedAppFrame`: `trackRunningApp` now follows `interactive` via `useEffect` on the stored `FrameConnection`, so frames mounted initially non-interactive (e.g. Slot B) register immediately when activated.
2. **Authenticated server-side paid image generation route** ([image-generation.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/server/image-generation.ts), [generate.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/routes/api/media/v1/generate.ts), [theorem-proxy.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/server/theorem-proxy.ts)):
   - Enforces Theorem OAuth session/bearer authentication (`401` when signed out), requires `X-CSRF-Token` + `Idempotency-Key`, and persists the canonical input manifest to `rustyred-thg-server` (`/api/apps/v1/artifacts/blobs`) **before** calling OpenAI so any `401`/`403`/invalid-CSRF refusal executes at `$0` provider spend.
   - Enforces server-side idempotency caching (`200 cached: true` on matching retry, `409` on conflicting parameters for the same key) and configurable call budget (`THEOREM_IMAGE_GEN_MAX_CALLS`, returning `429` once exhausted).
   - Keeps `OPENAI_API_KEY` strictly server-side (never exposed to browser or App iframes) and immediately persists native image bytes + immutable `theorem.artifact-runtime/1` `ResultRef` (`kind: "captured"`, `reproducibility: "unknown"`) into `rustyred-thg-server` (`/api/apps/v1/artifacts/{blobs,results}`).
3. **Live API passthrough for ordinary App host story** ([src/stories/index.ts](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/src/stories/index.ts)):
   - Added `live: ['/api/compute/v1', '/api/apps/v1/artifacts', '/api/media/v1', '/api/chat/v1/bootstrap']` to `live-app-host` so ordinary Theorem Apps mounted inside `/story/live-app-host` reach the real Theorem server directly.

---

## 2. LC-AC-10 — Real Signed-In Scientific Python Execution Routes (6/6 Pass)

- **Auth & proxy path:** Real OAuth PKCE browser sign-in (`claude-e2e`) -> signed `HttpOnly` session cookie -> Theorem-UI proxy -> `rustyred-thg-server-1.1` `/api/compute/v1` & `/api/compute/v1/calls` -> `theorem-compute` -> `~/.theorem/python/envs/scientific` (`CPython 3.13.12`, `uv 0.10.2`, `numpy 2.5.5`, `scipy 1.18.1`, `matplotlib 3.11.2`, lock `sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730`).
- **Honest target discovery (`GET /api/compute/v1`):**
  - `local`: `ready: true`, `configured: true`, `authorized: true`
  - `sprite`: `ready: false` (`no sprite is bound to this tenant`)
  - `runpod` / `runpod_pod`: `ready: false` (`the runpod target is not configured on this server (THEOREM_OFFLOAD_URL, THEOREM_OFFLOAD_KEY)`)
- **Surface 1 (`/story/python-analysis` under real OAuth session):**
  - Job `cj_dfcf339963fc42a396426a73ca2e88ef`: NumPy & SciPy eigenvalues `0.125000, 1.00000`, SciPy minimum `(1.05879e-22, -3.87121e-22)`, Matplotlib PNG rendered via job output reference; reopening the result link executed `result,receipt` only with **zero `submit` calls**.
  - Screenshot: [lc-ac-10-story-python-analysis.png](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-story-python-analysis.png)
- **Surface 2 (Ordinary Theorem App in `PinnedAppFrame` — [scientific-python-procedural.app.html](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/apps/scientific-python-procedural.app.html)):**
  - Dragging `alpha`, `beta`, `gamma` via `app.control` triggered **0** auto-submissions.
  - Explicit user click ran job `cj_238af37fd3e141da8789f3d5874f4c5c` (`alpha=2.0, beta=1.0, gamma=0.8, grid_n=12`, source digest `sha256:ccab43e0947d...`):
    - Independent closed-form Node oracle agreement across top 6 2D Dirichlet Laplacian eigenvalues: **`max |Δλ| = 1.19e-15`** (machine epsilon).
    - Independent closed-form SciPy BFGS valley minimum error: **`4.38e-15`**.
    - Real Matplotlib PNG output (`contour_field`, **363,411 bytes**, `sha256:aa36416cdd9c6c9ad674709c90d5a1c015623cbf07559a9a900e087fcc853d8c`) fetched via `window.theorem.compute.output`.
    - Fresh App instance reopened `cj_238af37fd3e141da8789f3d5874f4c5c` by job ID with **zero re-submit** (`submits = 1`).
  - Screenshot: [lc-ac-10-procedural-python-app.png](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-procedural-python-app.png)

---

## 3. LC-AC-11 — Real Paid Image-Provider Durable Asset Lifecycle (7/7 Pass)

- **Bounded paid provider invocation (strictly 1 call, `THEOREM_IMAGE_GEN_MAX_CALLS=1`):**
  - Provider: OpenAI Images API (`https://api.openai.com/v1/images/generations`), model `gpt-image-2`, `1024x1024`, `quality: medium`, `outputFormat: webp`, `outputCompression: 85`.
  - Real provider request ID: `req_cc9652446a994339a350e981277d20ef`, latency `30,153 ms`, usage `1,798 total tokens` (`42` text input + `1,756` image output).
  - Canonical input manifest digest: `sha256:9a7ee47975df8e8fd20ed6a19305fc4b280b30374646c2c94637fe5f6105d0de`.
  - Durable `ResultRef` ID: `sha256:e55593eb250c8eba43c301208cd0c8b0ad9174401844a43888f6f41d07e31588`.
  - Native output digest & size: `sha256:d60d23299b24b22968825e2a82797dd795ea1135e619ecdbc7c82a78f920219e` (**116,600 bytes**, `image/webp`).
  - Native retained asset: [lc-ac-11-generated-native.webp](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-generated-native.webp)
- **Idempotency, conflict, and budget enforcement:**
  - Same `Idempotency-Key` + same prompt: **`200` (`cached: true`)**, **0** extra OpenAI calls.
  - Same `Idempotency-Key` + different prompt: **`409 image_generation_idempotency_conflict`**.
  - New `Idempotency-Key` past configured budget (`1`): **`429 image_generation_budget_exhausted`**.
- **Cross-surface reuse with zero regeneration:**
  - **Surface A** ([durable-plate-studio.app.html](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/apps/durable-plate-studio.app.html), Slot A): opened via `window.theorem.artifacts.open(resultId)`, verified SHA-256 inside iframe, dragged 8 live compositor sliders (`exposure`, `warmth`, `veil`, `vignette`) with **`0`** generation calls ([lc-ac-11-surface-a-studio.png](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-surface-a-studio.png)).
  - **Surface B** ([durable-plate-inspector.app.html](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/apps/durable-plate-inspector.app.html), Slot B): separate App instance opened the exact same canonical `resultId`, independently computed `crypto.subtle.digest('SHA-256', bytes)` matching `content`, resolved `{ kind: 'result', result }` -> `available`, and drew live RGB histogram ([lc-ac-11-surface-b-inspector.png](file:///Users/travisgilbert/Theorem%20ui/.claude/worktrees/live-computation-1.0/docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-surface-b-inspector.png)).
  - **Surface C** (`POST /api/apps/v1/artifacts/resolve`): returned `{ status: "available" }`.
- **Hard server kill & restart durability proof:**
  - Terminated `rustyred-thg-server-1.1` with `SIGTERM`, verified `/health` unreachable, restarted `rustyred-thg-server-1.1` against the same `RUSTY_RED_DATA_DIR`, reloaded browser page, reopened `resultId` via `window.theorem.artifacts.open(resultId)`, confirmed **`Buffer.compare === 0` (exact byte-for-byte identity)**, and verified **`totalPaidInvocations === 1`**.
  - Immutable `ResultRef` store confirmed identical re-POST returns `200` while tampered record (`mediaType` mutated) is refused (`400`).

---

## 4. LC-AC-14 — Real Multi-Principal Server Authority & Separation (23/23 Pass)

Exercised **6 distinct principals** against live `rustyred-thg-server-1.1` (`RUSTY_RED_REQUIRE_AUTH=true`) with paired permitted controls and denied attempts:

| Principal | Operation | Expected | Observed |
|---|---|---|---|
| Anonymous (no cookie/bearer) | `GET /api/compute/v1`, `GET /api/apps/v1/artifacts/blobs`, `POST /api/media/v1/generate` | `401` | `401`, `401`, `401` |
| `claude-e2e` (`tenant:read` bearer) | Permitted controls: `GET /api/compute/v1`, `GET /api/apps/v1/artifacts/blobs` | `200` | `200`, `200` |
| `claude-e2e` (`tenant:read` bearer) | Denied writes: `POST /api/compute/v1/calls` (`submit`), `POST /api/apps/v1/artifacts/blobs` | `403` | `403`, `403` |
| `tenant-b` (`tenant:read tenant:write`) | Permitted control: `POST /api/apps/v1/artifacts/blobs` (own tenant) | `200` | `200` |
| `tenant-b` (`tenant:read tenant:write`) | Denied cross-tenant reads on `claude-e2e`: blob, `ResultRef`, `resolve`, Python job, Matplotlib PNG | `404` / `unavailable` | `404`, `404`, `unavailable`, `404`, `404` |
| `tenant-b` (spoofing `X-Tenant-Id: claude-e2e`) | `GET /api/apps/v1/artifacts/blobs` (owner digest) | `403`/`404` | `404` |
| `claude-e2e` (`tenant:write` + bad CSRF) | `POST /api/apps/v1/artifacts/blobs`, `POST /api/media/v1/generate` (preflight, `$0` spend) | `403` | `403`, `403` |
| `claude-e2e` (real OAuth session) | Permitted control: `POST /api/chat/v1/projects` | `201` | `201` (`chatproj_sha256:f81d3fd...`) |
| `stranger-e2e` (second real OAuth session) | Denied cross-user reads: owner blob, `ResultRef`, Python job, project list leak, owner project threads | `404` / no leak | `404`, `404`, `404`, `leaked=false`, `404` |

---

## 5. Honest Remaining Boundaries

- **Evaluator & human acceptance separation (`LC-AC-14`):** All runs here remain strictly local diagnostic evidence (`officialAcceptance: false`, `humanAcceptance: "not-assessed"`). Protected independent evaluator custody and human review sign-off are intentionally kept outside implementer control.
- **Remote GPU offload (`runpod` / `runpod_pod`) & Fly Sprite:** `GET /api/compute/v1` honestly reports `local: ready` and `sprite` / `runpod` / `runpod_pod` as `unavailable` because `THEOREM_OFFLOAD_URL` and `THEOREM_OFFLOAD_KEY` are not configured in this local environment. Once Django-Theorem offload credentials are configured, `theorem-compute` routes GPU jobs to `runpod` through the same `/api/compute/v1/calls` contract without App changes.
- **OIDC auto-provisioning note observed in `rustyred-thg-server-1.1`:** Separate OIDC users (`stranger-e2e`) are strictly isolated into their own tenant (`404` / zero leakage against every owner resource), though `oauth.rs` `resolve_or_provision` still mints an isolated tenant slug for non-allowlisted OIDC logins under local dev OIDC mode. If invite-only login rejection at `/oauth/callback` is desired for local OIDC mode (matching Neon Auth's `RUSTY_RED_OAUTH_IDENTITY_BINDINGS_JSON`), enforce allowlist admission in `oauth.rs` `resolve_or_provision`.
