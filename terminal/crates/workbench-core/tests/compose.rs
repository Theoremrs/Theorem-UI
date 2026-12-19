//! Composing the workspace by pointer and by name (SPEC-THEOREM-IMMERSIVE-
//! AGENT-WORKSPACE-1.0 §5.1): a tab carried into another pane or to one of
//! its sides, and a tab given the person's own name, which the layout keeps.

use keybinds::{Key, KeyInput, Mods};
use ratatui::layout::Rect;
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::Capabilities;
use theorem_workbench_core::{
    Button, DockMsg, Model, Msg, Notice, PanelFactories, Pointer, PointerKind, TabDrop, builtin,
    update,
};
use theorem_workbench_dock::{
    CellMetrics, Dock, DockConfig, GroupId, NavDirection, OpenAt, PanelId, PanelKind, Preset, Tab,
};

/// Main holds two tabs, tools one.
fn composed() -> (Model, GroupId, GroupId) {
    let registry = builtin::registry();
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let (mut dock, _) = Dock::from_preset(DockConfig::default(), Preset::AgentCentered);
    let main = dock.focused();
    let kind = PanelKind::new("notes", 1);
    dock.open_panel(Tab::new("a", kind.clone(), "Alpha"), OpenAt::Group(main))
        .unwrap();
    dock.open_panel(Tab::new("b", kind.clone(), "Beta"), OpenAt::Group(main))
        .unwrap();
    let tools = dock
        .group_ids()
        .into_iter()
        .find(|g| *g != main && !dock.group(*g).unwrap().is_hidden())
        .expect("a tools pane");
    dock.open_panel(Tab::new("c", kind, "Gamma"), OpenAt::Group(tools))
        .unwrap();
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
    (m, main, tools)
}

fn pointer(m: &mut Model, kind: PointerKind, (x, y): (u16, u16), clicks: u8) {
    update(
        m,
        Msg::Pointer(Pointer {
            kind,
            x,
            y,
            mods: Mods::NONE,
            clicks,
        }),
    );
}

fn tab_at(m: &Model, panel: &str) -> (u16, u16) {
    let frame = m.frame().expect("solved");
    let tab = frame
        .groups
        .iter()
        .flat_map(|g| g.tabs.iter())
        .find(|t| t.panel.0 == panel)
        .expect("the tab is drawn");
    (tab.rect.x + 1, tab.rect.y)
}

fn body(m: &Model, group: GroupId) -> Rect {
    m.frame().unwrap().group(group).unwrap().rect
}

/// Press `panel`'s tab, travel to `to` (past the first cell), let go there.
fn carry(m: &mut Model, panel: &str, to: (u16, u16)) {
    let from = tab_at(m, panel);
    pointer(m, PointerKind::Down(Button::Left), from, 1);
    pointer(m, PointerKind::Move, (from.0 + 3, from.1 + 1), 1);
    pointer(m, PointerKind::Move, to, 1);
    pointer(m, PointerKind::Up(Button::Left), to, 1);
}

fn group_of(m: &Model, panel: &str) -> GroupId {
    m.dock()
        .find_panel(&PanelId::from(panel))
        .expect("the tab is open")
}

#[test]
fn a_tab_carried_onto_another_panes_tabs_joins_them() {
    let (mut m, _, tools) = composed();
    let strip = m.frame().unwrap().group(tools).unwrap().tab_strip;
    carry(&mut m, "a", (strip.x + strip.width - 2, strip.y));
    assert_eq!(group_of(&m, "a"), tools);
    assert_eq!(m.focus().panel, Some(PanelInstanceId::new("a")));
}

#[test]
fn a_tab_carried_to_a_panes_side_becomes_a_new_pane_there() {
    let (mut m, main, tools) = composed();
    let before = m.dock().group_ids().len();
    let r = body(&m, tools);
    // The outer quarter of the tools pane's bottom.
    let to = (r.x + r.width / 2, r.y + r.height - 2);
    let from = tab_at(&m, "b");
    pointer(&mut m, PointerKind::Down(Button::Left), from, 1);
    pointer(&mut m, PointerKind::Move, to, 1);
    // While carried, the core says where it would land and which cells it takes.
    let (drop, cells) = m.tab_drop().expect("a drop target while carried");
    assert_eq!(drop, TabDrop::Split(tools, NavDirection::Down));
    assert_eq!(cells.y, r.y + r.height / 2);
    pointer(&mut m, PointerKind::Up(Button::Left), to, 1);
    assert!(m.tab_drop().is_none());
    let landed = group_of(&m, "b");
    assert_ne!(landed, main);
    assert_ne!(landed, tools);
    assert_eq!(m.dock().group_ids().len(), before + 1);
    // Below the tools pane, the same width.
    let new = body(&m, landed);
    let tools_now = body(&m, tools);
    assert!(
        new.y > tools_now.y && new.x == tools_now.x,
        "{new:?} {tools_now:?}"
    );
}

