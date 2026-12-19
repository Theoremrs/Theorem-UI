//! Step 1 transfer-exercise reproduction & A35 predictive close/focus tests.

use std::cell::RefCell;
use std::rc::Rc;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use theorem_workbench_core::builtin;
use theorem_workbench_core::ids::{ActionId, Actor, PanelKind, ResourceKind, ResourceRef};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::{
    ActionDescriptor, ActionIntent, BodyKind, Capabilities, CellSize, PanelDescriptor, Placement,
};
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::{
    Ctx, DockMsg, Model, Msg, Panel, PanelFactories, PanelMsg, ViewCtx, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};

#[derive(Default)]
struct PtySink {
    keys_received: Vec<String>,
}

struct MainTermPanel {
    name: String,
    sink: Rc<RefCell<PtySink>>,
}

impl Panel for MainTermPanel {
    fn update(&mut self, msg: PanelMsg, _cx: &mut Ctx) {
        if let PanelMsg::Key(k) = msg {
            self.sink
                .borrow_mut()
                .keys_received
                .push(format!("{}:{:?}", self.name, k.key()));
        }
    }

    fn view(&self, _area: Rect, _buf: &mut Buffer, _cx: &ViewCtx) {}

    fn semantics(&self, _area: Rect, _cx: &ViewCtx) -> Vec<Node> {
        vec![]
    }

    fn binding(&self) -> Option<Binding> {
        Some(Binding {
            resource: ResourceRef::Terminal {
                workspace: "w".into(),
                session: self.name.clone(),
            },
            revision: None,
            generation: None,
        })
    }

    fn serialize(&self) -> Value {
        json!({ "name": self.name })
    }
}

fn focused_kind(m: &Model) -> Option<String> {
    let g = m.dock().focused();
    m.dock()
        .group(g)
        .and_then(|grp| grp.active())
        .map(|tab| tab.kind.name.clone())
}

fn minimal_main_model() -> (Model, Rc<RefCell<PtySink>>) {
    let sink = Rc::new(RefCell::new(PtySink::default()));
    let mut registry = builtin::registry();
    let kind = PanelKind::new("main_term");
    registry
        .register(PanelDescriptor {
            kind: kind.clone(),
            version: 1,
            title: "Main Terminal".into(),
            icon: "t".into(),
            body: BodyKind::Drawn,
            binding: ResourceKind::Terminal,
            actions: vec![ActionDescriptor::new(
                "main_term.open",
                "Open Main Terminal",
                ActionIntent::Open,
            )],
            requires: vec![],
            min_size: CellSize { cols: 10, rows: 4 },
            default_placement: Placement::Main,
            theme_roles: vec![],
            semantic_role: Role::Region,
        })
        .expect("register main_term");

    let mut factories = PanelFactories::new();
    let count = Rc::new(RefCell::new(0usize));
    let sink_for_factory = Rc::clone(&sink);
    factories.register(kind.as_str(), move |_state, _v| {
        let mut n = count.borrow_mut();
        *n += 1;
        Box::new(MainTermPanel {
            name: format!("term-{}", *n),
            sink: Rc::clone(&sink_for_factory),
        })
    });

    let (keys, _) = KeyTable::build(&registry, Platform::Mac, &Overrides::default());
    let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::Minimal);
    let mut model = Model::new(registry, factories, keys, Capabilities::default(), dock);
    update(
        &mut model,
        Msg::Resize {
            area: Rect::new(0, 0, 120, 36),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    update(&mut model, Msg::Focus(true));
    (model, sink)
}

#[test]
fn step1_mru_peer_and_minimal_layout_last_tab_close_parks_safely() {
    let (mut m, sink) = minimal_main_model();

    // Open three tabs in Main: [t1, t2, t3]
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("main_term.open"),
            actor: Actor::Human,
        },
    );
    let t1 = m.focus().panel.expect("t1");
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("main_term.open"),
            actor: Actor::Human,
        },
    );
    let t2 = m.focus().panel.expect("t2");
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("main_term.open"),
            actor: Actor::Human,
        },
    );
    let t3 = m.focus().panel.expect("t3");

    // Visit order: t3 -> t1 -> t2. Active is t2 (index 1); MRU surviving peer is t1 (index 0),
    // while naive index neighbor `i.min(len-1)` would pick t3 (index 1).
    update(&mut m, Msg::Dock(DockMsg::FocusPanel(t1.clone())));
    update(&mut m, Msg::Dock(DockMsg::FocusPanel(t2.clone())));
    assert_eq!(m.focus().panel, Some(t2.clone()));

    // Closing active t2 must activate MRU surviving peer t1, not index neighbor t3.
    update(&mut m, Msg::Dock(DockMsg::ClosePanel(t2)));
    assert_eq!(
        m.focus().panel,
        Some(t1.clone()),
        "closing active tab must focus MRU surviving peer"
    );

    // Closing unfocused t3 must preserve focus on active t1.
    update(&mut m, Msg::Dock(DockMsg::ClosePanel(t3)));
    assert_eq!(
        m.focus().panel,
        Some(t1.clone()),
        "closing unfocused tab must keep active focus"
    );

    // Closing the LAST tab in Preset::Minimal (single visible group) must succeed
    // and park focus on the safe picker instead of failing with LastVisibleGroup
    // and leaving the terminal open/focused!
    update(&mut m, Msg::Dock(DockMsg::ClosePanel(t1.clone())));
    assert_ne!(
        m.focus().panel,
        Some(t1),
        "last tab in minimal layout must close instead of remaining open and focused"
    );
    assert_eq!(
        focused_kind(&m).as_deref(),
        Some("picker"),
        "closing the last tab must park focus on a named safe surface (picker)"
    );

    // Subsequent keystroke after closing the last terminal must NOT reach any closed PTY.
    sink.borrow_mut().keys_received.clear();
    update(&mut m, Msg::Key(KeyInput::new(Key::Char('x'), Mods::NONE)));
    assert!(
        sink.borrow().keys_received.is_empty(),
        "no keystroke may leak into closed terminal after last-tab close: {:?}",
        sink.borrow().keys_received
    );
}

