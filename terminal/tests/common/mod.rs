//! The root the page mounts (minus the conversation and process panels), driven by keys and
//! the owner's answers, with the semantic-tree contract checked after every step.
#![allow(dead_code)]

use keybinds::{Key, KeyInput, Mods};
use ratatui::layout::Rect;
use theorem_workbench_core::completion::{Completion, CompletionPayload, Outcome};
use theorem_workbench_core::effect::Effect;
use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::ResourceRef;
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::Capabilities;
use theorem_workbench_core::results::ReadAt;
use theorem_workbench_core::semantics::{Node, Role, SemanticTree};
use theorem_workbench_core::{Model, Msg, PanelFactories, builtin, semantics, update};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};

pub const WS: &str = "w";
pub const CAPS: [&str; 14] = [
    "files",
    "documents",
    "scm",
    "language",
    "run",
    "search",
    "environment",
    "search.query",
    "run.start",
    "run.subscribe",
    "diagnostics.subscribe",
    "artifacts",
    "conversation",
    "terminal.native",
];

/// The root the page mounts, minus the conversation and process panels, which these
/// operations do not touch.
pub struct Bench {
    pub m: Model,
    pub keys_sent: usize,
}

impl Bench {
    pub fn new() -> Self {
        let mut factories = PanelFactories::new();
        theorem_workbench_panels::register(&mut factories);
        theorem_workbench_changes::register(&mut factories);
        theorem_workbench_ide::register(&mut factories);
        theorem_workbench_editor::register(&mut factories);
        let mut registry = builtin::registry();
        theorem_workbench_changes::extend_registry(&mut registry).expect("changes actions");
        theorem_workbench_ide::extend_registry(&mut registry).expect("ide actions");
        theorem_workbench_editor::extend_registry(&mut registry).expect("editor actions");
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::Default);
        let mut m = Model::new(
            registry,
            factories,
            keys,
            Capabilities::of(CAPS.iter().copied()),
            dock,
        );
        update(
            &mut m,
            Msg::Resize {
                area: Rect::new(0, 0, 300, 50),
                metrics: CellMetrics::new(8.0, 16.0),
            },
        );
        update(
            &mut m,
            Msg::Host(HostMessage::WorkspaceChanged {
                workspace: WS.into(),
                environment: None,
            }),
        );
        Self { m, keys_sent: 0 }
    }

    /// One key, then the coherence check. The only way input enters.
    pub fn key(&mut self, key: Key, mods: Mods) -> Vec<Effect> {
        self.keys_sent += 1;
        let fx = update(&mut self.m, Msg::Key(KeyInput::new(key, mods)));
        self.coherent();
        fx
    }

    pub fn press(&mut self, key: Key) -> Vec<Effect> {
        self.key(key, Mods::NONE)
    }

    pub fn chord(&mut self, c: char, mods: Mods) -> Vec<Effect> {
        self.key(Key::Char(c), mods)
    }

    pub fn typed(&mut self, text: &str) -> Vec<Effect> {
        text.chars()
            .flat_map(|c| self.key(Key::Char(c), Mods::NONE))
            .collect()
    }

    pub fn tick(&mut self) -> Vec<Effect> {
        update(&mut self.m, Msg::Tick)
    }

    pub fn answer(&mut self, effect: &Effect, payload: CompletionPayload) -> Vec<Effect> {
        self.answer_with(effect, Some(payload))
    }

    pub fn answer_with(
        &mut self,
        effect: &Effect,
        payload: Option<CompletionPayload>,
    ) -> Vec<Effect> {
        let mut c = Completion::new(effect.id, effect.resource.clone(), Outcome::Accepted);
        c.generation = effect.generation;
        c.revision = effect.revision.clone();
        c.payload = payload;
        let fx = update(&mut self.m, Msg::Completion(c));
        self.coherent();
        fx
    }

    pub fn tree(&self) -> SemanticTree {
        semantics(&self.m)
    }

    /// The kind of the panel that holds keyboard focus.
    pub fn focused_kind(&self) -> String {
        let id = self.m.focus().panel.expect("a focused panel");
        self.m
            .panel_ids()
            .find(|(i, _)| **i == id)
            .map(|(_, k)| k.as_str().to_owned())
            .expect("the focused panel is mounted")
    }

    /// The panel of `kind`, which must be mounted.
    pub fn panel_of(&self, kind: &str) -> String {
        self.m
            .panel_ids()
            .find(|(_, k)| k.as_str() == kind)
            .map(|(i, _)| i.as_str().to_owned())
            .unwrap_or_else(|| panic!("no {kind} panel is mounted"))
    }

    pub fn node(&self, id: &str) -> Node {
        self.tree()
            .nodes
            .into_iter()
            .find(|n| n.id.as_str() == id)
            .unwrap_or_else(|| panic!("no node {id}"))
    }

    /// The semantic contract, checked after every key and answer.
    pub fn coherent(&self) {
        let tree = self.tree();
        tree.validate().expect("the semantic tree is well formed");
        let focus = self.m.focus();
        let tab = format!(
            "tab:{}",
            focus.panel.as_ref().expect("focus has a panel").as_str()
        );
        let tabs: Vec<&Node> = tree
            .nodes
            .iter()
            .filter(|n| n.role == Role::Tab && n.state.focused)
            .collect();
        assert_eq!(
            tabs.len(),
            1,
            "exactly one tab holds focus, got {:?}",
            tabs.iter().map(|n| n.id.as_str()).collect::<Vec<_>>()
        );
        assert_eq!(
            tabs[0].id.as_str(),
            tab,
            "the focused tab is the focused panel's"
        );
        for n in &tree.nodes {
            let needs_name = matches!(
                n.role,
                Role::Button
                    | Role::Tab
                    | Role::TabList
                    | Role::TabPanel
                    | Role::Menu
                    | Role::MenuItem
                    | Role::Tree
                    | Role::TreeItem
                    | Role::TextBox
                    | Role::Region
                    | Role::Group
                    | Role::Log
                    | Role::Heading
                    | Role::Dialog
            );
            if needs_name {
                assert!(
                    !n.name.trim().is_empty(),
                    "{:?} node {} has no accessible name",
                    n.role,
                    n.id.as_str()
                );
            }
            for a in &n.actions {
                assert!(
                    a.title.as_deref().is_some_and(|t| !t.trim().is_empty()),
                    "action {} on {} has no title a person would read",
                    a.id.as_str(),
                    n.id.as_str()
                );
            }
        }
    }
}

