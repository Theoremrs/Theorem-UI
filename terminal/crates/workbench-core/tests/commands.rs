//! The command list (`picker.commands`): what it lists for the panel that had
//! the keyboard, why a command cannot run now, and where a chosen one runs.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use theorem_workbench_core::builtin;
use theorem_workbench_core::effect::{Effect, EffectKind};
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, PanelKind, ResourceKind};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::picker::{Page, PickerMsg};
use theorem_workbench_core::registry::{
    ActionDescriptor, ActionIntent, Availability, BodyKind, Capabilities, CellSize, KeyScope,
    PanelDescriptor, PickerRow, Placement, Registry,
};
use theorem_workbench_core::semantics::{Node, NodeAction, Role};
use theorem_workbench_core::{
    Ctx, DockMsg, Model, Msg, Panel, PanelFactories, PanelMsg, ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};

type Log = Rc<RefCell<Vec<String>>>;
type Drafts = Rc<RefCell<BTreeSet<&'static str>>>;

/// A page with a draft. Its one button is on screen only when it is wide, and
/// it throws a draft away only when there is one.
struct PagePanel {
    name: &'static str,
    drafts: Drafts,
    log: Log,
}

impl Panel for PagePanel {
    fn update(&mut self, msg: PanelMsg, _cx: &mut Ctx) {
        match msg {
            PanelMsg::Action(id) => {
                self.log
                    .borrow_mut()
                    .push(format!("{} {}", self.name, id.as_str()));
                if id.as_str() == "page.discard" {
                    self.drafts.borrow_mut().remove(self.name);
                }
            }
            PanelMsg::Key(k) => {
                self.log
                    .borrow_mut()
                    .push(format!("{} key {:?}", self.name, k.key()))
            }
            _ => {}
        }
    }

    fn view(&self, _area: Rect, _buf: &mut Buffer, _cx: &ViewCtx) {}

    fn semantics(&self, area: Rect, _cx: &ViewCtx) -> Vec<Node> {
        let offer = |id: &str, why: Option<&str>| NodeAction {
            id: ActionId::new(id),
            enabled: why.is_none(),
            reason: why.map(str::to_owned),
            title: None,
        };
        let mut root = Node::new("page", Role::Document, self.name, area);
        root.actions = vec![
            offer(
                "page.discard",
                (!self.drafts.borrow().contains(self.name)).then_some("Nothing here is unsaved."),
            ),
            offer("page.save", None),
            offer("page.publish", None),
            offer("page.run", None),
            // Not registered: it needs the row it names.
            offer("page.row:3", None),
        ];
        let mut nodes = vec![root];
        if area.width >= 100 {
            let mut button = Node::new("find", Role::Button, "Find", area);
            button.actions = vec![offer("page.find", None)];
            nodes.push(button);
        }
        nodes
    }

    fn serialize(&self) -> Value {
        json!({ "name": self.name })
    }
}

fn registry() -> Registry {
    let mut registry = builtin::registry();
    registry
        .register(PanelDescriptor {
            kind: PanelKind::new("page"),
            version: 1,
            title: "Page".into(),
            icon: "x".into(),
            body: BodyKind::Drawn,
            binding: ResourceKind::None,
            actions: vec![
                ActionDescriptor::new("page.open", "Page", ActionIntent::Open).more(),
                ActionDescriptor::local("page.discard", "Discard the draft"),
                ActionDescriptor::local("page.save", "Save the page").key("Mod+S", KeyScope::Panel),
                ActionDescriptor::local("page.find", "Find in the page"),
                // Two that reach an owner; only the second starts anything.
                ActionDescriptor::new("page.publish", "Publish the page", ActionIntent::Start)
                    .emits(EffectKind::DocumentSave),
                ActionDescriptor::new("page.run", "Run the page", ActionIntent::Start)
                    .starts("process")
                    .emits(EffectKind::RunStart),
            ],
            requires: vec![],
            min_size: CellSize { cols: 10, rows: 4 },
            default_placement: Placement::Main,
            theme_roles: vec![],
            semantic_role: Role::Document,
        })
        .unwrap();
    registry
}

struct Desk {
    m: Model,
    log: Log,
    drafts: Drafts,
    /// The pages "first" and "second", in that order.
    pages: Vec<PanelInstanceId>,
}

