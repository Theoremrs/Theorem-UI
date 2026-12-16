# /code startup reads from Files (files-namespace F1, "Live")

Plan: `theorem` repository, `docs/plans/files-namespace/PLAN.md`, F1.
Requirement: opening /code never lists the whole workspace. A `GET
/api/files/v1/entries` without `parent` is a whole-tree read.

Run on 2026-12-16 against the local e2e stack:

- UI: theorem-ui `a11ec53e` (`feat(modules): load a mode and its modules
  without listing the workspace`), Vite dev server on `http://localhost:3102`.
- Server: theorem `6a01c19e8b` (F2), embedded RedCore, signed-in e2e account.
- Driver: `scripts/e2e/terminal-ide-adapter/files-startup-trace.mjs`, which
  mounts the real /code page through the IDE adapter's own connector
  (`mounted.mjs`), records every `/api/files/v1` request for 20 s, then opens
  Vault mode as the positive control.

```
THEOREM_IDE_UI_ORIGIN=http://localhost:3102 \
  node scripts/e2e/terminal-ide-adapter/files-startup-trace.mjs trace-N.json
```

| Run | Mounted after | /code requests | Whole-tree reads during /code | Control (Vault mode) whole-tree reads | Page errors |
| --- | --- | --- | --- | --- | --- |
| `trace-3.json` | 17.6 s | 13 | 0 | 1 | 0 |
| `trace-4.json` | 4.8 s | 11 | 0 | 1 | 0 |

Every /code request is `GET /vault`, `GET /content?path=...`, `GET
/entries?parent=Modules`, or the `/events` long-poll. The control finds the
whole-tree listing Vault mode makes, so the zero is a measurement, not a blind
reader.

Not shown by these runs:

- Two earlier attempts the same afternoon (runs 1 and 2) timed out after
  240 s waiting for the code module to mount while the restarted stack warmed;
  they produced no trace.
- `GET /entries?parent=Modules` is sent four times (one at startup, three
  together about 1.5 s later), each a 404 because this workspace has no
  `Modules/` folder. The hook treats 404 as "no modules" and does not retry
  it, so the repeats come from somewhere else (four hook users share one query
  key, which should coalesce); the cause is not traced yet. Each took 0.9 to
  2.8 s on this stack.
- Timings are a warm local debug stack, not a performance measurement.