pub fn kinds(fx: &[Effect]) -> Vec<EffectKind> {
    fx.iter().map(Effect::kind).collect()
}

pub fn one(fx: &[Effect], kind: EffectKind) -> Effect {
    let all: Vec<&Effect> = fx.iter().filter(|e| e.kind() == kind).collect();
    assert_eq!(all.len(), 1, "one {kind:?} expected in {:?}", kinds(fx));
    all[0].clone()
}

pub fn ctrl_alt() -> Mods {
    Mods::CTRL | Mods::ALT
}

/// Opens a tool by keyboard: Ctrl+Alt+T, Down to "More tools" when the tool is under it,
/// Enter, then the filter text, Enter.
pub fn open_more_tool(b: &mut Bench, filter: &str) {
    b.chord('t', ctrl_alt());
    assert_eq!(b.focused_kind(), "picker");
    let menu = b.node(&format!("{}/picker", b.panel_of("picker")));
    assert_eq!(menu.role, Role::Menu);
    for _ in 0..5 {
        b.press(Key::Down);
    }
    b.press(Key::Enter);
    b.typed(filter);
    b.press(Key::Enter);
}

pub fn doc(path: &str) -> ResourceRef {
    ResourceRef::Document {
        workspace: WS.into(),
        resource_id: path.into(),
    }
}

pub fn read_at(b: &Bench) -> ReadAt {
    ReadAt {
        workspace_id: WS.into(),
        version: None,
        epoch: None,
        generation: b.m.workspace().generation.0,
    }
}
