//! Host-neutral key routing and activation-key fencing (`T03.4`, `T04`, `A03`, `A34`).

use std::str::FromStr;

use keybinds::{Key, KeyInput, Mods};
use serde::Deserialize;
use theorem_workbench_core::{
    Model,
    ids::{PanelInstanceId, PanelKind, ResourceRef},
    keys::Platform,
};

/// How a key-down event should be handled by the host.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyRoute {
    /// Consumed by the workbench (modal picker, keybind chord, or panel navigation).
    /// Browser hosts call `preventDefault()` and dispatch `Msg::Key(input)`.
    Consumed(KeyInput),
    /// An unresolved modifier chord passed through to the host/browser after
    /// forwarding to the panel.
    Passed(KeyInput),
    /// A bare printable character while the focused panel takes text entry
    /// (browser hosts let the IME/textarea commit it via `Msg::Text`; native
    /// hosts forward the character as text/key without firing shortcuts).
    Text,
    /// Lone modifier, dead key, IME control key, or suppressed by [`ActivationFence`].
    Ignored,
}

impl KeyRoute {
    /// The key to send to the workbench (`Msg::Key`), if any.
    #[must_use]
    pub const fn send(&self) -> Option<&KeyInput> {
        match self {
            Self::Consumed(key) | Self::Passed(key) => Some(key),
            Self::Text | Self::Ignored => None,
        }
    }

    /// Whether the platform must leave the keystroke alone (`preventDefault`).
    #[must_use]
    pub const fn consumed(&self) -> bool {
        matches!(self, Self::Consumed(_))
    }
}

/// Platform-neutral modifier state (compatible with DOM `KeyboardEvent` flags).
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct KeyModifiers {
    #[serde(alias = "ctrl")]
    pub ctrl_key: bool,
    #[serde(alias = "alt")]
    pub alt_key: bool,
    #[serde(alias = "shift")]
    pub shift_key: bool,
    #[serde(alias = "meta")]
    pub meta_key: bool,
}

/// Map platform-neutral modifier flags into `keybinds::Mods` (`Cmd` on Mac, `Win` elsewhere).
#[must_use]
pub fn mods(flags: KeyModifiers, platform: Platform) -> Mods {
    let mut out = Mods::NONE;
    out.set(Mods::CTRL, flags.ctrl_key);
    out.set(Mods::ALT, flags.alt_key);
    out.set(Mods::SHIFT, flags.shift_key);
    let meta = if platform == Platform::Mac {
        Mods::CMD
    } else {
        Mods::WIN
    };
    out.set(meta, flags.meta_key);
    out
}

/// Normalize `key` with `mods` as the workbench key table binds it.
///
/// Platforms often report a lowercase letter with Shift + Ctrl/Cmd; panels bind
/// the uppercase letter for shifted command chords (e.g., redo on `Ctrl+Shift+Z`).
#[must_use]
pub fn chord_key(key: Key, mods: Mods) -> KeyInput {
    match key {
        Key::Char(c)
            if c.is_ascii_lowercase()
                && mods.contains(Mods::SHIFT)
                && mods.intersects(Mods::CTRL | Mods::CMD) =>
        {
            KeyInput::new(Key::Char(c.to_ascii_uppercase()), mods)
        }
        other => KeyInput::new(other, mods),
    }
}

/// Parse a key name (DOM or canonical `keybinds` name) plus modifiers into a [`KeyInput`].
///
/// Returns `None` for lone modifiers, dead keys, IME composition keys, or empty names.
#[must_use]
pub fn chord(key: &str, mods: Mods) -> Option<KeyInput> {
    let named = match key {
        "Shift" | "Control" | "Alt" | "AltGraph" | "Meta" | "OS" | "Super" | "Hyper" | "Fn"
        | "CapsLock" | "Dead" | "Process" | "Compose" | "Unidentified" | "" => return None,
        " " => Key::Char(' '),
        "ContextMenu" => Key::Menu,
        other => Key::from_str(other.strip_prefix("Arrow").unwrap_or(other)).ok()?,
    };
    match named {
        Key::Ignored | Key::Unidentified => None,
        other => Some(chord_key(other, mods)),
    }
}

