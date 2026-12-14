//! What every host of the Theo workbench shares.
//!
//! The workbench core is a model and an update function; a host (the web page's
//! wasm root, Platinum's GPUI pane) reads its platform's events into messages and
//! draws the model with colours. Two decisions sit between the platform and the
//! core and must come out the same in every host:
//!
//! - [`palette`]: the terminal's colour roles, and the one derivation of the
//!   sixteen ANSI colours, the core's style roles and the process pane's VT
//!   colours from them. A host fills the roles from its own theme.
//! - [`keys`]: where a keystroke goes (the workbench, the platform, or the text
//!   path), and the chord a platform's key event becomes.

pub mod keys;
pub mod palette;

pub use keys::{KeyRoute, chord, is_bare_printable, mods, positional, route_key, text_entry};
pub use palette::{Palette, SLATE, ansi_of, mix, process_palette, theme_of};

#[cfg(test)]
mod tests {
    use super::*;
    use keybinds::{Key, KeyInput, Mods};
    use ratatui::layout::Rect;
    use ratatui::style::{Color, Modifier, Style};
    use theorem_workbench_core::keys::{KeyTable, Overrides, Platform, parse_chord};
    use theorem_workbench_core::registry::Capabilities;
    use theorem_workbench_core::{Model, Msg, PanelFactories, builtin, update};
    use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};

    // --- palette ------------------------------------------------------------------------

    #[test]
    fn an_empty_document_is_the_slate_and_a_role_sent_replaces_only_itself() {
        let empty: Palette = serde_json::from_str("{}").expect("an empty palette reads");
        assert_eq!(empty, SLATE);
        let one: Palette =
            serde_json::from_str(r##"{"error":"#ff0000"}"##).expect("one role reads");
        assert_eq!(one.error, Color::Rgb(0xff, 0, 0));
        assert_eq!(
            Palette {
                error: SLATE.error,
                ..one
            },
            SLATE
        );
    }

    #[test]
    fn the_ansi_colours_take_the_roles_and_the_bright_eight_are_lifted_toward_bright() {
        let p = Palette {
            deep: Color::Rgb(1, 2, 3),
            error: Color::Rgb(200, 0, 0),
            ink: Color::Rgb(180, 180, 180),
            bright: Color::Rgb(255, 255, 255),
            muted: Color::Rgb(90, 90, 90),
            ansi: [None; 16],
            ..SLATE
        };
        let ansi = ansi_of(&p);
        assert_eq!(ansi[0], p.deep, "black is the deep surface");
        assert_eq!(ansi[1], p.error, "red is the error colour");
        assert_eq!(ansi[7], p.ink, "white is the text");
        assert_eq!(ansi[8], p.muted, "bright black is muted");
        assert_eq!(ansi[15], p.bright, "bright white is the bright text");
        // A third of the way from (200, 0, 0) to (255, 255, 255).
        assert_eq!(ansi[9], Color::Rgb(218, 85, 85));
        assert_ne!(ansi[9], ansi[1], "bright red is told from red");
    }

    #[test]
    fn a_colour_the_person_set_wins_over_the_derived_one() {
        let mut p = SLATE;
        p.ansi[4] = Some(Color::Rgb(9, 9, 9));
        let ansi = ansi_of(&p);
        assert_eq!(ansi[4], Color::Rgb(9, 9, 9));
        assert_eq!(ansi[3], ansi_of(&SLATE)[3], "the others stay derived");
    }

    #[test]
    fn mix_carries_rgb_and_leaves_a_named_colour() {
        let (a, b) = (Color::Rgb(0, 0, 0), Color::Rgb(255, 255, 255));
        assert_eq!(mix(a, b, 0.0), a);
        assert_eq!(mix(a, b, 1.0), b);
        assert_eq!(mix(Color::Red, b, 0.5), Color::Red);
    }

    #[test]
    fn the_core_theme_and_the_process_colours_read_the_same_roles() {
        let p = Palette {
            ink: Color::Rgb(10, 20, 30),
            bg: Color::Rgb(40, 50, 60),
            selection: Color::Rgb(70, 80, 90),
            mark: Color::Rgb(100, 110, 120),
            ..SLATE
        };
        let theme = theme_of(&p);
        let vt = process_palette(&p);
        assert_eq!(theme.ansi, ansi_of(&p));
        assert_eq!(vt.ansi, ansi_of(&p));
        assert_eq!((vt.fg, vt.bg), (p.ink, p.bg));
        assert_eq!(vt.selection, Style::new().bg(p.selection));
        assert_eq!(
            vt.search_current,
            Style::new()
                .fg(p.mark)
                .add_modifier(Modifier::BOLD | Modifier::UNDERLINED)
        );
        // A different theme is a different terminal: nothing is fixed at construction.
        let other = Palette {
            ink: Color::Rgb(1, 1, 1),
            ..p
        };
        assert_ne!(process_palette(&other).fg, vt.fg);
        assert_ne!(theme_of(&other).ansi[7], theme.ansi[7]);
    }

    // --- keys ---------------------------------------------------------------------------

    fn model() -> Model {
        let registry = builtin::registry();
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::Default);
        let mut m = Model::new(
            registry,
            PanelFactories::new(),
            keys,
            Capabilities::of(["files"]),
            dock,
        );
        update(
            &mut m,
            Msg::Resize {
                area: Rect::new(0, 0, 200, 50),
                metrics: CellMetrics::new(8.0, 16.0),
            },
        );
        m
    }

    fn input(key: Key, mods: Mods) -> KeyInput {
        KeyInput::new(key, mods)
    }

    #[test]
    fn a_bound_chord_is_consumed_and_an_unbound_command_chord_is_passed() {
        let m = model();
        let bound = parse_chord("Mod+Alt+E", Platform::Other).expect("the chord parses");
        assert_eq!(
            route_key(&m, Some(bound), None),
            KeyRoute::Consumed(bound)
        );
        // Ctrl+Q is bound to nothing: the workbench sees it and the platform keeps it.
        let copy = input(Key::Char('q'), Mods::CTRL);
        let route = route_key(&m, Some(copy), None);
        assert_eq!(route, KeyRoute::Passed(copy));
        assert_eq!(route.send(), Some(&copy));
        assert!(!route.consumed());
    }

    #[test]
    fn navigation_is_consumed_and_no_key_is_ignored() {
        let m = model();
        let up = input(Key::Up, Mods::NONE);
        assert_eq!(
            route_key(&m, Some(up), None),
            KeyRoute::Consumed(up)
        );
        assert_eq!(route_key(&m, None, None), KeyRoute::Ignored);
        assert_eq!(KeyRoute::Ignored.send(), None);
    }

    #[test]
    fn a_positional_chord_wins_only_when_the_workbench_takes_it() {
        let m = model();
        let meant = parse_chord("Mod+Alt+E", Platform::Other).expect("the chord parses");
        let typed = input(Key::Char('é'), Mods::NONE);
        assert_eq!(
            route_key(&m, Some(typed), Some(meant)),
            KeyRoute::Consumed(meant)
        );
        // A positional chord nothing binds leaves the reported key its usual way.
        let unbound = input(Key::Char('j'), Mods::CTRL | Mods::ALT);
        assert_eq!(
            route_key(&m, Some(typed), Some(unbound)),
            KeyRoute::Consumed(typed),
        );
    }

    #[test]
    fn the_modifiers_name_meta_by_platform() {
        assert_eq!(mods(false, false, false, true, Platform::Mac), Mods::CMD);
        assert_eq!(mods(false, false, false, true, Platform::Other), Mods::WIN);
        assert_eq!(
            mods(true, true, true, false, Platform::Mac),
            Mods::CTRL | Mods::ALT | Mods::SHIFT
        );
    }

    #[test]
    fn shift_with_a_command_key_is_the_capital() {
        let redo = chord(Key::Char('z'), Mods::CMD | Mods::SHIFT);
        assert_eq!(redo.key(), Key::Char('Z'));
        assert_eq!(chord(Key::Char('z'), Mods::SHIFT).key(), Key::Char('z'));
        assert_eq!(chord(Key::Char('z'), Mods::CMD).key(), Key::Char('z'));
    }

    #[test]
    fn the_position_counts_only_with_option_on_a_mac() {
        let alt = Mods::ALT | Mods::CMD;
        assert_eq!(
            positional('t', alt, Platform::Mac),
            Some(input(Key::Char('t'), alt))
        );
        assert_eq!(
            positional('f', alt | Mods::SHIFT, Platform::Mac),
            Some(input(Key::Char('F'), alt | Mods::SHIFT))
        );
        assert_eq!(positional('t', alt, Platform::Other), None);
        assert_eq!(positional('t', Mods::CMD, Platform::Mac), None);
    }
}
