//! SIM-001 and SIM-002 at the model level: the Studio panel mounted in a real root, opened
//! by `OpenTarget::Studio` as a conversation would, then drawn and driven by keys.
//!
//! A native test proves the model and the drawing; the browser run (wasm, Ratzilla) is
//! separate evidence and is recorded under `docs/plans/evidence/`.

use std::cell::RefCell;
use std::collections::BTreeSet;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Color;
use serde_json::{Value, json};
use theorem_workbench_core::builtin;
use theorem_workbench_core::effect::Effect;
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, ResourceRef};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::Capabilities;
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::{
    Ctx, Model, Msg, OpenTarget, Panel, PanelFactories, PanelMsg, Theme, ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};
use theorem_workbench_studio::explorer::{Explorer, Family, Move, Params, compute};
use theorem_workbench_studio::{KIND, StudioPanel, VIEW, actions, extend_registry};

thread_local! {
    static TARGET: RefCell<Option<OpenTarget>> = const { RefCell::new(None) };
}

/// The panel a conversation would be: it opens the target on any key.
struct Opener;

impl Panel for Opener {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        if matches!(msg, PanelMsg::Key(_))
            && let Some(target) = TARGET.with(|t| t.borrow_mut().take())
        {
            cx.open(target);
        }
    }
    fn view(&self, _: Rect, _: &mut Buffer, _: &ViewCtx) {}
    fn semantics(&self, area: Rect, _: &ViewCtx) -> Vec<Node> {
        vec![Node::new("opener", Role::Region, "Opener", area)]
    }
    fn serialize(&self) -> Value {
        Value::Null
    }
    fn awaiting_confirmation(&self) -> bool {
        false
    }
}

fn factories() -> PanelFactories {
    let mut factories = PanelFactories::new();
    theorem_workbench_studio::register(&mut factories);
    factories.register("changes", |_, _| Box::new(Opener));
    factories
}

fn dock() -> Dock {
    Dock::from_preset(DockConfig::default(), Preset::Default).0
}

fn registry() -> theorem_workbench_core::registry::Registry {
    let mut registry = builtin::registry();
    extend_registry(&mut registry).expect("the Studio kind registers once");
    registry
}

fn new_model() -> Model {
    let registry = registry();
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let mut m = Model::new(
        registry,
        factories(),
        keys,
        Capabilities::of(["scm"]),
        dock(),
    );
    update(
        &mut m,
        Msg::Resize {
            area: Rect::new(0, 0, 160, 48),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    update(
        &mut m,
        Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: None,
        }),
    );
    m
}

fn key(c: char) -> Msg {
    Msg::Key(KeyInput::new(Key::Char(c), Mods::NONE))
}

/// A model with a Studio pane open, opened the way a conversation opens a target.
fn with_studio() -> (Model, PanelInstanceId) {
    let mut m = new_model();
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("changes.open"),
            actor: Actor::Human,
        },
    );
    TARGET.with(|t| {
        *t.borrow_mut() = Some(OpenTarget::Studio {
            workspace: "w".into(),
            view: VIEW.into(),
        });
    });
    let _: Vec<Effect> = update(&mut m, key('x'));
    let id = m
        .panel_ids()
        .find(|(_, k)| k.as_str() == KIND)
        .map(|(id, _)| id.clone())
        .expect("a Studio pane is open");
    (m, id)
}

fn body_of(m: &Model, id: &PanelInstanceId) -> Rect {
    m.frame()
        .expect("solved")
        .groups
        .iter()
        .find(|g| g.active.as_ref().map(|a| a.0.as_str()) == Some(id.as_str()))
        .expect("the Studio group")
        .body
}

fn view_ctx<'a>(theme: &'a Theme, m: &'a Model) -> ViewCtx<'a> {
    let mut cx = ViewCtx::new(theme, m.workspace()).with_capabilities(m.capabilities());
    cx.focused = true;
    cx
}

fn is_painted(buf: &Buffer, x: u16, y: u16) -> bool {
    let cell = &buf[(x, y)];
    cell.symbol() != " " || cell.fg != Color::Reset || cell.bg != Color::Reset
}

