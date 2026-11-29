//! The immersive workspace through the root's public API: the chrome message,
//! pane controls by pointer and by semantic action, a seam grabbed from the
//! page, and the geometry the page layers read.

use keybinds::Mods;
use ratatui::layout::Rect;
use theorem_workbench_core::geometry::{layout_geometry, parse_path};
use theorem_workbench_core::ids::{ActionId, Actor};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::Capabilities;
use theorem_workbench_core::semantics::Role;
use theorem_workbench_core::{
    Button, DockMsg, Model, Msg, PanelFactories, Pointer, PointerKind, builtin, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, PaneControl, Preset};

fn immersive() -> Model {
    let registry = builtin::registry();
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::AgentCentered);
    let mut m = Model::new(
        registry,
        PanelFactories::new(),
        keys,
        Capabilities::of([]),
        dock,
    );
    update(
        &mut m,
        Msg::Resize {
            area: Rect::new(0, 0, 200, 50),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    update(&mut m, Msg::Immersive(true));
    m
}

fn press(m: &mut Model, kind: PointerKind, x: u16, y: u16) {
    update(
        m,
        Msg::Pointer(Pointer {
            kind,
            x,
            y,
            mods: Mods::NONE,
            clicks: 1,
        }),
    );
}

fn control(m: &Model, which: PaneControl) -> (u16, u16) {
    let frame = m.frame().expect("solved");
    let group = frame
        .groups
        .iter()
        .find(|g| g.focused)
        .expect("a focused pane");
    let c = group
        .controls
        .iter()
        .find(|c| c.control == which)
        .expect("the control is laid out");
    (c.rect.x, c.rect.y)
}

#[test]
fn immersive_sets_the_chrome_and_back() {
    let mut m = immersive();
    let cfg = *m.dock().config();
    assert_eq!(
        (cfg.gutter_cols, cfg.gutter_rows, cfg.pane_controls),
        (1, 0, true)
    );
    assert!(
        m.frame()
            .unwrap()
            .groups
            .iter()
            .all(|g| !g.controls.is_empty())
    );
    update(&mut m, Msg::Immersive(false));
    let cfg = *m.dock().config();
    assert_eq!(
        (cfg.gutter_cols, cfg.gutter_rows, cfg.pane_controls),
        (1, 1, false)
    );
}

#[test]
fn split_controls_add_a_focused_pane_the_picker_fills() {
    let mut m = immersive();
    let before = m.frame().unwrap().groups.len();
    let (x, y) = control(&m, PaneControl::SplitRight);
    press(&mut m, PointerKind::Down(Button::Left), x, y);
    press(&mut m, PointerKind::Up(Button::Left), x, y);
    let frame = m.frame().unwrap();
    assert_eq!(
        frame.groups.len(),
        before + 1,
        "a new pane beside the old one"
    );
    let focused = frame.groups.iter().find(|g| g.focused).unwrap();
    // The picker opened into the new, empty pane that the person asked for.
    let tabs = m.dock().group(focused.id).unwrap().tabs();
    assert_eq!(tabs.len(), 1);
    assert_eq!(tabs[0].kind.name.as_str(), "picker");

    // Split down from there: stacked panes meet with no row between them.
    let (x, y) = control(&m, PaneControl::SplitDown);
    press(&mut m, PointerKind::Down(Button::Left), x, y);
    press(&mut m, PointerKind::Up(Button::Left), x, y);
    let frame = m.frame().unwrap();
    let stacked = frame
        .splitters
        .iter()
        .find(|s| s.direction == ratatui::layout::Direction::Vertical)
        .expect("a stacked split");
    assert_eq!(stacked.rect.height, 0);
}

#[test]
fn maximize_toggles_from_its_control() {
    let mut m = immersive();
    let (x, y) = control(&m, PaneControl::Maximize);
    press(&mut m, PointerKind::Down(Button::Left), x, y);
    let focused = m.dock().focused();
    assert_eq!(m.dock().maximized(), Some(focused));
    let (x, y) = control(&m, PaneControl::Maximize);
    press(&mut m, PointerKind::Down(Button::Left), x, y);
    assert_eq!(m.dock().maximized(), None);
}

#[test]
fn pane_controls_are_semantic_buttons_an_agent_can_press() {
    let mut m = immersive();
    let tree = semantics(&m);
    let group = m.dock().focused().raw();
    let bar = tree
        .nodes
        .iter()
        .find(|n| n.id.as_str() == format!("pane:{group}"))
        .expect("a pane controls toolbar");
    assert_eq!(bar.role, Role::Toolbar);
    let maximize = tree
        .nodes
        .iter()
        .find(|n| n.id.as_str() == format!("pane:{group}:maximize"))
        .unwrap();
    assert_eq!(maximize.role, Role::Button);
    assert_eq!(maximize.name, "Maximize");
    let action = maximize.actions[0].id.clone();
    update(
        &mut m,
        Msg::Action {
            id: action.clone(),
            actor: Actor::Agent {
                run_id: "run-1".into(),
            },
        },
    );
    assert_eq!(m.dock().maximized().map(|g| g.raw()), Some(group));
    let tree = semantics(&m);
    let restore = tree
        .nodes
        .iter()
        .find(|n| n.id.as_str() == format!("pane:{group}:maximize"))
        .unwrap();
    assert_eq!(restore.name, "Restore");
    // An unknown pane is refused, not aimed at another.
    let before = m.dock().maximized();
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("pane.maximize.9999"),
            actor: Actor::Human,
        },
    );
    assert_eq!(m.dock().maximized(), before);
}

