IDE-061 / Gate A no-Theia route and build journey, live mounted run on the production build
(SPEC-THEOREM-IDE-0.1 rev 0.4: IDE-061, IDE-068 no-Theia route/build journey, retirement table rows
"Old route and asset loader" and "Frontend build").

Driver: scripts/e2e/terminal-ide-adapter/ide-061-no-theia-journey.mjs over adapter.mjs. The stack served
the built UI (scripts/e2e/stack.mjs --built: `bun run .output/server/index.mjs`), not the dev server. The
.output was built at theorem-ui d75f4653 (+ the comment-only edits committed in 99aa72af) with
`bun scripts/semantic-q8/stage.mjs --code-only && bun --bun vite build && bun scripts/semantic-q8/check-output.mjs .output/public`;
its terminal wasm is 90cf375e..., the same bytes as src/terminal-wasm. Server and host: candidate-bin
(theorem 84bf38a447). The hello line of run.ndjson records the commits and hashes.

Result: HELD, 7 of 7 (journey-summary.json; stdout in run.ndjson).
  1. Positive control: the build inventory is real (1130 assets, 1329 server modules, the terminal wasm).
  2. No asset or server module under a theia path.
  3. The workflow ran: text typed in the mounted Editor was saved to the sandbox checkout (disk readback).
  4. /ide?file=... resolves to /code.
  5. Positive control: the browser's own request log for this run holds 1578 requests, including the
     terminal wasm the /code page loaded.
  6. /code, the save and the /ide link made no request under /theia and loaded no frame from it (the page
     has one frame, the main one, and no iframe element).
  7. /theia/ asked for directly: the server answers 307 to /theia, which the app renders as its own page.
     Nothing beneath /theia loads and no IDE frame mounts.

The network readback is observe.network (readback class `network` + `dom`): every request the browser
context reported (sent / finished with status / failed), all pages, frames and workers, recorded from
before the first /code load.

Fault control: ../no-theia-journey-fault-theia-frame/ (THEOREM_IDE_ADAPTER_FAULT=theia-frame adds an
iframe loading /theia/index.html once /code mounts). The journey fails there on row 6 alone, naming the
/theia/index.html document and the requests made from that frame.

Not covered here: deployed (theorem.rs) evidence; this is the local built stack. IDE-034's provider,
extension and debugger rows need their own non-Theia workflow evidence (debug is blocked live: macOS
Developer Mode is off).

Earlier blocked attempts were discarded, not retained: two ran before the server's store recovery or
without the host grant (no /code workspace mounted), one called save without a view id (journey bug).
