# `theorem-workbench-host`

Host-neutral workbench application layer shared by the browser (`theorem-terminal` / Ratzilla WASM) and native terminal/desktop hosts (`SPEC-THEOREM-TUI-1.1` T02).

## Purpose

`theorem-workbench-host` isolates the host-facing decisions that sit between a platform's input/rendering shell and `theorem-workbench-core`, with no browser (`ratzilla` / `web-sys`) and no native TTY/PTY (`crossterm`) dependency; only a `wasm32` build adds `js-sys`, for the page's clock:

- **`host`** (`HostCore`, `EntryMode`, `DiscardConfirm`, `FocusedSelection`, `registry`, `factories_with`): shared panel registration, entry-point startup policy, passive layout restoration (stripping saved `autoStart` and keeping restored shells unfocused), direct editable Markdown open vs Files reading mode, cancellable destructive discard confirmation, and focused-vs-selected list activation.
- **`keys`** (`KeyRoute`, `route_key`, `ActivationFence`, `FocusTarget`, `KeyModifiers`, `mods`, `chord`, `chord_key`, `positional`, `positional_char`): single authoritative key router and activation-key fence preventing surface-transition key-repeat or stray text from leaking into a newly focused editor, composer, or PTY.
- **`palette`** (`Palette`, `SLATE`, `THEOREM_SOLARIZED_DARK`, `THEOREM_SOLARIZED_LIGHT`, `SOLARIZED_DARK_ROLES`, `ColorMode`, `theme_of`, `theme_for_mode`, `monochrome_theme`, `process_palette`, `contrast_ratio`): semantic role mapping (including all 19 roles and 18 WCAG contrast pairs from `profiles/roles.json`), truecolor/256-color/16-color/monochrome projections, and explicit non-color status indicators.
- **`theo`** (`Session`, `panel`, `register`, `Directory`, `with_palette`): the conversation with Theo, drawn from its owner's snapshots, as a terminal drawer's whole screen or as the workbench's Theo and Side chat panels.
- **`unsent`** (`Unsent`, `all`, `take_beside`, `put_beside`, `replace`): messages typed and not sent, in a saved layout. A pane's own is in its saved state; those no pane shows are kept beside the panes.

## Quick start

```rust
use ratatui::layout::Rect;
use theorem_workbench_core::keys::Platform;
use theorem_workbench_dock::{CellMetrics, Preset};
use theorem_workbench_host::{ColorMode, EntryMode, HostCore, THEOREM_SOLARIZED_DARK};

let mut host = HostCore::new(
    EntryMode::DirectOpen,
    Platform::Mac,
    THEOREM_SOLARIZED_DARK,
    ColorMode::TrueColor,
    Preset::Minimal,
    "session-nonce",
);
let _fx = host.open_direct_editable("ws-1", "Orbit notes.md", false);
let _step = host.step(Rect::new(0, 0, 120, 36), CellMetrics::new(8.0, 16.0));
```

See [CRATE.md](CRATE.md) for implementation details, PR reconciliation notes (`UI #226` and `Platinum #33`), and verification evidence.
