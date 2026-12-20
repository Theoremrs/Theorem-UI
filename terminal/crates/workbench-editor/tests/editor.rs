//! The editor panel driven through a real root, as the Files panel is: the
//! panel is opened by the Files panel, keys and pointer go in as `Msg`, the
//! owner's answers go in as completions and host messages, and effects and
//! cells come out.

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Modifier;
use std::cell::RefCell;
use std::rc::Rc;
use theorem_workbench_core::Composition;
use theorem_workbench_core::builtin;
use theorem_workbench_core::completion::{
    ClipboardText, Completion, CompletionPayload, DocumentConflicted, DocumentCurrent,
    DocumentEdited, DocumentOpened, DocumentSaved, FileEntry, FileKind, FileListing, LanguagePlan,
    Outcome, PendingEdit, PendingState,
};
use theorem_workbench_core::draft::SourceReference;
use theorem_workbench_core::effect::{
    CoordinateUnit, Effect, EffectBody, EffectKind, TextChange as CoreChange,
};
use theorem_workbench_core::host::{HostMessage, TokenSpan};
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, ResourceRef, Revision};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::registry::Capabilities;
use theorem_workbench_core::results::{
    CompletionItem, Finding, LanguageCompletions, LanguageDiagnostics, LanguageHover,
    LanguageLocations, LocationRow, Position, Range, Severity, SpanEncoding,
};
use theorem_workbench_core::semantics::NodeId;
use theorem_workbench_core::{
    Button, Ctx, DockMsg, Model, Msg, Panel, PanelFactories, PanelMsg, Pointer, PointerKind, Theme,
    ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};
use theorem_workbench_editor::{Drafts, register_with};
use unicode_width::UnicodeWidthStr;

const CAPS: [&str; 11] = [
    "files",
    "documents",
    "scm",
    "language",
    "run",
    "search",
    "environment",
    "artifacts",
    "conversation",
    "terminal.native",
    "terminal.herdr",
];

const PATH: &str = "a.txt";

fn ws() -> ResourceRef {
    ResourceRef::Workspace {
        workspace: "w".into(),
    }
}

thread_local! {
    /// A file name the next rig opens instead of [`PATH`], for the test that
    /// checks a hostile one.
    static NAME: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

fn name() -> String {
    NAME.with(|n| n.borrow().clone())
        .unwrap_or_else(|| PATH.to_owned())
}

fn doc() -> ResourceRef {
    ResourceRef::Document {
        workspace: "w".into(),
        resource_id: name(),
    }
}

fn seq(n: u64) -> Revision {
    Revision::Seq(n)
}

struct Rig {
    m: Model,
    drafts: Drafts,
    id: PanelInstanceId,
    /// The effect that asked for the document, until it is answered.
    open: Option<Effect>,
}

/// What a conversation panel was handed, in order.
type Refs = Rc<RefCell<Vec<SourceReference>>>;

/// A conversation panel that keeps the references it is handed.
struct Recorder(Refs);

impl Panel for Recorder {
    fn update(&mut self, msg: PanelMsg, _cx: &mut Ctx) {
        if let PanelMsg::Reference(r) = msg {
            self.0.borrow_mut().push(r);
        }
    }
    fn view(&self, _area: Rect, _buf: &mut Buffer, _cx: &ViewCtx) {}
    fn semantics(
        &self,
        _area: Rect,
        _cx: &ViewCtx,
    ) -> Vec<theorem_workbench_core::semantics::Node> {
        vec![]
    }
    fn serialize(&self) -> serde_json::Value {
        serde_json::Value::Null
    }
}

/// The Default preset with Tools taking its share of the window. The preset opens Tools at
/// its narrowest, 40 columns whatever the window; a dragged splitter drops that pin the
/// same way. These tests size the panel by the window.
fn dock() -> Dock {
    let (dock, regions) = Dock::from_preset(DockConfig::default(), Preset::Default);
    let mut doc = dock.document();
    doc.groups.get_mut(&regions.tools).expect("tools").pinned_px = None;
    Dock::restore(doc, DockConfig::default(), |_| true)
        .expect("the preset restores")
        .0
}

fn model_with(caps: &[&'static str], drafts: &Drafts, refs: Option<Refs>) -> Model {
    let mut factories = PanelFactories::new();
    theorem_workbench_panels::register(&mut factories);
    if let Some(refs) = refs {
        factories.register("theo", move |_, _| Box::new(Recorder(refs.clone())));
    }
    register_with(&mut factories, drafts.clone());
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry)
        .expect("the editor's actions register beside the built-in ones");
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let mut m = Model::new(
        registry,
        factories,
        keys,
        Capabilities::of(caps.iter().copied()),
        dock(),
    );
    update(
        &mut m,
        Msg::Resize {
            area: Rect::new(0, 0, 400, 50),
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

fn of_kind(effects: &[Effect], kind: EffectKind) -> Vec<&Effect> {
    effects.iter().filter(|e| e.kind() == kind).collect()
}

impl Rig {
    /// The Files panel opens `a.txt`; the editor asks the owner for it.
    fn start() -> Self {
        Self::start_with(&CAPS, &Drafts::new())
    }

    fn start_with(caps: &[&'static str], drafts: &Drafts) -> Self {
        Self::start_in(caps, drafts, None)
    }

    fn start_in(caps: &[&'static str], drafts: &Drafts, refs: Option<Refs>) -> Self {
        Self::start_as("", caps, drafts, refs)
    }

    /// As `start_in`, in the page session the host named `client`.
    fn start_as(client: &str, caps: &[&'static str], drafts: &Drafts, refs: Option<Refs>) -> Self {
        let mut m = model_with(caps, drafts, refs);
        m.set_client(client);
        update(
            &mut m,
            Msg::Action {
                id: ActionId::new("files.focus"),
                actor: Actor::Human,
            },
        );
        let fx = update(&mut m, Msg::Tick);
        let list = of_kind(&fx, EffectKind::FilesList)[0].id;
        let mut c = Completion::new(list, ws(), Outcome::Accepted);
        c.payload = Some(CompletionPayload::Files(FileListing {
            entries: vec![
                FileEntry::new("src", FileKind::Directory),
                FileEntry::new(name(), FileKind::File),
            ],
            partial: false,
        }));
        update(&mut m, Msg::Completion(c));
        for ch in name().chars() {
            update(&mut m, Msg::Key(KeyInput::new(Key::Char(ch), Mods::NONE)));
        }
        update(&mut m, Msg::Key(KeyInput::new(Key::Enter, Mods::NONE)));
        let id = m
            .panel_ids()
            .find(|(_, k)| k.as_str() == "document")
            .map(|(id, _)| id.clone())
            .expect("the Files panel opened a document panel");
        let mut rig = Self {
            m,
            drafts: drafts.clone(),
            id,
            open: None,
        };
        let fx = rig.tick();
        rig.open = of_kind(&fx, EffectKind::DocumentOpen)
            .first()
            .map(|e| (*e).clone());
        rig
    }

    /// The owner opens the document at revision 1 with `text`.
    fn opened(text: &str) -> Self {
        let mut rig = Self::start();
        rig.answer_open(text, 1, true);
        rig
    }

    fn answer_open(&mut self, text: &str, revision: u64, clean: bool) -> Vec<Effect> {
        let open = self.open.take().expect("an open is waiting");
        let c = Completion::new(open.id, doc(), Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: text.into(),
                revision: seq(revision),
                saved_revision: None,
                dirty: !clean,
                read_only: None,
                pending: vec![],
            }),
        );
        self.send(Msg::Completion(c))
    }

    fn send(&mut self, msg: Msg) -> Vec<Effect> {
        update(&mut self.m, msg)
    }

    fn tick(&mut self) -> Vec<Effect> {
        self.send(Msg::Tick)
    }

    fn key(&mut self, key: Key) -> Vec<Effect> {
        self.mods(key, Mods::NONE)
    }

    fn mods(&mut self, key: Key, mods: Mods) -> Vec<Effect> {
        self.send(Msg::Key(KeyInput::new(key, mods)))
    }

    /// Type each character as its own key.
    fn typed(&mut self, text: &str) -> Vec<Effect> {
        let mut out = vec![];
        for c in text.chars() {
            out.extend(match c {
                '\n' => self.key(Key::Enter),
                '\t' => self.key(Key::Tab),
                c => self.key(Key::Char(c)),
            });
        }
        out
    }

    fn chord(&mut self, c: char) -> Vec<Effect> {
        self.mods(Key::Char(c), Mods::CTRL)
    }

    fn answer(
        &mut self,
        effect: &Effect,
        outcome: Outcome,
        payload: Option<CompletionPayload>,
    ) -> Vec<Effect> {
        let mut c = Completion::new(effect.id, effect.resource.clone(), outcome);
        c.payload = payload;
        self.send(Msg::Completion(c))
    }

    /// The owner accepts an edit as `revision`.
    fn accept(&mut self, effect: &Effect, revision: u64) -> Vec<Effect> {
        let EffectBody::DocumentEdit(e) = &effect.body else {
            panic!("not an edit: {effect:?}");
        };
        let payload = CompletionPayload::DocumentEdited(DocumentEdited {
            operation_id: e.operation_id.clone(),
            revision: seq(revision),
        });
        self.answer(effect, Outcome::Accepted, Some(payload))
    }

    fn host(&mut self, message: HostMessage) -> Vec<Effect> {
        self.send(Msg::Host(message))
    }

    fn body(&self) -> Rect {
        let frame = self.m.frame().expect("solved");
        frame
            .groups
            .iter()
            .find(|g| g.active.as_ref().map(|a| a.0.as_str()) == Some(self.id.as_str()))
            .expect("the editor's group")
            .body
    }

    fn draw(&self, width: u16, height: u16) -> Buffer {
        let area = Rect::new(0, 0, width, height);
        let mut buf = Buffer::empty(area);
        let theme = Theme::plain();
        let mut cx = ViewCtx::new(&theme, self.m.workspace());
        cx.focused = true;
        self.m.panel(&self.id).unwrap().view(area, &mut buf, &cx);
        buf
    }

    /// The rows as text, a wide glyph once and not again for the cell it covers.
    fn rows(&self, width: u16, height: u16) -> Vec<String> {
        let buf = self.draw(width, height);
        (0..height)
            .map(|y| {
                let mut row = String::new();
                let mut x = 0;
                while x < width {
                    let symbol = buf[(x, y)].symbol();
                    row.push_str(symbol);
                    x += unicode_width(symbol).max(1);
                }
                row.trim_end().to_owned()
            })
            .collect()
    }

    fn screen(&self) -> String {
        let b = self.body();
        self.rows(b.width, b.height).join("\n")
    }

    /// The status line is the last row of the body; a notice that does not
    /// fit beside it wraps onto up to three rows above it.
    fn status(&self) -> String {
        let b = self.body();
        let mut rows = self.rows(b.width, b.height);
        let last = rows.pop().unwrap();
        let tree = semantics(&self.m);
        match tree.node(&NodeId::new(format!("{}/notice", self.id.as_str()))) {
            Some(n) => {
                let (y, h) = (
                    usize::from(n.rect.unwrap().y.saturating_sub(b.y)),
                    usize::from(n.rect.unwrap().height),
                );
                let above = rows[y..y + h].join(" ");
                format!("{last} {above}")
            }
            None => last,
        }
    }

    fn state(&self) -> serde_json::Value {
        self.m
            .panel(&self.id)
            .map(|p| p.serialize())
            .unwrap_or_default()
    }

    fn click(&mut self, x: u16, y: u16, clicks: u8) -> Vec<Effect> {
        let b = self.body();
        let mut fx = vec![];
        for (kind, clicks) in [
            (PointerKind::Down(Button::Left), clicks),
            (PointerKind::Up(Button::Left), 1),
        ] {
            fx.extend(self.send(Msg::Pointer(Pointer {
                kind,
                x: b.x + x,
                y: b.y + y,
                mods: Mods::NONE,
                clicks,
            })));
        }
        fx
    }

    fn tree_ok(&self) {
        let tree = semantics(&self.m);
        tree.validate().expect("the semantic tree is valid");
    }
}

fn unicode_width(s: &str) -> u16 {
    s.width() as u16
}

#[test]
fn the_files_panel_opens_the_editor_and_the_editor_asks_the_owner_for_the_document() {
    let rig = Rig::start();
    let open = rig.open.as_ref().expect("a document open was emitted");
    assert_eq!(open.resource, doc());
    assert!(matches!(open.body, EffectBody::DocumentOpen(_)));
    assert!(rig.screen().contains("Opening"), "{}", rig.screen());
    rig.tree_ok();
}

// ---- helpers for reading what came out -----------------------------------

fn edits(fx: &[Effect]) -> Vec<Effect> {
    of_kind(fx, EffectKind::DocumentEdit)
        .into_iter()
        .cloned()
        .collect()
}

fn the_edit(fx: &[Effect]) -> Effect {
    let mut all = edits(fx);
    assert_eq!(all.len(), 1, "one edit expected in {fx:#?}");
    all.remove(0)
}

fn one(fx: &[Effect], kind: EffectKind) -> Effect {
    let all = of_kind(fx, kind);
    assert_eq!(all.len(), 1, "one {kind:?} expected in {fx:#?}");
    all[0].clone()
}

fn none_of(fx: &[Effect], kind: EffectKind) {
    assert!(
        of_kind(fx, kind).is_empty(),
        "no {kind:?} expected in {fx:#?}"
    );
}

fn changes(e: &Effect) -> Vec<(u32, u32, String)> {
    let EffectBody::DocumentEdit(edit) = &e.body else {
        panic!("not an edit: {e:?}");
    };
    edit.edits
        .iter()
        .map(|c| (c.start, c.end, c.insert.clone()))
        .collect()
}

fn op_id(e: &Effect) -> String {
    let EffectBody::DocumentEdit(edit) = &e.body else {
        panic!("not an edit: {e:?}");
    };
    edit.operation_id.clone()
}

fn utf16(text: &str) -> u32 {
    text.encode_utf16().count() as u32
}

impl Rig {
    /// The text of the first nine lines as drawn, without the gutter.
    fn text(&self) -> String {
        let tree = semantics(&self.m);
        let node = tree
            .node(&NodeId::new(format!("{}/text", self.id.as_str())))
            .expect("the text node");
        let b = self.body();
        let rows = self.rows(b.width, b.height);
        let mut lines: Vec<String> = rows
            .iter()
            .take(usize::from(node.rect.unwrap().height))
            .map(|r| r.get(2..).unwrap_or("").to_owned())
            .collect();
        while lines.last().is_some_and(|l| l.is_empty()) {
            lines.pop();
        }
        lines.join("\n")
    }

    fn node(&self, local: &str) -> theorem_workbench_core::semantics::Node {
        let tree = semantics(&self.m);
        tree.node(&NodeId::new(format!("{}/{local}", self.id.as_str())))
            .unwrap_or_else(|| panic!("no node {local}"))
            .clone()
    }

    fn binding(&self) -> theorem_workbench_core::stale::Binding {
        self.m.panel(&self.id).unwrap().binding().unwrap()
    }

    fn selection_marked(&self, width: u16, height: u16) -> Vec<String> {
        let buf = self.draw(width, height);
        (0..height)
            .map(|y| {
                let mut row = String::new();
                let mut open = false;
                let mut x = 0;
                while x < width {
                    let cell = &buf[(x, y)];
                    let m = cell.modifier;
                    let selected = m.contains(Modifier::UNDERLINED);
                    if selected && !open {
                        row.push('{');
                        open = true;
                    } else if !selected && open {
                        row.push('}');
                        open = false;
                    }
                    row.push_str(cell.symbol());
                    x += unicode_width(cell.symbol()).max(1);
                }
                if open {
                    row.push('}');
                }
                row.trim_end().to_owned()
            })
            .collect()
    }
}

// ---- open ----------------------------------------------------------------

#[test]
fn the_owners_text_is_shown_with_line_numbers_and_a_status_line() {
    let rig = Rig::opened("hello\nworld\n");
    let rows = rig.rows(rig.body().width, rig.body().height);
    assert_eq!(rows[0], "1 hello");
    assert_eq!(rows[1], "2 world");
    let status = rig.status();
    assert!(status.starts_with("a.txt"), "{status}");
    assert!(status.contains("Ln 1, Col 1 (graphemes)"), "{status}");
    assert!(status.contains("r1"), "{status}");
    assert!(!status.contains("modified"), "{status}");
    rig.tree_ok();
}

#[test]
fn a_binary_file_shows_the_owners_reason_and_only_the_actions_that_apply() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Refused {
            code: "binary".into(),
            reason: "a.txt looks like a binary file".into(),
        },
        None,
    );
    let screen = rig.screen();
    assert!(
        screen.contains("a.txt looks like a binary file"),
        "{screen}"
    );
    assert!(screen.contains("[Close"), "{screen}");
    assert!(!screen.contains("[Try again"), "{screen}");
    rig.tree_ok();
    let alert = rig.node("state");
    assert!(
        alert
            .actions
            .iter()
            .any(|a| a.id.as_str() == "document.close" && a.enabled)
    );
    let retry = alert
        .actions
        .iter()
        .find(|a| a.id.as_str() == "document.retry");
    assert!(retry.is_none(), "a binary file has no retry");
}

#[test]
fn a_refusal_that_may_pass_offers_a_retry_that_asks_again() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Refused {
            code: "permission_denied".into(),
            reason: "you may not read a.txt".into(),
        },
        None,
    );
    assert!(rig.screen().contains("[Try again"), "{}", rig.screen());
    let fx = rig.key(Key::Enter);
    let again = one(&fx, EffectKind::DocumentOpen);
    assert_eq!(again.resource, doc());
    assert!(rig.screen().contains("Opening"));
}

#[test]
fn an_uncertain_open_is_shown_as_unknown_and_never_asked_again() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Uncertain {
            reason: "the connection dropped".into(),
        },
        None,
    );
    let screen = rig.screen();
    assert!(screen.contains("Unknown"), "{screen}");
    assert!(screen.contains("the connection dropped"), "{screen}");
    assert!(!screen.contains("[Try again"), "{screen}");
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentOpen);
    let fx = rig.tick();
    none_of(&fx, EffectKind::DocumentOpen);
    rig.tree_ok();
}

#[test]
fn a_failed_open_can_be_retried_and_the_second_answer_shows_the_text() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Failed {
            reason: "the host is busy".into(),
        },
        None,
    );
    assert!(rig.screen().contains("the host is busy"));
    let fx = rig.key(Key::Enter);
    rig.open = Some(one(&fx, EffectKind::DocumentOpen));
    rig.answer_open("fine\n", 1, true);
    assert!(rig.screen().starts_with("1 fine"), "{}", rig.screen());
}

// ---- sending edits ---------------------------------------------------------

#[test]
fn text_typed_while_the_document_opens_lands_once_when_it_arrives() {
    // An explicit open hands the keyboard to the editor at once (SPEC 15.8, IDE-028); what is typed
    // before the owner answers is the person's, and is put into the document exactly once.
    let mut rig = Rig::start();
    assert!(rig.screen().contains("Opening"), "{}", rig.screen());
    let early = rig.typed("dr");
    let pasted = rig.send(Msg::Text("aft".into()));
    none_of(&early, EffectKind::DocumentEdit);
    none_of(&pasted, EffectKind::DocumentEdit);
    let fx = rig.answer_open("hello\n", 1, true);
    let first = the_edit(&fx);
    assert_eq!(first.revision, Some(seq(1)));
    assert_eq!(changes(&first), vec![(0, 0, "draft".to_owned())]);
    rig.accept(&first, 2);
    assert_eq!(rig.text(), "drafthello");
    // Nothing is held over: a second open answer or tick puts nothing in again.
    none_of(&rig.tick(), EffectKind::DocumentEdit);
    assert_eq!(rig.text(), "drafthello");
}

#[test]
fn two_page_sessions_over_one_workspace_never_mint_the_same_operation_id() {
    // The owner journals every operation id it accepted for the workspace's life, past any one page,
    // and refuses one it has seen (duplicate_operation). A reloaded page opens the same panel with the
    // same effect ids, so its first edit must still carry an id the last page never sent.
    let mut ids = vec![];
    for client in ["page-a", "page-b"] {
        let mut rig = Rig::start_as(client, &CAPS, &Drafts::new(), None);
        rig.answer_open("hello\n", 1, true);
        let edit = the_edit(&rig.key(Key::Char('a')));
        ids.push(op_id(&edit));
    }
    assert_ne!(ids[0], ids[1]);
}

#[test]
fn typing_sends_one_edit_at_a_time_in_order_with_the_base_revision_and_an_operation_id() {
    let mut rig = Rig::opened("hello\n");
    let first = the_edit(&rig.key(Key::Char('a')));
    assert_eq!(first.revision, Some(seq(1)));
    assert_eq!(changes(&first), vec![(0, 0, "a".to_owned())]);
    let EffectBody::DocumentEdit(body) = &first.body else {
        unreachable!()
    };
    assert_eq!(body.unit, CoordinateUnit::Utf16);
    assert!(rig.status().contains("sending"), "{}", rig.status());

    let held = rig.key(Key::Char('b'));
    none_of(&held, EffectKind::DocumentEdit);

    let next = the_edit(&rig.accept(&first, 2));
    assert_eq!(next.revision, Some(seq(2)));
    assert_eq!(changes(&next), vec![(1, 1, "b".to_owned())]);
    assert_ne!(op_id(&first), op_id(&next));

    let end = rig.accept(&next, 3);
    none_of(&end, EffectKind::DocumentEdit);
    assert!(!rig.status().contains("sending"));
    assert!(rig.status().contains("modified"));
    assert_eq!(rig.binding().revision, Some(seq(3)));
}

#[test]
fn an_acknowledgement_on_the_host_stream_advances_like_the_completion() {
    let mut rig = Rig::opened("hello\n");
    let first = the_edit(&rig.key(Key::Char('a')));
    rig.key(Key::Char('b'));
    let fx = rig.host(HostMessage::DocumentAcknowledged {
        resource: doc(),
        revision: seq(2),
        operation_id: op_id(&first),
    });
    let next = the_edit(&fx);
    assert_eq!(next.revision, Some(seq(2)));
    // The completion for the same edit then arrives: nothing is sent twice.
    let fx = rig.accept(&first, 2);
    none_of(&fx, EffectKind::DocumentEdit);
}

#[test]
fn a_refused_edit_keeps_the_text_shows_the_reason_and_waits_for_a_choice() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    let fx = rig.answer(
        &e,
        Outcome::Refused {
            code: "invalid".into(),
            reason: "that edit is not allowed here".into(),
        },
        None,
    );
    none_of(&fx, EffectKind::DocumentEdit);
    let screen = rig.screen();
    assert!(screen.contains("that edit is not allowed here"), "{screen}");
    assert!(screen.contains("[Keep my text Alt+M]"), "{screen}");
    assert!(rig.text().starts_with("Xhello"), "{}", rig.text());
    assert!(rig.status().contains("modified"));
    // Typing on does not send behind the held edit.
    let fx = rig.key(Key::Char('Y'));
    none_of(&fx, EffectKind::DocumentEdit);
    rig.tree_ok();
}

#[test]
fn keeping_my_text_after_a_refusal_sends_it_again_and_settles_the_held_one() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Refused {
            code: "invalid".into(),
            reason: "try later".into(),
        },
        None,
    );
    let fx = rig.mods(Key::Char('m'), Mods::ALT);
    let again = the_edit(&fx);
    assert_eq!(changes(&again), vec![(0, 0, "X".to_owned())]);
    assert_ne!(op_id(&again), op_id(&e), "a new operation id");
    let settle = one(&fx, EffectKind::DocumentSettle);
    let EffectBody::DocumentSettle(s) = &settle.body else {
        unreachable!()
    };
    assert_eq!(s.operation_id, op_id(&e));
}

fn conflict_payload(e: &Effect, current: &str, revision: u64) -> CompletionPayload {
    CompletionPayload::DocumentConflicted(DocumentConflicted {
        operation_id: op_id(e),
        base_revision: seq(1),
        current: DocumentCurrent {
            revision: seq(revision),
            text: current.into(),
        },
        pending: vec![PendingEdit {
            operation_id: op_id(e),
            base_revision: seq(1),
            edits: vec![CoreChange {
                start: 0,
                end: 0,
                insert: "X".into(),
            }],
            state: PendingState::Conflicted,
            reason: None,
        }],
    })
}

fn conflicted(rig: &mut Rig) -> Effect {
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Refused {
            code: "conflict".into(),
            reason: "the document moved on".into(),
        },
        Some(conflict_payload(&e, "hello!\n", 2)),
    );
    e
}

#[test]
fn a_conflict_shows_both_sides_and_is_never_resolved_by_itself() {
    let mut rig = Rig::opened("hello\n");
    let e = conflicted(&mut rig);
    let screen = rig.screen();
    assert!(screen.contains("Mine: \"X\""), "{screen}");
    assert!(screen.contains("Theirs: \"!\""), "{screen}");
    for button in [
        "[Keep my text Alt+M]",
        "[Take their text Alt+T]",
        "[Keep both Alt+B]",
    ] {
        assert!(screen.contains(button), "{button} in\n{screen}");
    }
    // Both are in the text: theirs, with mine on top.
    assert!(rig.text().starts_with("Xhello!"), "{}", rig.text());
    // Time passing does not choose.
    let fx = rig.tick();
    none_of(&fx, EffectKind::DocumentEdit);
    none_of(&fx, EffectKind::DocumentSettle);
    assert!(rig.screen().contains("[Keep my text"));
    let alert = rig.node("strip");
    let ids: Vec<_> = alert
        .actions
        .iter()
        .map(|a| a.id.as_str().to_owned())
        .collect();
    assert!(ids.contains(&"document.keepMine".to_owned()), "{ids:?}");
    assert!(ids.contains(&"document.takeTheirs".to_owned()), "{ids:?}");
    assert!(ids.contains(&"document.keepBoth".to_owned()), "{ids:?}");
    rig.tree_ok();
    let _ = e;
}

#[test]
fn keeping_mine_in_a_conflict_sends_it_on_top_of_their_revision() {
    let mut rig = Rig::opened("hello\n");
    let e = conflicted(&mut rig);
    let fx = rig.mods(Key::Char('m'), Mods::ALT);
    let again = the_edit(&fx);
    assert_eq!(again.revision, Some(seq(2)));
    assert_eq!(changes(&again), vec![(0, 0, "X".to_owned())]);
    let settle = one(&fx, EffectKind::DocumentSettle);
    let EffectBody::DocumentSettle(s) = &settle.body else {
        unreachable!()
    };
    assert_eq!(s.operation_id, op_id(&e));
    assert!(!rig.screen().contains("[Keep my text"));
}

#[test]
fn taking_theirs_drops_my_edit_and_keeps_my_text_to_copy() {
    let mut rig = Rig::opened("hello\n");
    conflicted(&mut rig);
    let fx = rig.mods(Key::Char('t'), Mods::ALT);
    none_of(&fx, EffectKind::DocumentEdit);
    one(&fx, EffectKind::DocumentSettle);
    assert_eq!(rig.text(), "hello!");
    let screen = rig.screen();
    assert!(screen.contains("Your text is kept"), "{screen}");
    let fx = rig.mods(Key::Char('y'), Mods::ALT);
    let write = one(&fx, EffectKind::ClipboardWrite);
    let EffectBody::ClipboardWrite(w) = &write.body else {
        unreachable!()
    };
    assert_eq!(w.text, "Xhello!\n", "the whole text from before");
}

#[test]
fn keeping_both_puts_my_text_next_to_theirs() {
    let mut rig = Rig::opened("hello\n");
    conflicted(&mut rig);
    let fx = rig.mods(Key::Char('b'), Mods::ALT);
    one(&fx, EffectKind::DocumentSettle);
    let sent = the_edit(&fx);
    assert_eq!(sent.revision, Some(seq(2)));
    assert!(
        rig.text().contains('X') && rig.text().contains("hello!"),
        "{}",
        rig.text()
    );
}