#[test]
fn a_press_that_never_travels_moves_nothing() {
    let (mut m, main, _) = composed();
    let at = tab_at(&m, "a");
    pointer(&mut m, PointerKind::Down(Button::Left), at, 1);
    pointer(&mut m, PointerKind::Up(Button::Left), at, 1);
    assert_eq!(group_of(&m, "a"), main);
    assert!(m.tab_drop().is_none());
}

fn label(m: &Model, panel: &str) -> String {
    let registered = m
        .dock()
        .tab_title(&PanelId::from(panel))
        .unwrap()
        .to_owned();
    m.tab_label(&PanelInstanceId::new(panel), &registered).title
}

fn type_text(m: &mut Model, text: &str) {
    for c in text.chars() {
        update(m, Msg::Key(KeyInput::new(Key::Char(c), Mods::NONE)));
    }
}

fn key(m: &mut Model, k: Key) {
    update(m, Msg::Key(KeyInput::new(k, Mods::NONE)));
}

fn clear_entry(m: &mut Model) {
    for _ in 0..40 {
        key(m, Key::Backspace);
    }
}

#[test]
fn a_double_press_on_a_tab_names_it_and_the_layout_keeps_the_name() {
    let (mut m, _, _) = composed();
    let at = tab_at(&m, "c");
    pointer(&mut m, PointerKind::Down(Button::Left), at, 1);
    pointer(&mut m, PointerKind::Up(Button::Left), at, 1);
    pointer(&mut m, PointerKind::Down(Button::Left), at, 2);
    pointer(&mut m, PointerKind::Up(Button::Left), at, 2);
    // The entry starts from what the tab shows.
    assert_eq!(m.picker().filter(), "Gamma");
    clear_entry(&mut m);
    type_text(&mut m, "build watch");
    key(&mut m, Key::Enter);
    assert_eq!(label(&m, "c"), "build watch");
    // Saved with the layout, and restored from it.
    let doc = m.document();
    assert!(
        doc.to_string().contains("\"name\":\"build watch\""),
        "{doc}"
    );
    let (mut again, _, _) = composed();
    again.restore(doc).expect("restores");
    assert_eq!(label(&again, "c"), "build watch");
}

#[test]
fn naming_a_tab_by_its_action_and_an_empty_name_gives_its_own_title_back() {
    let (mut m, _, _) = composed();
    // The tab focused before the picker takes the keys.
    let focused = m.focus().panel.expect("a focused tab");
    let own = label(&m, focused.as_str());
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("panel.rename"),
            actor: Actor::Human,
        },
    );
    assert_eq!(m.picker().filter(), own);
    clear_entry(&mut m);
    type_text(&mut m, "mine");
    key(&mut m, Key::Enter);
    assert_eq!(label(&m, focused.as_str()), "mine");
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("panel.rename"),
            actor: Actor::Human,
        },
    );
    clear_entry(&mut m);
    key(&mut m, Key::Enter);
    assert_eq!(label(&m, focused.as_str()), own);
    let doc = m.document().to_string();
    assert!(!doc.contains("\"name\":\"mine\""), "{doc}");
}

// ---- T05a, A35: a pane's tabs without a pointer ---------------------------

fn act(m: &mut Model, id: &str) {
    update(
        m,
        Msg::Action {
            id: ActionId::new(id),
            actor: Actor::Human,
        },
    );
}

fn focused(m: &Model) -> String {
    m.focus().panel.expect("a focused tab").as_str().to_owned()
}

fn chord(m: &mut Model, c: char) {
    update(m, Msg::Key(KeyInput::new(c, Mods::CTRL | Mods::ALT)));
}

#[test]
fn the_tabs_of_a_pane_are_reached_and_closed_without_a_pointer() {
    let (mut m, main, _) = composed();
    update(
        &mut m,
        Msg::Dock(DockMsg::FocusPanel(PanelInstanceId::new("a"))),
    );
    chord(&mut m, 'o');
    assert_eq!(focused(&m), "b");
    chord(&mut m, 'o');
    assert_eq!(focused(&m), "a", "around the end");
    act(&mut m, "panel.previous");
    assert_eq!(focused(&m), "b", "and back around it");

    chord(&mut m, 'x');
    let left: Vec<_> = m.dock().group(main).unwrap().tabs().to_vec();
    assert_eq!(left.len(), 1, "only the view in front closed");
    assert_eq!(left[0].panel.0, "a");
    assert_eq!(focused(&m), "a");

    while m.take_notice().is_some() {}
    chord(&mut m, 'o');
    assert_eq!(focused(&m), "a");
    assert!(
        matches!(m.take_notice(), Some(Notice::Refused(_))),
        "it says there is no other tab"
    );
}