/// Convert a physical US key position (`KeyboardEvent.code`) to its printed character.
#[must_use]
pub fn positional_key(code: &str) -> Option<String> {
    let one = |rest: &str, ok: fn(&char) -> bool| {
        let mut chars = rest.chars();
        match (chars.next(), chars.next()) {
            (Some(c), None) if ok(&c) => Some(c.to_ascii_lowercase().to_string()),
            _ => None,
        }
    };
    if let Some(letter) = code.strip_prefix("Key") {
        return one(letter, char::is_ascii_uppercase);
    }
    if let Some(digit) = code.strip_prefix("Digit") {
        return one(digit, char::is_ascii_digit);
    }
    let c = match code {
        "Minus" => '-',
        "Equal" => '=',
        "BracketLeft" => '[',
        "BracketRight" => ']',
        "Backslash" => '\\',
        "Semicolon" => ';',
        "Quote" => '\'',
        "Comma" => ',',
        "Period" => '.',
        "Slash" => '/',
        "Backquote" => '`',
        _ => return None,
    };
    Some(c.to_string())
}

/// Resolve a positional Option-modified chord on macOS from its US-layout printed character.
#[must_use]
pub fn positional_char(printed: char, mods: Mods, platform: Platform) -> Option<KeyInput> {
    if platform != Platform::Mac || !mods.contains(Mods::ALT) {
        return None;
    }
    let ch = if mods.contains(Mods::SHIFT) {
        printed.to_ascii_uppercase()
    } else {
        printed
    };
    Some(chord_key(Key::Char(ch), mods))
}

/// Resolve a positional Option-modified chord on macOS from its physical key `code`.
#[must_use]
pub fn positional(code: &str, mods: Mods, platform: Platform) -> Option<KeyInput> {
    (platform == Platform::Mac && mods.contains(Mods::ALT))
        .then(|| positional_key(code))
        .flatten()
        .and_then(|k| k.chars().next())
        .and_then(|c| positional_char(c, mods, platform))
}

/// Whether `input` is a bare printable character (no Ctrl, Alt, Cmd, or Win).
#[must_use]
pub fn is_bare_printable(input: &KeyInput) -> bool {
    matches!(input.key(), Key::Char(_))
        && !input
            .mods()
            .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN)
}

/// Whether the model's currently focused panel accepts direct text entry.
#[must_use]
pub fn text_entry(model: &Model) -> bool {
    model
        .focus()
        .panel
        .as_ref()
        .and_then(|id| model.panel(id))
        .is_some_and(|panel| panel.text_entry())
}

/// Decide how a key-down event routes against `model`.
#[must_use]
pub fn route_key(
    model: &Model,
    reported: Option<KeyInput>,
    positional_input: Option<KeyInput>,
) -> KeyRoute {
    if let Some(pos) = positional_input
        && model.takes_chord(&pos)
    {
        return KeyRoute::Consumed(pos);
    }
    let Some(input) = reported else {
        return KeyRoute::Ignored;
    };
    let focus = model.focus();
    let owner = focus.panel.as_ref();
    let resolved = model.resolve_key_action(&input, owner).is_some();
    if focus.modal || resolved {
        return KeyRoute::Consumed(input);
    }
    if is_bare_printable(&input) && text_entry(model) {
        return KeyRoute::Text;
    }
    let is_chord = input
        .mods()
        .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN);
    if is_chord {
        KeyRoute::Passed(input)
    } else {
        KeyRoute::Consumed(input)
    }
}

/// Snapshot of the focused surface used by [`ActivationFence`] to detect
/// surface transitions across a key-down dispatch.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FocusTarget {
    pub panel: Option<PanelInstanceId>,
    pub kind: Option<PanelKind>,
    pub resource: Option<ResourceRef>,
    pub modal: bool,
}

impl FocusTarget {
    /// Capture the currently focused `(PanelInstanceId, PanelKind, ResourceRef)` and modal state.
    #[must_use]
    pub fn capture(model: &Model) -> Self {
        let focus = model.focus();
        let panel = focus.panel;
        let kind = panel
            .as_ref()
            .and_then(|id| model.panel_kind(id).cloned());
        let resource = panel
            .as_ref()
            .and_then(|id| model.panel(id))
            .and_then(|p| p.binding())
            .map(|b| b.resource);
        Self {
            panel,
            kind,
            resource,
            modal: focus.modal,
        }
    }
}

/// Fences the activation key that switches views or opens a terminal so its
/// key-repeat or trailing text events can NEVER reach the new target or child
/// PTY (`T03.4`, `T04`, `A03`, `A34`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ActivationFence {
    latched: Option<KeyInput>,
}

impl ActivationFence {
    #[must_use]
    pub const fn new() -> Self {
        Self { latched: None }
    }

    /// Whether an activation key is currently fenced.
    #[must_use]
    pub const fn is_latched(&self) -> bool {
        self.latched.is_some()
    }

    /// The currently latched activation key, if any.
    #[must_use]
    pub const fn latched_key(&self) -> Option<&KeyInput> {
        self.latched.as_ref()
    }