#[test]
fn an_uncertain_edit_blocks_what_follows_and_is_resent_only_when_asked() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Uncertain {
            reason: "the connection dropped".into(),
        },
        None,
    );
    assert!(
        rig.screen()
            .contains("Unknown whether the owner took an edit")
    );
    assert!(rig.status().contains("edit unknown"), "{}", rig.status());
    let fx = rig.key(Key::Char('Y'));
    none_of(&fx, EffectKind::DocumentEdit);
    let fx = rig.tick();
    none_of(&fx, EffectKind::DocumentEdit);
    let fx = rig.mods(Key::Char('r'), Mods::ALT);
    let again = the_edit(&fx);
    assert_eq!(
        op_id(&again),
        op_id(&e),
        "the same id, so the owner takes it once"
    );
    // The owner says it had it: the held edit after it goes out next.
    let next = the_edit(&rig.accept(&again, 2));
    assert_eq!(changes(&next), vec![(1, 1, "Y".to_owned())]);
}

// ---- remote changes and undo -----------------------------------------------

fn remote_insert(revision: u64, at: u32, text: &str) -> HostMessage {
    HostMessage::DocumentChanged {
        resource: doc(),
        revision: seq(revision),
        actor: "other".into(),
        operation_id: None,
        unit: CoordinateUnit::Utf16,
        edits: vec![CoreChange {
            start: at,
            end: at,
            insert: text.into(),
        }],
    }
}

#[test]
fn a_remote_change_is_rebased_under_an_edit_in_flight() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.host(remote_insert(2, 5, "!"));
    assert_eq!(rig.text(), "Xhello!");
    assert_eq!(rig.binding().revision, Some(seq(2)));
    // The owner took mine on top of theirs.
    rig.accept(&e, 3);
    assert_eq!(rig.text(), "Xhello!");
    assert_eq!(rig.binding().revision, Some(seq(3)));
}

#[test]
fn undo_and_redo_survive_a_remote_change() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.host(remote_insert(3, 0, ">> "));
    assert_eq!(rig.text(), ">> Xhello");
    let undo = the_edit(&rig.chord('z'));
    assert_eq!(
        changes(&undo),
        vec![(3, 4, String::new())],
        "X, where it moved to"
    );
    assert_eq!(rig.text(), ">> hello");
    rig.accept(&undo, 4);
    rig.host(remote_insert(5, 0, "# "));
    let redo = the_edit(&rig.mods(Key::Char('Z'), Mods::CTRL));
    assert_eq!(changes(&redo), vec![(5, 5, "X".to_owned())]);
    assert_eq!(rig.text(), "# >> Xhello");
}

#[test]
fn a_resync_replaces_the_text_under_pending_edits() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.host(HostMessage::DocumentResync {
        resource: doc(),
        revision: seq(4),
        text: "hello there\n".into(),
    });
    assert_eq!(rig.text(), "Xhello there");
    assert_eq!(rig.binding().revision, Some(seq(4)));
    rig.accept(&e, 5);
    assert_eq!(rig.binding().revision, Some(seq(5)));
}

#[test]
fn a_gap_in_the_stream_holds_edits_until_the_owner_resyncs() {
    let mut rig = Rig::opened("hello\n");
    rig.host(remote_insert(4, 0, "x"));
    assert!(rig.status().contains("out of sync"), "{}", rig.status());
    let fx = rig.key(Key::Char('Z'));
    none_of(&fx, EffectKind::DocumentEdit);
    let fx = rig.host(HostMessage::DocumentResync {
        resource: doc(),
        revision: seq(4),
        text: "xhello\n".into(),
    });
    let e = the_edit(&fx);
    assert_eq!(e.revision, Some(seq(4)));
    assert!(!rig.status().contains("out of sync"));
}

// ---- save ------------------------------------------------------------------

#[test]
fn a_clean_document_has_nothing_to_save_and_says_so() {
    let mut rig = Rig::opened("hello\n");
    let fx = rig.chord('s');
    none_of(&fx, EffectKind::DocumentSave);
    assert!(rig.status().contains("nothing to save"), "{}", rig.status());
    let save = rig
        .node("text")
        .actions
        .into_iter()
        .find(|a| a.id.as_str() == "document.save")
        .unwrap();
    assert!(!save.enabled);
    assert!(save.reason.unwrap().contains("nothing to save"));
}

#[test]
fn saving_sends_the_accepted_revision_and_clears_the_modified_flag_when_the_owner_says_so() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    assert!(rig.status().contains("modified"));
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    assert_eq!(save.revision, Some(seq(2)));
    assert!(rig.status().contains("saving"), "{}", rig.status());
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(2),
        })),
    );
    assert!(!rig.status().contains("modified"), "{}", rig.status());
    assert!(!rig.status().contains("saving"));
}

#[test]
fn saving_while_an_edit_is_in_flight_waits_for_it_and_says_so() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    let fx = rig.chord('s');
    none_of(&fx, EffectKind::DocumentSave);
    assert!(rig.status().contains("save waits"), "{}", rig.status());
    let fx = rig.accept(&e, 2);
    let save = one(&fx, EffectKind::DocumentSave);
    assert_eq!(
        save.revision,
        Some(seq(2)),
        "the save is of what the owner accepted"
    );
}

#[test]
fn a_save_of_revision_n_does_not_clear_the_dirt_of_edits_typed_after_it() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    let y = the_edit(&rig.key(Key::Char('Y')));
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(2),
        })),
    );
    assert!(
        rig.status().contains("modified"),
        "Y is not saved: {}",
        rig.status()
    );
    rig.accept(&y, 3);
    assert!(rig.status().contains("modified"), "{}", rig.status());
    let node = rig.node("text");
    assert!(node.state.description.unwrap().contains("modified"));
}

#[test]
fn a_refused_save_keeps_the_modified_flag_and_shows_the_reason() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    rig.answer(
        &save,
        Outcome::Refused {
            code: "disk_full".into(),
            reason: "the disk is full".into(),
        },
        None,
    );
    assert!(rig.status().contains("modified"));
    assert!(
        rig.status().contains("the disk is full"),
        "{}",
        rig.status()
    );
}

#[test]
fn an_uncertain_save_is_shown_as_unknown_and_the_document_stays_modified() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    rig.answer(
        &save,
        Outcome::Uncertain {
            reason: "no answer".into(),
        },
        None,
    );
    assert!(rig.status().contains("save unknown"), "{}", rig.status());
    assert!(rig.status().contains("modified"));
    // Asking again is the person's call.
    one(&rig.chord('s'), EffectKind::DocumentSave);
}

#[test]
fn the_owner_saying_it_saved_on_the_stream_clears_the_flag() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.host(HostMessage::DocumentSaved {
        resource: doc(),
        revision: seq(2),
    });
    assert!(!rig.status().contains("modified"), "{}", rig.status());
}

#[test]
fn a_file_changed_on_disk_offers_both_ways_and_reconciles_through_the_owner() {
    let mut rig = Rig::opened("hello\n");
    rig.host(HostMessage::DocumentConflict {
        resource: doc(),
        revision: seq(2),
        disk_deleted: false,
        disk_text: None,
    });
    assert!(
        rig.screen().contains("The file changed on disk"),
        "{}",
        rig.screen()
    );
    let fx = rig.mods(Key::Char('d'), Mods::ALT);
    let rec = one(&fx, EffectKind::DocumentReconcile);
    rig.answer(
        &rec,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentReconciled(
            theorem_workbench_core::completion::DocumentReconciled {
                revision: seq(3),
                text: "from disk\n".into(),
            },
        )),
    );
    assert_eq!(rig.text(), "from disk");
    assert!(
        !rig.status().contains("modified"),
        "the disk is what is saved"
    );
    assert!(!rig.screen().contains("changed on disk"));
}

// ---- the file on disk beside the text --------------------------------------

/// The file changed on disk to `text` (`None`: nobody could read it).
fn disk_is(rig: &mut Rig, text: Option<&str>) -> Vec<Effect> {
    rig.host(HostMessage::DocumentConflict {
        resource: doc(),
        revision: seq(2),
        disk_deleted: false,
        disk_text: text.map(Into::into),
    })
}

/// `Xhello` typed over `hello`, accepted by the owner, and `theirs` on disk.
fn apart(width: u16) -> Rig {
    let mut rig = dirty_at(width);
    disk_is(&mut rig, Some("theirs\n"));
    rig
}

fn shown_beside(rig: &Rig) -> bool {
    let screen = rig.screen();
    screen.contains("- theirs") && screen.contains("+ Xhello")
}

fn reconciled(rig: &mut Rig, asked: &Effect, revision: u64, text: &str) {
    rig.answer(
        asked,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentReconciled(
            theorem_workbench_core::completion::DocumentReconciled {
                revision: seq(revision),
                text: text.into(),
            },
        )),
    );
}

#[test]
fn the_file_on_disk_is_shown_beside_the_text_and_nothing_typed_there_reaches_the_text() {
    let mut rig = apart(80);
    assert!(
        rig.screen().contains("[Compare with the file Alt+C]"),
        "{}",
        rig.screen()
    );
    none_of(
        &rig.mods(Key::Char('c'), Mods::ALT),
        EffectKind::DocumentReconcile,
    );
    assert!(shown_beside(&rig), "{}", rig.screen());
    // Colour is not what tells the sides apart, and a reader hears the same.
    let beside = rig.node("compare");
    assert!(beside.state.focused);
    assert_eq!(
        beside.state.description.as_deref(),
        Some("- only in the file: 1 line   + only in your text: 1 line")
    );
    assert!(!rig.node("text").state.focused);
    rig.tree_ok();

    for fx in [
        rig.typed("abc\n"),
        rig.send(Msg::Text("more".into())),
        rig.send(Msg::Paste("pasted".into())),
        rig.send(Msg::Composition(Composition::Start)),
        rig.send(Msg::Composition(Composition::Update { text: "ni".into() })),
        rig.send(Msg::Composition(Composition::End {
            text: "\u{4f60}".into(),
        })),
        rig.key(Key::Backspace),
        rig.chord('z'),
        rig.click(6, 4, 1),
    ] {
        none_of(&fx, EffectKind::DocumentEdit);
    }
    assert!(shown_beside(&rig), "{}", rig.screen());

    // It closes back onto the text as it was, with the choice still open.
    rig.key(Key::Esc);
    assert_eq!(rig.text(), "Xhello");
    assert!(
        rig.screen().contains("The file changed on disk"),
        "{}",
        rig.screen()
    );
    rig.mods(Key::Char('c'), Mods::ALT);
    rig.mods(Key::Char('c'), Mods::ALT);
    assert_eq!(rig.text(), "Xhello", "the same key closes it");
}

#[test]
fn a_comparison_that_cannot_be_shown_is_not_offered_and_says_why_when_asked() {
    let mut rig = dirty_at(80);
    act(&mut rig, "document.compare");
    assert!(
        rig.status().contains("has not changed under the editor"),
        "{}",
        rig.status()
    );
    disk_is(&mut rig, None);
    assert!(!rig.screen().contains("[Compare"), "{}", rig.screen());
    assert!(
        rig.screen().contains("[Take the file on disk"),
        "{}",
        rig.screen()
    );
    rig.mods(Key::Char('c'), Mods::ALT);
    assert!(
        rig.status().contains("could not be read here"),
        "{}",
        rig.status()
    );
    assert_eq!(rig.text(), "Xhello");
}

#[test]
fn a_long_comparison_is_moved_through_by_key_and_wheel() {
    let mut rig = dirty_at(43);
    let theirs: String = (0..200).map(|n| format!("theirs {n}\n")).collect();
    disk_is(&mut rig, Some(&theirs));
    rig.mods(Key::Char('c'), Mods::ALT);
    assert!(rig.screen().contains("- theirs 0"), "{}", rig.screen());
    rig.key(Key::End);
    assert!(rig.screen().contains("+ Xhello"), "{}", rig.screen());
    assert!(!rig.screen().contains("- theirs 0\n"), "{}", rig.screen());
    rig.key(Key::Home);
    rig.key(Key::Down);
    let screen = rig.screen();
    assert!(!screen.contains("- theirs 0\n"), "{screen}");
    assert!(screen.contains("- theirs 1\n"), "{screen}");
    let b = rig.body();
    rig.send(Msg::Pointer(Pointer {
        kind: PointerKind::Wheel { dx: 0, dy: 1 },
        x: b.x + 4,
        y: b.y + 6,
        mods: Mods::NONE,
        clicks: 0,
    }));
    assert!(!rig.screen().contains("- theirs 1\n"), "{}", rig.screen());
}

#[test]
fn taking_the_file_from_the_comparison_keeps_my_text_to_copy() {
    let mut rig = apart(80);
    rig.mods(Key::Char('c'), Mods::ALT);
    let asked = one(
        &rig.mods(Key::Char('d'), Mods::ALT),
        EffectKind::DocumentReconcile,
    );
    reconciled(&mut rig, &asked, 3, "theirs\n");
    assert_eq!(rig.text(), "theirs", "the comparison is over");
    let screen = rig.screen();
    assert!(screen.contains("[Copy"), "{screen}");
    let clip = one(
        &act(&mut rig, "document.copyMine"),
        EffectKind::ClipboardWrite,
    );
    let EffectBody::ClipboardWrite(w) = &clip.body else {
        unreachable!()
    };
    assert_eq!(w.text, "Xhello\n");

    // With nothing unsaved there is nothing to keep.
    let mut clean = Rig::opened("hello\n");
    disk_is(&mut clean, Some("theirs\n"));
    let asked = one(
        &clean.mods(Key::Char('d'), Mods::ALT),
        EffectKind::DocumentReconcile,
    );
    reconciled(&mut clean, &asked, 3, "theirs\n");
    assert!(!clean.screen().contains("[Copy"), "{}", clean.screen());
}

#[test]
fn my_text_is_written_over_the_file_only_with_every_key_typed_before_the_choice() {
    let mut rig = apart(80);
    let first = the_edit(&rig.key(Key::Char('Y')));
    let fx = rig.mods(Key::Char('k'), Mods::ALT);
    none_of(&fx, EffectKind::DocumentReconcile);
    let fx = rig.accept(&first, 3);
    let asked = one(&fx, EffectKind::DocumentReconcile);
    let EffectBody::DocumentReconcile(body) = &asked.body else {
        unreachable!()
    };
    assert_eq!(
        body.keep,
        theorem_workbench_core::effect::ReconcileKeep::Authority
    );
    reconciled(&mut rig, &asked, 4, "XYhello\n");
    assert_eq!(rig.text(), "XYhello");
    assert!(
        rig.status().contains("written over the file"),
        "{}",
        rig.status()
    );
    assert!(!rig.screen().contains("[Copy"), "{}", rig.screen());
}

#[test]
fn a_choice_that_still_waits_is_not_applied_to_another_version_of_the_file() {
    let chosen = |next_on_disk: &str| {
        let mut rig = apart(80);
        let first = the_edit(&rig.key(Key::Char('Y')));
        // It waits for the key before it.
        let fx = rig.mods(Key::Char('k'), Mods::ALT);
        none_of(&fx, EffectKind::DocumentReconcile);
        disk_is(&mut rig, Some(next_on_disk));
        let fx = rig.accept(&first, 3);
        (rig, of_kind(&fx, EffectKind::DocumentReconcile).len())
    };
    let (_, sent) = chosen("theirs\n");
    assert_eq!(
        sent, 1,
        "the same file, said twice, is the one chosen about"
    );
    let (mut rig, sent) = chosen("something newer\n");
    assert_eq!(sent, 0);
    let screen = rig.screen();
    assert!(screen.contains("so nothing was settled"), "{screen}");
    assert!(screen.contains("The file changed on disk"), "{screen}");
    assert_eq!(rig.text(), "XYhello");
    // Asked again, about what is there now, it goes.
    one(
        &rig.mods(Key::Char('k'), Mods::ALT),
        EffectKind::DocumentReconcile,
    );
}

#[test]
fn escape_puts_away_what_was_said_before_it_drops_the_text_that_was_kept() {
    let mut rig = apart(80);
    let asked = one(
        &rig.mods(Key::Char('d'), Mods::ALT),
        EffectKind::DocumentReconcile,
    );
    reconciled(&mut rig, &asked, 3, "theirs\n");
    let told = rig.screen();
    assert!(told.contains("[Copy"), "{told}");
    rig.key(Key::Esc);
    let screen = rig.screen();
    assert_ne!(screen, told, "the first one puts the notice away");
    assert!(screen.contains("[Copy"), "{screen}");
    rig.key(Key::Esc);
    assert!(!rig.screen().contains("[Copy"), "{}", rig.screen());
}

#[test]
fn an_agent_cannot_choose_between_the_file_and_the_persons_text() {
    let mut rig = apart(80);
    for id in [
        "document.compare",
        "document.keepDisk",
        "document.keepAuthority",
    ] {
        let fx = rig.action(
            id,
            Actor::Agent {
                run_id: "run".into(),
            },
        );
        none_of(&fx, EffectKind::DocumentReconcile);
        assert!(!shown_beside(&rig), "{id}: {}", rig.screen());
    }
    // The same actions are the person's.
    rig.action("document.compare", Actor::Human);
    assert!(shown_beside(&rig), "{}", rig.screen());
    one(
        &rig.action("document.keepDisk", Actor::Human),
        EffectKind::DocumentReconcile,
    );
}

#[test]
fn the_find_bar_keeps_its_own_use_of_the_compare_chord() {
    let mut rig = apart(80);
    rig.chord('f');
    rig.typed("XHELLO");
    let before = rig.screen();
    rig.mods(Key::Char('c'), Mods::ALT);
    assert!(!shown_beside(&rig), "{}", rig.screen());
    assert_ne!(rig.screen(), before, "letter case now counts");
}

#[test]
fn every_choice_about_the_file_is_whole_and_works_at_any_width() {
    let beside = |w| {
        let mut rig = apart(w);
        rig.mods(Key::Char('c'), Mods::ALT);
        rig
    };
    for w in WIDTHS {
        check_buttons(&apart, "strip:", w);
        assert_eq!(apart(w).buttons("strip:").len(), 3, "{w}");
        check_buttons(&beside, "strip:", w);
        assert_eq!(beside(w).buttons("strip:").len(), 3, "{w}");
    }
}

// ---- discarding ------------------------------------------------------------

impl Rig {
    fn action(&mut self, id: &str, actor: Actor) -> Vec<Effect> {
        self.send(Msg::Action {
            id: ActionId::new(id),
            actor,
        })
    }
}

#[test]
fn unsaved_edits_are_discarded_only_after_the_person_confirms() {
    let question = "Discard your unsaved edits";
    // It has no chord, so the text has to name it for a command list.
    let offered = |rig: &Rig| {
        let text = rig.node("text");
        let revert = text
            .actions
            .iter()
            .find(|a| a.id.as_str() == "document.revert");
        revert.expect("discarding is offered").enabled
    };
    let mut rig = Rig::opened("hello\n");
    assert!(!offered(&rig), "nothing is unsaved yet");
    none_of(
        &rig.action("document.revert", Actor::Human),
        EffectKind::DocumentRevert,
    );
    assert!(!rig.screen().contains(question), "nothing is unsaved yet");

    let e = the_edit(&rig.key(Key::Char('X')));
    none_of(
        &rig.action("document.revert", Actor::Human),
        EffectKind::DocumentRevert,
    );
    assert!(!rig.screen().contains(question), "the edit is not answered");
    rig.accept(&e, 2);
    assert!(offered(&rig));

    // The confirming key says nothing before the question is asked.
    none_of(
        &rig.mods(Key::Char('g'), Mods::ALT),
        EffectKind::DocumentRevert,
    );
    for cancel in [Key::Esc, Key::Char('Y')] {
        let fx = rig.action("document.revert", Actor::Human);
        none_of(&fx, EffectKind::DocumentRevert);
        assert!(rig.screen().contains(question), "{}", rig.screen());
        rig.tree_ok();
        let fx = rig.key(cancel);
        none_of(&fx, EffectKind::DocumentRevert);
        assert!(!rig.screen().contains(question), "{cancel:?} cancels");
        if cancel != Key::Esc {
            rig.accept(&the_edit(&fx), 3);
        }
    }
    assert_eq!(rig.text(), "XYhello");

    rig.action("document.revert", Actor::Human);
    let revert = one(
        &rig.mods(Key::Char('g'), Mods::ALT),
        EffectKind::DocumentRevert,
    );
    assert_eq!(rig.text(), "XYhello", "the owner has not answered yet");
    rig.answer(
        &revert,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentReconciled(
            theorem_workbench_core::completion::DocumentReconciled {
                revision: seq(4),
                text: "hello\n".into(),
            },
        )),
    );
    assert_eq!(rig.text(), "hello");
    assert!(!rig.status().contains("modified"), "{}", rig.status());
    assert!(rig.status().contains("discarded"), "{}", rig.status());
}

#[test]
fn a_refused_discard_keeps_the_edits_and_an_agent_cannot_ask() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    let agent = || Actor::Agent {
        run_id: "run".into(),
    };
    rig.action("document.revert", agent());
    assert!(!rig.screen().contains("Discard your unsaved"));
    rig.action("document.revert", Actor::Human);
    none_of(
        &rig.action("document.revertConfirm", agent()),
        EffectKind::DocumentRevert,
    );
    let revert = one(
        &rig.action("document.revertConfirm", Actor::Human),
        EffectKind::DocumentRevert,
    );
    rig.answer(
        &revert,
        Outcome::Refused {
            code: "disk_missing".into(),
            reason: "The file is gone.".into(),
        },
        None,
    );
    assert_eq!(rig.text(), "Xhello");
    assert!(rig.status().contains("modified"), "{}", rig.status());
    assert!(
        rig.status().contains("The file is gone."),
        "{}",
        rig.status()
    );
}

// ---- search ----------------------------------------------------------------

#[test]
fn search_counts_matches_steps_both_ways_and_toggles_case() {
    let mut rig = Rig::opened("alpha beta alpha\nALPHA\n");
    rig.chord('f');
    rig.typed("alpha");
    let bar = rig.screen().lines().next().unwrap().to_owned();
    assert!(bar.starts_with("Find alpha"), "{bar}");
    assert!(bar.contains("1 of 3"), "{bar}");
    rig.key(Key::F3);
    assert!(rig.screen().lines().next().unwrap().contains("2 of 3"));
    rig.key(Key::F3);
    rig.key(Key::F3);
    assert!(
        rig.screen().lines().next().unwrap().contains("1 of 3"),
        "wraps"
    );
    rig.mods(Key::F3, Mods::SHIFT);
    assert!(
        rig.screen().lines().next().unwrap().contains("3 of 3"),
        "wraps back"
    );
    rig.mods(Key::Char('c'), Mods::ALT);
    assert!(rig.screen().lines().next().unwrap().contains("(case)"));
    assert!(
        rig.screen().lines().next().unwrap().contains("2 matches"),
        "{}",
        rig.screen()
    );
    rig.key(Key::Esc);
    assert!(!rig.screen().contains("Find"));
    rig.tree_ok();
}

#[test]
fn search_matches_are_found_again_when_the_revision_changes() {
    let mut rig = Rig::opened("alpha\n");
    rig.chord('f');
    rig.typed("alpha");
    assert!(rig.screen().lines().next().unwrap().contains("1 of 1"));
    rig.host(remote_insert(2, 0, "alpha "));
    let bar = rig.screen().lines().next().unwrap().to_owned();
    assert!(bar.contains("of 2"), "{bar}");
    rig.typed("z");
    assert!(rig.screen().lines().next().unwrap().contains("no matches"));
}

// ---- clipboard -------------------------------------------------------------

#[test]
fn copy_goes_through_the_clipboard_effect_and_says_so_when_accepted() {
    let mut rig = Rig::opened("hello\n");
    rig.chord('a');
    let write = one(&rig.chord('c'), EffectKind::ClipboardWrite);
    let EffectBody::ClipboardWrite(w) = &write.body else {
        unreachable!()
    };
    assert_eq!(w.text, "hello\n");
    assert_eq!(write.resource, ResourceRef::None);
    rig.answer(&write, Outcome::Accepted, None);
    assert!(rig.status().contains("Copied."), "{}", rig.status());
}

#[test]
fn cut_deletes_only_after_the_clipboard_took_the_text() {
    let mut rig = Rig::opened("hello\n");
    rig.mods(Key::Char('a'), Mods::CTRL);
    let write = one(&rig.chord('x'), EffectKind::ClipboardWrite);
    assert_eq!(
        rig.text(),
        "hello",
        "still there until the write is accepted"
    );
    // A host-only answer reaches the panel in the turn it arrives, so the
    // delete goes out with it.
    let fx = rig.answer(&write, Outcome::Accepted, None);
    assert_eq!(rig.text(), "");
    let cut = the_edit(&fx);
    assert_eq!(changes(&cut), vec![(0, 6, String::new())]);
    assert_eq!(rig.text(), "");
}

#[test]
fn a_refused_cut_leaves_the_text_alone() {
    let mut rig = Rig::opened("hello\n");
    rig.chord('a');
    let write = one(&rig.chord('x'), EffectKind::ClipboardWrite);
    let fx = rig.answer(
        &write,
        Outcome::Refused {
            code: "denied".into(),
            reason: "the browser would not allow it".into(),
        },
        None,
    );
    none_of(&fx, EffectKind::DocumentEdit);
    none_of(&rig.tick(), EffectKind::DocumentEdit);
    assert_eq!(rig.text(), "hello");
    let status = rig.status();
    assert!(
        status.contains("Not cut") && status.contains("the browser would not allow it"),
        "{status}"
    );
}

#[test]
fn paste_reads_the_clipboard_through_an_effect_and_inserts_the_answer() {
    let mut rig = Rig::opened("hello\n");
    let read = one(&rig.chord('v'), EffectKind::ClipboardRead);
    let fx = rig.answer(
        &read,
        Outcome::Accepted,
        Some(CompletionPayload::Clipboard(ClipboardText {
            text: "one\r\ntwo".into(),
        })),
    );
    let e = the_edit(&fx);
    assert_eq!(
        changes(&e),
        vec![(0, 0, "one\ntwo".to_owned())],
        "line breaks are the document's"
    );
    assert_eq!(rig.text(), "one\ntwohello");
}

#[test]
fn text_pasted_by_the_host_is_inserted_like_the_clipboard_answer() {
    let mut rig = Rig::opened("hello\n");
    let fx = rig.send(Msg::Paste("pasted".into()));
    let e = the_edit(&fx);
    assert_eq!(changes(&e), vec![(0, 0, "pasted".to_owned())]);
}

// ---- pointer ---------------------------------------------------------------

#[test]
fn a_click_places_the_caret_and_the_status_line_follows() {
    let mut rig = Rig::opened("hello world\nsecond line\n");
    rig.click(2 + 6, 1, 1);
    let status = rig.status();
    assert!(status.contains("Ln 2, Col 7"), "{status}");
}

#[test]
fn a_double_click_selects_a_word_and_a_triple_click_selects_the_line() {
    let mut rig = Rig::opened("hello world\nsecond line\n");
    rig.click(2 + 7, 0, 2);
    assert!(rig.status().contains("5 selected"), "{}", rig.status());
    rig.click(2 + 7, 0, 3);
    assert!(rig.status().contains("12 selected"), "{}", rig.status());
}

/// The cell the panel reports to the host, and the first one it marked itself.
fn carets(rig: &Rig) -> [Option<(u16, u16)>; 2] {
    let body = rig.body();
    let mark = ratatui::style::Color::Rgb(1, 2, 3);
    let mut theme = Theme::plain();
    theme.caret = theme.caret.bg(mark);
    let mut cx = ViewCtx::new(&theme, rig.m.workspace());
    cx.focused = true;
    let panel = rig.m.panel(&rig.id).unwrap();
    let mut buf = Buffer::empty(body);
    panel.view(body, &mut buf, &cx);
    let marked = body
        .positions()
        .find(|at| buf[*at].bg == mark)
        .map(|at| (at.x, at.y));
    [panel.caret(body).map(|c| (c.x, c.y)), marked]
}

#[test]
fn the_host_is_told_the_cell_the_caret_is_drawn_in() {
    let mut rig = Rig::opened("a文b\nsecond\n");
    let mut seen = vec![];
    let mut same = |rig: &Rig, what: &str| {
        let [told, drawn] = carets(rig);
        assert!(told.is_some(), "{what}");
        assert_eq!(told, drawn, "{what}");
        assert!(!seen.contains(&told), "{what} is where an earlier one was");
        seen.push(told);
    };
    same(&rig, "the start of the text");
    rig.key(Key::Right);
    rig.key(Key::Right);
    same(&rig, "after a wide character");
    rig.key(Key::Down);
    same(&rig, "the next line");
    rig.chord('f');
    rig.typed("sec");
    same(&rig, "what to find");
    rig.typed(&"long ".repeat(60));
    same(&rig, "more than the field shows");
    rig.chord('h');
    rig.typed("new");
    same(&rig, "what to put there");
    rig.key(Key::Esc);
    rig.key(Key::F2);
    same(&rig, "the new name");
}

