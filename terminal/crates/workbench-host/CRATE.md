# `theorem-workbench-host` Implementation Record

- **Owning workspace / manifest:** [`terminal/Cargo.toml`](../../Cargo.toml) (`terminal/crates/workbench-host/Cargo.toml`)
- **Inspected base commit:** `b2d03e1dee9c89721f759c5bf4956e1f9b7e9d41` (`theorem/tui-1-1-82ad71d2`, uncommitted TUI 1.1 changes)
- **Review date:** 2026-12-18
- **Governing spec:** `SPEC-THEOREM-TUI-1.1.md` (`T02`, `T04`, `T05`, `T05a`, `§5`, `A12`, `A14`, `A26`, `A27`, `A33`–`A35`)

## Purpose & Boundaries

`theorem-workbench-host` extracts the host-neutral workbench controller, key router, activation fence, palette/contrast projection, and entry-mode startup policy that previously lived inside the browser WASM mount (`terminal/src/lib.rs` and `terminal/src/workbench.rs`).

### Responsibilities

- Register portable panel kinds, presentation declarations (`document` default, `markdown` alternate for `.md`/`.markdown`), and factories (`host::registry`, `host::factories_with`).
- Enforce `EntryMode` startup side-effect isolation:
  - `CompanionDrawer`: preserves deliberate first-open `shell.open` and reuses an attached session on reopen.
  - `NativeCold`, `DirectOpen`, `PassiveRestore`, `GallerySelection`: emit zero `TerminalOpen`, zero `FilesList`, and zero `ConversationSend` effects.