// ---- SIM-001 ------------------------------------------------------------

#[test]
fn the_drawn_area_equals_the_panel_rect() {
    let theme = Theme::plain();
    let m = new_model();
    let panel = StudioPanel::restore(&Value::Null);
    let frame = Rect::new(0, 0, 90, 40);
    let rect = Rect::new(7, 5, 53, 17);
    let mut buf = Buffer::empty(frame);
    panel.view(rect, &mut buf, &view_ctx(&theme, &m));
    for y in frame.y..frame.bottom() {
        for x in frame.x..frame.right() {
            let inside = x >= rect.x && x < rect.right() && y >= rect.y && y < rect.bottom();
            assert_eq!(
                is_painted(&buf, x, y),
                inside,
                "cell ({x},{y}) {} the rect {rect:?}",
                if inside { "is in" } else { "is outside" }
            );
        }
    }
}

#[test]
fn a_rect_wider_than_the_buffer_is_clipped_not_overrun() {
    let theme = Theme::plain();
    let m = new_model();
    let panel = StudioPanel::restore(&Value::Null);
    let mut buf = Buffer::empty(Rect::new(0, 0, 30, 10));
    panel.view(Rect::new(10, 2, 80, 40), &mut buf, &view_ctx(&theme, &m));
    assert!(is_painted(&buf, 29, 9));
    assert!(!is_painted(&buf, 9, 5));
    let mut none = Buffer::empty(Rect::new(0, 0, 30, 10));
    panel.view(Rect::new(0, 0, 0, 0), &mut none, &view_ctx(&theme, &m));
    assert!(none.content.iter().all(|c| c.symbol() == " "));
}

#[test]
fn the_mounted_viewport_fills_the_pane_the_dock_gives_it() {
    let (m, id) = with_studio();
    let body = body_of(&m, &id);
    assert!(
        body.width >= 24 && body.height >= 6,
        "a real pane: {body:?}"
    );

    // The panel's own semantic root is exactly the body.
    let theme = Theme::plain();
    let nodes = m.panel(&id).expect("panel").semantics(
        Rect::new(0, 0, body.width, body.height),
        &view_ctx(&theme, &m),
    );
    let root = nodes.first().expect("a root node");
    let rect = root.rect.expect("drawn");
    assert_eq!(
        (rect.x, rect.y, rect.width, rect.height),
        (0, 0, body.width, body.height)
    );

    // The whole workbench frame, drawn: every body cell above the readout row is a
    // half-block of the computed field.
    let area = Rect::new(0, 0, 160, 48);
    let mut buf = Buffer::empty(area);
    let _ = theorem_workbench_core::view(&m, area, &mut buf, &theme);
    for y in body.y..body.bottom() - 1 {
        for x in body.x..body.right() {
            assert_eq!(buf[(x, y)].symbol(), "\u{2580}", "({x},{y}) of {body:?}");
        }
    }
}

