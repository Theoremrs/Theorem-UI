//! Host-neutral workbench application layer shared by the browser mount and
//! native terminal hosts (`SPEC-THEOREM-TUI-1.1.md` T02).
//!
//! Pure Rust with zero browser (`ratzilla`/`web-sys`) and zero native TTY/PTY
//! (`crossterm`) dependencies so both WASM and native CLI targets share one
//! authoritative palette, key router, activation fence, entry-mode policy, and
//! panel registration path.

pub mod host;
pub mod keys;
pub mod palette;
pub mod theo;
pub mod unsent;

pub use host::{
    ActivationError, DiscardConfirm, EntryMode, FocusedSelection, HostCore, HostStep,
    factories_with, registry, strip_saved_shell_autostart,
};
pub use keys::{
    ActivationFence, FocusTarget, KeyModifiers, KeyRoute, chord, chord_key, is_bare_printable,
    mods, positional, positional_char, positional_key, route_key, text_entry,
};
pub use palette::{
    ColorMode, ContrastPair, Palette, SLATE, SOLARIZED_DARK_ROLES, SolarizedDarkRoles,
    StatusIndicator, THEOREM_SOLARIZED_DARK, THEOREM_SOLARIZED_LIGHT, ansi_of, contrast_ratio, mix,
    monochrome_theme, process_palette, process_styles, project_color, project_color_on_bg,
    project_pair, solarized_dark_contrast_pairs, status_marker, theme_for_mode, theme_of,
};