#[test]
fn dragging_selects_and_the_wheel_scrolls_without_moving_the_caret() {
    let mut rig = Rig::opened("hello world\nsecond line\n");
    let b = rig.body();
    let at = |kind, x: u16| {
        Msg::Pointer(Pointer {
            kind,
            x: b.x + x,
            y: b.y,
            mods: Mods::NONE,
            clicks: 1,
        })
    };
    rig.send(at(PointerKind::Down(Button::Left), 3));
    rig.send(at(PointerKind::Move, 6));
    rig.send(at(PointerKind::Up(Button::Left), 6));
    assert!(rig.status().contains("3 selected"), "{}", rig.status());

    let long: String = (1..=80).map(|n| format!("line {n}\n")).collect();
    let mut rig = Rig::opened(&long);
    rig.send(Msg::Pointer(Pointer {
        kind: PointerKind::Wheel { dx: 0, dy: 6 },
        x: rig.body().x + 4,
        y: rig.body().y + 3,
        mods: Mods::NONE,
        clicks: 1,
    }));
    let rows = rig.rows(rig.body().width, rig.body().height);
    assert!(rows[0].starts_with(" 7 line 7"), "{:?}", rows[0]);
    assert!(
        rig.status().contains("Ln 1, Col 1"),
        "the caret did not move: {}",
        rig.status()
    );
}

// ---- positions -------------------------------------------------------------

#[test]
fn edits_leave_in_utf16_units_and_the_status_line_counts_graphemes() {
    let mut rig = Rig::opened("\n");
    let first = the_edit(&rig.key(Key::Char('\u{1F600}')));
    assert_eq!(changes(&first), vec![(0, 0, "\u{1F600}".to_owned())]);
    rig.accept(&first, 2);
    let second = the_edit(&rig.key(Key::Char('x')));
    assert_eq!(
        changes(&second),
        vec![(2, 2, "x".to_owned())],
        "the emoji is two units"
    );
    assert!(rig.status().contains("Col 3"), "{}", rig.status());
}

// ---- lifetime --------------------------------------------------------------

#[test]
fn the_binding_names_the_document_its_revision_and_the_workspace_generation() {
    let rig = Rig::opened("hello\n");
    let b = rig.binding();
    assert_eq!(b.resource, doc());
    assert_eq!(b.revision, Some(seq(1)));
    assert!(b.generation.is_some());
}

#[test]
fn closing_the_panel_releases_the_document_and_keeps_the_unsent_text_as_a_draft() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.key(Key::Char('Y'));
    let id = rig.id.clone();
    let fx = rig.send(Msg::Dock(DockMsg::ClosePanel(id)));
    let close = one(&fx, EffectKind::DocumentClose);
    assert_eq!(close.resource, doc());
    none_of(&fx, EffectKind::DocumentRevert);
    assert!(
        rig.drafts.holds(&doc()),
        "the draft stays with its owner's next editor"
    );

    // Open the file again: the draft comes back and the edit that may not have
    // arrived is sent again under its own id.
    rig.send(Msg::Action {
        id: ActionId::new("files.focus"),
        actor: Actor::Human,
    });
    for c in PATH.chars() {
        rig.key(Key::Char(c));
    }
    rig.key(Key::Enter);
    let id = rig
        .m
        .panel_ids()
        .find(|(_, k)| k.as_str() == "document")
        .map(|(id, _)| id.clone())
        .expect("a new editor");
    rig.id = id;
    let fx = rig.tick();
    rig.open = Some(one(&fx, EffectKind::DocumentOpen));
    let fx = rig.answer_open("hello\n", 1, true);
    assert_eq!(rig.text(), "XYhello");
    let again = the_edit(&fx);
    assert_eq!(op_id(&again), op_id(&e));
    assert!(!rig.drafts.holds(&doc()));
}

#[test]
fn a_workspace_change_rebinds_the_editor_and_gives_back_the_old_document() {
    let mut rig = Rig::opened("hello\n");
    rig.host(HostMessage::WorkspaceChanged {
        workspace: "w2".into(),
        environment: None,
    });
    let fx = rig.tick();
    let close = one(&fx, EffectKind::DocumentClose);
    assert_eq!(close.resource, doc());
    let open = one(&fx, EffectKind::DocumentOpen);
    assert_eq!(
        open.resource,
        ResourceRef::Document {
            workspace: "w2".into(),
            resource_id: PATH.into()
        }
    );
    assert_eq!(rig.binding().resource, open.resource);
    assert!(rig.screen().contains("Opening"));
}

#[test]
fn the_view_state_survives_a_save_and_restore_of_the_layout() {
    let mut rig = Rig::opened("hello world\nsecond line\nthird\n");
    rig.click(2 + 3, 1, 1);
    let state = rig.state();
    assert_eq!(state["path"], PATH);
    assert_eq!(state["workspace"], "w");
    assert_eq!(state["unit"], "scalar");
    assert_eq!(state["revision"], 1);
    let layout = rig.m.document();

    let mut other = Rig::start_with(&CAPS, &Drafts::new());
    let _ = other.m.restore(layout);
    let id = other
        .m
        .panel_ids()
        .find(|(_, k)| k.as_str() == "document")
        .map(|(id, _)| id.clone())
        .expect("the restored editor");
    other.id = id;
    let fx = other.tick();
    if let Some(open) = of_kind(&fx, EffectKind::DocumentOpen).first() {
        other.open = Some((*open).clone());
    }
    other.answer_open("hello world\nsecond line\nthird\n", 1, true);
    assert!(other.status().contains("Ln 2, Col 4"), "{}", other.status());
}

// ---- read only -------------------------------------------------------------

#[test]
fn a_document_the_owner_will_not_let_me_edit_shows_read_only_and_refuses_input_with_the_reason() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Refused {
            code: "read_only".into(),
            reason: "this file is read-only".into(),
        },
        None,
    );
    rig.mods(Key::Char('t'), Mods::ALT);
    assert_eq!(rig.text(), "hello");
    assert!(
        rig.status().contains("read-only: this file is read-only"),
        "{}",
        rig.status()
    );
    let fx = rig.key(Key::Char('Z'));
    none_of(&fx, EffectKind::DocumentEdit);
    assert_eq!(rig.text(), "hello");
    assert!(
        rig.status().contains("Read-only: this file is read-only"),
        "{}",
        rig.status()
    );
    let node = rig.node("text");
    assert!(node.state.description.unwrap().contains("read-only"));
    let undo = node
        .actions
        .iter()
        .find(|a| a.id.as_str() == "document.undo")
        .unwrap();
    assert!(!undo.enabled);
}

// ---- language --------------------------------------------------------------

#[test]
fn rename_asks_the_language_service_for_a_plan_and_applies_it_on_request() {
    let mut rig = Rig::opened("hello world\n");
    rig.key(Key::F2);
    assert!(rig.screen().contains("Rename to"), "{}", rig.screen());
    for _ in 0..5 {
        rig.key(Key::Backspace);
    }
    rig.typed("greeting");
    let fx = rig.key(Key::Enter);
    let rename = one(&fx, EffectKind::LanguageRename);
    let EffectBody::LanguageRename(r) = &rename.body else {
        unreachable!()
    };
    assert_eq!(r.new_name, "greeting");
    assert_eq!((r.position.line, r.position.character), (0, 0));
    assert_eq!(rename.revision, Some(seq(1)));
    rig.answer(
        &rename,
        Outcome::Accepted,
        Some(CompletionPayload::LanguagePlan(LanguagePlan {
            plan_id: "plan-1".into(),
        })),
    );
    assert!(rig.screen().contains("Rename planned against revision 1"));
    let fx = rig.mods(Key::Char('a'), Mods::ALT);
    let apply = one(&fx, EffectKind::LanguageApplyPlan);
    let EffectBody::LanguageApplyPlan(a) = &apply.body else {
        unreachable!()
    };
    assert_eq!(a.plan_id, "plan-1");
}

#[test]
fn a_rename_plan_for_an_older_revision_is_not_applied() {
    let mut rig = Rig::opened("hello world\n");
    // The name is seeded with the word under the caret; asking with it as it
    // is still asks.
    rig.key(Key::F2);
    let rename = one(&rig.key(Key::Enter), EffectKind::LanguageRename);
    rig.answer(
        &rename,
        Outcome::Accepted,
        Some(CompletionPayload::LanguagePlan(LanguagePlan {
            plan_id: "plan-1".into(),
        })),
    );
    rig.host(remote_insert(2, 0, "x"));
    let fx = rig.mods(Key::Char('a'), Mods::ALT);
    none_of(&fx, EffectKind::LanguageApplyPlan);
    assert!(
        rig.status().contains("planned for revision 1"),
        "{}",
        rig.status()
    );
}

#[test]
fn format_is_sent_for_the_accepted_revision() {
    let mut rig = Rig::opened("hello\n");
    let fx = rig.mods(Key::Char('F'), Mods::ALT);
    let format = one(&fx, EffectKind::LanguageFormat);
    assert_eq!(format.revision, Some(seq(1)));
    rig.answer(&format, Outcome::Accepted, None);
    assert!(
        rig.status().contains("Formatting accepted"),
        "{}",
        rig.status()
    );
}

#[test]
fn language_actions_are_unavailable_without_the_capability_and_say_why() {
    let mut rig = Rig::opened("hello\n");
    rig.host(HostMessage::CapabilitiesChanged {
        capabilities: Capabilities::of(["files", "documents"]),
    });
    let fx = rig.key(Key::F2);
    none_of(&fx, EffectKind::LanguageRename);
    assert!(
        rig.status().contains("No language service"),
        "{}",
        rig.status()
    );
    let rename = rig
        .node("text")
        .actions
        .into_iter()
        .find(|a| a.id.as_str() == "document.rename")
        .unwrap();
    assert!(!rename.enabled);
    assert!(rename.reason.unwrap().contains("No language service"));
}

// ---- semantics -------------------------------------------------------------

#[test]
fn the_semantic_nodes_name_the_path_the_state_the_caret_and_the_status_line() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.tree_ok();
    let text = rig.node("text");
    assert_eq!(text.name, PATH);
    assert_eq!(text.binding, doc());
    assert_eq!(text.revision, Some(seq(2)));
    let d = text.state.description.unwrap();
    assert!(d.contains("modified"), "{d}");
    assert!(d.contains("line 1, column 2 in graphemes"), "{d}");
    assert!(rig.node("status").name.contains("Ln 1, Col 2"));
    assert!(
        rig.node("caret")
            .state
            .description
            .unwrap()
            .contains("column 2")
    );
    let save = text
        .actions
        .iter()
        .find(|a| a.id.as_str() == "document.save")
        .unwrap();
    assert!(save.enabled);
}

#[test]
fn the_semantic_tree_stays_valid_in_every_state_the_panel_can_be_in() {
    let mut rig = Rig::opened("hello\n");
    rig.tree_ok();
    rig.chord('f');
    rig.typed("hel");
    rig.tree_ok();
    rig.key(Key::Esc);
    conflicted(&mut rig);
    rig.tree_ok();
    rig.mods(Key::Char('t'), Mods::ALT);
    rig.tree_ok();
    rig.key(Key::F2);
    rig.tree_ok();
}

// ---- the long session --------------------------------------------------------

#[test]
fn a_paragraph_of_mixed_scripts_typed_key_by_key_edited_in_the_middle_undone_rebased_and_saved() {
    let paragraph = "Hello, w\u{f6}rld! \u{65e5}\u{672c}\u{8a9e}\u{306e}\u{30c6}\u{30ad}\u{30b9}\u{30c8} e\u{301}clair \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} end";
    let mut rig = Rig::opened("");
    let mut rev = 1u64;
    let mut sent: Vec<Effect> = vec![];
    let mut units = 0u32;

    // Every key goes out as its own edit, one at a time, at the next
    // revision, at the UTF-16 offset of everything typed before it.
    for c in paragraph.chars() {
        let fx = rig.key(Key::Char(c));
        let e = the_edit(&fx);
        assert_eq!(e.revision, Some(seq(rev)), "base revision for {c:?}");
        assert_eq!(changes(&e), vec![(units, units, c.to_string())], "{c:?}");
        units += utf16(&c.to_string());
        let after = rig.accept(&e, rev + 1);
        none_of(&after, EffectKind::DocumentEdit);
        rev += 1;
        sent.push(e);
    }
    assert_eq!(rig.text(), paragraph);
    let ops: std::collections::BTreeSet<_> = sent.iter().map(op_id).collect();
    assert_eq!(ops.len(), sent.len(), "every edit has its own operation id");

    // The cells: the Japanese is two cells a character, the family is one
    // cluster in two cells, the combining accent stays on its letter.
    let gutter = 2u16;
    let buf = rig.draw(rig.body().width, rig.body().height);
    let before_jp = "Hello, w\u{f6}rld! ";
    let x = gutter + unicode_width(before_jp);
    assert_eq!(buf[(x, 0)].symbol(), "\u{65e5}");
    assert_eq!(buf[(x + 2, 0)].symbol(), "\u{672c}");
    let before_family = "Hello, w\u{f6}rld! \u{65e5}\u{672c}\u{8a9e}\u{306e}\u{30c6}\u{30ad}\u{30b9}\u{30c8} e\u{301}clair ";
    let x = gutter + unicode_width(before_family);
    assert_eq!(
        buf[(x, 0)].symbol(),
        "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"
    );
    let before_accent =
        "Hello, w\u{f6}rld! \u{65e5}\u{672c}\u{8a9e}\u{306e}\u{30c6}\u{30ad}\u{30b9}\u{30c8} ";
    let x = gutter + unicode_width(before_accent);
    assert_eq!(buf[(x, 0)].symbol(), "e\u{301}");
    // The caret is at the end: after the last character, in grapheme units.
    let graphemes = {
        use unicode_segmentation::UnicodeSegmentation;
        paragraph.graphemes(true).count()
    };
    assert!(
        rig.status().contains(&format!("Col {}", graphemes + 1)),
        "{}",
        rig.status()
    );

    // An edit in the middle: Home, seven rights, one letter.
    rig.key(Key::Home);
    for _ in 0..7 {
        rig.key(Key::Right);
    }
    let fx = rig.key(Key::Char('Q'));
    let q = the_edit(&fx);
    assert_eq!(changes(&q), vec![(7, 7, "Q".to_owned())]);
    rig.accept(&q, rev + 1);
    rev += 1;
    assert!(
        rig.text().starts_with("Hello, Qw\u{f6}rld!"),
        "{}",
        rig.text()
    );

    // Undo it: the owner is told to remove exactly that letter.
    let undo = the_edit(&rig.chord('z'));
    assert_eq!(changes(&undo), vec![(7, 8, String::new())]);
    rig.accept(&undo, rev + 1);
    rev += 1;
    assert_eq!(rig.text(), paragraph);

    // Someone else types at the start; the redo lands three units later.
    rig.host(remote_insert(rev + 1, 0, ">> "));
    rev += 1;
    assert_eq!(rig.text(), format!(">> {paragraph}"));
    let redo = the_edit(&rig.mods(Key::Char('Z'), Mods::CTRL));
    assert_eq!(changes(&redo), vec![(10, 10, "Q".to_owned())]);
    assert_eq!(redo.revision, Some(seq(rev)));
    rig.accept(&redo, rev + 1);
    rev += 1;
    assert!(
        rig.text().starts_with(">> Hello, Qw\u{f6}rld!"),
        "{}",
        rig.text()
    );

    // Save: the accepted revision, and the flag clears when the owner says so.
    assert!(rig.status().contains("modified"));
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    assert_eq!(save.revision, Some(seq(rev)));
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(rev),
        })),
    );
    assert!(!rig.status().contains("modified"), "{}", rig.status());
    assert_eq!(rig.binding().revision, Some(seq(rev)));
    rig.tree_ok();
}

// ---- the 80 by 20 picture ----------------------------------------------------

#[test]
fn an_eighty_by_twenty_view_wraps_a_long_line_and_marks_the_selection() {
    let long = "A long line of prose that does not fit in eighty columns and so wraps onto a second row, where the wrapped part carries on.";
    let mut rig = Rig::opened(&format!(
        "fn main() {{\n    println!(\"hi\");\n}}\n\n{long}\nlast line\n"
    ));
    rig.click(2 + 8, 1, 2);
    let rows = rig.selection_marked(80, 20);
    let picture = rows.join("\n");
    println!("{picture}");
    assert!(rows[4].starts_with("5 A long line"), "{picture}");
    assert!(
        rows[5].starts_with("  ") && rows[5].contains("wrapped part"),
        "{picture}"
    );
    assert!(rows[6].starts_with("6 last line"), "{picture}");
    assert!(picture.contains("{println}"), "{picture}");
    assert!(rows[19].contains("Ln 2, Col 12"), "{picture}");
}

// ---- registry --------------------------------------------------------------

#[test]
fn a_registered_editor_action_reaches_the_editor_and_sends_its_effect() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.typed("x"));
    rig.accept(&e, 2);
    let fx = rig.send(Msg::Action {
        id: ActionId::new("document.save"),
        actor: Actor::Human,
    });
    one(&fx, EffectKind::DocumentSave);
}

#[test]
fn the_editor_actions_are_listed_for_agents_and_cannot_be_registered_twice() {
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).unwrap();
    let ids: Vec<_> = registry
        .agent_catalog(&Capabilities::of(CAPS))
        .into_iter()
        .map(|e| e.action.as_str().to_owned())
        .collect();
    assert!(ids.iter().any(|i| i == "document.save"), "{ids:?}");
    assert!(
        theorem_workbench_editor::extend_registry(&mut registry).is_err(),
        "a second registration is refused, not merged"
    );
}

// ---- language results ------------------------------------------------------

fn pos(line: u32, character: u32) -> Position {
    Position { line, character }
}

fn range(l: u32, a: u32, b: u32) -> Range {
    Range {
        start: pos(l, a),
        end: pos(l, b),
    }
}

fn ask(rig: &mut Rig, key: Key, mods: Mods, kind: EffectKind) -> Effect {
    one(&rig.mods(key, mods), kind)
}

#[test]
fn a_hover_is_a_popup_at_the_caret_and_escape_closes_it() {
    let mut rig = Rig::opened("hello world\n");
    let hover = ask(
        &mut rig,
        Key::Char('h'),
        Mods::ALT,
        EffectKind::LanguageHover,
    );
    assert_eq!(hover.revision, Some(seq(1)));
    rig.answer(
        &hover,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageHover(LanguageHover {
            contents: "**greeting**: a word".into(),
            range: None,
            span: None,
        })),
    );
    assert!(rig.screen().contains("greeting"), "{}", rig.screen());
    rig.key(Key::Esc);
    assert!(!rig.screen().contains("a word"), "{}", rig.screen());
}

#[test]
fn a_hover_for_an_older_revision_is_not_shown_and_the_status_says_so() {
    let mut rig = Rig::opened("hello\n");
    let hover = ask(
        &mut rig,
        Key::Char('h'),
        Mods::ALT,
        EffectKind::LanguageHover,
    );
    rig.host(remote_insert(2, 0, "x"));
    rig.answer(
        &hover,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageHover(LanguageHover {
            contents: "stale words".into(),
            range: None,
            span: None,
        })),
    );
    assert!(!rig.screen().contains("stale words"), "{}", rig.screen());
    assert!(rig.status().contains("not shown"), "{}", rig.status());
}

#[test]
fn a_completion_is_inserted_through_the_edit_path_and_undoes_in_one_step() {
    let mut rig = Rig::opened("hel\n");
    rig.mods(Key::End, Mods::NONE);
    let ask = ask(
        &mut rig,
        Key::Char(' '),
        Mods::CTRL,
        EffectKind::LanguageComplete,
    );
    rig.answer(
        &ask,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageCompletions(
            LanguageCompletions {
                items: vec![
                    CompletionItem {
                        label: "hello".into(),
                        kind: None,
                        detail: None,
                        documentation: None,
                        insert_text: Some("hello".into()),
                        range: Some(theorem_workbench_core::results::CompletionRange::One(
                            range(0, 0, 3),
                        )),
                        item_id: None,
                    },
                    CompletionItem {
                        label: "help".into(),
                        kind: None,
                        detail: None,
                        documentation: None,
                        insert_text: Some("help".into()),
                        range: None,
                        item_id: None,
                    },
                ],
            },
        )),
    );
    assert!(rig.screen().contains("help"), "{}", rig.screen());
    let fx = rig.key(Key::Enter);
    let e = the_edit(&fx);
    assert_eq!(changes(&e), vec![(0, 3, "hello".to_owned())]);
    assert_eq!(rig.text(), "hello");
    rig.chord('z');
    assert_eq!(rig.text(), "hel", "one undo takes the whole insertion back");
}

#[test]
fn definitions_in_this_file_move_the_caret_and_in_another_open_it_there() {
    let mut rig = Rig::opened("one\ntwo\nthree\n");
    let ask1 = ask(&mut rig, Key::F12, Mods::NONE, EffectKind::LanguageNavigate);
    rig.answer(
        &ask1,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageLocations(LanguageLocations {
            locations: vec![LocationRow {
                resource_id: Some(PATH.into()),
                uri: None,
                range: Some(range(2, 1, 1)),
                span: None,
                revision: None,
            }],
        })),
    );
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentOpen);
    assert!(rig.status().contains("Ln 3, Col 2"), "{}", rig.status());

    let ask2 = ask(
        &mut rig,
        Key::F12,
        Mods::SHIFT,
        EffectKind::LanguageReferences,
    );
    rig.answer(
        &ask2,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageLocations(LanguageLocations {
            locations: vec![LocationRow {
                resource_id: Some("src/b.rs".into()),
                uri: None,
                range: Some(range(4, 2, 2)),
                span: None,
                revision: None,
            }],
        })),
    );
    assert!(rig.screen().contains("src/b.rs"), "{}", rig.screen());
    // The file opens in an editor of its own; the root asks the owner for it.
    let mut fx = rig.key(Key::Enter);
    fx.extend(rig.tick());

    let open = of_kind(&fx, EffectKind::DocumentOpen);
    assert!(
        open.iter().any(|e| matches!(
            &e.resource,
            ResourceRef::Document { resource_id, .. } if resource_id == "src/b.rs"
        )),
        "{:?}",
        fx.iter()
            .map(|e| (e.kind(), e.resource.clone()))
            .collect::<Vec<_>>()
    );
}

fn finding(start: u64, end: u64, severity: Severity, message: &str) -> Finding {
    Finding {
        id: format!("f{start}"),
        start,
        end,
        severity,
        message: message.into(),
        provider: None,
        fix_handle: None,
    }
}

fn diagnostics(rig: &mut Rig, revision: u64, findings: Vec<Finding>) {
    let fx = rig.tick();
    let check = one(&fx, EffectKind::LanguageDiagnostics);
    rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(revision),
                session_epoch: None,
                content_hash: None,
                full: true,
                findings,
            },
        )),
    );
}

#[test]
fn a_host_without_a_language_service_is_not_asked_for_findings() {
    for (caps, asked) in [(&CAPS[..], true), (&["files", "documents"][..], false)] {
        let mut rig = Rig::start_with(caps, &Drafts::new());
        let mut effects = rig.answer_open("a\n", 1, true);
        effects.extend((0..5).flat_map(|_| rig.tick()));
        let found = of_kind(&effects, EffectKind::LanguageDiagnostics).len();
        assert_eq!(found, usize::from(asked), "{caps:?}");
        assert!(!rig.status().contains("no findings"), "{}", rig.status());
    }
}

#[test]
fn diagnostics_mark_the_gutter_and_the_caret_lines_message_is_in_the_status() {
    let mut rig = Rig::opened("ok\nbad \u{1F600}x\n");
    // The second line starts at byte 3; the finding covers "x" after the emoji.
    diagnostics(
        &mut rig,
        1,
        vec![finding(
            3 + 4 + 4,
            3 + 4 + 5,
            Severity::Error,
            "x is undefined",
        )],
    );
    let rows = rig.rows(rig.body().width, rig.body().height);
    assert!(rows[1].contains('!'), "gutter glyph on line 2: {rows:#?}");
    assert!(!rows[0].contains('!'), "{rows:#?}");
    assert!(!rig.status().contains("x is undefined"));
    rig.key(Key::Down);
    assert!(
        rig.status().contains("error: x is undefined"),
        "{}",
        rig.status()
    );
    let buf = rig.draw(rig.body().width, rig.body().height);
    let b = rig.body();
    let underlined = (0..b.width).any(|x| buf[(x, 1)].modifier.contains(Modifier::UNDERLINED));
    assert!(underlined, "the finding's text is marked");
}

#[test]
fn a_person_who_asks_while_a_check_is_on_its_way_is_answered_by_that_one() {
    let mut rig = Rig::opened("bad\n");
    let check = one(&rig.tick(), EffectKind::LanguageDiagnostics);
    let asked = rig.mods(Key::Char('x'), Mods::ALT);
    none_of(&asked, EffectKind::LanguageDiagnostics);
    assert!(!rig.status().contains("in flight"), "{}", rig.status());
    rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(1),
                session_epoch: None,
                content_hash: None,
                full: true,
                findings: vec![finding(0, 3, Severity::Error, "bad is undefined")],
            },
        )),
    );
    assert!(
        rig.status().contains("error: bad is undefined"),
        "{}",
        rig.status()
    );
    // With none on its way, the same key asks.
    let again = rig.mods(Key::Char('x'), Mods::ALT);
    one(&again, EffectKind::LanguageDiagnostics);
}

#[test]
fn a_check_refused_while_the_typing_was_on_its_way_says_so_only_until_it_is_asked_again() {
    let mut rig = Rig::opened("ba\n");
    rig.key(Key::End);
    let typed = the_edit(&rig.send(Msg::Text("d".into())));
    none_of(
        &rig.mods(Key::Char('x'), Mods::ALT),
        EffectKind::LanguageDiagnostics,
    );
    let refusal = "Wait until the owner has accepted the edits.";
    assert!(rig.status().contains(refusal), "{}", rig.status());
    rig.accept(&typed, 2);
    diagnostics(
        &mut rig,
        2,
        vec![finding(0, 3, Severity::Error, "bad is undefined")],
    );
    rig.mods(Key::Char('x'), Mods::ALT);
    let said = rig.status();
    assert!(!said.contains(refusal), "{said}");
    assert!(said.contains("error: bad is undefined"), "{said}");
}

#[test]
fn diagnostics_for_another_revision_are_not_applied_and_are_asked_for_again() {
    let mut rig = Rig::opened("ok\n");
    let fx = rig.tick();
    let check = one(&fx, EffectKind::LanguageDiagnostics);
    rig.host(remote_insert(2, 0, "x"));
    rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(1),
                session_epoch: None,
                content_hash: None,
                full: true,
                findings: vec![finding(0, 1, Severity::Warning, "old")],
            },
        )),
    );
    let rows = rig.rows(rig.body().width, rig.body().height);
    assert!(!rows[0].contains('?'), "{rows:#?}");
    assert!(rig.status().contains("no findings"), "{}", rig.status());
    one(&rig.tick(), EffectKind::LanguageDiagnostics);
}

// ---- page.create -----------------------------------------------------------

fn new_page(rig: &mut Rig) -> PanelInstanceId {
    let fx = rig.send(Msg::Action {
        id: ActionId::new("page.new"),
        actor: Actor::Human,
    });
    let _ = fx;
    rig.m
        .panel_ids()
        .find(|(id, k)| k.as_str() == "document" && **id != rig.id)
        .map(|(id, _)| id.clone())
        .expect("an editor with no file opened")
}

#[test]
fn a_new_page_asks_for_a_name_and_creates_it_through_the_owner() {
    let mut rig = Rig::opened("hello\n");
    let fresh = new_page(&mut rig);
    rig.id = fresh;
    assert!(rig.screen().contains("Name"), "{}", rig.screen());
    rig.typed("notes/new.md");
    let fx = rig.key(Key::Enter);
    let create = one(&fx, EffectKind::DocumentCreate);
    let EffectBody::DocumentCreate(c) = &create.body else {
        unreachable!()
    };
    assert_eq!(c.path, "notes/new.md");
    rig.answer(
        &create,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentOpened(DocumentOpened {
            text: String::new(),
            revision: seq(1),
            saved_revision: None,
            dirty: false,
            read_only: None,
            pending: vec![],
        })),
    );
    assert!(rig.state()["path"] == "notes/new.md", "{}", rig.state());
    assert!(!rig.screen().contains("Name the page"), "{}", rig.screen());
}

