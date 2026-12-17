# files-namespace F5, L2: warm reopen of /code (live_local)

Candidate: theorem-ui `7b51f4f5` (device cache), against the local e2e stack
(`scripts/e2e/stack.mjs`: server :8392, identity :8398, UI :3102), signed in as
the e2e account. `paint-probe.cjs` is the probe that produced both runs:

```sh
node docs/plans/evidence/files-f5/paint-probe.cjs "$PWD" ~/.theorem/e2e/browser-state.json <out> 8000
```

Each run has three phases in Chrome:

1. **warm**: open /code normally so the device cache (IndexedDB
   `theorem-ui-device`) fills.
2. **reopen**: the same profile, with every fetch, XHR, EventSource and
   WebSocket read to the server held for 8 s. `samples.json` records the
   first tab strip seen (`layoutAt`) and when the first read returned
   (`firstRead`).
3. **control**: a fresh profile with the same cookies and no device cache, with
   the same reads held.

| Run | UI | Layout painted (reopen) | First read returned | Control layout before first read |
| --- | --- | --- | --- | --- |
| `dev/` | `bun run dev` | 2,887 ms | 8,892 ms | none within 14 s |
| `built/` | `bun run build`, stack `--built` | 1,154 ms | 8,260 ms | none |

`reopen-before-first-read.png` is the reopen at the moment the layout was
painted, before any read returned: the arrangement (Review, Editor, Files,
Terminal) is painted and the modules show "Opening workspace…" until
authorization completes. `control-before-first-read.png` is the control at
the same point: nothing is painted.

Met: "a warm reopen paints the layout from L2 before any network read
returns". Not met: the proposed targets of a cached shell in under 50 ms and a
cached layout in under 100 ms. In the built run the document is ready at about
45 ms, but the shell paints at about 900 ms and the layout at about 1,050 ms.
A CPU profile puts that time in evaluating the startup bundle: the shared
`terminal-screen` chunk takes 122 ms, `core` 103 ms, `client` 65 ms and the
rapier WASM decode 39 ms. The lever is splitting the startup chunk graph. That
work has not been done.

# files-namespace F5, L3: Valkey directory pages (live_local)

Candidate: theorem `78c812cb71` (server `theorem_files_cache.rs`), debug build
from slot 7, installed in the e2e stack's candidate-bin. The stack ran
`--built` with two additions to its environment: `VALKEY_URL` naming an
isolated `valkey-server` (loopback, persistence off) and
`RUSTY_RED_SESSION_REVOCATIONS_PATH` naming a file holding `{}`. The server
reads that file on every signed-token admission, so a token is revoked
without a restart. Run 2026-12-17, after the deployment prewarm finished.

`l3/revocation-probe.mjs` (run from the repository root with `F5_REVOCATIONS`,
`F5_VALKEY_PORT` and `F5_OUT` set) asks the server's own OAuth device flow for
two tokens for the e2e account, writes two notes into a new folder, then:

| Step | Status | `X-Theorem-Files-Cache` | Body |
| --- | --- | --- | --- |
| token A, first read | 200 | miss (38 ms) | 1,346 bytes, `3cc9a356…` |
| token A, second read | 200 | hit (4 ms) | same bytes |
| token B (same person) | 200 | hit (3 ms) | same bytes |
| token A revoked in the file; token A reads | 401 | none | 163-byte refusal, no listing |
| token B reads | 200 | hit (4 ms) | same bytes |

Valkey held one `files_listing` bucket with four fields before the revocation
and the same after the refusal. `l3/revocation.json` is the full record:
token and session ids appear only as 12-hex digests and no token is stored.
The probe empties the revocation file when it ends. Met: "a revoked scope is
refused even when a cached envelope exists" (token revocation through the
host's revocation file). Narrowing a token's scopes is shown by the route
suite, not live.

What the product reads today (`l3/route-reads-probe.mjs`, signed in from the
saved browser state, each route opened twice):

- `/code` (`l3/code-reads.json`): its only directory-page read is
  `parent=Modules`, which answers 404 because the workspace has no `Modules`
  folder: once on the first open, four times on the second. Error answers are
  not cached, so /code gets nothing from L3 yet.
- `/notes` (`l3/notes-reads.json`): three whole-tree reads (`GET /entries`
  without `parent`) per open and no page reads. The whole tree is not cached.
  `l3/initiator-probe.mjs` records the initiators (`l3/notes-initiators.txt`):
  `useWorkspaceTree` in `src/lib/workspace/workspaces.ts`, the daily calendar
  in `src/components/notes/daily/calendar-pane.tsx`, and `notesTree()` in
  `src/lib/theorem/notes-index/publish.ts`, which the signed-in shell runs
  before anything is published.