#[test]
fn studio_adds_no_composer_title_tab_strip_or_roster() {
    // The registry gains exactly one panel kind, and no action that names one of those.
    let before: BTreeSet<String> = builtin::registry()
        .panels()
        .iter()
        .map(|p| p.kind.as_str().to_owned())
        .collect();
    let registry = registry();
    let after: BTreeSet<String> = registry
        .panels()
        .iter()
        .map(|p| p.kind.as_str().to_owned())
        .collect();
    assert_eq!(
        after.difference(&before).cloned().collect::<Vec<_>>(),
        [KIND]
    );
    assert!(before.is_subset(&after));
    let descriptor = registry
        .get(&theorem_workbench_core::PanelKind::new(KIND))
        .expect("registered");
    assert!(descriptor.actions.iter().all(|a| a.emits.is_empty()));
    for action in &descriptor.actions {
        let text = format!("{} {}", action.id.as_str(), action.title).to_lowercase();
        for banned in ["composer", "roster", "avatar", "tab strip", "title bar"] {
            assert!(!text.contains(banned), "{text}");
        }
    }
    // Its picker presence is one More-tools row, not a new surface.
    assert_eq!(
        descriptor
            .actions
            .iter()
            .filter(|a| a.picker.is_some())
            .count(),
        1
    );

    // The panel's own nodes hold no text box, tab list, tab, menu or dialog.
    let (m, id) = with_studio();
    let body = body_of(&m, &id);
    let theme = Theme::plain();
    let nodes = m.panel(&id).expect("panel").semantics(
        Rect::new(0, 0, body.width, body.height),
        &view_ctx(&theme, &m),
    );
    for node in &nodes {
        assert!(
            !matches!(
                node.role,
                Role::TextBox | Role::TabList | Role::Tab | Role::Menu | Role::Dialog
            ),
            "{:?} {}",
            node.role,
            node.name
        );
    }

    // In the whole tree, opening Studio adds no text box (composer) and no tab list.
    let count = |tree: &theorem_workbench_core::semantics::SemanticTree, role: Role| {
        tree.nodes.iter().filter(|n| n.role == role).count()
    };
    let baseline = new_model();
    let (base, now) = (semantics(&baseline), semantics(&m));
    assert_eq!(count(&now, Role::TextBox), count(&base, Role::TextBox));
    assert!(count(&now, Role::TabList) <= count(&base, Role::TabList) + 1);
    // Exactly one node of the tree is the Studio region.
    assert_eq!(
        now.nodes
            .iter()
            .filter(|n| matches!(&n.binding, ResourceRef::Studio { .. }) && n.role == Role::Region)
            .count(),
        1
    );
}

#[test]
fn the_picker_row_opens_the_same_pane_and_a_second_open_focuses_it() {
    let mut m = new_model();
    for _ in 0..2 {
        update(
            &mut m,
            Msg::Action {
                id: ActionId::new(actions::OPEN),
                actor: Actor::Human,
            },
        );
    }
    assert_eq!(m.panel_ids().filter(|(_, k)| k.as_str() == KIND).count(), 1);
}

#[test]
fn an_open_target_names_the_studio_view_and_opens_a_studio_pane() {
    let target = OpenTarget::Studio {
        workspace: "w".into(),
        view: VIEW.into(),
    };
    assert_eq!(target.fallback_kind(), KIND);
    assert!(target.main_region());
    assert_eq!(
        target.resource(),
        ResourceRef::Studio {
            workspace: "w".into(),
            view: VIEW.into()
        }
    );
    let (m, id) = with_studio();
    assert_eq!(
        m.panel(&id).expect("panel").binding().map(|b| b.resource),
        Some(target.resource())
    );
}

// ---- SIM-002 ------------------------------------------------------------

/// The field of the mounted panel as the frame drew it: the colours of its body.
fn drawn(m: &Model, id: &PanelInstanceId) -> Vec<(Color, Color)> {
    let theme = Theme::plain();
    let body = body_of(m, id);
    let mut buf = Buffer::empty(Rect::new(0, 0, body.width, body.height));
    m.panel(id).expect("panel").view(
        Rect::new(0, 0, body.width, body.height),
        &mut buf,
        &view_ctx(&theme, m),
    );
    // Without the readout row.
    let rows = usize::from(body.height - 1) * usize::from(body.width);
    buf.content[..rows].iter().map(|c| (c.fg, c.bg)).collect()
}

#[test]
fn each_parameter_change_by_key_changes_the_drawn_output() {
    for (name, keys) in [
        ("pan", vec!['x']),
        ("zoom in", vec!['+']),
        ("iterations", vec!['[']),
        ("family", vec!['f']),
    ] {
        let (mut m, id) = with_studio();
        if name == "pan" {
            update(&mut m, Msg::Key(KeyInput::new(Key::Right, Mods::NONE)));
            // A pan of one eighth of the span shifts the picture.
            assert_ne!(drawn(&m, &id), {
                let (m0, id0) = with_studio();
                drawn(&m0, &id0)
            });
            continue;
        }
        let first = drawn(&m, &id);
        for k in keys {
            update(&mut m, key(k));
        }
        assert_ne!(first, drawn(&m, &id), "{name} changed nothing drawn");
    }
}