#[test]
fn a_refused_create_shows_the_reason_and_the_name_can_be_changed() {
    let mut rig = Rig::opened("hello\n");
    rig.id = new_page(&mut rig);
    rig.typed("a.txt");
    let create = one(&rig.key(Key::Enter), EffectKind::DocumentCreate);
    rig.answer(
        &create,
        Outcome::Refused {
            code: "exists".into(),
            reason: "that page already exists".into(),
        },
        None,
    );
    let screen = rig.screen();
    assert!(
        screen.contains("that page already exists") && screen.contains("exists"),
        "{screen}"
    );
    rig.key(Key::Backspace);
    let again = one(&rig.key(Key::Enter), EffectKind::DocumentCreate);
    let EffectBody::DocumentCreate(c) = &again.body else {
        unreachable!()
    };
    assert_eq!(c.path, "a.tx");
}

// ---- replace ---------------------------------------------------------------

#[test]
fn replace_one_and_replace_all_are_ordinary_edits_each_undone_in_one_step() {
    let mut rig = Rig::opened("cat cat cat\n");
    rig.chord('h');
    rig.typed("cat");
    rig.key(Key::Tab);
    rig.typed("dog");
    let first = the_edit(&rig.key(Key::Enter));
    assert_eq!(changes(&first).len(), 1);
    rig.accept(&first, 2);
    let all = the_edit(&rig.mods(Key::Enter, Mods::ALT));
    assert_eq!(changes(&all).len(), 1, "one edit spanning the matches");
    rig.key(Key::Esc);
    assert_eq!(rig.text(), "dog dog dog");
    rig.chord('z');
    assert_eq!(rig.text(), "dog cat cat", "replace all is one undo step");
    rig.chord('z');
    assert_eq!(rig.text(), "cat cat cat");
}

// ---- batch four ------------------------------------------------------------

#[test]
fn the_tab_names_the_file_and_marks_unsaved_changes() {
    let mut rig = Rig::opened("hello\n");
    let label = rig.m.panel(&rig.id).unwrap().tab_label().unwrap();
    assert_eq!((label.title.as_str(), label.modified), ("a.txt", false));
    rig.typed("x");
    assert!(rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified);
}

#[test]
fn a_document_the_owner_opened_read_only_takes_no_edits_and_says_why() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentOpened(DocumentOpened {
            pending: vec![],
            text: "hello\n".into(),
            revision: seq(1),
            saved_revision: None,
            dirty: false,
            read_only: Some(theorem_workbench_core::completion::ReadOnly {
                reason: "a generated file".into(),
            }),
        })),
    );
    let fx = rig.typed("x");
    none_of(&fx, EffectKind::DocumentEdit);
    assert_eq!(rig.text(), "hello");
    assert!(
        rig.screen().contains("a generated file"),
        "{}",
        rig.screen()
    );
    // It is the owner's word of now. A layout that kept it would hold the file
    // shut after the reason is gone.
    assert_eq!(rig.state()["readOnly"], serde_json::Value::Null);
}

#[test]
fn a_save_of_an_older_revision_keeps_the_modified_mark_when_the_text_moved_on() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.host(HostMessage::DocumentSaved {
        resource: doc(),
        revision: seq(1),
    });
    assert!(rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified);
    rig.host(HostMessage::DocumentSaved {
        resource: doc(),
        revision: seq(2),
    });
    assert!(!rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified);
}

#[test]
fn a_composition_is_drawn_underlined_at_the_caret_and_enters_the_text_once_committed() {
    let mut rig = Rig::opened("ab\n");
    rig.send(Msg::Composition(Composition::Start));
    rig.send(Msg::Composition(Composition::Update { text: "ni".into() }));
    assert!(rig.screen().contains("ni"), "{}", rig.screen());
    none_of(&rig.tick(), EffectKind::DocumentEdit);
    let b = rig.body();
    let buf = rig.draw(b.width, b.height);
    let underlined = (0..b.width).any(|x| buf[(x, 0)].modifier.contains(Modifier::UNDERLINED));
    assert!(underlined);
    let fx = rig.send(Msg::Composition(Composition::End {
        text: "\u{4f60}".into(),
    }));
    let e = the_edit(&fx);
    assert_eq!(changes(&e), vec![(0, 0, "\u{4f60}".to_owned())]);
    assert_eq!(rig.text(), "\u{4f60}ab");
}

/// Text an input method composed and then committed.
fn composed(rig: &mut Rig, text: &str) -> Vec<Effect> {
    rig.send(Msg::Composition(Composition::Start));
    let half = Composition::Update { text: "ni".into() };
    let mut fx = rig.send(Msg::Composition(half));
    let end = Composition::End { text: text.into() };
    fx.extend(rig.send(Msg::Composition(end)));
    fx
}

#[test]
fn what_an_input_method_commits_goes_to_the_field_that_has_the_caret() {
    const WORD: &str = "\u{4f60}\u{597d}";
    let mut rig = Rig::opened("a \u{4f60}\u{597d} b\n");
    let before = rig.text();
    rig.chord('f');
    let fx = composed(&mut rig, WORD);
    none_of(&fx, EffectKind::DocumentEdit);
    let bar = rig.screen().lines().next().unwrap().to_owned();
    assert!(bar.contains("1 of 1"), "{bar}");
    rig.key(Key::Esc);
    assert_eq!(rig.text(), before);

    rig.key(Key::F2);
    let fx = composed(&mut rig, WORD);
    none_of(&fx, EffectKind::DocumentEdit);
    let rename = one(&rig.key(Key::Enter), EffectKind::LanguageRename);
    let EffectBody::LanguageRename(asked) = &rename.body else {
        unreachable!()
    };
    assert!(asked.new_name.ends_with(WORD), "{}", asked.new_name);

    rig.id = new_page(&mut rig);
    composed(&mut rig, WORD);
    let create = one(&rig.key(Key::Enter), EffectKind::DocumentCreate);
    let EffectBody::DocumentCreate(page) = &create.body else {
        unreachable!()
    };
    assert_eq!(page.path, WORD);
}

#[test]
fn token_spans_colour_the_text_for_their_revision_and_not_for_another() {
    let mut rig = Rig::opened("let x\n");
    let spans = |rev: u64, start, end| HostMessage::DocumentTokens {
        resource: doc(),
        revision: seq(rev),
        encoding: SpanEncoding::Utf8Bytes,
        spans: vec![TokenSpan {
            start,
            end,
            class: "keyword".into(),
        }],
    };
    let bold_cols = |rig: &Rig| -> Vec<u16> {
        let b = rig.body();
        let buf = rig.draw(b.width, b.height);
        (0..b.width)
            .filter(|x| buf[(*x, 0)].modifier.contains(Modifier::BOLD))
            .collect()
    };
    let before = bold_cols(&rig);
    rig.host(spans(1, 0, 3));
    let after = bold_cols(&rig);
    assert!(
        after.contains(&3) && after.contains(&4),
        "{before:?} {after:?}"
    );
    assert!(!before.contains(&3) && !before.contains(&4), "{before:?}");
    // A second line typed below keeps the first line's colour until new
    // spans arrive.
    rig.mods(Key::End, Mods::CTRL);
    rig.typed("more");
    let kept = bold_cols(&rig);
    assert!(kept.contains(&3) && kept.contains(&4), "{kept:?}");
}

// ---- panel-local actions and popup pointer ---------------------------------

fn act(rig: &mut Rig, id: &str) -> Vec<Effect> {
    rig.send(Msg::Action {
        id: ActionId::new(id),
        actor: Actor::Human,
    })
}

#[test]
fn the_panels_own_actions_are_registered_and_reach_it_as_actions() {
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).unwrap();
    for id in [
        "document.undo",
        "document.redo",
        "document.find",
        "document.findNext",
        "document.findPrevious",
        "document.findReplace",
        "document.replace",
        "document.replaceAll",
        "document.dismiss",
        "document.retry",
        "document.close",
    ] {
        assert!(registry.action(&ActionId::new(id)).is_some(), "{id}");
    }
    let mut rig = Rig::opened("cat cat\n");
    let e = the_edit(&rig.typed("x"));
    rig.accept(&e, 2);
    act(&mut rig, "document.undo");
    assert_eq!(rig.text(), "cat cat");
    act(&mut rig, "document.redo");
    assert_eq!(rig.text(), "xcat cat");
    act(&mut rig, "document.findReplace");
    assert!(rig.screen().contains("Replace"), "{}", rig.screen());
    act(&mut rig, "document.dismiss");
    assert!(!rig.screen().contains("Replace "), "{}", rig.screen());
    act(&mut rig, "document.find");
    rig.typed("cat");
    act(&mut rig, "document.findNext");
    act(&mut rig, "document.findPrevious");
    assert!(rig.screen().contains("of 2"), "{}", rig.screen());
}

#[test]
fn replace_and_replace_all_are_reached_by_their_action_ids() {
    let mut rig = Rig::opened("cat cat\n");
    act(&mut rig, "document.findReplace");
    rig.typed("cat");
    rig.key(Key::Tab);
    rig.typed("dog");
    let one_edit = the_edit(&act(&mut rig, "document.replace"));
    rig.accept(&one_edit, 2);
    let all = the_edit(&act(&mut rig, "document.replaceAll"));
    assert_eq!(changes(&all).len(), 1);
    act(&mut rig, "document.dismiss");
    assert_eq!(rig.text(), "dog dog");
}

#[test]
fn the_default_keys_come_from_the_registry_without_conflicts() {
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).unwrap();
    let (table, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let _ = table;
    let keyed: Vec<_> = registry
        .default_shortcuts()
        .into_iter()
        .filter(|s| s.action.as_str().starts_with("document."))
        .map(|s| s.action.as_str().to_owned())
        .collect();
    for id in [
        "document.undo",
        "document.find",
        "document.findNext",
        "document.findReplace",
    ] {
        assert!(keyed.iter().any(|k| k == id), "{id} in {keyed:?}");
    }
}

fn completions(rig: &mut Rig, n: usize) {
    let ask = ask(
        rig,
        Key::Char(' '),
        Mods::CTRL,
        EffectKind::LanguageComplete,
    );
    let items = (0..n)
        .map(|i| CompletionItem {
            label: format!("item{i:02}"),
            kind: None,
            detail: None,
            documentation: None,
            insert_text: Some(format!("item{i:02}")),
            range: None,
            item_id: None,
        })
        .collect();
    rig.answer(
        &ask,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageCompletions(
            LanguageCompletions { items },
        )),
    );
}

fn row_of(rig: &Rig, needle: &str) -> Option<(u16, u16)> {
    let b = rig.body();
    rig.rows(b.width, b.height)
        .iter()
        .enumerate()
        .find_map(|(y, r)| r.find(needle).map(|x| (x as u16, y as u16)))
}

fn wheel(rig: &mut Rig, x: u16, y: u16, dy: i16) {
    let b = rig.body();
    rig.send(Msg::Pointer(Pointer {
        kind: PointerKind::Wheel { dx: 0, dy },
        x: b.x + x,
        y: b.y + y,
        mods: Mods::NONE,
        clicks: 1,
    }));
}

#[test]
fn a_click_on_a_completion_row_chooses_it() {
    let mut rig = Rig::opened("\n");
    completions(&mut rig, 5);
    let (x, y) = row_of(&rig, "item03").expect("the row is drawn");
    let mut fx = rig.click(x, y, 1);
    fx.extend(rig.tick());
    let e = the_edit(&fx);
    assert_eq!(changes(&e), vec![(0, 0, "item03".to_owned())]);
    assert!(row_of(&rig, "item04").is_none(), "the popup is gone");
}

#[test]
fn the_wheel_scrolls_a_long_list_without_changing_the_choice() {
    let mut rig = Rig::opened("\n");
    completions(&mut rig, 20);
    assert!(row_of(&rig, "item00").is_some());
    assert!(row_of(&rig, "item09").is_none(), "only eight rows show");
    let (x, y) = row_of(&rig, "item00").unwrap();
    wheel(&mut rig, x, y, 1);
    assert!(row_of(&rig, "item00").is_none(), "{}", rig.screen());
    assert!(row_of(&rig, "item09").is_some(), "{}", rig.screen());
    // Enter still takes the row the keys were on.
    let e = the_edit(&rig.key(Key::Enter));
    assert_eq!(changes(&e), vec![(0, 0, "item00".to_owned())]);
}

#[test]
fn a_press_outside_a_popup_puts_it_away() {
    let mut rig = Rig::opened("hello\n");
    completions(&mut rig, 3);
    assert!(row_of(&rig, "item01").is_some());
    let b = rig.body();
    rig.click(b.width - 1, 0, 1);
    assert!(row_of(&rig, "item01").is_none(), "{}", rig.screen());
}

#[test]
fn a_click_on_a_location_row_goes_there() {
    let mut rig = Rig::opened("one\ntwo\nthree\n");
    let ask1 = ask(
        &mut rig,
        Key::F12,
        Mods::SHIFT,
        EffectKind::LanguageReferences,
    );
    let loc = |l: u32| LocationRow {
        resource_id: Some(PATH.into()),
        uri: None,
        range: Some(range(l, 0, 0)),
        span: None,
        revision: None,
    };
    rig.answer(
        &ask1,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageLocations(LanguageLocations {
            locations: vec![loc(0), loc(2)],
        })),
    );
    let rows = rig.rows(rig.body().width, rig.body().height);
    let second = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| r.contains("a.txt"))
        .nth(1)
        .map(|(y, r)| (r.find("a.txt").unwrap() as u16, y as u16))
        .expect("two rows");
    rig.click(second.0, second.1, 1);
    assert!(rig.status().contains("Ln 3"), "{}", rig.status());
}

// ---- redo, however the shifted letter arrives ------------------------------

fn undone() -> Rig {
    let mut rig = Rig::opened("ab\n");
    rig.typed("x");
    rig.chord('z');
    assert_eq!(rig.text(), "ab");
    rig
}

#[test]
fn redo_by_an_upper_case_letter_with_the_command_key() {
    let mut rig = undone();
    rig.mods(Key::Char('Z'), Mods::CTRL);
    assert_eq!(rig.text(), "xab");
}

#[test]
fn redo_by_an_upper_case_letter_with_shift_held() {
    let mut rig = undone();
    rig.mods(Key::Char('Z'), Mods::CTRL | Mods::SHIFT);
    assert_eq!(rig.text(), "xab");
}

#[test]
fn redo_by_ctrl_y() {
    let mut rig = undone();
    rig.chord('y');
    assert_eq!(rig.text(), "xab");
}

// ---- the save message, and undo grouping -----------------------------------

#[test]
fn the_saved_message_goes_away_with_the_next_edit() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.typed("x"));
    rig.accept(&e, 2);
    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(2),
        })),
    );
    assert!(
        rig.status().contains("Saved revision 2"),
        "{}",
        rig.status()
    );
    rig.typed("y");
    assert!(!rig.status().contains("Saved revision"), "{}", rig.status());
    assert!(rig.status().contains("modified"), "{}", rig.status());
}

#[test]
fn typing_is_undone_a_run_of_one_kind_of_character_at_a_time() {
    // The rule is workbench-text's: consecutive inserts that touch and are of
    // one class (word characters, white space, anything else) are one step.
    // A pause does not end a run; a newline always does. The rendered rows
    // trim trailing spaces, so the steps are read from the caret's column
    // on the semantic node, which counts the space.
    let mut rig = Rig::opened("\n");
    rig.typed("ab cd");
    let column = |rig: &Rig| -> String {
        let d = rig.node("caret").state.description.unwrap();
        d.split("column ")
            .nth(1)
            .and_then(|r| r.split(|c: char| !c.is_ascii_digit()).next())
            .unwrap()
            .to_owned()
    };
    let mut seen = vec![column(&rig)];
    for _ in 0..3 {
        rig.chord('z');
        seen.push(column(&rig));
    }
    // "ab cd", then "ab " (the word went), then "ab" (the space), then "".
    assert_eq!(seen, ["6", "4", "3", "1"], "{seen:?}");
}

#[test]
fn opening_a_file_from_files_lands_the_editor_in_the_tool_group() {
    use theorem_workbench_dock::Role;
    let rig = Rig::start();
    let dock = rig.m.dock();
    let role = dock
        .group_ids()
        .into_iter()
        .find(|g| {
            dock.group(*g)
                .is_some_and(|g| g.tabs().iter().any(|t| t.panel.0 == rig.id.as_str()))
        })
        .and_then(|g| dock.group(g).map(|g| g.role()))
        .expect("the editor sits in a group");
    assert_eq!(role, Role::Tools);
}

#[test]
fn the_themes_syntax_roles_set_the_colour_the_panel_draws() {
    use ratatui::style::{Color, Style};
    let mut rig = Rig::opened("let x\n");
    rig.host(HostMessage::DocumentTokens {
        resource: doc(),
        revision: seq(1),
        encoding: SpanEncoding::Utf8Bytes,
        spans: vec![TokenSpan {
            start: 0,
            end: 3,
            class: "keyword".into(),
        }],
    });
    let fg_at = |rig: &Rig, theme: &Theme, x: u16| {
        let b = rig.body();
        let area = Rect::new(0, 0, b.width, b.height);
        let mut buf = Buffer::empty(area);
        let mut cx = ViewCtx::new(theme, rig.m.workspace());
        cx.focused = true;
        rig.m.panel(&rig.id).unwrap().view(area, &mut buf, &cx);
        buf[(x, 0)].fg
    };
    let plain = Theme::plain();
    let teal = Style::default().fg(Color::Rgb(1, 2, 3));
    let themed = Theme::plain().with_syntax(teal, teal, teal, teal, teal, teal);
    // The line number takes two columns; the keyword begins at column 2.
    assert_eq!(fg_at(&rig, &plain, 3), Color::Reset);
    assert_eq!(fg_at(&rig, &themed, 3), Color::Rgb(1, 2, 3));
}

#[test]
fn the_themes_preedit_role_styles_the_composition_text() {
    use ratatui::style::{Color, Style};
    let mut rig = Rig::opened("ab\n");
    rig.send(Msg::Composition(Composition::Start));
    rig.send(Msg::Composition(Composition::Update { text: "zz".into() }));
    let bg_of = |theme: &Theme| {
        let b = rig.body();
        let area = Rect::new(0, 0, b.width, b.height);
        let mut buf = Buffer::empty(area);
        let mut cx = ViewCtx::new(theme, rig.m.workspace());
        cx.focused = true;
        rig.m.panel(&rig.id).unwrap().view(area, &mut buf, &cx);
        (0..b.width)
            .find(|x| buf[(*x, 0)].symbol() == "z")
            .map(|x| buf[(x, 0)].bg)
    };
    let plain = Theme::plain();
    let mut themed = Theme::plain();
    themed.preedit = Style::default().bg(Color::Rgb(7, 8, 9));
    assert_eq!(bg_of(&plain), Some(Color::Reset));
    assert_eq!(bg_of(&themed), Some(Color::Rgb(7, 8, 9)));
}

// ---- narrow panels ---------------------------------------------------------

const WIDTHS: [u16; 3] = [80, 43, 24];

impl Rig {
    /// The panel body made `width` cells wide (a lone group takes the area).
    fn at(mut self, width: u16) -> Self {
        self.send(Msg::Resize {
            area: Rect::new(0, 0, width, 50),
            metrics: CellMetrics::new(8.0, 16.0),
        });
        assert_eq!(self.body().width, width);
        self
    }

    /// The buttons of a group node (`strip:` or `find:`), with where each is
    /// and the cells drawn there.
    fn buttons(&self, prefix: &str) -> Vec<(String, Rect, String)> {
        let b = self.body();
        let rows = self.rows(b.width, b.height);
        let tree = semantics(&self.m);
        let want = format!("{}/{prefix}", self.id.as_str());
        tree.nodes
            .iter()
            .filter(|n| n.id.as_str().starts_with(&want))
            .map(|n| {
                let row = &rows[usize::from(n.rect.unwrap().y - b.y)];
                let drawn: String = row
                    .chars()
                    .skip(usize::from(n.rect.unwrap().x - b.x))
                    .take(usize::from(n.rect.unwrap().width))
                    .collect();
                let r = n.rect;
                (
                    n.actions[0].id.as_str().to_owned(),
                    Rect::new(
                        r.unwrap().x,
                        r.unwrap().y,
                        r.unwrap().width,
                        r.unwrap().height,
                    ),
                    drawn,
                )
            })
            .collect()
    }
}

fn kinds(fx: &[Effect]) -> Vec<EffectKind> {
    fx.iter().map(Effect::kind).collect()
}

/// Every button is inside the body, drawn whole in brackets, and clear of the
/// others; a click on it does what the action does.
fn check_buttons(make: &dyn Fn(u16) -> Rig, prefix: &str, width: u16) {
    let rig = make(width);
    let b = rig.body();
    let all = rig.buttons(prefix);
    assert!(!all.is_empty(), "{prefix} at {width}");
    for (i, (action, rect, drawn)) in all.iter().enumerate() {
        assert!(
            rect.x >= b.x && rect.x + rect.width <= b.x + b.width,
            "{action} at {width}: {rect:?} outside {b:?}"
        );
        assert!(
            drawn.starts_with('[') && drawn.ends_with(']'),
            "{action} at {width} is cut: {drawn:?}"
        );
        for (other, r2, _) in &all[i + 1..] {
            let apart = rect.y != r2.y || rect.x + rect.width < r2.x || r2.x + r2.width < rect.x;
            assert!(apart, "{action} and {other} overlap at {width}");
        }
        let mut clicked = make(width);
        let fx = clicked.click(rect.x - b.x + rect.width / 2, rect.y - b.y, 1);
        let mut chorded = make(width);
        let expected = act(&mut chorded, action);
        assert_eq!(kinds(&fx), kinds(&expected), "{action} at {width}");
        assert_eq!(clicked.screen(), chorded.screen(), "{action} at {width}");
    }
}

fn held(width: u16) -> Rig {
    let mut rig = Rig::opened("hello\n").at(width);
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Refused {
            code: "invalid".into(),
            reason: "that edit is not allowed here at all".into(),
        },
        None,
    );
    rig
}

#[test]
fn every_control_of_the_held_bar_is_whole_and_works_at_any_width() {
    for w in WIDTHS {
        check_buttons(&held, "strip:", w);
        // All four choices are there, whatever the width.
        assert_eq!(held(w).buttons("strip:").len(), 4, "{w}");
    }
}

#[test]
fn the_held_bar_keeps_the_key_hint_while_the_label_fits_with_it() {
    let at80 = held(80).buttons("strip:");
    assert!(at80.iter().all(|(_, _, d)| d.contains(" Alt+")), "{at80:?}");
    // At 24 columns "[Keep my text Alt+M]" still fits; a long one loses its
    // hint before its label.
    let disk = |w| {
        let mut rig = Rig::opened("hello\n").at(w);
        rig.host(HostMessage::DocumentConflict {
            resource: doc(),
            revision: seq(2),
            disk_deleted: false,
            disk_text: None,
        });
        rig
    };
    let drawn: Vec<String> = disk(24)
        .buttons("strip:")
        .into_iter()
        .map(|b| b.2)
        .collect();
    assert!(
        drawn.iter().any(|d| d == "[Take the file on disk]"),
        "{drawn:?}"
    );
    for w in WIDTHS {
        check_buttons(&disk, "strip:", w);
    }
}

fn dirty_at(width: u16) -> Rig {
    let mut rig = Rig::opened("hello\n").at(width);
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig
}

#[test]
fn the_status_line_keeps_position_and_state_and_shortens_the_path() {
    for w in WIDTHS {
        let rig = dirty_at(w);
        let b = rig.body();
        let rows = rig.rows(b.width, b.height);
        let line = rows.last().unwrap();
        assert!(line.contains("Ln 1, Col 2"), "{w}: {line:?}");
        assert!(line.contains("[modified]"), "{w}: {line:?}");
        assert!(line.width() <= usize::from(w), "{w}: {line:?}");
        if w >= 43 {
            assert!(line.contains("a.txt"), "{w}: {line:?}");
        } else {
            // No room for the name beside the rest: one cell remains for it.
            assert!(line.starts_with('\u{2026}'), "{w}: {line:?}");
        }
    }
}

#[test]
fn a_notice_that_does_not_fit_beside_the_status_wraps_above_it() {
    for w in WIDTHS {
        let mut rig = dirty_at(w);
        let save = one(&rig.chord('s'), EffectKind::DocumentSave);
        rig.answer(
            &save,
            Outcome::Refused {
                code: "disk_full".into(),
                reason: "the disk is full on the machine that holds this file".into(),
            },
            None,
        );
        let status = rig.status();
        assert!(
            status.contains("Not saved: the disk is full on the machine that holds this file"),
            "{w}: {status}"
        );
        assert!(status.contains("[modified]"), "{w}: {status}");
        rig.tree_ok();
    }
}

#[test]
fn the_read_only_reason_is_not_cut_at_any_width() {
    for w in WIDTHS {
        let mut rig = Rig::start().at(w);
        let open = rig.open.take().unwrap();
        rig.answer(
            &open,
            Outcome::Accepted,
            Some(CompletionPayload::DocumentOpened(DocumentOpened {
                pending: vec![],
                text: "hello\n".into(),
                revision: seq(1),
                saved_revision: None,
                dirty: false,
                read_only: Some(theorem_workbench_core::completion::ReadOnly {
                    reason: "a generated file that the build owns".into(),
                }),
            })),
        );
        rig.typed("x");
        let status = rig.status();
        assert!(status.contains("read-only"), "{w}: {status}");
        assert!(
            status.contains("a generated file that the build owns"),
            "{w}: {status}"
        );
    }
}

#[test]
fn the_find_bar_keeps_room_for_the_query_and_its_replace_buttons_whole() {
    let make = |w: u16| {
        let mut rig = Rig::opened("cat cat\n").at(w);
        rig.chord('h');
        rig.typed("cat");
        rig
    };
    for w in WIDTHS {
        let rig = make(w);
        let b = rig.body();
        let rows = rig.rows(b.width, b.height);
        assert!(rows[0].starts_with("Find cat"), "{w}: {:?}", rows[0]);
        assert!(rows[0].contains(" of 2"), "{w}: {:?}", rows[0]);
        check_buttons(&make, "find:", w);
    }
}

// ---- local state, recovered edits, revoked access --------------------------

use theorem_workbench_core::host::{LocalProblem, LocalState, LocalStatus};

fn recovered_edit(id: &str, base: u64, at: u32, insert: &str) -> PendingEdit {
    PendingEdit {
        operation_id: id.into(),
        base_revision: seq(base),
        edits: vec![CoreChange {
            start: at,
            end: at,
            insert: insert.into(),
        }],
        state: PendingState::Restored,
        reason: None,
    }
}

/// The owner opens the document with `pending` it got back from the device.
fn open_with(rig: &mut Rig, text: &str, revision: u64, pending: Vec<PendingEdit>) -> Vec<Effect> {
    let open = rig.open.take().expect("an open is waiting");
    let c = Completion::new(open.id, doc(), Outcome::Accepted).with_payload(
        CompletionPayload::DocumentOpened(DocumentOpened {
            text: text.into(),
            revision: seq(revision),
            saved_revision: None,
            dirty: true,
            read_only: None,
            pending,
        }),
    );
    rig.send(Msg::Completion(c))
}

fn settles(fx: &[Effect]) -> Vec<String> {
    of_kind(fx, EffectKind::DocumentSettle)
        .into_iter()
        .map(|e| match &e.body {
            EffectBody::DocumentSettle(s) => s.operation_id.clone(),
            _ => unreachable!(),
        })
        .collect()
}

fn answer_all(rig: &mut Rig, fx: &[Effect]) -> Vec<Effect> {
    let mut out = vec![];
    for e in fx {
        out.extend(rig.answer(e, Outcome::Accepted, None));
    }
    out
}

