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
