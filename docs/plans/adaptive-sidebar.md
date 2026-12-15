# Adaptive sidebar 1.0

Implements SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 and its technical companion
(owner's spec bundle, 2026-11-30) in the mounted TheoremWeb shell. The
references are the five Paper artboards in "Theorem — Sidebar exploration".

## Phase 0: owners found in source (main 492480c7)

| Concern | Owner |
|---|---|
| Applications (rail destinations) | `MODES` in `src/components/shell/modes.tsx`; routes in `shell-mode.ts`; `useOpenMode` |
| Rail and junction contour | `Rail` and `Junction` in `src/components/shell/rail.tsx`; `.rail-junction*` in `src/styles.css`; `--spacing-rail` 44px |
| Context panel placement | `SheetSplit` in `chat-shell.tsx` (dockview Splitview, `PANEL_WIDTH` 184–240–420, drawer when the dock would fall under 35rem) |
| Context content | `ContextPanel` in `sidebar.tsx`: one branch per mode (the D4 violation) |
| Chat projection | `OrganizedPanel` (`components/organize`) over `lib/theorem/organization` |
| Workbench projection | `SessionsPanel` over the same organization read |
| Preferences | `useShell` (`theorem-ui:shell`, persist v10); pins in `useSidebarPrefs` |
| Density and recipes | `lib/appearance.ts` (`compact`/`comfortable`/`touch`), `appearance.css`, `chat-shell.css` |
| Fonts | Plex Sans (`--font-sans`) and Manrope (`--font-human`), both bundled |

Baseline captures: `scripts/e2e/capture-sidebar.local.mjs` on the local stack,
chat/ide/notes in light and dark, chat at 1024 and 768.

## Design

- `src/lib/navigation`: a contribution catalog (providers, modules,
  compositions) in the same shape as the Pages module registry, plus a pure
  resolver (explicit override, then the composition default, then the shipped
  fallback). A module's instance is a reference with an id, never copied data.
- `useShell` v11 keeps every v10 field and adds the per-composition module
  overrides and the rail presentation. Restoring deletes the override.
- One compositor (`components/shell/navigation`) renders any composition: a
  stable header (title, scoped search, hide panel, customize), the modules in
  order inside every provider's scope, footer modules last. It has no branch on
  an application.
- Effective layout: the context drawer already follows width (`SheetSplit`);
  the labelled rail falls back to icons where it does not fit, without writing
  the saved choice.
- Density maps onto the existing enum: compact = Compact, comfortable (the
  default) = Default, touch = Touch, and a new `spacious` = Comfortable.

## Acceptance status

Kept current in the PR body, one line per A01–A18.