fn recovered_rig(width: u16) -> Rig {
    let mut rig = Rig::start().at(width);
    let fx = open_with(
        &mut rig,
        "hello\n",
        1,
        vec![recovered_edit("r1", 1, 0, "X")],
    );
    assert!(edits(&fx).is_empty() && settles(&fx).is_empty(), "{fx:#?}");
    rig
}

#[test]
fn a_recovered_edit_on_the_same_revision_is_shown_and_nothing_is_sent_before_a_choice() {
    let mut rig = recovered_rig(80);
    assert!(rig.screen().contains("Xhello"), "{}", rig.screen());
    let ids: Vec<String> = rig
        .buttons("strip:")
        .into_iter()
        .map(|(id, _, _)| id)
        .collect();
    assert_eq!(
        ids,
        [
            "document.keepRecovered",
            "document.discardRecovered",
            "document.copyRecovered"
        ]
    );
    assert!(rig.status().contains("recovered"), "{}", rig.status());
    let bar = rig.screen();
    assert!(bar.contains("recovered from this device"), "{bar}");
    assert!(bar.contains("Keep recovered"), "{bar}");
    assert!(bar.contains("Discard recovered"), "{bar}");
    // Ticks, typing and a save send nothing: the owner refuses edits until
    // each recovered one is settled.
    let mut fx = rig.tick();
    fx.extend(rig.typed("Q"));
    fx.extend(rig.chord('s'));
    assert!(edits(&fx).is_empty(), "{fx:#?}");
    none_of(&fx, EffectKind::DocumentSave);
    none_of(&fx, EffectKind::DocumentSettle);
    // The undo history starts after the recovery: it cannot take the text back.
    rig.chord('z');
    rig.chord('z');
    assert!(rig.screen().contains("Xhello"), "{}", rig.screen());
    rig.tree_ok();
}

#[test]
fn keeping_recovered_edits_settles_each_then_sends_the_text_once() {
    let mut rig = recovered_rig(80);
    let fx = act(&mut rig, "document.keepRecovered");
    assert_eq!(settles(&fx), ["r1"], "{fx:#?}");
    assert!(
        edits(&fx).is_empty(),
        "the edit waits for the settle: {fx:#?}"
    );
    let mut sent = rig.tick();
    assert!(edits(&sent).is_empty());
    sent.extend(answer_all(&mut rig, &fx));
    let e = the_edit(&sent);
    let EffectBody::DocumentEdit(body) = &e.body else {
        unreachable!()
    };
    assert_eq!(body.edits.len(), 1);
    assert_eq!(
        (
            body.edits[0].start,
            body.edits[0].end,
            body.edits[0].insert.as_str()
        ),
        (0, 0, "X")
    );
    assert_eq!(e.revision, Some(seq(1)));
    // Accepted, and nothing more goes out.
    let after = rig.accept(&e, 2);
    let more = rig.tick();
    assert!(edits(&after).is_empty() && edits(&more).is_empty());
    assert!(rig.screen().contains("Xhello"));
}

#[test]
fn discarding_recovered_edits_sends_only_the_settles_and_drops_the_text() {
    let mut rig = recovered_rig(80);
    let fx = act(&mut rig, "document.discardRecovered");
    assert_eq!(settles(&fx), ["r1"]);
    assert!(edits(&fx).is_empty());
    let rest = answer_all(&mut rig, &fx);
    assert!(edits(&rest).is_empty(), "{rest:#?}");
    assert!(edits(&rig.tick()).is_empty());
    let screen = rig.screen();
    assert!(
        screen.contains("hello") && !screen.contains("Xhello"),
        "{screen}"
    );
    assert!(
        rig.buttons("strip:")
            .iter()
            .all(|(id, _, _)| id != "document.keepRecovered")
    );
    // Typing works as before, from the file's text.
    let e = the_edit(&rig.typed("Q"));
    let EffectBody::DocumentEdit(body) = &e.body else {
        unreachable!()
    };
    assert_eq!(body.edits[0].insert, "Q");
}

fn moved_rig(width: u16) -> Rig {
    let mut rig = Rig::start().at(width);
    let fx = open_with(
        &mut rig,
        "hello\n",
        5,
        vec![recovered_edit("r1", 2, 0, "X")],
    );
    assert!(edits(&fx).is_empty() && settles(&fx).is_empty(), "{fx:#?}");
    rig
}

#[test]
fn recovered_edits_from_another_revision_are_not_applied_blindly() {
    let mut rig = moved_rig(80);
    let screen = rig.screen();
    assert!(
        screen.contains("hello") && !screen.contains("Xhello"),
        "{screen}"
    );
    assert!(screen.contains("revision 2"), "{screen}");
    let ids: Vec<String> = rig
        .buttons("strip:")
        .into_iter()
        .map(|(id, _, _)| id)
        .collect();
    assert_eq!(
        ids,
        [
            "document.takeTheirs",
            "document.keepBoth",
            "document.copyMine"
        ]
    );
    // Nothing is sent, typing included.
    let mut fx = rig.tick();
    fx.extend(rig.typed("Q"));
    assert!(edits(&fx).is_empty() && settles(&fx).is_empty(), "{fx:#?}");
    // The keep action that would place them is refused with its reason.
    let fx = act(&mut rig, "document.keepMine");
    assert!(edits(&fx).is_empty() && settles(&fx).is_empty());
    assert!(
        rig.status().contains("another revision"),
        "{}",
        rig.status()
    );
}

#[test]
fn unplaced_recovered_edits_are_discarded_or_added_after_the_text() {
    let mut rig = moved_rig(80);
    let fx = act(&mut rig, "document.takeTheirs");
    assert_eq!(settles(&fx), ["r1"]);
    assert!(edits(&answer_all(&mut rig, &fx)).is_empty());
    assert!(!rig.screen().contains('X'), "{}", rig.screen());

    let mut rig = moved_rig(80);
    let fx = act(&mut rig, "document.keepBoth");
    assert_eq!(settles(&fx), ["r1"]);
    assert!(edits(&fx).is_empty());
    let sent = answer_all(&mut rig, &fx);
    let e = the_edit(&sent);
    let EffectBody::DocumentEdit(body) = &e.body else {
        unreachable!()
    };
    assert_eq!(body.edits[0].insert, "X");
    assert_eq!(e.revision, Some(seq(5)));
    assert!(rig.screen().contains("hello"), "{}", rig.screen());
}

#[test]
fn the_caret_sits_at_the_end_of_the_last_recovered_change() {
    let mut rig = Rig::start().at(80);
    let two = PendingEdit {
        edits: vec![
            CoreChange {
                start: 0,
                end: 0,
                insert: "ab".into(),
            },
            CoreChange {
                start: 3,
                end: 3,
                insert: "Z".into(),
            },
        ],
        ..recovered_edit("r1", 1, 0, "")
    };
    open_with(&mut rig, "hello\n", 1, vec![two]);
    assert!(rig.screen().contains("abhelZlo"), "{}", rig.screen());
    // The caret is after the Z: what is typed next lands there.
    rig.typed("Q");
    assert!(rig.screen().contains("abhelZQlo"), "{}", rig.screen());
}

#[test]
fn keep_and_discard_recovered_answer_alt_j_and_alt_g() {
    let mut rig = recovered_rig(80);
    let fx = rig.mods(Key::Char('j'), Mods::ALT);
    assert_eq!(settles(&fx), ["r1"], "{fx:#?}");
    let mut rig = recovered_rig(80);
    let fx = rig.mods(Key::Char('g'), Mods::ALT);
    assert_eq!(settles(&fx), ["r1"], "{fx:#?}");
    // The old chords are not bound.
    let mut rig = recovered_rig(80);
    let fx = rig.mods(Key::Char('e'), Mods::ALT);
    assert!(settles(&fx).is_empty(), "{fx:#?}");
}

#[test]
fn copy_sends_the_recovered_text_to_the_clipboard() {
    for id in ["document.copyRecovered", "document.copyMine"] {
        let mut rig = recovered_rig(80);
        let fx = act(&mut rig, id);
        let writes = of_kind(&fx, EffectKind::ClipboardWrite);
        assert_eq!(writes.len(), 1, "{id}: {fx:#?}");
        let EffectBody::ClipboardWrite(w) = &writes[0].body else {
            unreachable!()
        };
        assert_eq!(w.text, "X");
    }
}

/// What a person sees and a reader of the tree hears for the local state and
/// the recovered bar, as lines. The Markdown panel's test builds the same lines
/// from the same input and compares them with the same list.
fn shared_words(rig: &mut Rig, local: HostMessage) -> Vec<String> {
    rig.host(local);
    let node = rig.node("local");
    vec![
        format!("local.name = {}", node.name),
        format!(
            "local.description = {}",
            node.state.description.unwrap_or_default()
        ),
    ]
}

fn bar_words(rig: &Rig) -> Vec<String> {
    let tree = semantics(&rig.m);
    let strip = rig.node("strip");
    let buttons: Vec<String> = strip
        .children
        .iter()
        .map(|id| {
            let b = tree.node(id).expect("a button");
            format!("{} [{}]", b.name, b.shortcut.clone().unwrap_or_default())
        })
        .collect();
    vec![
        format!("bar.name = {}", strip.name),
        format!(
            "bar.description = {}",
            strip.state.description.unwrap_or_default()
        ),
        format!("bar.buttons = {}", buttons.join(" | ")),
    ]
}

#[test]
fn the_words_and_choices_for_local_state_and_recovered_edits_are_the_markdown_panels() {
    let mut got = vec![];
    for (status, problem) in [
        (LocalStatus::Draft, None),
        (
            LocalStatus::Checkpointed {
                saved_at_ms: 1,
                recovered: false,
            },
            None,
        ),
        (LocalStatus::Draft, Some(("quota", "storage is full"))),
    ] {
        let mut rig = Rig::opened("hello\n").at(80);
        got.extend(shared_words(&mut rig, local(status, problem)));
    }
    got.extend(bar_words(&recovered_rig(80)));
    got.extend(bar_words(&moved_rig(80)));
    let want = [
        "local.name = edits not yet kept on this device",
        "local.description = edits not yet kept on this device",
        "local.name = kept on this device, not saved to the file",
        "local.description = edits kept on this device, not saved to the file",
        "local.name = not kept: storage is full; only in this page",
        "local.description = not kept on this device (quota): storage is full; the edits are only in this page",
        "bar.name = Edits recovered from this device are in the text. Nothing is sent until you choose.",
        "bar.description = edits recovered from this device are in the text and wait for a choice",
        "bar.buttons = Keep recovered [Alt+J] | Discard recovered [Alt+G] | Copy []",
        "bar.name = Edits recovered from this device were made against revision 2; the file is at revision 5, so they are not placed. Recovered: \"X\"",
        "bar.description = edits recovered from this device were made against revision 2 and are not placed; choose what to do with them",
        "bar.buttons = Take their text [Alt+T] | Keep both [Alt+B] | Copy my text [Alt+Y]",
    ];
    assert_eq!(got, want);
}

fn message_has_problem(m: &HostMessage) -> bool {
    matches!(m, HostMessage::DocumentLocal { local, .. } if local.problem.is_some())
}

fn local(status: LocalStatus, problem: Option<(&str, &str)>) -> HostMessage {
    HostMessage::DocumentLocal {
        resource: doc(),
        local: LocalState {
            status,
            problem: problem.map(|(code, reason)| LocalProblem {
                code: code.into(),
                reason: reason.into(),
            }),
        },
    }
}

#[test]
fn the_local_state_is_said_in_plain_words_at_80_and_40_columns() {
    let checkpointed = LocalStatus::Checkpointed {
        saved_at_ms: 1,
        recovered: false,
    };
    // (state, words at 80, words at 40, what must not be claimed)
    let cases: [(HostMessage, &str, &str, &[&str]); 4] = [
        (
            local(LocalStatus::Accepted, None),
            "",
            "",
            &["kept", "not kept"],
        ),
        (
            local(LocalStatus::Draft, None),
            "edits not yet kept on this device",
            "not kept yet",
            &["kept on this device,"],
        ),
        (
            local(checkpointed.clone(), None),
            "kept on this device, not saved to the file",
            "kept, unsaved",
            &["not kept"],
        ),
        (
            local(checkpointed, Some(("quota", "storage is full"))),
            "not kept: storage is full; only in this page",
            "not kept",
            &["kept on this device,"],
        ),
    ];
    for (message, at80, at40, never) in cases {
        for (width, words) in [(80, at80), (40, at40)] {
            // At 40 columns typing makes it modified and sending: the fullest
            // line, where the flags must say less and the words still hold.
            let mut rig = Rig::opened("hello\n").at(width);
            if width == 40 {
                rig.typed("x");
            }
            rig.host(message.clone());
            let status = rig.status();
            assert!(
                status.contains(words),
                "{width}: {words:?} not in {status:?}"
            );
            if message_has_problem(&message) {
                // The reason stays in view at any width.
                assert!(status.contains("storage is full"), "{width}: {status:?}");
            }
            for no in never {
                assert!(!status.contains(no), "{width}: {no:?} in {status:?}");
            }
            // The semantic tree says it too, in full.
            let tree = semantics(&rig.m);
            let node = tree
                .node(&NodeId::new(format!("{}/text", rig.id.as_str())))
                .expect("the text node");
            let description = node.state.description.clone().unwrap_or_default();
            let full = match &message {
                HostMessage::DocumentLocal { local, .. } => match (&local.problem, &local.status) {
                    (Some(p), _) => p.reason.clone(),
                    (None, LocalStatus::Draft) => "not yet kept on this device".into(),
                    (None, LocalStatus::Checkpointed { .. }) => {
                        "kept on this device, not saved to the file".into()
                    }
                    _ => String::new(),
                },
                _ => unreachable!(),
            };
            assert!(description.contains(&full), "{width}: {description:?}");
            rig.tree_ok();
        }
    }
}

#[test]
fn a_local_state_for_another_document_is_not_shown() {
    let mut rig = Rig::opened("hello\n").at(80);
    rig.host(HostMessage::DocumentLocal {
        resource: ResourceRef::Document {
            workspace: "w".into(),
            resource_id: "other.txt".into(),
        },
        local: LocalState {
            status: LocalStatus::Draft,
            problem: None,
        },
    });
    assert!(!rig.status().contains("kept"), "{}", rig.status());
}

#[test]
fn revoked_access_clears_the_text_and_held_edits_and_nothing_more_is_sent() {
    for code in [
        "forbidden",
        "unauthorized",
        "signed_out",
        "account_changed",
        "access_revoked",
    ] {
        let drafts = Drafts::new();
        let mut rig = Rig::start_with(&CAPS, &drafts);
        rig.answer_open("secret text\n", 1, true);
        let first = the_edit(&rig.typed("A"));
        // A second edit waits behind the first.
        rig.typed("B");
        rig.answer(
            &first,
            Outcome::Refused {
                code: code.into(),
                reason: "your access to this file ended".into(),
            },
            None,
        );
        let screen = rig.screen();
        assert!(!screen.contains("secret"), "{code}: {screen}");
        assert!(!screen.contains("AB"), "{code}: {screen}");
        assert!(screen.contains("no longer have access"), "{code}: {screen}");
        assert!(
            screen.contains("your access to this file ended"),
            "{code}: {screen}"
        );
        assert!(drafts.is_empty(), "{code}: nothing is kept in memory");
        // A following key, a chord and a tick send nothing at all.
        let mut fx = rig.typed("Z");
        fx.extend(rig.chord('s'));
        fx.extend(rig.tick());
        assert!(
            fx.iter().all(|e| !matches!(
                e.kind(),
                EffectKind::DocumentEdit | EffectKind::DocumentSave | EffectKind::DocumentSettle
            )),
            "{code}: {fx:#?}"
        );
        rig.tree_ok();
    }
}

#[test]
fn other_refusals_keep_the_text_as_before() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Refused {
            code: "invalid".into(),
            reason: "that edit is not allowed".into(),
        },
        None,
    );
    assert!(rig.screen().contains("Xhello"), "{}", rig.screen());
}

#[test]
fn a_revoked_open_shows_the_reason_and_cannot_be_retried() {
    let mut rig = Rig::start();
    let open = rig.open.take().unwrap();
    rig.answer(
        &open,
        Outcome::Refused {
            code: "signed_out".into(),
            reason: "you were signed out".into(),
        },
        None,
    );
    let screen = rig.screen();
    assert!(screen.contains("you were signed out"), "{screen}");
    assert!(screen.contains("no longer have access"), "{screen}");
    let fx = rig.key(Key::Enter);
    assert!(of_kind(&fx, EffectKind::DocumentOpen).is_empty(), "{fx:#?}");
}

#[test]
fn the_recovered_bars_are_whole_and_work_at_any_width() {
    for w in WIDTHS {
        check_buttons(&recovered_rig, "strip:", w);
        assert_eq!(recovered_rig(w).buttons("strip:").len(), 3, "{w}");
        check_buttons(&moved_rig, "strip:", w);
        assert_eq!(moved_rig(w).buttons("strip:").len(), 3, "{w}");
    }
}

// ---- Option chords on a Mac -------------------------------------------------

fn option(c: char) -> KeyInput {
    KeyInput::new(Key::Char(c), Mods::ALT)
}

#[test]
fn takes_chord_answers_for_conflict_chords_only_while_text_is_held() {
    let mut rig = Rig::opened("hello\n");
    for c in ['m', 't', 'b', 'y'] {
        assert!(!rig.m.takes_chord(&option(c)), "{c}: nothing is held");
    }
    conflicted(&mut rig);
    for c in ['m', 't', 'b', 'y'] {
        assert!(rig.m.takes_chord(&option(c)), "{c}: text is held");
    }
}

#[test]
fn takes_chord_answers_for_recovered_edit_chords_only_while_they_wait() {
    let rig = recovered_rig(80);
    for c in ['j', 'g'] {
        assert!(rig.m.takes_chord(&option(c)), "{c}: an offer is showing");
    }
    let rig = Rig::opened("hello\n");
    for c in ['j', 'g'] {
        assert!(!rig.m.takes_chord(&option(c)), "{c}: no offer");
    }
}

#[test]
fn takes_chord_answers_for_resend_only_while_an_edit_is_unknown() {
    let mut rig = Rig::opened("hello\n");
    assert!(!rig.m.takes_chord(&option('r')));
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Uncertain {
            reason: "the connection dropped".into(),
        },
        None,
    );
    assert!(rig.m.takes_chord(&option('r')));
}

#[test]
fn takes_chord_answers_for_find_case_only_while_find_is_open() {
    let mut rig = Rig::opened("alpha\n");
    assert!(!rig.m.takes_chord(&option('c')));
    rig.chord('f');
    assert!(rig.m.takes_chord(&option('c')));
    assert!(rig.m.takes_chord(&option('C')));
    rig.key(Key::Esc);
    assert!(!rig.m.takes_chord(&option('c')));
}

#[test]
fn takes_chord_answers_for_shifted_format_and_leaves_a_plain_option_letter_to_type() {
    let rig = Rig::opened("hello\n");
    // KeyInput drops Shift from a character key; Shift is the capital letter.
    assert!(rig.m.takes_chord(&option('F')));
    assert!(!rig.m.takes_chord(&option('f')), "format needs Shift");
    for c in ['e', 'n', 'z', '1', '['] {
        assert!(!rig.m.takes_chord(&option(c)), "{c}");
    }
}

#[test]
fn takes_chord_is_false_while_the_rename_name_is_typed() {
    let mut rig = Rig::opened("hello\n");
    assert!(rig.m.takes_chord(&option('h')), "hover, before the rename");
    rig.key(Key::F2);
    assert!(!rig.m.takes_chord(&option('h')), "the name takes every key");
}

// ---- AC-53: a save never puts the content in the panel's words or node -----

/// Shaped like a provider key, so a scanner would take it for one.
const SECRET: &str = concat!("sk-live-", "4eC39HqLyjWDarjtT1zdp7dcX9mQ2wZ8");

/// Every string the panel puts in the semantic tree outside the text it
/// shows: names, descriptions and the reasons an action is off.
fn words(rig: &Rig) -> Vec<String> {
    let prefix = format!("{}/", rig.id.as_str());
    let tree = semantics(&rig.m);
    let mut out = vec![];
    for n in tree
        .nodes
        .iter()
        .filter(|n| n.id.as_str().starts_with(&prefix))
    {
        out.push(n.name.clone());
        out.extend(n.state.description.clone());
        for a in &n.actions {
            out.extend(a.reason.clone());
        }
    }
    out
}

/// What a person, a tab strip, a saved layout or a log line could learn
/// beside the text itself.
fn beside_the_text(rig: &Rig) -> String {
    let tab = rig.m.panel(&rig.id).unwrap().tab_label();
    format!(
        "{}\n{}\n{}\n{:?}\n{:?}",
        rig.status(),
        words(rig).join("\n"),
        rig.state(),
        rig.binding(),
        tab
    )
}

fn secret_document() -> Rig {
    Rig::opened(&format!("key = \"{SECRET}\"\n"))
}

/// Typed an edit, the owner took it as revision 2, and a save of 2 is out.
fn saving(rig: &mut Rig) -> Effect {
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    one(&rig.chord('s'), EffectKind::DocumentSave)
}

#[test]
fn a_successful_save_says_which_revision_and_carries_no_content_in_the_panel_words_or_node() {
    let mut rig = secret_document();
    let save = saving(&mut rig);
    assert!(
        !format!("{save:?}").contains(SECRET),
        "the save effect names the revision and the resource, not the text"
    );
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(2),
        })),
    );
    assert!(
        rig.status().contains("Saved revision 2"),
        "{}",
        rig.status()
    );
    let beside = beside_the_text(&rig);
    assert!(!beside.contains(SECRET), "{beside}");
    let binding = rig.binding();
    assert_eq!(binding.resource, doc());
    assert_eq!(binding.revision, Some(seq(2)));
    assert!(binding.generation.is_some());
    assert_eq!(rig.node("text").revision, Some(seq(2)));
    assert_eq!(rig.node("text").binding, doc());
    let tab = rig.m.panel(&rig.id).unwrap().tab_label().unwrap();
    assert!(!tab.modified, "a save the owner confirmed clears the mark");
}

#[test]
fn a_refused_save_says_so_keeps_the_draft_and_carries_no_content() {
    let mut rig = secret_document();
    let save = saving(&mut rig);
    rig.answer(
        &save,
        Outcome::Refused {
            code: "read_only".into(),
            reason: "the file is read only".into(),
        },
        None,
    );
    assert!(rig.status().contains("Not saved"), "{}", rig.status());
    assert!(!rig.status().contains("Saved revision"));
    let beside = beside_the_text(&rig);
    assert!(!beside.contains(SECRET), "{beside}");
    let tab = rig.m.panel(&rig.id).unwrap().tab_label().unwrap();
    assert!(tab.modified, "the draft is still unsaved");
    assert!(rig.text().contains('X'), "the draft is still in the editor");
    assert_eq!(rig.binding().revision, Some(seq(2)));
}

#[test]
fn an_uncertain_save_reads_as_unknown_keeps_the_draft_and_never_as_saved() {
    let mut rig = secret_document();
    let save = saving(&mut rig);
    rig.answer(
        &save,
        Outcome::Uncertain {
            reason: "no answer from the owner".into(),
        },
        None,
    );
    let status = rig.status();
    assert!(status.contains("save unknown"), "{status}");
    assert!(!status.contains("Saved revision"), "{status}");
    let beside = beside_the_text(&rig);
    assert!(!beside.contains(SECRET), "{beside}");
    assert!(
        words(&rig).iter().any(|w| w.contains("modified")),
        "the node still says modified: {:?}",
        words(&rig)
    );
    let tab = rig.m.panel(&rig.id).unwrap().tab_label().unwrap();
    assert!(tab.modified);
    assert!(rig.text().contains('X'));
    // The next save is the person's call, and it is of the same revision.
    let again = one(&rig.chord('s'), EffectKind::DocumentSave);
    assert_eq!(again.revision, Some(seq(2)));
}

#[test]
fn a_failed_save_reads_as_not_saved_and_carries_no_content() {
    let mut rig = secret_document();
    let save = saving(&mut rig);
    rig.answer(
        &save,
        Outcome::Failed {
            reason: "the write failed".into(),
        },
        None,
    );
    assert!(rig.status().contains("Not saved"), "{}", rig.status());
    let beside = beside_the_text(&rig);
    assert!(!beside.contains(SECRET), "{beside}");
    assert!(rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified);
}

#[test]
fn recovered_edits_with_a_secret_are_offered_without_it_in_the_words_or_node() {
    let mut rig = Rig::start();
    open_with(
        &mut rig,
        "hello\n",
        1,
        vec![recovered_edit("op-r", 1, 0, SECRET)],
    );
    let beside = beside_the_text(&rig);
    assert!(!beside.contains(SECRET), "{beside}");
}

#[test]
fn debug_of_what_the_editor_holds_never_prints_the_text() {
    use theorem_workbench_core::effect::{CoordinateUnit, DocumentEdit, TextChange};
    use theorem_workbench_editor::{Changed, Held, Owed, OwnerSync, Restored};
    use theorem_workbench_text::OpId;

    let changed = Changed {
        removed: SECRET.into(),
        inserted: SECRET.into(),
    };
    let held = Held {
        reason: "the owner changed it".into(),
        theirs: Some(changed.clone()),
        conflict: true,
    };
    let restored = Restored {
        ops: vec!["op-r".into()],
        moved_from: Some("made against revision 1".into()),
        text: SECRET.into(),
        reason: None,
    };
    let owed = Owed::Edit {
        op: OpId("op-1".into()),
        base: 3,
        body: DocumentEdit {
            operation_id: "op-1".into(),
            unit: CoordinateUnit::Utf16,
            edits: vec![TextChange {
                start: 0,
                end: 0,
                insert: SECRET.into(),
            }],
        },
    };
    let sync = OwnerSync {
        saved: Some(2),
        held: Some(held.clone()),
        restored: Some(restored.clone()),
        recoverable: Some(SECRET.into()),
        ..OwnerSync::default()
    };
    for (what, shown) in [
        ("Changed", format!("{changed:?} {changed:#?}")),
        ("Held", format!("{held:?} {held:#?}")),
        ("Restored", format!("{restored:?} {restored:#?}")),
        ("Owed", format!("{owed:?} {owed:#?}")),
        ("OwnerSync", format!("{sync:?} {sync:#?}")),
    ] {
        assert!(!shown.contains(SECRET), "{what} printed the text: {shown}");
    }
    // What stays is the identity a log line needs.
    assert!(format!("{owed:?}").contains("op-1"));
    assert!(format!("{owed:?}").contains("base: 3"));
    assert!(format!("{sync:?}").contains("saved: Some(2)"));
    assert!(format!("{held:?}").contains("the owner changed it"));
}

// ---- AC-20, the editor's half -----------------------------------------------

#[test]
fn the_tab_and_the_binding_give_a_host_a_documents_path_and_whether_it_is_unsaved() {
    let mut rig = Rig::opened("hello\n");
    fn modified(rig: &Rig) -> bool {
        rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified
    }
    let label = rig.m.panel(&rig.id).unwrap().tab_label().unwrap();
    assert!(!label.modified, "a document the owner holds clean");
    assert_eq!(rig.binding().resource, doc(), "the path the host names");

    let e = the_edit(&rig.key(Key::Char('X')));
    assert!(
        modified(&rig),
        "an edit the owner has not even taken is a draft"
    );
    rig.accept(&e, 2);
    assert!(modified(&rig));
    assert_eq!(rig.binding().revision, Some(seq(2)));

    let save = one(&rig.chord('s'), EffectKind::DocumentSave);
    assert!(modified(&rig), "a save in flight is not a save");
    rig.answer(
        &save,
        Outcome::Accepted,
        Some(CompletionPayload::DocumentSaved(DocumentSaved {
            revision: seq(2),
        })),
    );
    assert!(!modified(&rig), "only the owner's answer clears the mark");
}

// ---- R39: text a person must read is not cut at the pane edge ---------------

/// The width the rig's window gives the editor, a narrow 24 columns, the 40 the Default
/// preset opens Tools at and a wide 120.
const PANE_WIDTHS: [Option<u16>; 4] = [None, Some(24), Some(40), Some(120)];

/// `rig` with the editor's body `width` cells wide: the window is widened until the
/// dock gives the pane that much.
fn sized(mut rig: Rig, width: Option<u16>) -> Rig {
    let Some(want) = width else { return rig };
    for area in want..=900 {
        rig.send(Msg::Resize {
            area: Rect::new(0, 0, area, 50),
            metrics: CellMetrics::new(8.0, 16.0),
        });
        if rig.body().width == want {
            return rig;
        }
    }
    panic!("no window gives the editor {want} columns");
}