    /// Clear any active fence (for example on explicit pointer focus change).
    pub fn clear(&mut self) {
        self.latched = None;
    }

    /// Inspect a key-down before dispatch.
    ///
    /// Returns `true` when `input` matches the latched activation key and must
    /// be suppressed. A distinct key clears the latch and is allowed through.
    pub fn check_key_down(&mut self, input: &KeyInput) -> bool {
        self.check_pair(Some(input), None)
    }

    /// Inspect a `(reported, positional)` key-down pair before dispatch
    /// (`T03.4`, `T04`, `A03`, `A34`).
    ///
    /// Matches the latched key against either `reported` or `positional` so
    /// macOS Option/dead-key chords (where `route_key` latched `positional`
    /// while `reported` is a composed glyph like `'ß'` or `None` for `"Dead"`)
    /// stay fenced across repeated key-downs. A distinct key clears the latch
    /// and is allowed through.
    pub fn check_pair(
        &mut self,
        reported: Option<&KeyInput>,
        positional: Option<&KeyInput>,
    ) -> bool {
        if reported.is_none() && positional.is_none() {
            return false;
        }
        match &self.latched {
            Some(latched) if reported == Some(latched) || positional == Some(latched) => true,
            Some(_) => {
                self.latched = None;
                false
            }
            None => false,
        }
    }

    /// Inspect a key-down when the host reports whether the OS event is a key-repeat.
    ///
    /// A repeat of the latched activation key is always suppressed. A non-repeat
    /// press of a distinct key (or a fresh non-repeat press on a host that does
    /// not deliver key-up events) clears the latch and is allowed through.
    pub fn check_key_down_with_repeat(&mut self, input: &KeyInput, is_repeat: bool) -> bool {
        self.check_pair_with_repeat(Some(input), None, is_repeat)
    }

    /// Inspect a `(reported, positional)` key-down pair when the host reports
    /// whether the OS event is a key-repeat (`T03.4`, `T04`, `A03`, `A34`).
    ///
    /// Matches the latched key against either `reported` or `positional` before
    /// clearing, so macOS Option/dead-key chord repeats never bypass the fence.
    pub fn check_pair_with_repeat(
        &mut self,
        reported: Option<&KeyInput>,
        positional: Option<&KeyInput>,
        is_repeat: bool,
    ) -> bool {
        if reported.is_none() && positional.is_none() {
            return false;
        }
        match &self.latched {
            Some(latched)
                if is_repeat && (reported == Some(latched) || positional == Some(latched)) =>
            {
                true
            }
            Some(_) => {
                self.latched = None;
                false
            }
            None => false,
        }
    }

    /// Release the latch on key-up (if `input` is `None` or matches the latched key).
    pub fn on_key_up(&mut self, input: Option<&KeyInput>) {
        self.check_pair_up(input, None);
    }

    /// Release the latch on key-up when either `reported` or `positional`
    /// matches the latched key, or when both are `None` (unspecified or
    /// modifier key-up).
    pub fn check_pair_up(
        &mut self,
        reported: Option<&KeyInput>,
        positional: Option<&KeyInput>,
    ) {
        match (reported, positional, &self.latched) {
            (None, None, _) => self.latched = None,
            (r, p, Some(latched)) if r == Some(latched) || p == Some(latched) => {
                self.latched = None;
            }
            _ => {}
        }
    }

    /// Inspect a trailing `Msg::Text` commit.
    ///
    /// Returns `true` when `text` matches the latched activation key's character
    /// or newline (stray text from the same activation) and must be suppressed.
    /// Distinct text clears the latch and is allowed through immediately.
    pub fn check_text(&mut self, text: &str) -> bool {
        let Some(latched) = &self.latched else {
            return false;
        };
        let matches_activation = match latched.key() {
            Key::Char(c) => text.len() == c.len_utf8() && text.starts_with(c),
            Key::Enter => matches!(text, "\n" | "\r" | "\r\n"),
            Key::Tab => text == "\t",
            _ => false,
        };
        if matches_activation {
            true
        } else {
            self.latched = None;
            false
        }
    }

    /// Arm the fence directly for `key` (for example after dismissing a modal
    /// confirmation prompt so its key-repeat/stray text cannot reach the
    /// restored recipient).
    pub fn latch(&mut self, key: KeyInput) {
        self.latched = Some(key);
    }

