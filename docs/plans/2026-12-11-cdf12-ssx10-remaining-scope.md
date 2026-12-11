# CDF 1.2 and SSX 1.0: remaining scope

Spec: `docs/specs/design-spatial-xanadu-2026-12-10/`. Branch `gemini/semantic-preview-display-ac06-20261209` (PR #214).

Commit `befae662` corrected the code the first pass had already touched. Everything listed below was either never built or was built against the reference fixture and then removed or blocked. Nothing here is done.

## Owners the work goes through

- Spaces: `src/lib/theorem/spaces.ts` (`useSpaceRecord`, `editSpace`, `upsertPlacement`) and `canvas-ops.ts` (`placeCardOp`, `moveCardOp`).
- Xanadu: `src/lib/theorem/xanadu.ts` (`placeChatBlock` accepts only `margin` and `discussion`, `startDiscussionFromSeeds`, `relocateTerminal`).
- Composer draft: `src/components/canvas/composer-state.ts`.
- `src/lib/spatial-xanadu/reference-studio-store.ts` and `src/stories/reference-cad-studio.tsx` are story fixtures. Never mount them in product routes and never read acceptance evidence from them.

## Spatial Surface and Xanadu

1. Owner contract for spatial placement. Add a spatial surface (or a Space placement kind) in Theorem's Xanadu/Space owners, then bring back chat "place in 3D" through it. The first pass's Alt+Enter path wrote fake seeds into the fixture, so it was removed.
2. 3D arrangement. `space-spatial-view.tsx` is read-only. Move and resize in 3D must write through `upsertPlacement`/`moveCardOp`, using the same revision fencing as the board.
3. Saved camera views and bookmarks need an owner record. `SpaceWorld` has no view field.
4. CAD domain: ports, transforms, source digest, domain revision and execution ids. No owner exists in Theorem-UI. This needs a backend or SDK decision before any UI work.
5. Terminal and draft continuity across 2D/3D and GPU loss, through the composer and terminal owners.
6. A second render backend (WebGPU) or a documented single-backend qualification. Today WebGL2 is the only one.
7. SSX10-A07 to A14: not started.

## Composable Design Framework

1. Wire typography and colour recipes into product surfaces. Then migrate the 16 pending rows in `src/lib/cdf/surface-ledger.ts`, and complete the 3 partial rows (settings-appearance, spaces-spatial-surface, command-menus-dialogs-popovers).
2. Notifications surface: identify its owner (the ledger says "unknown: inventory required").
3. Scoped portals: only `ChromeMenuPopup` carries the scope (`useCdfPortalScopeStyle`). Dialogs, popovers and toasts still need it.
4. CDF12-A07 to A30: not started.

## Acceptance

- Rework the blocked probes against real owners. Each one's reason is in `BLOCKED_SCENARIOS` in `scripts/acceptance/cdf12-ssx10-adapter.mjs`:
  - CDF12-A05: drive the composer draft and a Space selection in the real shell.
  - CDF12-A06: drive real shell, chat, notebook, graph and review surfaces, not story specimens.
  - SSX10-A02 to A06: follow from owner items 1 to 5 above.
- Move SSX10-A01 off the fixture studio onto `space-spatial-view.tsx`, with a seeded Space on the local signed-in stack (`scripts/e2e`). Add a real pointer click for the pick.
- Recordings for interaction probes, and owner-reviewed renders of the product 3D view on the local stack. The current spatial renders are of the fixture and are named `reference-studio-fixture-*.png`.
- Human review of the Settings appearance page and the 3D view.