/// The words on screen, in order, whatever row they wrapped onto. A flag keeps its
/// inner space as a no-break space so the wrap cannot split it; it reads as a space.
fn on_screen(rig: &Rig) -> Vec<String> {
    rig.screen()
        .replace('\u{a0}', " ")
        .split_whitespace()
        .map(str::to_owned)
        .collect()
}

/// Every word of `text` is drawn, whole and in order.
fn assert_all_words_shown(rig: &Rig, text: &str, what: &str) {
    let shown = on_screen(rig);
    let mut at = 0;
    for word in text.split_whitespace() {
        match shown[at..].iter().position(|w| w == word) {
            Some(i) => at += i + 1,
            None => panic!(
                "{what}: `{word}` of `{text}` is not drawn at width {}:\n{}",
                rig.body().width,
                rig.screen()
            ),
        }
    }
}

fn assert_buttons_drawn(rig: &Rig, what: &str) {
    let buttons = rig.buttons("strip:");
    assert!(!buttons.is_empty(), "{what}: no choices at all");
    for (id, rect, drawn) in buttons {
        assert!(
            rect.width > 0 && drawn.trim().chars().count() > 1,
            "{what}: {id} is not drawn at width {}: {drawn:?}\n{}",
            rig.body().width,
            rig.screen()
        );
    }
}

const REASON: &str = "the connection to the document owner dropped while the edit was in flight";

#[test]
fn the_unknown_edit_notice_wraps_whole_at_every_width_and_keeps_its_choice() {
    for width in PANE_WIDTHS {
        let mut rig = sized(Rig::opened("hello\n"), width);
        let e = the_edit(&rig.key(Key::Char('X')));
        rig.answer(
            &e,
            Outcome::Uncertain {
                reason: REASON.into(),
            },
            None,
        );
        let text =
            format!("Unknown whether the owner took an edit: {REASON} Nothing is sent behind it.");
        assert_all_words_shown(&rig, &text, "unknown edit");
        assert_buttons_drawn(&rig, "unknown edit");
    }
}

#[test]
fn the_recovery_offer_wraps_whole_at_every_width_and_keeps_its_choices() {
    for width in PANE_WIDTHS {
        let mut rig = Rig::start();
        open_with(
            &mut rig,
            "hello\n",
            1,
            vec![recovered_edit("r1", 1, 0, "X")],
        );
        let rig = sized(rig, width);
        let offer = rig.node("strip").name;
        assert!(offer.contains("recovered"), "{offer}");
        assert_all_words_shown(&rig, &offer, "recovery offer");
        assert_buttons_drawn(&rig, "recovery offer");

        let mut moved = Rig::start();
        open_with(
            &mut moved,
            "hello\n",
            5,
            vec![recovered_edit("r1", 2, 0, "X")],
        );
        let moved = sized(moved, width);
        assert_all_words_shown(&moved, &moved.node("strip").name, "moved recovery offer");
        assert_buttons_drawn(&moved, "moved recovery offer");
    }
}

#[test]
fn a_file_changed_on_disk_and_a_refused_edit_wrap_whole_at_every_width() {
    for width in PANE_WIDTHS {
        let mut rig = sized(Rig::opened("hello\n"), width);
        rig.host(HostMessage::DocumentConflict {
            resource: doc(),
            revision: seq(2),
            disk_deleted: false,
            disk_text: None,
        });
        assert_all_words_shown(
            &rig,
            "The file changed on disk. Revision 2 differs from the editor's.",
            "disk change",
        );
        assert_buttons_drawn(&rig, "disk change");

        let mut rig = sized(Rig::opened("hello\n"), width);
        let e = the_edit(&rig.key(Key::Char('X')));
        rig.answer(
            &e,
            Outcome::Refused {
                code: "stale".into(),
                reason: REASON.into(),
            },
            None,
        );
        assert_all_words_shown(
            &rig,
            &format!("The owner refused the edit. {REASON}"),
            "refused edit",
        );
        assert_buttons_drawn(&rig, "refused edit");
    }
}

#[test]
fn the_save_notices_wrap_whole_at_every_width() {
    for width in PANE_WIDTHS {
        for (outcome, said) in [
            (
                Outcome::Uncertain {
                    reason: REASON.into(),
                },
                format!("Unknown whether it saved: {REASON}"),
            ),
            (
                Outcome::Refused {
                    code: "read_only".into(),
                    reason: REASON.into(),
                },
                format!("Not saved: {REASON}"),
            ),
            (
                Outcome::Failed {
                    reason: REASON.into(),
                },
                format!("Not saved: {REASON}"),
            ),
        ] {
            let mut rig = sized(Rig::opened("hello\n"), width);
            let save = saving(&mut rig);
            rig.answer(&save, outcome, None);
            assert_all_words_shown(&rig, &said, "save notice");
        }
    }
}

/// The long forms the node keeps, whatever the line drew.
#[test]
fn the_status_node_keeps_every_flag_in_full_at_a_width_that_dropped_some() {
    let mut rig = sized(Rig::opened("hello\n"), Some(24));
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.host(local(
        LocalStatus::Checkpointed {
            saved_at_ms: 1,
            recovered: false,
        },
        None,
    ));
    one(&rig.chord('s'), EffectKind::DocumentSave);
    let name = rig.node("status").name;
    for flag in [
        "[modified]",
        "[kept on this device, not saved to the file]",
        "[saving]",
    ] {
        assert!(name.contains(flag), "{flag} missing from {name}");
    }
}

/// Flags that warn of unsaved or recovered work are the last to go, and none is cut.
#[test]
fn status_flags_drop_whole_in_rank_order_and_the_warning_ones_are_never_cut() {
    let mut rig = Rig::opened("hello\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.accept(&e, 2);
    rig.host(local(
        LocalStatus::Checkpointed {
            saved_at_ms: 1,
            recovered: false,
        },
        None,
    ));
    // In flight: a flag of the lowest rank, beside two that warn of unsaved work.
    one(&rig.chord('s'), EffectKind::DocumentSave);
    let mut recovered = Rig::start();
    open_with(
        &mut recovered,
        "hello\n",
        1,
        vec![recovered_edit("r1", 1, 0, "X")],
    );
    recovered.host(local(
        LocalStatus::Checkpointed {
            saved_at_ms: 1,
            recovered: true,
        },
        None,
    ));
    for width in 16..=90u16 {
        for (rig, work) in [
            (&rig, vec!["modified", "kept, unsaved"]),
            (&recovered, vec!["modified", "kept, unsaved", "recovered"]),
        ] {
            let rows = rig.rows(width, 14);
            let screen = rows.join("\n").replace('\u{a0}', " ");
            for (n, row) in rows.iter().enumerate() {
                let (open, close) = (row.matches('[').count(), row.matches(']').count());
                assert_eq!(
                    open, close,
                    "a flag is cut at width {width}, row {n}: {row:?}\n{screen}"
                );
            }
            for flag in &work {
                let long_form = match *flag {
                    "kept, unsaved" => "kept on this device, not saved to the file",
                    "recovered" => "recovered edits wait",
                    other => other,
                };
                assert!(
                    screen.contains(&format!("[{flag}]"))
                        || screen.contains(&format!("[{long_form}]")),
                    "{flag} is gone at width {width}:\n{screen}"
                );
            }
        }
        // Saving ranks below the others: it is on the line only when they are too.
        let rows = rig.rows(width, 14);
        let line = rows.last().unwrap();
        assert!(
            !rows[..rows.len() - 1]
                .iter()
                .any(|r| r.contains("[saving]")),
            "a flag of the lowest rank drops, it does not move above the line: width {width}"
        );
        if line.contains("[saving]") {
            assert!(
                line.contains("[modified]") && line.contains("[kept"),
                "width {width}: {line:?}"
            );
        }
    }
}

// ---- the edits held behind an unsettled one are checkpointed ----------------

/// What a keep holds: each edit's operation, base revision and changes.
type Kept = Vec<(String, u64, Vec<(u32, u32, String)>)>;

fn kept(e: &Effect) -> Kept {
    let EffectBody::DocumentKeep(keep) = &e.body else {
        panic!("not a keep: {e:?}");
    };
    keep.edits
        .iter()
        .map(|k| {
            let Revision::Seq(base) = k.base_revision else {
                panic!("an opaque base");
            };
            (
                k.operation_id.clone(),
                base,
                k.edits
                    .iter()
                    .map(|c| (c.start, c.end, c.insert.clone()))
                    .collect(),
            )
        })
        .collect()
}

/// The inserted text of each held edit, in order.
fn inserts(k: &Kept) -> Vec<String> {
    k.iter().map(|(_, _, c)| c[0].2.clone()).collect()
}

/// An edit typed and answered `Uncertain`: the owner may or may not have it.
fn unknown_first(rig: &mut Rig, ch: char) -> Effect {
    let e = the_edit(&rig.key(Key::Char(ch)));
    rig.answer(
        &e,
        Outcome::Uncertain {
            reason: "the connection dropped".into(),
        },
        None,
    );
    e
}

#[test]
fn three_edits_typed_behind_an_uncertain_first_are_kept_once_with_the_whole_list_in_order() {
    let mut rig = Rig::opened("hello\n");
    unknown_first(&mut rig, 'a');
    // Nothing is held yet: the one the owner may have is not kept by the editor.
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    let mut typed = rig.typed("bcd");
    // Typing sends nothing: the first is unknown, and no keep goes between ticks.
    assert!(edits(&typed).is_empty());
    none_of(&typed, EffectKind::DocumentKeep);
    typed.extend(rig.tick());
    let keep = one(&typed, EffectKind::DocumentKeep);
    assert_eq!(keep.resource, doc());
    assert_eq!(
        keep.revision, None,
        "no revision: a late answer is not stale"
    );
    let list = kept(&keep);
    assert_eq!(inserts(&list), ["b", "c", "d"]);
    // Each is over the text the one before left: after `a`, then `b`, then `c`.
    assert_eq!(
        list.iter().map(|(_, _, c)| c.clone()).collect::<Vec<_>>(),
        [
            vec![(1, 1, "b".to_owned())],
            vec![(2, 2, "c".to_owned())],
            vec![(3, 3, "d".to_owned())],
        ]
    );
    assert!(list.iter().all(|(_, base, _)| *base == 1));
    let mut ids: Vec<&String> = list.iter().map(|(id, _, _)| id).collect();
    ids.dedup();
    assert_eq!(ids.len(), 3, "each held edit keeps its own operation id");
    // The text is all there.
    assert!(rig.text().starts_with("abcdhello"), "{}", rig.text());
}

#[test]
fn a_keep_of_two_edits_and_the_empty_keep_are_these_effects() {
    let mut rig = Rig::opened("hello\n");
    let first = unknown_first(&mut rig, 'a');
    rig.typed("bc");
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    let list = kept(&keep);
    let json = serde_json::to_value(&keep.body).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "kind": "documentKeep",
            "payload": {"edits": [
                {
                    "operationId": list[0].0,
                    "baseRevision": {"scheme": "seq", "value": 1},
                    "edits": [{"start": 1, "end": 1, "insert": "b"}],
                },
                {
                    "operationId": list[1].0,
                    "baseRevision": {"scheme": "seq", "value": 1},
                    "edits": [{"start": 2, "end": 2, "insert": "c"}],
                },
            ]},
        }),
        "{json}"
    );
    // The owner takes the first: the rest follow it out, and an empty list clears.
    rig.answer(&keep, Outcome::Accepted, None);
    let resend = the_edit(&rig.mods(Key::Char('r'), Mods::ALT));
    assert_eq!(op_id(&resend), op_id(&first));
    let b = the_edit(&rig.accept(&resend, 2));
    let c = the_edit(&rig.accept(&b, 3));
    rig.accept(&c, 4);
    let empty = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(
        serde_json::to_value(&empty.body).unwrap(),
        serde_json::json!({"kind": "documentKeep", "payload": {"edits": []}})
    );
}

#[test]
fn a_run_of_typing_is_one_keep_per_tick_and_none_while_one_is_unanswered() {
    let mut rig = Rig::opened("hello\n");
    unknown_first(&mut rig, 'a');
    rig.typed("b");
    let first = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(inserts(&kept(&first)), ["b"]);
    // More typing, and ticks, while the keep is unanswered: nothing more goes.
    rig.typed("cd");
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    // Once it is answered, the latest whole list goes, once.
    let answered = rig.answer(&first, Outcome::Accepted, None);
    none_of(&answered, EffectKind::DocumentKeep);
    let second = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(inserts(&kept(&second)), ["b", "c", "d"]);
    rig.answer(&second, Outcome::Accepted, None);
    none_of(&rig.tick(), EffectKind::DocumentKeep);
}

#[test]
fn no_keep_goes_for_an_unchanged_list_or_before_anything_is_held() {
    let mut rig = Rig::opened("hello\n");
    // Typing that the owner takes one at a time holds nothing at a tick.
    let e = the_edit(&rig.key(Key::Char('a')));
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    rig.accept(&e, 2);
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    // Held edits are kept once, and a tick that changes nothing asks nothing.
    let unknown = unknown_first(&mut rig, 'b');
    rig.typed("c");
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    rig.answer(&keep, Outcome::Accepted, None);
    for _ in 0..3 {
        none_of(&rig.tick(), EffectKind::DocumentKeep);
    }
    // Asking again for the unknown one changes nothing held either.
    let resend = the_edit(&rig.mods(Key::Char('r'), Mods::ALT));
    assert_eq!(op_id(&resend), op_id(&unknown));
    none_of(&rig.tick(), EffectKind::DocumentKeep);
}

#[test]
fn the_first_settling_accepted_sends_the_held_edits_and_a_keep_with_the_remainder_then_an_empty_one_follows()
 {
    let mut rig = Rig::opened("hello\n");
    let first = unknown_first(&mut rig, 'a');
    rig.typed("bc");
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(inserts(&kept(&keep)), ["b", "c"]);
    rig.answer(&keep, Outcome::Accepted, None);
    // The owner had `a` after all: `b` goes as an edit, `c` stays held.
    let resend = the_edit(&rig.mods(Key::Char('r'), Mods::ALT));
    assert_eq!(op_id(&resend), op_id(&first));
    let b = the_edit(&rig.accept(&resend, 2));
    assert_eq!(changes(&b), vec![(1, 1, "b".to_owned())]);
    let remainder = one(&rig.tick(), EffectKind::DocumentKeep);
    let list = kept(&remainder);
    assert_eq!(inserts(&list), ["c"]);
    assert_eq!(list[0].1, 2, "over the revision now accepted");
    rig.answer(&remainder, Outcome::Accepted, None);
    // `b` accepted: `c` goes out, nothing is held, and the device copy clears.
    let c = the_edit(&rig.accept(&b, 3));
    assert_eq!(changes(&c), vec![(2, 2, "c".to_owned())]);
    let cleared = one(&rig.tick(), EffectKind::DocumentKeep);
    assert!(kept(&cleared).is_empty());
    rig.answer(&cleared, Outcome::Accepted, None);
    rig.accept(&c, 4);
    none_of(&rig.tick(), EffectKind::DocumentKeep);
}

#[test]
fn a_refused_first_gives_a_keep_that_reflects_what_the_pane_now_holds() {
    let mut rig = Rig::opened("hello\n");
    let a = the_edit(&rig.key(Key::Char('a')));
    // Typed behind the one in flight.
    rig.typed("bc");
    let before = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(inserts(&kept(&before)), ["b", "c"]);
    rig.answer(&before, Outcome::Accepted, None);
    // The owner refuses `a`: it is held in the pane now, with the rest.
    rig.answer(
        &a,
        Outcome::Refused {
            code: "invalid".into(),
            reason: "the file is locked".into(),
        },
        None,
    );
    let after = one(&rig.tick(), EffectKind::DocumentKeep);
    let list = kept(&after);
    assert_eq!(inserts(&list), ["a", "b", "c"]);
    assert_eq!(list[0].0, op_id(&a), "the refused edit keeps its id");
    assert!(rig.text().starts_with("abchello"), "{}", rig.text());
}

#[test]
fn a_keep_that_is_refused_failed_or_unknown_says_the_edits_are_not_checkpointed_without_their_content()
 {
    for (name, outcome) in [
        (
            "refused",
            Outcome::Refused {
                code: "quota".into(),
                reason: "the device store is full".into(),
            },
        ),
        (
            "failed",
            Outcome::Failed {
                reason: "the device store is full".into(),
            },
        ),
        (
            "unknown",
            Outcome::Uncertain {
                reason: "the device store is full".into(),
            },
        ),
    ] {
        let mut rig = Rig::opened("hello\n");
        unknown_first(&mut rig, 'a');
        rig.typed(SECRET);
        let keep = one(&rig.tick(), EffectKind::DocumentKeep);
        rig.answer(&keep, outcome, None);
        let say = rig.status();
        assert!(
            say.contains("checkpointed") && say.contains("may lose them"),
            "{name}: {say}"
        );
        assert!(
            say.contains("not") || say.contains("Unknown"),
            "{name}: {say}"
        );
        assert!(!beside_the_text(&rig).contains(SECRET), "{name}");
        // The same list is not asked again; the next change asks.
        none_of(&rig.tick(), EffectKind::DocumentKeep);
        rig.typed("z");
        let again = one(&rig.tick(), EffectKind::DocumentKeep);
        assert_eq!(kept(&again).len(), SECRET.len() + 1, "{name}");
        rig.tree_ok();
    }
}

#[test]
fn recovered_edits_are_placed_in_order_before_the_choice_and_are_not_kept_a_second_time() {
    let mut rig = Rig::start().at(80);
    // The owner got back the first edit and the two held behind it, in order.
    let fx = open_with(
        &mut rig,
        "hello\n",
        1,
        vec![
            recovered_edit("r1", 1, 0, "X"),
            recovered_edit("r2", 1, 1, "Y"),
            recovered_edit("r3", 1, 2, "Z"),
        ],
    );
    assert!(edits(&fx).is_empty() && settles(&fx).is_empty(), "{fx:#?}");
    assert!(
        rig.text().starts_with("XYZhello"),
        "everything typed is in the text before the choice: {}",
        rig.text()
    );
    let bar = rig.screen();
    assert!(bar.contains("Keep recovered"), "{bar}");
    // The owner holds them under their own ids: they are not kept again.
    none_of(&rig.tick(), EffectKind::DocumentKeep);
    // Typed after them, the new text is: and only that.
    rig.typed("Q");
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    let list = kept(&keep);
    assert_eq!(inserts(&list), ["Q"]);
    assert_eq!(list[0].2, vec![(3, 3, "Q".to_owned())]);
    // Discarding takes the held text out with the recovered edits, so the
    // device copy is cleared.
    rig.answer(&keep, Outcome::Accepted, None);
    let fx = act(&mut rig, "document.discardRecovered");
    assert_eq!(settles(&fx), ["r1", "r2", "r3"]);
    let cleared = one(&rig.tick(), EffectKind::DocumentKeep);
    assert!(kept(&cleared).is_empty());
}

#[test]
fn keeping_recovered_edits_checkpoints_them_as_held_until_they_are_sent() {
    let mut rig = Rig::start().at(80);
    open_with(
        &mut rig,
        "hello\n",
        1,
        vec![
            recovered_edit("r1", 1, 0, "X"),
            recovered_edit("r2", 1, 1, "Y"),
        ],
    );
    let fx = act(&mut rig, "document.keepRecovered");
    assert_eq!(settles(&fx), ["r1", "r2"]);
    // Settling the owner's copies leaves them in memory only: they are kept
    // under the ids the session sends them with.
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    // The recovered edits go back in as one edit of text.
    assert_eq!(inserts(&kept(&keep)), ["XY"]);
}

#[test]
fn more_edits_than_a_checkpoint_carries_keep_the_oldest_in_order_and_the_pane_says_so() {
    use theorem_workbench_editor::KEPT_EDITS;
    let mut rig = Rig::opened("hello\n");
    unknown_first(&mut rig, 'a');
    let run = KEPT_EDITS + 5;
    for _ in 0..run {
        rig.send(Msg::Paste("x".into()));
    }
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    let list = kept(&keep);
    assert_eq!(list.len(), KEPT_EDITS, "the oldest, as a prefix");
    assert!(list.iter().all(|(_, _, c)| c[0].2 == "x"));
    let say = rig.status();
    assert!(
        say.contains(&format!(
            "{KEPT_EDITS} of {} held edits are checkpointed",
            run
        )),
        "{say}"
    );
    // Nothing typed is dropped from the text.
    assert!(rig.text().starts_with("axxxxxxxx"), "{}", rig.text());
    assert!(
        rig.text().replace('\n', "").len() >= run,
        "the text holds the whole run"
    );
    // Answered, nothing more is asked of the same list.
    rig.answer(&keep, Outcome::Accepted, None);
    none_of(&rig.tick(), EffectKind::DocumentKeep);
}

#[test]
fn text_beyond_what_a_checkpoint_carries_is_left_out_whole_and_the_pane_says_so() {
    use theorem_workbench_editor::KEPT_BYTES;
    let mut rig = Rig::opened("hello\n");
    unknown_first(&mut rig, 'a');
    // Two pastes that fit together (two fifths each), then one that does not.
    let big = "y".repeat(KEPT_BYTES * 2 / 5);
    rig.send(Msg::Paste(big.clone()));
    rig.send(Msg::Paste(big.clone()));
    rig.send(Msg::Paste(big));
    let keep = one(&rig.tick(), EffectKind::DocumentKeep);
    assert_eq!(kept(&keep).len(), 2, "whole edits, oldest first");
    let say = rig.status();
    assert!(say.contains("2 of 3 held edits are checkpointed"), "{say}");
    assert!(say.contains("may lose the rest"), "{say}");
}

// ---- add the selection to the chat ------------------------------------------

fn alt_q(rig: &mut Rig) -> Vec<Effect> {
    rig.mods(Key::Char('q'), Mods::ALT)
}

fn with_chat(text: &str) -> (Rig, Refs) {
    let refs = Refs::default();
    let mut rig = Rig::start_in(&CAPS, &Drafts::new(), Some(refs.clone()));
    rig.answer_open(text, 1, true);
    (rig, refs)
}

fn pos_of(r: &SourceReference) -> ((u32, u32), (u32, u32)) {
    let range = r.range.as_ref().expect("a range");
    (
        (range.start.line, range.start.character),
        (range.end.line, range.end.character),
    )
}

#[test]
fn add_selection_names_the_path_the_range_and_the_text_selected_without_moving_anything() {
    let (mut rig, refs) = with_chat("hello\nworld\n");
    rig.key(Key::Right);
    rig.mods(Key::Right, Mods::SHIFT);
    rig.mods(Key::Right, Mods::SHIFT);
    let (focus, state) = (rig.m.focus(), rig.state());
    let fx = alt_q(&mut rig);
    assert!(fx.is_empty(), "no effect: {fx:#?}");
    let got = refs.borrow().clone();
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!(got[0].path, PATH);
    assert_eq!(pos_of(&got[0]), ((0, 1), (0, 3)));
    assert_eq!(got[0].excerpt.as_deref(), Some("el"));
    assert_eq!(got[0].label.as_deref(), Some("a.txt:1"));
    assert_eq!(rig.m.focus(), focus, "the keyboard did not move");
    assert_eq!(rig.state(), state, "caret and selection are as they were");
    assert!(rig.text().starts_with("hello"), "nothing was typed");
}

#[test]
fn add_selection_counts_columns_in_utf16_units_for_multibyte_and_astral_text() {
    // "é" is one unit, the emoji two; the second line starts after "x\n".
    let (mut rig, refs) = with_chat("aé\u{1F600}b\nx\u{1F600}yz\n");
    rig.key(Key::Right);
    rig.mods(Key::Right, Mods::SHIFT);
    rig.mods(Key::Right, Mods::SHIFT);
    alt_q(&mut rig);
    rig.key(Key::Down);
    rig.key(Key::Home);
    rig.key(Key::Right);
    rig.mods(Key::Right, Mods::SHIFT);
    rig.mods(Key::Right, Mods::SHIFT);
    alt_q(&mut rig);
    let got = refs.borrow().clone();
    assert_eq!(got.len(), 2);
    assert_eq!(pos_of(&got[0]), ((0, 1), (0, 4)), "é then the emoji");
    assert_eq!(got[0].excerpt.as_deref(), Some("é\u{1F600}"));
    assert_eq!(pos_of(&got[1]), ((1, 1), (1, 4)), "the emoji then y");
    assert_eq!(got[1].excerpt.as_deref(), Some("\u{1F600}y"));
}

#[test]
fn add_selection_with_nothing_selected_refers_the_carets_line() {
    let (mut rig, refs) = with_chat("one\ntwo\nthree\n");
    rig.key(Key::Down);
    rig.key(Key::Right);
    alt_q(&mut rig);
    let got = refs.borrow().clone();
    assert_eq!(got.len(), 1);
    assert_eq!(pos_of(&got[0]), ((1, 0), (1, 3)));
    assert_eq!(got[0].excerpt.as_deref(), Some("two"));
    assert_eq!(got[0].label.as_deref(), Some("a.txt:2"));
}

#[test]
fn the_picked_lines_are_those_of_the_selection_or_of_the_caret() {
    let (mut rig, _) = with_chat("one\ntwo\nthree\n");
    let picked = |rig: &Rig| rig.m.panel(&rig.id).expect("mounted").picked_lines();
    assert_eq!(picked(&rig), Some((1, 1)));
    rig.key(Key::Down);
    assert_eq!(picked(&rig), Some((2, 2)));
    // As far as the start of the third line is the second line and no more.
    rig.mods(Key::Down, Mods::SHIFT);
    assert_eq!(picked(&rig), Some((2, 2)));
    rig.mods(Key::Right, Mods::SHIFT);
    assert_eq!(picked(&rig), Some((2, 3)));
}

#[test]
fn add_selection_is_cut_to_a_bounded_excerpt_but_names_the_whole_range() {
    let long = "x".repeat(10_000);
    let (mut rig, refs) = with_chat(&format!("{long}\n"));
    rig.chord('a');
    alt_q(&mut rig);
    let got = refs.borrow().clone();
    assert_eq!(
        pos_of(&got[0]),
        ((0, 0), (1, 0)),
        "the whole text, newline too"
    );
    assert_eq!(
        got[0].excerpt.as_deref().map(str::len),
        Some(theorem_workbench_editor::EXCERPT_LIMIT)
    );
    assert!(got[0].excerpt_cut, "the reference says it was cut");
}

#[test]
fn add_selection_within_the_limit_is_not_marked_cut() {
    let (mut rig, refs) = with_chat("short\n");
    rig.chord('a');
    alt_q(&mut rig);
    assert!(!refs.borrow()[0].excerpt_cut);
}

#[test]
fn add_selection_is_disabled_with_its_reason_when_there_is_no_document_and_an_agent_may_use_it() {
    let refs = Refs::default();
    let mut rig = Rig::start_in(&CAPS, &Drafts::new(), Some(refs.clone()));
    let node = rig.node("state");
    let a = node
        .actions
        .iter()
        .find(|a| a.id.as_str() == "document.addSelection")
        .expect("listed even with no document");
    assert!(!a.enabled && a.reason.is_some(), "{a:?}");
    alt_q(&mut rig);
    assert!(refs.borrow().is_empty());

    rig.answer_open("hello\n", 1, true);
    let a = rig
        .node("text")
        .actions
        .into_iter()
        .find(|a| a.id.as_str() == "document.addSelection")
        .unwrap();
    assert!(a.enabled, "{a:?}");
    let fx = rig.send(Msg::Action {
        id: ActionId::new("document.addSelection"),
        actor: Actor::Agent {
            run_id: "r1".into(),
        },
    });
    assert!(fx.is_empty());
    assert_eq!(refs.borrow().len(), 1, "an agent's action refers too");
}

// ---- follow the agent -------------------------------------------------------

fn numbered(n: usize, prefix: &str) -> String {
    (0..n).map(|i| format!("{prefix}{i:03}\n")).collect()
}