- Enforce passive layout restoration (`HostCore::restore`, `strip_saved_shell_autostart`): strips any saved `"autoStart"` flag from `"shell"` tabs (shared with the browser mount's `Core::restore`) and moves focus off restored shells onto a surviving non-shell, non-terminal panel or safe `picker` without closing or detaching the shell.
- Open direct editable targets in the shared writable `EditorPanel` (`host::HostCore::open_direct_editable`) while keeping ordinary Files activation on `MarkdownPanel` reading mode, revealing matching dirty editors without resetting text or caret, keeping read-only vs writable tabs separate on reopen, mounting read-only live documents as `EditorPanel` (surviving `serialize`/`restore`), and refusing live presentation swaps on read-only/historical targets.
- Provide explicit cancellable discard confirmation (`DiscardConfirm`, `request_discard_active`, `cancel_discard`, `confirm_discard`) accepting `Esc`/`n`/`Shift+N` to cancel (restoring focus and caret) and `y`/`Shift+Y` to confirm, latching `ActivationFence`.
- Route keys once (`keys::route_key`) and fence activation-key repeats/stray text across surface transitions with macOS Option/dead-key `(reported, positional)` pair matching (`keys::ActivationFence::{check_pair, check_pair_with_repeat, check_pair_up}`, `HostCore::{press, press_with_repeat, key_up}`), clearing only on deliberate `PointerKind::Down` rather than incidental `PointerKind::Move`.
- Provide focused-vs-selected row tracking (`host::FocusedSelection`) where Enter commits the focused ID atomically and disappeared targets report `ActivationError::TargetDisappeared` without substituting the new occupant at that index.
- Map `Palette` (including `SLATE`, `THEOREM_SOLARIZED_DARK` from `profiles/roles.json`, and `THEOREM_SOLARIZED_LIGHT`) to `theorem_workbench_core::Theme` and `theorem_workbench_vt::Palette` across `TrueColor`, contrast-aware `Ansi256` (`project_color_on_bg`, `rgb_to_ansi256_contrast`, all 18 Solarized Dark pairs `>= min_ratio`), `Ansi16`, and `Monochrome` (`NO_COLOR`) without rewriting explicit child terminal 256/RGB ANSI colors.

### Non-responsibilities

- Does not own durable files, repositories, PTYs, Herdr sessions, or network transports (those live in `Theorem` owners and platform hosts).
- Does not depend on `ratzilla`, `web-sys`, `wasm-bindgen`, React, DOM APIs, `crossterm`, or native PTY crates.
- Does not replace `theorem-workbench-core`'s `Model`/`update`/`view` loop or `theorem-workbench-dock`'s layout solver.

## Consumers & Entry Points

- **Browser WASM mount:** [`terminal/src/lib.rs`](../../src/lib.rs) and [`terminal/src/workbench.rs`](../../src/workbench.rs) delegate `Palette`, `SLATE`, `ansi_of`, `theme_of`, `process_palette`, `process_styles`, `route_key`, `KeyRoute`, `ActivationFence` (pair-aware repeat + `key_up` + `PointerKind::Down`-only clear), `FocusTarget`, and `strip_saved_shell_autostart` to `theorem-workbench-host`.
- **Native Ratatui / GPUI hosts (planned / paired):** Designed for consumption by `Theorem/apps/theorem-tui` (currently standalone on the paired branch; not yet linked to `Theorem-UI` path/git pin) and Platinum's GPUI shell pane once pinned.

## PR Reconciliation (`UI #226` & `Platinum #33`)

- **Theorem-UI #226 (`bc08f422e27445318b13b26d1cb21729d4e1977b`, branch `origin/claude/workbench-host-shared`):**
  - Unmerged draft branched off `fe6ffd5c` (before `feat/terminal-ide-0.3` merged in `7025c3ab`).
  - Exported `Palette`, `SLATE`, `ansi_of`, `mix`, `theme_of`, `process_palette`, `KeyRoute` (`send()`, `consumed()`), `route_key`, `mods`, `chord`, `positional`, `is_bare_printable`, and `text_entry`.
  - **Resolution:** Reconciled directly into this `theorem-workbench-host` crate rather than merging the stale draft or introducing a second competing key router. Root re-exports and `KeyRoute::{send, consumed}` match #226, `chord_key` / `positional_char` preserve its typed key/char helpers alongside DOM string parsing, and `KeyModifiers` avoids 4-boolean parameter lists. `terminal/src/workbench.rs` routes exclusively through `theorem_workbench_host::keys::route_key`.
- **Platinum #33 (`d0e2dd325c6f92e56311188082ac3063beb29f8d`):**
  - External repository not checked out in this worktree. Per `SOURCES.md`, it describes a GPUI Shell pane consuming shared `workbench-*` crates and an admitted environment endpoint.
  - **Resolution / Integration gap:** Kept `theorem-workbench-host` strictly platform-neutral with zero browser or Crossterm dependencies and root re-exports compatible with a GPUI host adapter; live Platinum GPUI compilation and attachment remain **untested** here and require validation in the Platinum repository.

## Internal Flow & State

1. Platform host translates native/DOM key/pointer/text/paste/IME events into `KeyInput` / `Pointer` / `Composition` and calls `HostCore::press_with_repeat` (or `press`), `text_input`, `paste`, `composition`, or `pointer`.
2. `HostCore` checks `ActivationFence` first, then `pending_discard` modal guard, then `keys::route_key`, then updates `Model` and records any `FocusTarget` transition in `ActivationFence`.
3. `HostCore::step(area, cell)` applies viewport resize, gates default panel startup strictly by `EntryMode`, ticks `Model`, and emits `HostStep { effects, host_events, semantics, redraw }`.
4. `HostCore::draw_into(area, buf)` renders into any Ratatui `Buffer` using the active `ColorMode`-projected `Theme`.

## Verification Evidence

| Property | Evidence Kind | Target / Config | Result | Reference |
|---|---|---|---|---|
| Quiet `EntryMode` isolation & `CompanionDrawer` single-shell reuse | Integration test | Host native (`--locked`) | Passed | `tests/host_integration.rs` |
| Passive `restore` strips `autoStart`, unfocuses shell, allows explicit focus | Integration test (transfer exercise) | Host native (`--locked`) | Passed | `tests/host_integration.rs` |
| Direct editable `.md`, Files reading mode, read-only `EditorPanel` mount/restore & swap refusal | Integration test | Host native (`--locked`) | Passed | `tests/host_integration.rs` |
| Caret preservation on reopen, external disk conflict, `Shift+N`/`Shift+Y` discard, macOS pair `ActivationFence` & `PointerKind::Move` isolation | Unit + Integration test | Host native (`--locked`) | Passed | `src/keys.rs`, `tests/host_integration.rs`, `src/workbench.rs` |
| Responsive `80x24` / `120x36` / `180x48` collapse without state loss | Integration test | Host native (`--locked`) | Passed | `tests/host_integration.rs` |
| Solarized Dark 18 contrast pairs (`TrueColor` & contrast-aware `Ansi256 >= min_ratio`), `Ansi16`/`Monochrome`, child ANSI pass-through | Unit + Integration test | Host native (`--locked`) | Passed | `src/palette.rs`, `tests/host_integration.rs` |
| WASM build without Crossterm/native PTY deps | `cargo check` + `cargo tree` | `wasm32-unknown-unknown` (`rustc 1.96.1`, `--locked`) | Passed | `terminal/Cargo.toml` |
| Native host without browser/DOM/Crossterm deps | `cargo tree` + `cargo clippy --all-targets -- -D warnings` | Host native (`--locked`) | Passed | `crates/workbench-host/Cargo.toml` |
| Platinum #33 GPUI attachment & live CLI `theorem-tui` linkage | External repo integration | Platinum / `apps/theorem-tui` | Not run (external checkout / separate crate owner) | `SOURCES.md` |

## Known Limitations

- `apps/theorem-tui` in the `Theorem` repo currently maintains its own standalone native state machine; integrating it to depend directly on `theorem-workbench-host` requires Carbon's cross-repo dependency pin (`DELIVERY.md §2`).
- `theorem-workbench-core`'s pre-existing `tests/picker.rs` fails on base `HEAD` (`b2d03e1d`) due to earlier picker row reordering in `7d59a749`; unrelated to `workbench-host`.
