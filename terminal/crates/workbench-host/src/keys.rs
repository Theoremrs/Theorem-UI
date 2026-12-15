//! Where a keystroke goes: to the workbench, to the platform, or to both, and
//! the chords a platform's event becomes. Each host reads its own events (a DOM
//! `KeyboardEvent`, a GPUI `Keystroke`) into [`KeyInput`]s; what happens to them
//! from there is decided here, once, for every host.

use keybinds::{Key, KeyInput, Mods};
use theorem_workbench_core::Model;
use theorem_workbench_core::keys::{Platform, active_contexts};

/// What a host does with one keystroke, as [`route_key`] decides it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyRoute {
    /// Send it to the workbench (`Msg::Key`), and nothing else: the platform
    /// must not act on it as well.
    Consumed(KeyInput),
    /// Send it to the workbench, and let the platform act on it too: a Ctrl,
    /// Alt or Cmd chord the workbench has no binding for, so the platform keeps
    /// its copy, paste, reload and zoom.
    Passed(KeyInput),
    /// A printable key while the focused panel takes text: it is not sent as a
    /// key. The host delivers what it typed as text (`Msg::Text`), so input
    /// methods and dead keys compose before anything reaches the panel.
    Text,
    /// No input of its own (a lone modifier, a dead key).
    Ignored,
}

impl KeyRoute {
    /// The key to send to the workbench, if any.
    pub fn send(&self) -> Option<&KeyInput> {
        match self {
            Self::Consumed(key) | Self::Passed(key) => Some(key),
            Self::Text | Self::Ignored => None,
        }
    }

    /// Whether the platform must leave the keystroke alone (`preventDefault`).
    pub fn consumed(&self) -> bool {
        matches!(self, Self::Consumed(_))
    }
}

/// Where a keystroke goes. `reported` is the key as the platform reports it;
/// `positional` is the chord by the key's position, which a host gives only
/// where the reported key is not what the person meant (Option on a Mac).
///
/// - A positional chord the workbench acts on wins, consumed; otherwise the
///   reported key goes its usual way, so Option still types its characters
///   (é, ß) into a panel that binds nothing to them.
/// - An open picker or dialog, or a chord in the key table: consumed.
/// - A bare printable key while the focused panel takes text: [`KeyRoute::Text`].
/// - Any other key is sent. Navigation and editing keys are consumed; an
///   unresolved Ctrl, Alt or Cmd chord is passed.
pub fn route_key(
    model: &Model,
    reported: Option<KeyInput>,
    positional: Option<KeyInput>,
) -> KeyRoute {
    if let Some(chord) = positional
        && model.takes_chord(&chord)
    {
        return KeyRoute::Consumed(chord);
    }
    let Some(input) = reported else {
        return KeyRoute::Ignored;
    };
    let focus = model.focus();
    let kind = focus.panel.as_ref().and_then(|id| {
        model
            .panel_ids()
            .find(|(p, _)| *p == id)
            .map(|(_, kind)| kind.clone())
    });
    let text_entry = text_entry(model);
    let resolved = model
        .keys()
        .resolve(&input, &active_contexts(kind.as_ref(), text_entry))
        .is_some();
    if focus.modal || resolved {
        return KeyRoute::Consumed(input);
    }
    if is_bare_printable(&input) && text_entry {
        return KeyRoute::Text;
    }
    if input
        .mods()
        .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN)
    {
        KeyRoute::Passed(input)
    } else {
        KeyRoute::Consumed(input)
    }
}

/// Whether the focused panel takes typed text now.
pub fn text_entry(model: &Model) -> bool {
    model
        .focus()
        .panel
        .as_ref()
        .and_then(|id| model.panel(id))
        .is_some_and(|panel| panel.text_entry())
}

/// A key that types a character and holds no command modifier.
pub fn is_bare_printable(input: &KeyInput) -> bool {
    matches!(input.key(), Key::Char(_))
        && !input
            .mods()
            .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN)
}

/// The modifiers as `keybinds` names them. It tells Cmd from Win; a platform
/// that says only Meta (the DOM) or Platform (GPUI) has it named here.
pub fn mods(control: bool, alt: bool, shift: bool, meta: bool, platform: Platform) -> Mods {
    let mut mods = Mods::NONE;
    mods.set(Mods::CTRL, control);
    mods.set(Mods::ALT, alt);
    mods.set(Mods::SHIFT, shift);
    let meta_is = if platform == Platform::Mac {
        Mods::CMD
    } else {
        Mods::WIN
    };
    mods.set(meta_is, meta);
    mods
}

/// `key` with `mods` as the key table binds it. A platform drops Shift from a
/// character key it reports in lower case, so a lowercase `z` with Shift and a
/// command key would reach a panel as plain undo: the upper-case letter says
/// redo.
pub fn chord(key: Key, mods: Mods) -> KeyInput {
    match key {
        Key::Char(c)
            if c.is_ascii_lowercase()
                && mods.contains(Mods::SHIFT)
                && mods.intersects(Mods::CTRL | Mods::CMD) =>
        {
            KeyInput::new(Key::Char(c.to_ascii_uppercase()), mods)
        }
        key => KeyInput::new(key, mods),
    }
}

/// The chord by the key's position, `printed` being the character printed on it
/// in the US layout the chords are written in. Only on a Mac with Option held:
/// there Option turns the reported key into another character (Option+T is
/// `†`), and the chord a person meant is found by where the key is. A shifted
/// letter is its capital, as the panels bind it.
pub fn positional(printed: char, mods: Mods, platform: Platform) -> Option<KeyInput> {
    if platform != Platform::Mac || !mods.contains(Mods::ALT) {
        return None;
    }
    let printed = if mods.contains(Mods::SHIFT) {
        printed.to_ascii_uppercase()
    } else {
        printed
    };
    Some(chord(Key::Char(printed), mods))
}