#[test]
fn pointer_close_latch_through_model_update_keeps_next_target_and_clears_on_exit_or_resize() {
    let (mut m, _) = minimal_main_model();
    for _ in 0..4 {
        update(
            &mut m,
            Msg::Action {
                id: ActionId::new("main_term.open"),
                actor: Actor::Human,
            },
        );
    }
    let g = m.dock().focused();
    let frame0 = m.frame().expect("solved frame").clone();
    let gf0 = frame0.group(g).expect("main group");
    let t1 = gf0.tabs[1].panel.clone();
    let t2 = gf0.tabs[2].panel.clone();
    let (px, py) = (gf0.tabs[1].close.x, gf0.tabs[1].close.y);

    // Click close on tab 1 via Msg::Pointer.
    update(
        &mut m,
        Msg::Pointer(theorem_workbench_core::Pointer {
            kind: theorem_workbench_core::PointerKind::Down(theorem_workbench_core::Button::Left),
            x: px,
            y: py,
            mods: Mods::NONE,
            clicks: 1,
        }),
    );
    assert!(m.dock().close_latch().is_some());
    let frame1 = m.frame().expect("solved frame after close");
    assert_eq!(
        frame1.hit_test(px, py),
        theorem_workbench_dock::Hit::TabClose {
            group: g,
            panel: t2.clone(),
        },
        "t2 close button stays under stationary pointer at ({px}, {py})"
    );
    assert_ne!(t1, t2);

    // Moving pointer outside the tab strip clears the close latch.
    update(
        &mut m,
        Msg::Pointer(theorem_workbench_core::Pointer {
            kind: theorem_workbench_core::PointerKind::Move,
            x: px,
            y: py + 5,
            mods: Mods::NONE,
            clicks: 0,
        }),
    );
    assert!(m.dock().close_latch().is_none());

    // Close again by pointer, then trigger a deliberate Resize -> latch must clear.
    let frame2 = m.frame().expect("frame").clone();
    let gf2 = frame2.group(g).expect("main");
    let (px2, py2) = (gf2.tabs[1].close.x, gf2.tabs[1].close.y);
    update(
        &mut m,
        Msg::Pointer(theorem_workbench_core::Pointer {
            kind: theorem_workbench_core::PointerKind::Down(theorem_workbench_core::Button::Left),
            x: px2,
            y: py2,
            mods: Mods::NONE,
            clicks: 1,
        }),
    );
    assert!(m.dock().close_latch().is_some());
    update(
        &mut m,
        Msg::Resize {
            area: Rect::new(0, 0, 180, 48),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    assert!(
        m.dock().close_latch().is_none(),
        "deliberate resize must clear close latch"
    );
}