#[test]
fn a_seam_grabbed_from_the_page_follows_the_pointer() {
    let mut m = immersive();
    let focused = m.dock().focused();
    update(
        &mut m,
        Msg::Dock(DockMsg::Split {
            group: focused,
            side: theorem_workbench_dock::NavDirection::Down,
        }),
    );
    let s = m
        .frame()
        .unwrap()
        .splitters
        .iter()
        .find(|s| s.direction == ratatui::layout::Direction::Vertical)
        .cloned()
        .expect("stacked");
    update(&mut m, Msg::Dock(DockMsg::GrabSplitter(s.path.clone())));
    press(&mut m, PointerKind::Move, s.rect.x + 3, s.rect.y + 5);
    press(
        &mut m,
        PointerKind::Up(Button::Left),
        s.rect.x + 3,
        s.rect.y + 5,
    );
    let after = m
        .frame()
        .unwrap()
        .splitters
        .iter()
        .find(|t| t.path == s.path)
        .cloned()
        .unwrap();
    assert_eq!(after.first_len, s.first_len + 5);
    // Released: a later move drags nothing.
    press(&mut m, PointerKind::Move, s.rect.x + 3, s.rect.y + 9);
    assert_eq!(
        m.frame()
            .unwrap()
            .splitters
            .iter()
            .find(|t| t.path == s.path)
            .unwrap()
            .first_len,
        after.first_len
    );
}

#[test]
fn geometry_names_the_panes_and_seams_the_view_drew() {
    let mut m = immersive();
    let focused = m.dock().focused();
    update(
        &mut m,
        Msg::Dock(DockMsg::Split {
            group: focused,
            side: theorem_workbench_dock::NavDirection::Right,
        }),
    );
    let g = layout_geometry(&m).expect("measured");
    assert!(g.immersive);
    assert_eq!(g.presentation, "tiled");
    assert_eq!(g.panes.len(), m.frame().unwrap().groups.len());
    assert_eq!(g.panes.iter().filter(|p| p.focused).count(), 1);
    let picker = g
        .panes
        .iter()
        .find(|p| p.focused)
        .unwrap()
        .panel
        .as_ref()
        .unwrap();
    assert_eq!(picker.kind, "picker");
    for s in &g.splitters {
        let path = parse_path(&s.path).unwrap();
        assert!(m.frame().unwrap().splitters.iter().any(|f| f.path == path));
        assert!(matches!(s.axis, "columns" | "rows"));
    }
    assert_eq!(parse_path("01x"), None);
}