impl Rig {
    /// Give the keyboard to the conversation, away from the document (Files shares the
    /// document's group, so focusing it would cover the document), and follow run `r1`.
    fn follow(&mut self) {
        self.send(Msg::Action {
            id: ActionId::new("theo.focus"),
            actor: Actor::Human,
        });
        self.send(Msg::Host(HostMessage::FollowedRuns {
            runs: vec!["r1".into()],
        }));
        self.send(Msg::Action {
            id: ActionId::new("follow.resume"),
            actor: Actor::Human,
        });
    }

    /// The agent inserts "x" at `at` (in `unit`) in what is revision `rev`.
    fn agent_edit(&mut self, rev: u64, at: u32, unit: CoordinateUnit) -> Vec<Effect> {
        self.host(HostMessage::DocumentChanged {
            resource: doc(),
            revision: seq(rev),
            actor: "theorem:run:r1".into(),
            operation_id: None,
            unit,
            edits: vec![CoreChange {
                start: at,
                end: at,
                insert: "x".into(),
            }],
        })
    }

    fn top_line(&self) -> u64 {
        self.state()["scroll"]["top_line"].as_u64().unwrap_or(0)
    }
}

#[test]
fn a_followed_edit_scrolls_to_it_and_marks_the_line_and_leaves_caret_and_selection_alone() {
    let mut rig = Rig::opened(&numbered(400, "L"));
    rig.key(Key::Right);
    rig.mods(Key::Right, Mods::SHIFT);
    rig.follow();
    let before = rig.state();
    assert_eq!(rig.top_line(), 0);
    let fx = rig.agent_edit(2, 5 * 60, CoordinateUnit::Utf16);
    assert!(fx.is_empty(), "no effect: {fx:#?}");
    assert!(rig.top_line() > 0, "scrolled: {}", rig.top_line());
    assert!(rig.screen().contains("L060"), "{}", rig.screen());
    let after = rig.state();
    for k in ["anchor", "head"] {
        assert_eq!(before[k], after[k], "{k}");
    }
    assert!(
        rig.m.focus().panel.as_ref() != Some(&rig.id),
        "the keyboard is elsewhere"
    );
}

#[test]
fn a_followed_offset_past_the_end_goes_to_the_end() {
    let mut rig = Rig::opened(&numbered(400, "L"));
    rig.follow();
    rig.agent_edit(2, 1_000_000, CoordinateUnit::Utf16);
    assert!(rig.screen().contains("L399"), "{}", rig.screen());
}

#[test]
fn a_followed_offset_in_utf16_units_lands_on_the_right_line_in_multibyte_text() {
    // Each line is 6 UTF-16 units (an emoji is two) and 5 scalars.
    let text: String = (0..400).map(|i| format!("\u{1F600}{i:03}\n")).collect();
    let mut rig = Rig::opened(&text);
    rig.follow();
    rig.agent_edit(2, 6 * 300, CoordinateUnit::Utf16);
    let s = rig.screen();
    assert!(s.contains("300"), "{s}");
    assert!(!s.contains("360"), "scalars would have gone here: {s}");
    // The same place in bytes (an emoji is four, so 8 per line).
    let mut rig = Rig::opened(&text);
    rig.follow();
    rig.agent_edit(2, 8 * 200, CoordinateUnit::Utf8Bytes);
    let s = rig.screen();
    assert!(s.contains("200"), "{s}");
}

#[test]
fn a_followed_offset_that_arrives_before_the_document_waits_and_a_later_one_replaces_it() {
    let mut rig = Rig::start();
    rig.follow();
    rig.agent_edit(2, 5 * 300, CoordinateUnit::Utf16);
    rig.agent_edit(2, 5 * 100, CoordinateUnit::Utf16);
    assert!(rig.screen().contains("Opening"));
    rig.answer_open(&numbered(400, "L"), 1, true);
    let s = rig.screen();
    assert!(s.contains("L100"), "{s}");
    assert!(!s.contains("L300"), "{s}");
}

// ---- document history -------------------------------------------------------

use theorem_workbench_core::completion::{DocumentHistory, DocumentHistoryEntry, DocumentPreview};

fn alt_v(rig: &mut Rig) -> Vec<Effect> {
    rig.mods(Key::Char('v'), Mods::ALT)
}

fn history_of(points: &[(&str, u64)]) -> CompletionPayload {
    CompletionPayload::DocumentHistory(DocumentHistory {
        entries: points
            .iter()
            .map(|(p, r)| DocumentHistoryEntry {
                point: (*p).into(),
                revision: seq(*r),
            })
            .collect(),
    })
}

fn preview_of(text: &str) -> CompletionPayload {
    CompletionPayload::DocumentPreview(DocumentPreview { text: text.into() })
}

fn point_of(e: &Effect) -> String {
    match &e.body {
        EffectBody::DocumentHistoryPreview(p) | EffectBody::DocumentHistoryRestore(p) => {
            p.point.clone()
        }
        other => panic!("not a history effect: {other:?}"),
    }
}

/// The drawer is open and listing h3, h2, h1 (newest first); the preview of
/// h3 is asked for and returned in the second value.
fn drawer(text: &str) -> (Rig, Effect) {
    let mut rig = Rig::opened(text);
    let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    let fx = rig.answer(
        &list,
        Outcome::Accepted,
        Some(history_of(&[("h3", 3), ("h2", 2), ("h1", 1)])),
    );
    let ask = one(&fx, EffectKind::DocumentHistoryPreview);
    assert_eq!(point_of(&ask), "h3");
    (rig, ask)
}

fn shown(text: &str, past: &str) -> Rig {
    let (mut rig, ask) = drawer(text);
    rig.answer(&ask, Outcome::Accepted, Some(preview_of(past)));
    rig
}

#[test]
fn the_drawer_lists_points_newest_first_and_previews_the_chosen_one_read_only() {
    let mut rig = Rig::opened("live text\n");
    let fx = alt_v(&mut rig);
    one(&fx, EffectKind::DocumentHistoryList);
    assert!(
        rig.screen().contains("Loading the history"),
        "{}",
        rig.screen()
    );
    let list = one(&fx, EffectKind::DocumentHistoryList);
    let fx = rig.answer(
        &list,
        Outcome::Accepted,
        Some(history_of(&[("h3", 3), ("h2", 2), ("h1", 1)])),
    );
    let ask = one(&fx, EffectKind::DocumentHistoryPreview);
    assert_eq!(point_of(&ask), "h3");
    let s = rig.screen();
    let (a, b) = (s.find("Revision 3").unwrap(), s.find("Revision 2").unwrap());
    assert!(a < b && b < s.find("Revision 1").unwrap(), "{s}");
    rig.answer(&ask, Outcome::Accepted, Some(preview_of("past text\n")));
    let s = rig.screen();
    assert!(s.contains("past text"), "{s}");
    assert!(s.contains("Past version, revision 3"), "{s}");
    assert!(s.contains("read-only"), "{s}");
    // The live text was not touched by looking.
    none_of(&rig.tick(), EffectKind::DocumentEdit);
    rig.key(Key::Esc);
    assert_eq!(rig.text(), "live text");
    assert!(!rig.screen().contains("Past version"));
    rig.tree_ok();
}

#[test]
fn moving_the_selection_previews_that_point_and_one_ask_is_in_flight_at_a_time() {
    let (mut rig, ask) = drawer("live\n");
    // Down while the first answer is owed asks nothing more.
    let fx = rig.key(Key::Down);
    none_of(&fx, EffectKind::DocumentHistoryPreview);
    // The answer for the point left is dropped, and the one chosen is asked.
    let fx = rig.answer(&ask, Outcome::Accepted, Some(preview_of("three\n")));
    let next = one(&fx, EffectKind::DocumentHistoryPreview);
    assert_eq!(point_of(&next), "h2");
    assert!(!rig.screen().contains("three"), "{}", rig.screen());
    rig.answer(&next, Outcome::Accepted, Some(preview_of("two\n")));
    assert!(rig.screen().contains("two"), "{}", rig.screen());
    // Going back to a point already shown asks again for the point chosen.
    let fx = rig.key(Key::Up);
    assert_eq!(
        point_of(&one(&fx, EffectKind::DocumentHistoryPreview)),
        "h3"
    );
}

#[test]
fn restore_asks_first_names_the_loss_and_sends_only_after_the_yes() {
    let mut rig = shown("live\n", "past\n");
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentHistoryRestore);
    let s = rig.screen();
    assert!(s.contains("Restore the document to revision 3"), "{s}");
    assert!(s.contains("[Restore"), "{s}");
    // Esc calls it off and keeps the drawer.
    rig.key(Key::Esc);
    assert!(rig.screen().contains("Past version"), "{}", rig.screen());
    assert!(!rig.screen().contains("Restore the document to"));
    rig.key(Key::Enter);
    let fx = rig.key(Key::Enter);
    let restore = one(&fx, EffectKind::DocumentHistoryRestore);
    assert_eq!(point_of(&restore), "h3");
    // Accepted: the drawer closes on the live text; the preview was never pasted.
    let fx = rig.answer(&restore, Outcome::Accepted, None);
    none_of(&fx, EffectKind::DocumentEdit);
    assert!(!rig.screen().contains("Past version"));
    assert_eq!(rig.text(), "live");
    assert!(
        rig.status().contains("Restored to revision 3"),
        "{}",
        rig.status()
    );
    // The owner reports the restored text through the ordinary change path.
    rig.host(HostMessage::DocumentChanged {
        resource: doc(),
        revision: seq(2),
        actor: "owner".into(),
        operation_id: None,
        unit: CoordinateUnit::Utf16,
        edits: vec![CoreChange {
            start: 0,
            end: 4,
            insert: "past".into(),
        }],
    });
    assert_eq!(rig.text(), "past");
    rig.tree_ok();
}

#[test]
fn restore_names_the_unsaved_text_it_would_lose() {
    let mut rig = Rig::opened("live\n");
    rig.host(HostMessage::DocumentLocal {
        resource: doc(),
        local: LocalState {
            status: LocalStatus::Draft,
            problem: None,
        },
    });
    let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    let fx = rig.answer(&list, Outcome::Accepted, Some(history_of(&[("h1", 1)])));
    let ask = one(&fx, EffectKind::DocumentHistoryPreview);
    rig.answer(&ask, Outcome::Accepted, Some(preview_of("old\n")));
    rig.key(Key::Enter);
    assert!(
        rig.screen().contains("Restore the document to revision 1"),
        "{}",
        rig.screen()
    );
}

#[test]
fn escape_closes_the_drawer_and_the_panel_holds_it() {
    let mut rig = shown("live\n", "past\n");
    assert!(rig.m.panel(&rig.id).unwrap().holds_escape());
    rig.key(Key::Esc);
    assert!(!rig.screen().contains("Past version"));
    assert_eq!(rig.text(), "live");
    // Alt+V again opens, and again closes.
    one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    assert!(rig.screen().contains("History of"), "{}", rig.screen());
    alt_v(&mut rig);
    assert!(!rig.screen().contains("History of"));
}

#[test]
fn typing_while_the_drawer_is_open_does_not_reach_the_document() {
    let mut rig = shown("live\n", "past\n");
    let fx = rig.typed("zz");
    none_of(&fx, EffectKind::DocumentEdit);
    rig.send(Msg::Paste("pasted".into()));
    rig.key(Key::Esc);
    assert_eq!(rig.text(), "live");
    none_of(&rig.tick(), EffectKind::DocumentEdit);
}

#[test]
fn the_list_and_preview_outcomes_are_each_shown() {
    for (outcome, want) in [
        (
            Outcome::Refused {
                code: "outside_workspace".into(),
                reason: "that path is outside the workspace".into(),
            },
            "outside_workspace",
        ),
        (
            Outcome::Failed {
                reason: "the store is down".into(),
            },
            "the store is down",
        ),
        (
            Outcome::Uncertain {
                reason: "the connection dropped".into(),
            },
            "Unknown if the history was read",
        ),
    ] {
        let mut rig = Rig::opened("live\n");
        let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
        rig.answer(
            &list,
            Outcome::Failed {
                reason: String::new(),
            },
            None,
        );
        rig.key(Key::Esc);
        let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
        rig.answer(&list, outcome, None);
        assert!(rig.screen().contains(want), "{want}: {}", rig.screen());
        rig.tree_ok();
    }
    // Empty is an answer.
    let mut rig = Rig::opened("live\n");
    let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    rig.answer(&list, Outcome::Accepted, Some(history_of(&[])));
    assert!(
        rig.screen().contains("no earlier versions"),
        "{}",
        rig.screen()
    );
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentHistoryRestore);
    // A preview that is refused is said, and is not restored unseen.
    let (mut rig, ask) = drawer("live\n");
    rig.answer(
        &ask,
        Outcome::Refused {
            code: "no_text".into(),
            reason: "that version has no text".into(),
        },
        None,
    );
    assert!(rig.screen().contains("no_text"), "{}", rig.screen());
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentHistoryRestore);
    assert!(
        rig.status().contains("not restored unseen"),
        "{}",
        rig.status()
    );
    rig.tree_ok();
}

fn confirmed(rig: &mut Rig) -> Effect {
    rig.key(Key::Enter);
    one(&rig.key(Key::Enter), EffectKind::DocumentHistoryRestore)
}

#[test]
fn a_restore_the_owner_refuses_fails_or_does_not_know_about_is_said_in_the_pane() {
    for (code, want) in [
        ("pending_edits", "pending_edits"),
        ("unavailable", "unavailable"),
        ("outside_workspace", "outside_workspace"),
        ("no_text", "no_text"),
    ] {
        let mut rig = shown("live\n", "past\n");
        let e = confirmed(&mut rig);
        rig.answer(
            &e,
            Outcome::Refused {
                code: code.into(),
                reason: "the owner says no".into(),
            },
            None,
        );
        let s = rig.status();
        assert!(s.contains("Not restored") && s.contains(want), "{s}");
        // The drawer is still there and may try again.
        assert!(rig.screen().contains("Past version"));
    }
    let mut rig = shown("live\n", "past\n");
    let e = confirmed(&mut rig);
    rig.answer(
        &e,
        Outcome::Failed {
            reason: "disk full".into(),
        },
        None,
    );
    assert!(
        rig.status().contains("The document was not restored"),
        "{}",
        rig.status()
    );
    assert!(rig.status().contains("disk full"));
    // Uncertain: never retried by guess.
    let mut rig = shown("live\n", "past\n");
    let e = confirmed(&mut rig);
    rig.answer(
        &e,
        Outcome::Uncertain {
            reason: "lost the link".into(),
        },
        None,
    );
    assert!(
        rig.status()
            .contains("Unknown if the document was restored"),
        "{}",
        rig.status()
    );
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentHistoryRestore);
    let fx = rig.key(Key::Enter);
    none_of(&fx, EffectKind::DocumentHistoryRestore);
    rig.tree_ok();
}

#[test]
fn a_late_answer_after_the_drawer_closed_changes_nothing() {
    let mut rig = Rig::opened("live\n");
    let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    rig.key(Key::Esc);
    let fx = rig.answer(&list, Outcome::Accepted, Some(history_of(&[("h1", 1)])));
    none_of(&fx, EffectKind::DocumentHistoryPreview);
    assert_eq!(rig.text(), "live");
    // A second drawer does not take the first one's answers either.
    let second = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    assert_ne!(second.id, list.id);
    assert!(rig.screen().contains("Loading the history"));
    // A preview that arrives after the drawer closed is dropped too.
    let (mut rig, ask) = drawer("live\n");
    rig.key(Key::Esc);
    rig.answer(&ask, Outcome::Accepted, Some(preview_of("late\n")));
    assert_eq!(rig.text(), "live");
    assert!(!rig.screen().contains("late"));
    one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
    assert!(!rig.screen().contains("late"), "{}", rig.screen());
}

#[test]
fn a_restore_is_refused_while_any_typing_is_unsettled_and_the_preview_is_still_shown() {
    fn drawer_on(mut rig: Rig) -> Rig {
        let list = one(&alt_v(&mut rig), EffectKind::DocumentHistoryList);
        let fx = rig.answer(&list, Outcome::Accepted, Some(history_of(&[("h1", 1)])));
        let ask = one(&fx, EffectKind::DocumentHistoryPreview);
        rig.answer(&ask, Outcome::Accepted, Some(preview_of("past\n")));
        assert!(rig.screen().contains("past"), "the preview is allowed");
        rig
    }
    fn refused(mut rig: Rig, state: &str) {
        for _ in 0..2 {
            let fx = rig.key(Key::Enter);
            none_of(&fx, EffectKind::DocumentHistoryRestore);
        }
        let s = rig.status();
        assert!(
            s.contains("sent, saved or discarded first") || s.contains("has to be sent"),
            "{state}: {s}"
        );
        assert!(!rig.screen().contains("Restore the document to"), "{state}");
        // The action says so too.
        let a = rig
            .node("history")
            .actions
            .into_iter()
            .find(|a| a.id.as_str() == "document.restore")
            .unwrap();
        assert!(!a.enabled && a.reason.is_some(), "{state}: {a:?}");
    }
    // Typed and in flight (and so pending).
    let mut rig = Rig::opened("live\n");
    rig.key(Key::Char('X'));
    refused(drawer_on(rig), "in flight");
    // Uncertain.
    let mut rig = Rig::opened("live\n");
    let e = the_edit(&rig.key(Key::Char('X')));
    rig.answer(
        &e,
        Outcome::Uncertain {
            reason: "dropped".into(),
        },
        None,
    );
    refused(drawer_on(rig), "uncertain");
    // Held.
    refused(drawer_on(held(40)), "held");
    // Recovered and not yet chosen.
    refused(drawer_on(recovered_rig(40)), "recovered");
    // Typed more than one edit ahead (pending behind the first).
    let mut rig = Rig::opened("live\n");
    rig.key(Key::Char('X'));
    rig.key(Key::Char('Y'));
    refused(drawer_on(rig), "pending");
}

#[test]
fn an_agent_cannot_restore_and_a_restore_waiting_for_the_yes_is_not_confirmed_by_it() {
    let mut rig = shown("live\n", "past\n");
    rig.key(Key::Enter);
    for id in ["document.restore", "document.restoreConfirm"] {
        let fx = rig.send(Msg::Action {
            id: ActionId::new(id),
            actor: Actor::Agent {
                run_id: "r1".into(),
            },
        });
        none_of(&fx, EffectKind::DocumentHistoryRestore);
    }
    // The catalog says so for the agent.
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).unwrap();
    let human_only = |id: &str| {
        registry
            .agent_catalog(&Capabilities::of(CAPS))
            .into_iter()
            .find(|e| e.action.as_str() == id)
            .map(|e| format!("{e:?}"))
    };
    for id in ["document.restore", "document.restoreConfirm"] {
        let entry = human_only(id);
        assert!(
            entry
                .as_deref()
                .is_none_or(|e| e.to_lowercase().contains("human")),
            "{id}: {entry:?}"
        );
    }
    // The person's yes still works.
    let fx = rig.key(Key::Enter);
    one(&fx, EffectKind::DocumentHistoryRestore);
}

#[test]
fn the_drawer_has_semantic_nodes_with_their_actions_and_wraps_and_escapes_long_text() {
    let long = format!("{}\n\u{1b}[31mred\n", "word ".repeat(60));
    let mut rig = shown("live\n", &long);
    rig.tree_ok();
    let dialog = rig.node("history");
    assert!(dialog.name.contains("History of"));
    // The drawer is the focused thing only while its panel owns the keyboard.
    assert!(dialog.state.focused);
    rig.send(Msg::Focus(false));
    assert!(!rig.node("history").state.focused);
    rig.send(Msg::Focus(true));
    assert!(rig.node("history").state.focused);
    assert!(
        dialog
            .actions
            .iter()
            .any(|a| a.id.as_str() == "document.restore")
    );
    let list = rig.node("history-list");
    assert_eq!(list.children.len(), 3);
    let first = rig.node("history:0");
    assert!(first.state.selected);
    assert_eq!((first.pos_in_set, first.set_size), (Some(1), Some(3)));
    let past = rig.node("history-preview");
    assert!(past.name.contains("Past version"), "{}", past.name);
    assert!(past.text.as_deref().unwrap_or("").contains("word"));
    let s = rig.screen();
    assert!(s.contains("\\u{1b}"), "{s}");
    assert!(!s.contains('\u{1b}'));
    // Every row fits the pane: nothing runs past it.
    let w = usize::from(rig.body().width);
    for row in rig.screen().lines() {
        assert!(row.width() <= w, "{row:?}");
    }
    rig.key(Key::Enter);
    assert!(rig.node("strip:document.restoreConfirm").actions[0].enabled);
    rig.tree_ok();
}

#[test]
fn clicking_a_point_chooses_it() {
    let (mut rig, ask) = drawer("live\n");
    rig.answer(&ask, Outcome::Accepted, Some(preview_of("three\n")));
    let row = rig.node("history:2").rect;
    let b = rig.body();
    let fx = rig.click(row.unwrap().x - b.x + 3, row.unwrap().y - b.y, 1);
    assert_eq!(
        point_of(&one(&fx, EffectKind::DocumentHistoryPreview)),
        "h1"
    );
}

// ---- the text and caret the nodes publish --------------------------------

fn caret_of(n: &theorem_workbench_core::semantics::Node) -> (u32, u32) {
    let s = n.selection.expect("a text box publishes its selection");
    (s.anchor, s.focus)
}

fn tree_is_valid(rig: &Rig) {
    assert_eq!(semantics(&rig.m).validate(), Ok(()));
}

#[test]
fn the_text_node_carries_the_text_and_the_caret_in_utf16_units() {
    // a, an astral character (2 units), e and a combining acute (2 units), a CJK character.
    let mut rig = Rig::opened("a\u{1F600}e\u{301}\u{65e5}\nsecond\n");
    let n = rig.node("text");
    assert_eq!(
        n.text.as_deref(),
        Some("a\u{1F600}e\u{301}\u{65e5}\nsecond\n")
    );
    assert_eq!(caret_of(&n), (0, 0));
    rig.key(Key::End);
    assert_eq!(caret_of(&rig.node("text")), (6, 6));
    rig.mods(Key::Left, Mods::SHIFT);
    assert_eq!(
        caret_of(&rig.node("text")),
        (6, 5),
        "one grapheme back is one unit here"
    );
    rig.mods(Key::Left, Mods::SHIFT);
    assert_eq!(
        caret_of(&rig.node("text")),
        (6, 3),
        "the mark and its letter go together"
    );
    rig.mods(Key::Left, Mods::SHIFT);
    assert_eq!(
        caret_of(&rig.node("text")),
        (6, 1),
        "the astral character is one step"
    );
    tree_is_valid(&rig);
    // The caret on the second line counts from the start of the text, not the line.
    rig.key(Key::Down);
    rig.key(Key::End);
    assert_eq!(caret_of(&rig.node("text")), (13, 13));
}

#[test]
fn offsets_are_into_the_escaped_text_for_a_hostile_document() {
    let mut rig = Rig::opened("x\u{1b}[2J\u{202e}y\n");
    let n = rig.node("text");
    let text = n.text.as_deref().unwrap();
    assert!(
        !text.contains('\u{1b}') && !text.contains('\u{202e}'),
        "{text:?}"
    );
    assert!(text.contains("\\u{1b}[2J\\u{202e}y"), "{text:?}");
    rig.key(Key::End);
    let n = rig.node("text");
    let line = text.split('\n').next().unwrap();
    assert_eq!(caret_of(&n).1 as usize, line.encode_utf16().count());
    tree_is_valid(&rig);
}

#[test]
fn a_large_document_publishes_whole_lines_around_the_caret_and_says_so() {
    let doc: String = (0..20_000)
        .map(|i| format!("row {i:05} \u{1F600}\n"))
        .collect();
    let mut rig = Rig::opened(&doc);
    let top = rig.node("text");
    let text = top.text.as_deref().unwrap();
    assert!(text.len() < theorem_workbench_core::semantics::MAX_NODE_TEXT);
    assert!(text.starts_with("row 00000"));
    assert!(
        top.state
            .description
            .as_deref()
            .unwrap()
            .contains("the text holds only lines 1 to")
    );
    // The caret goes to the end: the window follows it and the caret is still inside the text.
    rig.mods(Key::End, Mods::CTRL);
    let end = rig.node("text");
    let text = end.text.as_deref().unwrap();
    assert!(
        text.ends_with("row 19999 \u{1F600}\n"),
        "{:?}",
        &text[text.len().saturating_sub(30)..]
    );
    assert!(!text.starts_with("row 00000"));
    assert_eq!(caret_of(&end).1 as usize, text.encode_utf16().count());
    let d = end.state.description.as_deref().unwrap();
    assert!(d.contains("to 20001 of 20001"), "{d}");
    tree_is_valid(&rig);
}

#[test]
fn the_find_and_replace_fields_publish_their_text_as_the_value_not_the_description() {
    let mut rig = Rig::opened("hello\n");
    rig.chord('f');
    rig.typed("\u{e9}\u{1F600}");
    let q = rig.node("find-query");
    assert_eq!(q.text.as_deref(), Some("\u{e9}\u{1F600}"));
    assert_eq!(caret_of(&q), (3, 3));
    assert_eq!(q.state.description, None, "the value is not a description");
    rig.key(Key::Left);
    assert_eq!(caret_of(&rig.node("find-query")), (1, 1));
    tree_is_valid(&rig);
}

#[test]
fn every_action_a_node_offers_is_registered_with_a_title_a_person_would_read() {
    let mut rig = Rig::opened("hello\n");
    let mut seen = 0;
    for step in 0..2 {
        if step == 1 {
            rig.chord('f');
        }
        for n in semantics(&rig.m).nodes {
            if n.id.as_str().starts_with("tab:") {
                continue;
            }
            for a in n.actions {
                let (_, d) = rig.m.registry().action(&a.id).unwrap_or_else(|| {
                    panic!(
                        "{} is offered by {} and not registered",
                        a.id.as_str(),
                        n.id.as_str()
                    )
                });
                assert!(
                    !d.title.trim().is_empty() && !d.title.contains(a.id.as_str()),
                    "{}: {:?}",
                    a.id.as_str(),
                    d.title
                );
                seen += 1;
            }
        }
    }
    assert!(seen > 10, "the editor offers its actions on its nodes");
}

// ---- control and hidden characters in what the editor shows ------------------

const HOSTILE: &str = "\u{202e}\u{1b}[31m\u{200b}\u{7}";
const SPELLED: &str = "\\u{202e}\\u{1b}[31m\\u{200b}\\u{7}";

fn unsafe_char(c: char) -> bool {
    c.is_control() || theorem_workbench_text::visible::hidden(c)
}

fn hostile_rig(text: &str) -> Rig {
    NAME.with(|n| *n.borrow_mut() = Some(format!("tricky{HOSTILE}txt.cod")));
    Rig::opened(text)
}

fn assert_clean(buf: &Buffer) {
    for cell in &buf.content {
        assert!(
            !cell.symbol().chars().any(unsafe_char),
            "{:?}",
            cell.symbol()
        );
    }
}

#[test]
fn a_hostile_file_name_is_spelled_out_in_the_status_line_the_nodes_and_every_cell() {
    let rig = hostile_rig("hello\n");
    let spelled = format!("tricky{SPELLED}txt.cod");
    assert!(rig.screen().contains(&spelled), "{}", rig.screen());
    assert_clean(&rig.draw(120, 20));
    let text = rig.node("text");
    assert_eq!(text.name, spelled);
    for node in &semantics(&rig.m).nodes {
        let raw = node.name.chars().find(|c| unsafe_char(*c));
        assert!(raw.is_none(), "{:?}: {raw:?}", node.name);
    }
}

#[test]
fn a_notice_about_a_hostile_file_is_spelled_out() {
    let mut rig = hostile_rig("hello\n");
    let fx = rig.send(Msg::Action {
        id: ActionId::new("document.save"),
        actor: Actor::Human,
    });
    let _ = fx;
    assert_clean(&rig.draw(120, 20));
    let tree = semantics(&rig.m);
    for node in &tree.nodes {
        for text in [
            Some(&node.name),
            node.state.description.as_ref(),
            node.text.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            assert!(
                !text
                    .chars()
                    .any(|c| unsafe_char(c) && c != '\n' && c != '\t'),
                "{:?}",
                node.id
            );
        }
    }
}

#[test]
fn the_composition_text_shows_a_one_cell_stand_in_for_a_hidden_character() {
    let mut rig = Rig::opened("ab\n");
    rig.send(Msg::Composition(Composition::Start));
    rig.send(Msg::Composition(Composition::Update {
        text: format!("z{HOSTILE}y"),
    }));
    let buf = rig.draw(40, 10);
    assert_clean(&buf);
    let row: String = (0..40u16)
        .map(|x| buf[(x, 0)].symbol().to_owned())
        .collect();
    assert!(row.contains('z') && row.contains('y'), "{row:?}");
}