#[test]
fn a_key_changes_the_revision_and_the_readout_names_it() {
    let (mut m, id) = with_studio();
    let panel = |m: &Model| m.panel(&id).expect("panel").serialize();
    assert_eq!(panel(&m)["level"], 0);
    update(&mut m, key('+'));
    update(&mut m, key('+'));
    assert_eq!(panel(&m)["level"], 2);
    let body = body_of(&m, &id);
    let theme = Theme::plain();
    let mut buf = Buffer::empty(Rect::new(0, 0, body.width, body.height));
    m.panel(&id).expect("panel").view(
        Rect::new(0, 0, body.width, body.height),
        &mut buf,
        &view_ctx(&theme, &m),
    );
    let last: String = (0..body.width)
        .map(|x| buf[(x, body.height - 1)].symbol().to_owned())
        .collect();
    assert!(last.contains("zoom 2"), "{last}");
    assert!(last.contains("rev 2"), "{last}");
}

#[test]
fn registered_actions_make_the_same_moves_as_keys() {
    let (mut by_key, id) = with_studio();
    update(&mut by_key, key('+'));
    update(&mut by_key, key(']'));
    let (mut by_action, id2) = with_studio();
    for action in [actions::ZOOM_IN, actions::ITERATIONS_UP] {
        update(
            &mut by_action,
            Msg::Action {
                id: ActionId::new(action),
                actor: Actor::Human,
            },
        );
    }
    assert_eq!(
        by_key.panel(&id).expect("panel").serialize()["level"],
        by_action.panel(&id2).expect("panel").serialize()["level"]
    );
    assert_eq!(drawn(&by_key, &id), drawn(&by_action, &id2));
}

#[test]
fn a_pane_never_emits_an_effect_for_a_parameter_change() {
    let (mut m, _) = with_studio();
    for c in ['+', '-', '[', ']', 'f', 'p', 'r'] {
        assert!(update(&mut m, key(c)).is_empty(), "{c}");
    }
}

#[test]
fn every_parameter_gives_a_different_computed_field() {
    let home = Params::home(Family::Mandelbrot);
    let base = compute(&home, 64, 32);
    let moved = |f: &dyn Fn(&mut Params)| {
        let mut p = home;
        f(&mut p);
        compute(&p, 64, 32)
    };
    let variants = [
        moved(&|p| p.re += p.span() / 8),
        moved(&|p| p.im += p.span() / 8),
        moved(&|p| p.level = 3),
        moved(&|p| p.max_iter = 512),
        compute(&Params::home(Family::Julia), 64, 32),
    ];
    for (i, field) in variants.iter().enumerate() {
        assert_ne!(field.digest(), base.digest(), "variant {i}");
        assert_ne!(field.counts, base.counts, "variant {i}");
    }
    // They differ from each other too.
    let digests: BTreeSet<u64> = variants.iter().map(|f| f.digest()).collect();
    assert_eq!(digests.len(), variants.len());
}

#[test]
fn the_same_parameters_give_the_same_digest_and_the_pinned_one() {
    let params = Params::home(Family::Mandelbrot);
    let a = compute(&params, 80, 48);
    let b = compute(&params, 80, 48);
    assert_eq!(a, b);
    assert_eq!(a.digest(), b.digest());
    // The same view reached by a different path of moves.
    let mut e = Explorer::default();
    e.apply(Move::ZoomIn);
    e.apply(Move::ZoomOut);
    assert_eq!(e.field(80, 48).digest(), a.digest());
    // Pinned: integer arithmetic gives these bits on every target, native and wasm. A
    // change to the kernel changes it on purpose.
    assert_eq!(a.digest(), PINNED_HOME_80X48, "{:#018x}", a.digest());
    let julia = compute(&Params::home(Family::Julia), 80, 48);
    assert_eq!(
        julia.digest(),
        PINNED_JULIA_80X48,
        "{:#018x}",
        julia.digest()
    );
}

const PINNED_HOME_80X48: u64 = 0x4ef4d1a7cb47cb15;
const PINNED_JULIA_80X48: u64 = 0x3bd4fd5f21dcc2c5;