/// A workbench with two pages, the second focused.
fn desk(width: u16) -> Desk {
    let (log, drafts) = (Log::default(), Drafts::default());
    let mut factories = PanelFactories::new();
    let (told, kept) = (log.clone(), drafts.clone());
    let made = Rc::new(RefCell::new(["second", "first"].to_vec()));
    factories.register("page", move |_, _| {
        Box::new(PagePanel {
            name: made.borrow_mut().pop().expect("two pages at most"),
            drafts: kept.clone(),
            log: told.clone(),
        })
    });
    let registry = registry();
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::Default);
    let mut m = Model::new(registry, factories, keys, Capabilities::of(["files"]), dock);
    update(
        &mut m,
        Msg::Resize {
            area: Rect::new(0, 0, width, 40),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    let pages = ["first", "second"]
        .map(|_| {
            act(&mut m, "page.open", Actor::Human);
            m.focus().panel.expect("the page opens with the keyboard")
        })
        .to_vec();
    log.borrow_mut().clear();
    Desk {
        m,
        log,
        drafts,
        pages,
    }
}

fn act(m: &mut Model, id: &str, actor: Actor) -> Vec<Effect> {
    update(
        m,
        Msg::Action {
            id: ActionId::new(id),
            actor,
        },
    )
}

fn key(m: &mut Model, key: Key, mods: Mods) {
    update(m, Msg::Key(KeyInput::new(key, mods)));
}

fn type_text(m: &mut Model, text: &str) {
    text.chars()
        .for_each(|c| key(m, Key::Char(c), Mods::empty()));
}

fn rows(m: &Model) -> Vec<PickerRow> {
    m.picker()
        .rows(m.registry(), m.capabilities(), &Default::default())
}

fn row(m: &Model, id: &str) -> PickerRow {
    rows(m)
        .into_iter()
        .find(|r| r.action.as_str() == id)
        .unwrap_or_else(|| panic!("{id} is not listed: {:?}", rows(m)))
}

#[test]
fn it_lists_what_the_focused_panel_offers_then_the_tools_and_the_workbench() {
    let Desk { mut m, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    assert_eq!(m.picker().page(), Page::Commands);
    let listed = rows(&m);
    let at = |id: &str| {
        listed
            .iter()
            .position(|r| r.action.as_str() == id)
            .unwrap_or_else(|| panic!("{id} is not listed"))
    };
    assert_eq!(at("page.save"), 0, "the panel's own come first: {listed:?}");
    assert!(at("files.focus") < at("workbench.split.right"));
    assert!(at("workbench.split.right") < at("page.discard"));
    let twice = listed
        .iter()
        .filter(|r| r.action.as_str() == "workbench.layouts")
        .count();
    assert_eq!(twice, 1, "a tool row and a workbench action, listed once");
    // Tools a host opens at the start, which the picker has no row for. This
    // desk has no terminal, so that one is last, with what cannot be done now.
    assert!(at("files.focus") < at("theo.focus"));
    assert!(at("theo.focus") < at("workbench.split.right"));
    assert!(at("workbench.split.right") < at("shell.open"));
    assert!(!row(&m, "shell.open").availability.is_available());
    for left_out in ["page.row:3", "picker.commands", "picker.more"] {
        assert!(
            listed.iter().all(|r| r.action.as_str() != left_out),
            "{left_out}"
        );
    }
    // The chord each has now, panel chords too.
    assert_eq!(row(&m, "page.save").shortcut.as_deref(), Some("Ctrl+S"));
}

#[test]
fn its_chord_and_its_row_under_more_tools_both_list_what_the_last_panel_offers() {
    let Desk { mut m, .. } = desk(200);
    key(&mut m, Key::Char('a'), Mods::CTRL | Mods::ALT);
    assert_eq!(m.picker().page(), Page::Commands);
    assert!(row(&m, "page.save").availability.is_available());
    key(&mut m, Key::Esc, Mods::empty());

    act(&mut m, "picker.open", Actor::Human);
    type_text(&mut m, "more");
    key(&mut m, Key::Enter, Mods::empty());
    assert_eq!(m.picker().page(), Page::More);
    type_text(&mut m, "commands");
    let found = rows(&m);
    assert_eq!(found[0].action.as_str(), "picker.commands", "{found:?}");
    assert_eq!(found[0].shortcut.as_deref(), Some("Ctrl+Alt+A"));
    key(&mut m, Key::Enter, Mods::empty());
    assert_eq!(m.picker().page(), Page::Commands);
    assert_eq!(rows(&m)[0].action.as_str(), "page.save");
}

#[test]
fn a_command_says_it_starts_a_process_only_when_its_registration_does() {
    let Desk { mut m, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    let said = |id: &str| row(&m, id).chooses.qualifier();
    assert_eq!(said("page.publish"), None);
    assert_eq!(said("page.run").as_deref(), Some("starts a process"));
}

#[test]
fn what_cannot_be_done_now_is_listed_last_with_why_and_is_refused_in_place() {
    let Desk { mut m, log, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    let reason = "Nothing here is unsaved.".to_owned();
    assert_eq!(
        row(&m, "page.discard").availability,
        Availability::Unavailable {
            reason: reason.clone()
        }
    );
    let listed = rows(&m);
    let first_no = listed
        .iter()
        .position(|r| !r.availability.is_available())
        .unwrap();
    assert!(
        listed[first_no..]
            .iter()
            .all(|r| !r.availability.is_available())
    );
    type_text(&mut m, "discard the");
    key(&mut m, Key::Enter, Mods::empty());
    assert!(m.picker().is_open(), "a refusal keeps the list");
    assert_eq!(m.picker().reason(), Some(reason.as_str()));
    assert!(log.borrow().is_empty(), "{:?}", log.borrow());
}

#[test]
fn a_chosen_command_runs_on_the_panel_that_had_the_keyboard_and_gives_it_back() {
    let Desk {
        mut m,
        log,
        drafts,
        pages,
    } = desk(200);
    for (id, name) in pages.iter().zip(["first", "second"]) {
        update(&mut m, Msg::Dock(DockMsg::FocusPanel(id.clone())));
        drafts.borrow_mut().insert(name);
        act(&mut m, "picker.commands", Actor::Human);
        type_text(&mut m, "draft discard");
        assert_eq!(rows(&m).len(), 1, "every word, in any order");
        key(&mut m, Key::Enter, Mods::empty());
        assert_eq!(
            log.borrow_mut().drain(..).collect::<Vec<_>>(),
            [format!("{name} page.discard")]
        );
        assert!(!m.picker().is_open());
        assert_eq!(m.focus().panel.as_ref(), Some(id));
    }
}

#[test]
fn escape_gives_the_keyboard_back_and_runs_nothing() {
    let Desk {
        mut m, log, pages, ..
    } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    type_text(&mut m, "save");
    key(&mut m, Key::Esc, Mods::empty());
    assert!(!m.picker().is_open());
    assert_eq!(m.focus().panel.as_ref(), pages.last());
    assert!(log.borrow().is_empty());
    key(&mut m, Key::Char('a'), Mods::empty());
    assert_eq!(*log.borrow(), ["second key Char('a')"]);
}

#[test]
fn a_chord_printed_on_a_row_works_and_a_bare_key_is_typing() {
    let Desk { mut m, log, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    type_text(&mut m, "split");
    assert!(m.takes_chord(&KeyInput::new('s', Mods::CTRL)));
    key(&mut m, Key::Char('s'), Mods::CTRL);
    assert_eq!(*log.borrow(), ["second page.save"]);
    assert!(!m.picker().is_open());
}

#[test]
fn a_narrow_pane_still_lists_the_button_it_has_no_room_for() {
    let Desk { mut m, .. } = desk(60);
    act(&mut m, "picker.commands", Actor::Human);
    assert!(row(&m, "page.find").availability.is_available());
}

#[test]
fn a_list_that_is_showing_follows_the_panel_without_moving_a_row() {
    let Desk { mut m, drafts, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    let order = |m: &Model| -> Vec<String> {
        rows(m)
            .iter()
            .map(|r| r.action.as_str().to_owned())
            .collect()
    };
    let before = order(&m);
    let at = before.iter().position(|id| id == "page.discard").unwrap();
    update(&mut m, Msg::Picker(PickerMsg::Select(at)));
    // The page has a draft now; the list hears of it at the next update.
    drafts.borrow_mut().insert("second");
    update(&mut m, Msg::Tick);
    assert!(row(&m, "page.discard").availability.is_available());
    assert_eq!(order(&m), before);
    assert_eq!(m.picker().selected(), at);
}

#[test]
fn an_agents_action_is_not_taken_for_a_choice_from_the_persons_list() {
    let Desk {
        mut m, log, pages, ..
    } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    update(
        &mut m,
        Msg::ActionOn {
            id: ActionId::new("page.save"),
            actor: Actor::Agent {
                run_id: "r1".into(),
            },
            panel: pages[0].clone(),
        },
    );
    assert_eq!(*log.borrow(), ["first page.save"]);
    assert!(m.picker().is_open(), "the person's list stays");
}

#[test]
fn going_back_from_the_layouts_returns_to_the_commands() {
    let Desk { mut m, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    type_text(&mut m, "layouts");
    key(&mut m, Key::Enter, Mods::empty());
    assert_eq!(m.picker().page(), Page::Layouts);
    key(&mut m, Key::Esc, Mods::empty());
    assert_eq!(m.picker().page(), Page::Commands);
    assert!(rows(&m).len() > 10);
}

#[test]
fn it_is_read_out_as_a_list_of_commands() {
    let Desk { mut m, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    type_text(&mut m, "no such thing");
    let tree = semantics(&m);
    let names: Vec<&str> = tree.nodes.iter().map(|n| n.name.as_str()).collect();
    for said in ["Commands", "Filter commands", "No commands match"] {
        assert!(names.contains(&said), "{said}: {names:?}");
    }
}

#[test]
fn a_command_named_in_full_comes_first_even_when_it_cannot_be_done() {
    let Desk { mut m, log, .. } = desk(200);
    act(&mut m, "picker.commands", Actor::Human);
    type_text(&mut m, "discard the draft");
    assert_eq!(rows(&m)[0].action.as_str(), "page.discard");
    key(&mut m, Key::Enter, Mods::empty());
    assert_eq!(m.picker().reason(), Some("Nothing here is unsaved."));
    assert!(log.borrow().is_empty(), "{:?}", log.borrow());

    act(&mut m, "picker.commands", Actor::Human);
    act(&mut m, "picker.commands", Actor::Human);
    // Two titles hold "layouts"; the one that is nothing else goes first.
    type_text(&mut m, "layouts");
    assert_eq!(rows(&m)[0].title, "Layouts");
}