// ---- selection in the find field -------------------------------------------

#[test]
fn shift_left_then_typing_replaces_in_the_find_field_and_select_all_replaces_it_all() {
    let mut rig = Rig::opened("alpha beta\n");
    rig.chord('f');
    rig.typed("alpha");
    rig.mods(Key::Left, Mods::SHIFT);
    rig.mods(Key::Left, Mods::SHIFT);
    rig.typed("X");
    let bar = rig.screen().lines().next().unwrap().to_owned();
    assert!(bar.starts_with("Find alpX"), "{bar}");
    rig.chord('a');
    rig.typed("beta");
    let bar = rig.screen().lines().next().unwrap().to_owned();
    assert!(bar.starts_with("Find beta"), "{bar}");
    assert!(bar.contains("1 of 1"), "{bar}");
}

#[test]
fn copy_in_the_find_field_sends_the_field_selection_through_the_clipboard_effect() {
    let mut rig = Rig::opened("alpha beta\n");
    rig.chord('f');
    rig.typed("alpha");
    rig.chord('a');
    let write = one(&rig.chord('c'), EffectKind::ClipboardWrite);
    let EffectBody::ClipboardWrite(w) = &write.body else {
        unreachable!()
    };
    assert_eq!(w.text, "alpha");
}

// ---- IDE-003: one document in two views ------------------------------------

impl Rig {
    /// Bring `id` to the front of its group and make it the one the rig reads.
    fn show(&mut self, id: &PanelInstanceId) {
        self.send(Msg::Dock(DockMsg::FocusPanel(id.clone())));
        self.id = id.clone();
        self.tick();
    }

    /// Every editor panel of the root, in id order.
    fn editors(&self) -> Vec<PanelInstanceId> {
        self.m
            .panel_ids()
            .filter(|(_, k)| k.as_str() == "document")
            .map(|(id, _)| id.clone())
            .collect()
    }
}

/// `rig` has the document open; ask for a second view of it, answer its open
/// with the same text and revision, and return the second view's id.
fn second_view(rig: &mut Rig, text: &str, revision: u64) -> PanelInstanceId {
    let first = rig.id.clone();
    rig.send(Msg::Action {
        id: ActionId::new("document.openView"),
        actor: Actor::Human,
    });
    let editors = rig.editors();
    assert_eq!(editors.len(), 2, "a second panel, not the first focused");
    let second = editors
        .into_iter()
        .find(|id| *id != first)
        .expect("a second view");
    rig.id = second.clone();
    let fx = rig.tick();
    rig.open = Some(one(&fx, EffectKind::DocumentOpen));
    rig.answer_open(text, revision, true);
    second
}

#[test]
fn a_second_view_of_one_document_is_its_own_panel_on_the_same_resource() {
    let mut rig = Rig::opened("hello\n");
    let first = rig.id.clone();
    let second = second_view(&mut rig, "hello\n", 1);
    assert_ne!(first, second);
    // Both are bound to the one document, at the one accepted revision.
    for id in [&first, &second] {
        rig.show(id);
        assert_eq!(rig.binding().resource, doc());
        assert_eq!(rig.binding().revision, Some(seq(1)));
        assert_eq!(rig.text(), "hello");
    }
    rig.tree_ok();
}

#[test]
fn the_owners_change_reaches_both_views_and_each_keeps_its_own_caret() {
    let mut rig = Rig::opened("hello\nsecond\n");
    let first = rig.id.clone();
    let second = second_view(&mut rig, "hello\nsecond\n", 1);
    // The second view moves down; the first stays on its first line.
    rig.key(Key::Down);
    let carets_before: Vec<_> = [&first, &second]
        .iter()
        .map(|id| {
            rig.show(id);
            rig.state()
        })
        .collect();
    assert_ne!(carets_before[0], carets_before[1], "independent carets");
    rig.host(remote_insert(2, 0, ">"));
    for id in [&first, &second] {
        rig.show(id);
        assert_eq!(rig.text(), ">hello\nsecond");
        assert_eq!(rig.binding().revision, Some(seq(2)));
    }
}

#[test]
fn closing_one_view_keeps_the_other_with_its_text_and_revision_and_stops_no_process() {
    let mut rig = Rig::opened("hello\n");
    let first = rig.id.clone();
    let second = second_view(&mut rig, "hello\n", 1);
    rig.host(remote_insert(2, 5, "!"));
    let fx = rig.send(Msg::Action {
        id: ActionId::new("document.close"),
        actor: Actor::Human,
    });
    // Only this view lets go of its hold on the document session.
    let close = one(&fx, EffectKind::DocumentClose);
    assert_eq!(close.resource, doc());
    for kind in [
        EffectKind::TerminalEnd,
        EffectKind::TerminalDetach,
        EffectKind::DocumentRevert,
    ] {
        none_of(&fx, kind);
    }
    assert_eq!(rig.editors(), vec![first.clone()]);
    assert!(rig.m.panel(&second).is_none());
    rig.show(&first);
    assert_eq!(rig.text(), "hello!");
    assert_eq!(rig.binding().revision, Some(seq(2)));
    assert_eq!(rig.binding().resource, doc());
    // The survivor still edits through the owner.
    let e = the_edit(&rig.key(Key::Char('X')));
    assert_eq!(e.resource, doc());
}

// ---- IDE-004: focus, maximize, restore -------------------------------------

#[test]
fn the_draft_cursor_selection_and_target_survive_a_focus_change_maximize_and_restore() {
    let long: String = (0..120).map(|n| format!("line {n}\n")).collect();
    let mut rig = Rig::opened(&long);
    rig.typed("ab");
    rig.key(Key::Down);
    rig.mods(Key::Right, Mods::SHIFT);
    rig.mods(Key::Right, Mods::SHIFT);
    for _ in 0..3 {
        rig.key(Key::PageDown);
    }
    rig.mods(Key::Left, Mods::SHIFT);
    let before = (rig.text(), rig.state(), rig.selection_marked(40, 8));
    assert!(
        before.1["scroll"]["top_line"].as_u64().unwrap() > 0,
        "the view scrolled: {}",
        before.1
    );
    assert_ne!(before.1["anchor"], before.1["head"], "there is a selection");
    let target = rig.binding();

    let editor_group = rig
        .m
        .frame()
        .expect("solved")
        .groups
        .iter()
        .find(|g| g.active.as_ref().map(|a| a.0.as_str()) == Some(rig.id.as_str()))
        .expect("the editor's group")
        .id;
    let editor = rig.id.clone();

    // Focus moves to the Files panel and back.
    rig.send(Msg::Action {
        id: ActionId::new("files.focus"),
        actor: Actor::Human,
    });
    let width_of = |rig: &Rig| {
        rig.m
            .frame()
            .expect("solved")
            .groups
            .iter()
            .find(|g| g.id == editor_group)
            .map(|g| g.body.width)
    };
    let normal = width_of(&rig).expect("the editor's group is shown");
    rig.send(Msg::Dock(DockMsg::Maximize(editor_group)));
    rig.tick();
    let maximized = width_of(&rig).expect("still shown");
    assert!(maximized > normal, "{maximized} > {normal}");
    rig.send(Msg::Dock(DockMsg::Unmaximize));
    rig.show(&editor);
    assert_eq!(width_of(&rig), Some(normal), "restored");

    assert_eq!(rig.text(), before.0);
    assert_eq!(rig.state(), before.1);
    assert_eq!(rig.binding(), target);
    assert_eq!(rig.selection_marked(40, 8), before.2);
    // The typed draft is still the panel's text, unacknowledged and unsent twice.
    assert!(rig.m.panel(&rig.id).unwrap().tab_label().unwrap().modified);
    assert_eq!(rig.state()["anchor"], before.1["anchor"]);
}

// ---- IDE-009: emoji, combining text, CJK, tabs and CRLF --------------------

/// A (U+0061), a grinning face (two UTF-16 units), e with a combining acute
/// (two scalars, one grapheme), a CJK ideograph (two cells), a tab, CRLF, a second line.
const MIXED: &str = "a\u{1F600}e\u{301}\u{6F22}\tz\r\nsecond\r\n";

#[test]
fn the_cursor_moves_by_grapheme_and_edits_leave_in_utf16_units() {
    let mut rig = Rig::opened(MIXED);
    rig.key(Key::Right); // past `a`
    rig.key(Key::Right); // past the emoji: two UTF-16 units, one step
    let e = the_edit(&rig.key(Key::Char('X')));
    assert_eq!(changes(&e), vec![(3, 3, "X".to_owned())]);
    rig.accept(&e, 2);
    rig.key(Key::Right); // past `e` and its combining mark together
    let e = the_edit(&rig.key(Key::Char('Y')));
    assert_eq!(changes(&e), vec![(6, 6, "Y".to_owned())]);
    rig.accept(&e, 3);
    // Backspace after the emoji takes both of its units, never half of the pair.
    let mut rig = Rig::opened(MIXED);
    rig.key(Key::Right);
    rig.key(Key::Right);
    let e = the_edit(&rig.key(Key::Backspace));
    assert_eq!(changes(&e), vec![(1, 3, String::new())]);
    // Backspace after the combining sequence takes the base and the mark.
    let mut rig = Rig::opened(MIXED);
    for _ in 0..3 {
        rig.key(Key::Right);
    }
    let e = the_edit(&rig.key(Key::Backspace));
    assert_eq!(changes(&e), vec![(3, 5, String::new())]);
}

#[test]
fn copy_gives_the_logical_text_and_cut_and_paste_keep_crlf_and_units() {
    let mut rig = Rig::opened(MIXED);
    rig.chord('a');
    let write = one(&rig.chord('c'), EffectKind::ClipboardWrite);
    let EffectBody::ClipboardWrite(w) = &write.body else {
        unreachable!()
    };
    // The text itself: no gutter, no padding, no cell expansion of the tab, and
    // the document's own line break.
    assert_eq!(w.text, MIXED);

    // Cutting the first line (the emoji through the CRLF) deletes exactly its units.
    let mut rig = Rig::opened(MIXED);
    rig.key(Key::Right);
    rig.mods(Key::End, Mods::SHIFT);
    let write = one(&rig.chord('x'), EffectKind::ClipboardWrite);
    let EffectBody::ClipboardWrite(w) = &write.body else {
        unreachable!()
    };
    assert_eq!(w.text, "\u{1F600}e\u{301}\u{6F22}\tz");
    let fx = rig.answer(&write, Outcome::Accepted, None);
    let cut = the_edit(&fx);
    assert_eq!(changes(&cut), vec![(1, utf16(&w.text) + 1, String::new())]);
}

#[test]
fn a_tab_a_wide_character_and_a_combining_mark_agree_between_cells_and_offsets() {
    let mut rig = Rig::opened(MIXED);
    // Click on the cell after the ideograph: the line is `a`, the face (two
    // cells), `é` (one cell, two scalars), the ideograph (two cells), then the
    // tab. The gutter takes two cells.
    let text_x = 2u16;
    rig.click(text_x + 1 + 2 + 1 + 2, 0, 1);
    let e = the_edit(&rig.key(Key::Char('Q')));
    assert_eq!(changes(&e), vec![(6, 6, "Q".to_owned())]);
    // The glyphs are drawn whole: no half of a wide character, no stray mark.
    let first = &rig.rows(40, 6)[0];
    assert!(first.contains('\u{1F600}'), "{first:?}");
    assert!(first.contains("e\u{301}"), "{first:?}");
    assert!(first.contains('\u{6F22}'), "{first:?}");
    assert!(!first.contains('\r'), "{first:?}");
    // The status counts graphemes, not units or scalars.
    rig.tree_ok();
}

#[test]
fn a_paste_over_a_selection_keeps_the_documents_line_breaks_and_units() {
    let mut rig = Rig::opened(MIXED);
    rig.key(Key::Right);
    rig.mods(Key::Right, Mods::SHIFT); // select the emoji
    let read = one(&rig.chord('v'), EffectKind::ClipboardRead);
    let fx = rig.answer(
        &read,
        Outcome::Accepted,
        Some(CompletionPayload::Clipboard(ClipboardText {
            text: "\u{1F468}\u{200D}\u{1F469}\r\nq".into(),
        })),
    );
    let e = the_edit(&fx);
    let got = changes(&e);
    assert_eq!(got.len(), 1);
    assert_eq!((got[0].0, got[0].1), (1, 3), "the pair is replaced whole");
}

// ---- IDE-010: composition while diagnostics arrive -------------------------

#[test]
fn diagnostics_arriving_during_a_composition_leave_the_preedit_alone_and_one_commit_goes_out() {
    let mut rig = Rig::opened("ab\n");
    let fx = rig.tick();
    let check = one(&fx, EffectKind::LanguageDiagnostics);
    rig.send(Msg::Composition(Composition::Start));
    rig.send(Msg::Composition(Composition::Update { text: "n".into() }));
    rig.send(Msg::Composition(Composition::Update { text: "ni".into() }));
    // The answer for revision 1 arrives mid-composition, and a push too.
    let in_flight = rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(1),
                session_epoch: None,
                content_hash: None,
                full: true,
                findings: vec![finding(0, 2, Severity::Error, "bad")],
            },
        )),
    );
    let pushed = rig.host(HostMessage::DiagnosticsSet {
        path: PATH.into(),
        revision: seq(1),
        encoding: SpanEncoding::Utf16CodeUnits,
        findings: vec![],
    });
    none_of(&in_flight, EffectKind::DocumentEdit);
    none_of(&pushed, EffectKind::DocumentEdit);
    none_of(&rig.tick(), EffectKind::DocumentEdit);
    // The preedit is still the person's and still drawn, not yet in the text.
    assert!(rig.screen().contains("ni"), "{}", rig.screen());
    let fx = rig.send(Msg::Composition(Composition::End {
        text: "\u{4f60}".into(),
    }));
    let e = the_edit(&fx);
    assert_eq!(changes(&e), vec![(0, 0, "\u{4f60}".to_owned())]);
    assert_eq!(rig.text(), "\u{4f60}ab");
}

#[test]
fn a_finding_for_the_text_before_the_commit_is_not_applied_to_the_text_after_it() {
    let mut rig = Rig::opened("ab\n");
    let fx = rig.tick();
    let check = one(&fx, EffectKind::LanguageDiagnostics);
    rig.send(Msg::Composition(Composition::Start));
    rig.send(Msg::Composition(Composition::Update { text: "ni".into() }));
    let fx = rig.send(Msg::Composition(Composition::End {
        text: "\u{4f60}".into(),
    }));
    let e = the_edit(&fx);
    // The answer is for revision 1, the text before the commit; the commit is
    // not yet accepted, so the panel's text has moved on.
    rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(1),
                session_epoch: None,
                content_hash: None,
                full: true,
                findings: vec![finding(0, 1, Severity::Error, "old range")],
            },
        )),
    );
    let rows = rig.rows(rig.body().width, rig.body().height);
    assert!(!rows[0].contains('!'), "{rows:#?}");
    rig.accept(&e, 2);
    assert_eq!(rig.text(), "\u{4f60}ab");
    // Asked again for the revision that replaced it.
    one(&rig.tick(), EffectKind::LanguageDiagnostics);
}

// ---- IDE-011: older completion, tokens and diagnostics ---------------------

#[test]
fn an_old_completion_an_old_token_set_and_an_old_diagnostic_set_are_each_dropped() {
    let mut rig = Rig::opened("hel\n");
    rig.key(Key::End);
    let complete = ask(
        &mut rig,
        Key::Char(' '),
        Mods::CTRL,
        EffectKind::LanguageComplete,
    );
    let check = one(&rig.tick(), EffectKind::LanguageDiagnostics);
    // The text moves to revision 2 before any answer arrives.
    let mut later = rig.host(remote_insert(2, 0, "x"));
    later.extend(rig.answer(
        &complete,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageCompletions(
            LanguageCompletions {
                items: vec![CompletionItem {
                    label: "hello".into(),
                    kind: None,
                    detail: None,
                    documentation: None,
                    insert_text: Some("hello".into()),
                    range: None,
                    item_id: None,
                }],
            },
        )),
    ));
    assert!(
        !rig.screen().contains("hello"),
        "no old list: {}",
        rig.screen()
    );
    let bold = |rig: &Rig| -> Vec<u16> {
        let b = rig.body();
        let buf = rig.draw(b.width, b.height);
        (0..b.width)
            .filter(|x| buf[(*x, 0)].modifier.contains(Modifier::BOLD))
            .collect()
    };
    let plain = bold(&rig);
    rig.host(HostMessage::DocumentTokens {
        resource: doc(),
        revision: seq(1),
        encoding: SpanEncoding::Utf8Bytes,
        spans: vec![TokenSpan {
            start: 0,
            end: 3,
            class: "keyword".into(),
        }],
    });
    assert_eq!(
        bold(&rig),
        plain,
        "old tokens are not painted on the new text"
    );
    let b = rig.body();

    later.extend(rig.answer(
        &check,
        Outcome::Accepted,
        Some(CompletionPayload::LanguageDiagnostics(
            LanguageDiagnostics {
                revision: Some(1),
                session_epoch: Some(1),
                content_hash: None,
                full: true,
                findings: vec![finding(0, 1, Severity::Error, "old")],
            },
        )),
    ));
    let rows = rig.rows(b.width, b.height);
    assert!(!rows[0].contains('!'), "{rows:#?}");
    // Re-requested for the revision that replaced it.
    later.extend(rig.tick());
    assert!(!of_kind(&later, EffectKind::LanguageDiagnostics).is_empty());
}

// ---- IDE-001: the editor beside two agent terminals ------------------------

#[test]
fn an_editor_beside_two_terminals_keeps_the_panes_and_adds_no_composer_title_or_avatar() {
    use theorem_workbench_core::effect::TerminalBackend;
    use theorem_workbench_process::{ProcessStyles, register};
    use theorem_workbench_vt::Palette;

    let drafts = Drafts::new();
    let mut factories = PanelFactories::new();
    theorem_workbench_panels::register(&mut factories);
    register_with(&mut factories, drafts.clone());
    register(&mut factories, ProcessStyles::new(Palette::default()), "n1");
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).unwrap();
    theorem_workbench_process::extend_registry(&mut registry).unwrap();
    let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
    assert!(issues.is_empty(), "{issues:?}");
    let (dock, _) = Dock::from_preset(DockConfig::default(), Preset::AgentCentered);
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
            area: Rect::new(0, 0, 200, 50),
            metrics: CellMetrics::new(8.0, 16.0),
        },
    );
    update(&mut m, Msg::Immersive(true));
    update(
        &mut m,
        Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: None,
        }),
    );
    for session in ["s1", "s2"] {
        assert!(m.reveal_terminal("w".into(), session.into(), TerminalBackend::Herdr));
    }
    update(&mut m, Msg::Tick);
    update(
        &mut m,
        Msg::Action {
            id: ActionId::new("files.focus"),
            actor: Actor::Human,
        },
    );
    let fx = update(&mut m, Msg::Tick);
    let list = of_kind(&fx, EffectKind::FilesList)[0].id;
    let mut c = Completion::new(list, ws(), Outcome::Accepted);
    c.payload = Some(CompletionPayload::Files(FileListing {
        entries: vec![FileEntry::new(PATH, FileKind::File)],
        partial: false,
    }));
    update(&mut m, Msg::Completion(c));
    for ch in PATH.chars() {
        update(&mut m, Msg::Key(KeyInput::new(Key::Char(ch), Mods::NONE)));
    }
    update(&mut m, Msg::Key(KeyInput::new(Key::Enter, Mods::NONE)));

    let kinds: Vec<String> = m.panel_ids().map(|(_, k)| k.as_str().to_owned()).collect();
    assert_eq!(
        kinds.iter().filter(|k| *k == "document").count(),
        1,
        "{kinds:?}"
    );
    assert_eq!(
        kinds.iter().filter(|k| *k == "shell").count(),
        2,
        "{kinds:?}"
    );
    assert!(
        !kinds.iter().any(|k| k == "theo"),
        "no conversation panel: {kinds:?}"
    );

    let cfg = *m.dock().config();
    assert_eq!(
        (cfg.gutter_rows, cfg.pane_controls),
        (0, true),
        "the rail-and-panes chrome: no heading row, pane controls on"
    );
    let tree = semantics(&m);
    tree.validate().expect("the semantic tree is valid");
    for node in &tree.nodes {
        let id = node.id.as_str().to_ascii_lowercase();
        let name = node.name.to_ascii_lowercase();
        for banned in ["composer", "avatar", "workspace-title", "workspace title"] {
            assert!(
                !id.contains(banned) && !name.contains(banned),
                "{banned} in {:?} {:?}",
                node.id,
                node.name
            );
        }
    }
    // No workspace heading: the page's one heading is a pane's own.
    let frame = m.frame().expect("solved");
    assert!(
        frame.groups.len() >= 2,
        "panes joined: {}",
        frame.groups.len()
    );
}

// ---- IDE-027: theme and syntax roles at runtime -----------------------------

/// A theme whose editing, finding, find and syntax roles are all one colour,
/// so a cell shows which theme painted it.
fn tinted(rgb: (u8, u8, u8)) -> Theme {
    use ratatui::style::{Color, Style};
    let fg = Style::default().fg(Color::Rgb(rgb.0, rgb.1, rgb.2));
    let bg = Style::default().bg(Color::Rgb(rgb.0, rgb.1, rgb.2));
    let mut theme = Theme::plain();
    theme.gutter = fg;
    theme.syntax_keyword = fg;
    theme.diagnostic_error = fg.add_modifier(Modifier::UNDERLINED);
    theme.selection = bg;
    theme.search_match = bg;
    theme.preedit = bg;
    theme
}

#[test]
fn syntax_finding_selection_and_gutter_roles_follow_a_theme_change_on_the_live_panel() {
    use ratatui::style::Color;
    let mut rig = Rig::opened("let x\nsecond\n");
    rig.host(HostMessage::DocumentTokens {
        resource: doc(),
        revision: seq(1),
        encoding: SpanEncoding::Utf8Bytes,
        spans: vec![TokenSpan {
            start: 0,
            end: 3,
            class: "keyword".into(),
        }],
    });
    diagnostics(
        &mut rig,
        1,
        vec![finding(4, 5, Severity::Error, "x is undefined")],
    );
    // Select `x` of the first line: End, then one step back with shift.
    rig.key(Key::End);
    rig.mods(Key::Left, Mods::SHIFT);
    let paint = |rig: &Rig, theme: &Theme| {
        let b = rig.body();
        let area = Rect::new(0, 0, b.width, b.height);
        let mut buf = Buffer::empty(area);
        let mut cx = ViewCtx::new(theme, rig.m.workspace());
        cx.focused = true;
        rig.m.panel(&rig.id).unwrap().view(area, &mut buf, &cx);
        buf
    };
    let rgb = |c| Color::Rgb(c, c, c);
    // The gutter is two cells, then `let x`: keyword at x = 2..5, the selected
    // and flagged `x` at x = 6.
    for (theme, c) in [
        (tinted((10, 10, 10)), 10),
        (tinted((20, 20, 20)), 20),
        (tinted((10, 10, 10)), 10),
    ] {
        let buf = paint(&rig, &theme);
        assert_eq!(buf[(3, 0)].fg, rgb(c), "keyword role");
        assert_eq!(
            buf[(0, 1)].fg,
            rgb(c),
            "gutter role on a line off the caret"
        );
        assert_eq!(buf[(6, 0)].fg, rgb(c), "diagnostic role");
        assert!(buf[(6, 0)].modifier.contains(Modifier::UNDERLINED));
        assert_eq!(buf[(6, 0)].bg, rgb(c), "selection role");
    }
}

#[test]
fn the_find_matches_take_the_current_themes_role() {
    use ratatui::style::Color;
    let mut rig = Rig::opened("cat cat\n");
    rig.chord('f');
    rig.typed("cat");
    let paint = |rig: &Rig, theme: &Theme| {
        let b = rig.body();
        let area = Rect::new(0, 0, b.width, b.height);
        let mut buf = Buffer::empty(area);
        let mut cx = ViewCtx::new(theme, rig.m.workspace());
        cx.focused = true;
        rig.m.panel(&rig.id).unwrap().view(area, &mut buf, &cx);
        buf
    };
    let matched = |buf: &Buffer, c: u8| {
        (0..buf.area.width)
            .filter(|x| buf[(*x, 1)].bg == Color::Rgb(c, c, c))
            .count()
    };
    let a = paint(&rig, &tinted((10, 10, 10)));
    let b = paint(&rig, &tinted((20, 20, 20)));
    assert!(matched(&a, 10) >= 3 && matched(&a, 20) == 0);
    assert!(matched(&b, 20) >= 3 && matched(&b, 10) == 0);
}

/// Shared logic carries no colour of its own: every colour is a theme role,
/// resolved by the host. A literal colour is allowed only in a test module.
#[test]
fn no_shared_crate_hardcodes_a_palette_outside_its_tests() {
    use std::path::{Path, PathBuf};
    fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).expect("a source directory") {
            let path = entry.expect("an entry").path();
            if path.is_dir() {
                rust_files(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut offences = vec![];
    let mut scanned = 0;
    for name in [
        "workbench-editor",
        "workbench-ide",
        "workbench-changes",
        "workbench-markdown-panel",
        "workbench-process",
        "workbench-panels",
    ] {
        let mut files = vec![];
        rust_files(&crates.join(name).join("src"), &mut files);
        for file in files {
            let source = std::fs::read_to_string(&file).expect("readable source");
            // Everything from the first `#[cfg(test)]` on is test code.
            let shipped = source.split("#[cfg(test)]").next().unwrap_or("");
            scanned += 1;
            for (n, line) in shipped.lines().enumerate() {
                if line.trim_start().starts_with("//") {
                    continue;
                }
                if line.contains("Color::Rgb(") || line.contains("Color::from_u32") {
                    offences.push(format!("{}:{}: {}", file.display(), n + 1, line.trim()));
                }
            }
        }
    }
    assert!(scanned > 20, "the scan found the crates: {scanned}");
    assert!(offences.is_empty(), "{offences:#?}");
}

// ---- IDE-029: reduced motion and a hidden view ------------------------------

#[test]
fn reduced_motion_changes_no_edit_no_feedback_and_no_painted_cell() {
    let run = |reduced: bool| {
        let mut rig = Rig::opened("hello\n");
        rig.send(Msg::Focus(true));
        rig.send(Msg::ReducedMotion(reduced));
        let edit = the_edit(&rig.key(Key::Char('X')));
        let status = rig.status();
        rig.chord('a');
        let write = one(&rig.chord('c'), EffectKind::ClipboardWrite);
        rig.answer(&write, Outcome::Accepted, None);
        let b = rig.body();
        let cells = rig.draw(b.width, b.height);
        (changes(&edit), status, rig.status(), rig.text(), cells)
    };
    let (full, reduced) = (run(false), run(true));
    // The editor draws no animation of its own, so reduced motion has nothing
    // to remove from it and nothing it can change: the edit, the status line,
    // the copy feedback, the text and every painted cell are the same.
    assert_eq!(full.0, reduced.0);
    assert_eq!(full.1, reduced.1);
    assert_eq!(full.2, reduced.2);
    assert!(reduced.2.contains("Copied."), "{}", reduced.2);
    assert_eq!(full.3, reduced.3);
    assert_eq!(full.4, reduced.4);
}

#[test]
fn a_hidden_view_keeps_taking_the_owners_changes_and_a_blurred_window_changes_no_operation() {
    let mut rig = Rig::opened("hello\n");
    let first = rig.id.clone();
    let second = second_view(&mut rig, "hello\n", 1);
    // The second view is in front; the first is hidden behind its tab.
    rig.host(remote_insert(2, 5, "!"));
    rig.show(&first);
    assert_eq!(rig.text(), "hello!", "the hidden view kept up");
    assert_eq!(rig.binding().revision, Some(seq(2)));
    // With the window itself hidden, nothing about the document changes.
    rig.send(Msg::Focus(false));
    let e = the_edit(&rig.key(Key::Char('Z')));
    assert_eq!(e.resource, doc());
    rig.show(&second);
    assert_eq!(rig.text(), "hello!");
}