// ---- §5.4, §8: a pane's and the workspace's terminal appearance ----------

use ratatui::buffer::Buffer;
use ratatui::style::{Color, Style};
use serde_json::json;
use theorem_workbench_core::AppearanceRequest;
use theorem_workbench_core::theme::Theme;
use theorem_workbench_core::view::view;

fn grounded(r: u8) -> Theme {
    let paint = |v: u8| {
        Style::default()
            .bg(Color::Rgb(r, v, v))
            .fg(Color::Rgb(200, 200, 200))
    };
    Theme::chrome(
        paint(10),
        paint(20),
        paint(30),
        paint(40),
        paint(50),
        paint(60),
    )
}

#[test]
fn a_pane_with_a_theme_of_its_own_is_drawn_in_it_and_its_neighbours_are_not() {
    let (mut m, main, tools) = composed();
    // Gamma is tools' only tab, so the tools pane shows it.
    m.set_pane_theme(PanelInstanceId::new("c"), Some(grounded(90)));
    let full = m.viewport().unwrap().area;
    let mut buf = Buffer::empty(full);
    view(&m, full, &mut buf, &grounded(1));
    let mid = |r: Rect| {
        buf.cell((r.x + r.width / 2, r.y + r.height / 2))
            .unwrap()
            .bg
    };
    assert_eq!(mid(body(&m, tools)), Color::Rgb(90, 10, 10));
    assert_eq!(mid(body(&m, main)), Color::Rgb(1, 10, 10));
    // Back to the workspace's.
    m.set_pane_theme(PanelInstanceId::new("c"), None);
    let mut buf = Buffer::empty(full);
    view(&m, full, &mut buf, &grounded(1));
    let r = body(&m, tools);
    assert_eq!(
        buf.cell((r.x + r.width / 2, r.y + r.height / 2))
            .unwrap()
            .bg,
        Color::Rgb(1, 10, 10)
    );
}

#[test]
fn appearances_are_kept_with_the_layout_and_a_pane_keeps_its_own_when_carried() {
    let (mut m, _, tools) = composed();
    assert!(m.set_workspace_appearance(Some(json!({"cursorShape": "bar"}))));
    assert!(m.set_pane_appearance(
        &PanelInstanceId::new("a"),
        Some(json!({"colors": {"bg": "#101820"}}))
    ));
    // Unchanged: nothing to keep.
    assert!(!m.set_workspace_appearance(Some(json!({"cursorShape": "bar"}))));
    let strip = m.frame().unwrap().group(tools).unwrap().tab_strip;
    carry(&mut m, "a", (strip.x + strip.width - 2, strip.y));
    assert_eq!(group_of(&m, "a"), tools);
    assert_eq!(
        m.dock().tab_appearance(&PanelId::from("a")),
        Some(&json!({"colors": {"bg": "#101820"}}))
    );
    let doc = m.document();
    let (mut again, _, _) = composed();
    again.restore(doc.clone()).expect("restores");
    assert_eq!(
        again.workspace_appearance(),
        Some(&json!({"cursorShape": "bar"}))
    );
    assert_eq!(
        again.dock().tab_appearance(&PanelId::from("a")),
        Some(&json!({"colors": {"bg": "#101820"}}))
    );
    // Removing them takes them out of the document.
    assert!(again.set_workspace_appearance(None));
    assert!(again.set_pane_appearance(&PanelInstanceId::new("a"), None));
    let doc = again.document();
    assert_eq!(doc["appearance"], serde_json::Value::Null);
    assert!(!doc.to_string().contains("#101820"));
}

#[test]
fn a_secondary_press_on_a_tab_or_the_action_asks_to_restyle_that_pane() {
    let (mut m, _, _) = composed();
    let at = tab_at(&m, "c");
    pointer(&mut m, PointerKind::Down(Button::Right), at, 1);
    assert_eq!(
        m.take_appearance_request(),
        Some(AppearanceRequest {
            panel: Some(PanelInstanceId::new("c"))
        })
    );
    assert_eq!(m.take_appearance_request(), None, "taken once");
    // The tab came forward, so its pane shows what is being restyled.
    let focused = m.focus().panel.expect("a focused tab");
    assert_eq!(focused, PanelInstanceId::new("c"));
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("panel.appearance"),
            actor: Actor::Human,
        },
    );
    assert_eq!(
        m.take_appearance_request(),
        Some(AppearanceRequest {
            panel: Some(focused)
        })
    );
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("workbench.appearance"),
            actor: Actor::Human,
        },
    );
    assert_eq!(
        m.take_appearance_request(),
        Some(AppearanceRequest { panel: None })
    );
}