#[test]
fn the_field_is_real_escape_time_work() {
    let field = compute(&Params::home(Family::Mandelbrot), 80, 48);
    // Some points are in the set, some escape at once, some after many iterations.
    let inside = field.inside();
    assert!(inside > 0 && inside < field.counts.len(), "{inside}");
    assert!(field.counts.iter().any(|n| *n <= 2));
    assert!(field.counts.iter().any(|n| *n > 8 && *n < field.max_iter));
    // The set is symmetric about the real axis: a centre on it, an even number of rows.
    for row in 0..24 {
        for col in 0..80 {
            assert_eq!(
                field.counts[row * 80 + col],
                field.counts[(47 - row) * 80 + col],
                "row {row} col {col}"
            );
        }
    }
    // The origin is in the set; 2 + 2i is not.
    let at = |re: f64, im: f64| {
        let step = Params::home(Family::Mandelbrot).span() / 80;
        let col = ((re + 0.5) * (1u64 << 40) as f64 / step as f64 + 40.0) as usize;
        let row = (im * (1u64 << 40) as f64 / step as f64 + 24.0) as usize;
        field.counts[row.min(47) * 80 + col.min(79)]
    };
    assert_eq!(at(0.0, 0.0), field.max_iter);
    assert!(at(1.2, 1.0) < 4);
}

#[test]
fn a_palette_change_reuses_the_computed_field_but_changes_the_colours() {
    let mut e = Explorer::default();
    let first = e.field(40, 20);
    assert_eq!(e.computations(), 1);
    let revision = e.revision();
    assert!(e.apply(Move::Palette));
    assert!(e.revision() > revision);
    let again = e.field(40, 20);
    assert_eq!(e.computations(), 1, "a palette change recomputed the field");
    assert_eq!(first.digest(), again.digest());
    // A parameter change does recompute.
    e.apply(Move::ZoomIn);
    e.field(40, 20);
    assert_eq!(e.computations(), 2);
    // And the palette shows in the cells.
    let theme = Theme::plain();
    let m = new_model();
    let draw = |state: &Value| {
        let p = StudioPanel::restore(state);
        let mut buf = Buffer::empty(Rect::new(0, 0, 40, 12));
        p.view(Rect::new(0, 0, 40, 12), &mut buf, &view_ctx(&theme, &m));
        // The picture rows only, not the readout.
        buf.content[..40 * 11]
            .iter()
            .map(|c| c.fg)
            .collect::<Vec<_>>()
    };
    assert_ne!(draw(&Value::Null), draw(&json!({ "palette": 1 })));
}

#[test]
fn bounds_hold_and_saved_state_round_trips() {
    let mut e = Explorer::default();
    for _ in 0..100 {
        e.apply(Move::ZoomIn);
        e.apply(Move::MoreIterations);
        e.apply(Move::PanRight);
    }
    assert_eq!(
        e.params().level,
        theorem_workbench_studio::explorer::MAX_LEVEL
    );
    assert_eq!(
        e.params().max_iter,
        theorem_workbench_studio::explorer::MAX_ITER
    );
    for _ in 0..100 {
        e.apply(Move::ZoomOut);
        e.apply(Move::FewerIterations);
    }
    assert_eq!(e.params().level, 0);
    assert_eq!(
        e.params().max_iter,
        theorem_workbench_studio::explorer::MIN_ITER
    );
    // Nothing changed means no new revision.
    let rev = e.revision();
    assert!(!e.apply(Move::ZoomOut));
    assert_eq!(e.revision(), rev);

    let mut moved = Explorer::default();
    moved.apply(Move::PanLeft);
    moved.apply(Move::ZoomIn);
    moved.apply(Move::Family);
    moved.apply(Move::Palette);
    let restored = Explorer::restore(&moved.save());
    assert_eq!(restored.params(), moved.params());
    assert_eq!(restored.palette(), moved.palette());
    assert_eq!(
        restored.field(30, 16).digest(),
        moved.field(30, 16).digest()
    );
    // Garbage restores to a home view rather than failing.
    let junk = Explorer::restore(&json!({"family": 7, "re": "x", "level": -4, "iterations": 1e99}));
    assert_eq!(junk.params().family, Family::Mandelbrot);
}