    /// Record whether dispatching `key` changed the active surface/panel.
    ///
    /// When `(panel, kind, resource, modal)` changes, latches `key` so trailing
    /// key repeats and stray text from that activation cannot reach the new surface.
    pub fn observe_transition(
        &mut self,
        key: KeyInput,
        before: &FocusTarget,
        after: &FocusTarget,
    ) -> bool {
        if before != after {
            self.latched = Some(key);
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activation_fence_suppresses_repeat_and_stray_text_until_keyup_or_distinct_key() {
        let mut fence = ActivationFence::new();
        let before = FocusTarget {
            panel: Some(PanelInstanceId::new("p1")),
            kind: Some(PanelKind::new("files")),
            resource: None,
            modal: false,
        };
        let after = FocusTarget {
            panel: Some(PanelInstanceId::new("p2")),
            kind: Some(PanelKind::new("shell")),
            resource: Some(ResourceRef::Terminal {
                workspace: "w".into(),
                session: "s1".into(),
            }),
            modal: false,
        };

        let enter = KeyInput::new(Key::Enter, Mods::NONE);
        assert!(fence.observe_transition(enter, &before, &after));
        assert!(fence.is_latched());

        // Repeat Enter and stray newline from the same activation are suppressed.
        assert!(fence.check_key_down(&enter));
        assert!(fence.check_text("\n"));
        assert!(fence.check_text("\r"));
        assert!(fence.is_latched());

        // Key-up releases the fence so a subsequent intentional Enter passes.
        fence.on_key_up(Some(&enter));
        assert!(!fence.is_latched());
        assert!(!fence.check_key_down(&enter));

        // Re-latch with a character shortcut 't' that opens a terminal.
        let t_key = KeyInput::new(Key::Char('t'), Mods::NONE);
        assert!(fence.observe_transition(t_key, &before, &after));
        assert!(fence.check_text("t"));
        assert!(fence.check_key_down(&t_key));

        // A distinct key 'h' immediately clears the fence and passes through.
        let h_key = KeyInput::new(Key::Char('h'), Mods::NONE);
        assert!(!fence.check_key_down(&h_key));
        assert!(!fence.is_latched());
    }

    #[test]
    fn activation_fence_pair_checks_macos_option_and_dead_key_positional_chords() {
        let mut fence = ActivationFence::new();
        let before = FocusTarget {
            panel: Some(PanelInstanceId::new("p1")),
            kind: Some(PanelKind::new("files")),
            resource: None,
            modal: false,
        };
        let after = FocusTarget {
            panel: Some(PanelInstanceId::new("p2")),
            kind: Some(PanelKind::new("shell")),
            resource: Some(ResourceRef::Terminal {
                workspace: "w".into(),
                session: "s1".into(),
            }),
            modal: false,
        };

        // macOS Cmd+Option+S: reported is 'ß'+CMD|ALT, positional is 's'+CMD|ALT.
        let reported_s = KeyInput::new(Key::Char('ß'), Mods::CMD | Mods::ALT);
        let positional_s = KeyInput::new(Key::Char('s'), Mods::CMD | Mods::ALT);
        assert!(fence.observe_transition(positional_s, &before, &after));

        // Repeat matches positional without clearing the latch.
        assert!(fence.check_pair_with_repeat(Some(&reported_s), Some(&positional_s), true));
        assert!(fence.is_latched());
        assert!(fence.check_pair(Some(&reported_s), Some(&positional_s)));
        assert!(fence.is_latched());

        // Lone modifier (None, None) key-down does not clear the latch.
        assert!(!fence.check_pair_with_repeat(None, None, true));
        assert!(fence.is_latched());

        // Unrelated key-up does not release the latch.
        let other = KeyInput::new(Key::Char('x'), Mods::NONE);
        fence.check_pair_up(Some(&other), None);
        assert!(fence.is_latched());

        // Matching pair key-up releases the latch via positional.
        fence.check_pair_up(Some(&reported_s), Some(&positional_s));
        assert!(!fence.is_latched());

        // macOS Cmd+Option+E: reported is None (DOM "Dead"), positional is 'e'+CMD|ALT.
        let positional_e = KeyInput::new(Key::Char('e'), Mods::CMD | Mods::ALT);
        assert!(fence.observe_transition(positional_e, &before, &after));
        assert!(fence.check_pair_with_repeat(None, Some(&positional_e), true));
        assert!(fence.is_latched());
        assert!(fence.check_pair(None, Some(&positional_e)));
        assert!(fence.is_latched());

        // Matching dead-key pair key-up releases via positional.
        fence.check_pair_up(None, Some(&positional_e));
        assert!(!fence.is_latched());

        // Fresh non-repeat press clears the latch even without key-up.
        assert!(fence.observe_transition(positional_e, &before, &after));
        assert!(!fence.check_pair_with_repeat(None, Some(&positional_e), false));
        assert!(!fence.is_latched());
    }
}
