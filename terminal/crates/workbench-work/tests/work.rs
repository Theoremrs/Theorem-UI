//! The linked-work pane in a real root: opened as a link or the command list
//! would, drawn, and driven by keys, pointer and actions.
//!
//! What it is answered was recorded from the owner in `theorem-ide-runtime`
//! (`answers.json`, by operation and arguments), so a question the owner does
//! not know fails here.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use theorem_workbench_core::agent::ActionArgs;
use theorem_workbench_core::builtin;
use theorem_workbench_core::completion::{Completion, CompletionPayload as Payload, Outcome};
use theorem_workbench_core::draft::SourceReference;
use theorem_workbench_core::effect::{Effect, EffectBody as Body};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, PanelKind};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::msg::Pointer;
use theorem_workbench_core::panel::{Button, PointerKind};
use theorem_workbench_core::registry::{ActionIntent, Capabilities, Registry};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::work::WorkTarget;
use theorem_workbench_core::{
    Ctx, Model, Msg, OpenTarget, Panel, PanelFactories, PanelMsg, Theme, ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, PanelId, Preset};
use theorem_workbench_work::{KIND, actions};

const PLAN: &str = "plan:orbit";
const SOLVER: &str = "task:88c7d66194eb61d3feef6f44";
const VIEWER: &str = "task:9b1e0308e06a73bbf5669a29";

/// Conversations only take what is added to their draft here, and a file that
/// is opened says which.
struct Other {
    drafted: Rc<RefCell<Vec<SourceReference>>>,
    state: Value,
}

impl Panel for Other {
    fn update(&mut self, msg: PanelMsg, _: &mut Ctx) {
        if let PanelMsg::Reference(it) = msg {
            self.drafted.borrow_mut().push(it);
        }
    }
    fn view(&self, _: Rect, _: &mut Buffer, _: &ViewCtx) {}
    fn semantics(&self, _: Rect, _: &ViewCtx) -> Vec<Node> {
        vec![]
    }
    fn serialize(&self) -> Value {
        self.state.clone()
    }
}

// ---- the owner, as it was recorded ----

struct Owner {
    sets: BTreeMap<String, Vec<Value>>,
    /// Which of the recorded sets answers now.
    set: &'static str,
}

impl Owner {
    fn of(set: &'static str) -> Self {
        let sets = serde_json::from_str(include_str!("answers.json")).expect("recorded");
        Self { sets, set }
    }

    /// What was answered to this question, or with what it was refused.
    fn answer(&self, operation: &str, arguments: &Value) -> Result<Value, (String, String)> {
        let found = self.sets[self.set]
            .iter()
            .find(|it| it["operation"] == operation && it["arguments"] == *arguments);
        let found = found.unwrap_or_else(|| panic!("never asked: {operation} {arguments}"));
        match found.get("refusal") {
            Some(no) => {
                let word = |key: &str| no[key].as_str().expect("a word").to_owned();
                Err((word("code"), word("reason")))
            }
            None => Ok(found["answer"].clone()),
        }
    }
}

/// The operation an effect is, and its arguments as a host sends them.
fn question(body: &Body) -> Option<(&'static str, Value)> {
    Some(match body {
        Body::WorkList => ("work.list", json!({})),
        Body::WorkOpen(target) => ("work.open", json!({ "target": target })),
        Body::WorkShow(it) => ("work.show", json!(it)),
        Body::WorkRelate(it) => ("work.relate", json!(it)),
        Body::WorkWrite(it) => ("work.write", json!(it)),
        _ => return None,
    })
}

fn payload(operation: &str, answer: Value) -> Option<Payload> {
    let is = "as the contract says";
    Some(match operation {
        "work.list" => Payload::WorkAll(serde_json::from_value(answer).expect(is)),
        "work.open" => Payload::Work(serde_json::from_value(answer).expect(is)),
        "work.show" => Payload::WorkShown(serde_json::from_value(answer).expect(is)),
        "work.relate" => Payload::WorkProposed(serde_json::from_value(answer).expect(is)),
        "work.write" => Payload::WorkWritten(serde_json::from_value(answer).expect(is)),
        _ => return None,
    })
}

// ---- the bench ----

fn registry() -> Registry {
    let mut registry = builtin::registry();
    theorem_workbench_work::extend_registry(&mut registry).expect("once");
    theorem_workbench_lineage::extend_registry(&mut registry).expect("once");
    registry
}

struct Bench {
    m: Model,
    asked: Vec<Effect>,
    owner: Owner,
    /// Every operation that was asked for, in order.
    log: Vec<(&'static str, Value)>,
    drafted: Rc<RefCell<Vec<SourceReference>>>,
}

impl Bench {
    fn sized(cols: u16, rows: u16, set: &'static str, target: WorkTarget) -> Self {
        Self::opened(cols, rows, set, target, None)
    }

    fn opened(
        cols: u16,
        rows: u16,
        set: &'static str,
        target: WorkTarget,
        node: Option<&str>,
    ) -> Self {
        let registry = registry();
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let mut factories = PanelFactories::new();
        theorem_workbench_work::register(&mut factories);
        let drafted = Rc::new(RefCell::new(vec![]));
        for kind in ["theo", "document", "lineage"] {
            let drafted = drafted.clone();
            factories.register(kind, move |state, _| {
                Box::new(Other {
                    drafted: drafted.clone(),
                    state: state.clone(),
                })
            });
        }
        let granted = Capabilities::of(["work.open"]);
        let dock = Dock::from_preset(DockConfig::default(), Preset::Default).0;
        let mut bench = Self {
            m: Model::new(registry, factories, keys, granted, dock),
            asked: vec![],
            owner: Owner::of(set),
            log: vec![],
            drafted,
        };
        bench.tell(Msg::Resize {
            area: Rect::new(0, 0, cols, rows),
            metrics: CellMetrics::new(8.0, 16.0),
        });
        bench.tell(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: None,
        }));
        let opened = bench.m.open_target_direct(OpenTarget::Work {
            workspace: "w".into(),
            target,
            node: node.map(str::to_owned),
        });
        assert!(opened);
        bench.tell(Msg::Tick);
        bench
    }

    fn showing(set: &'static str) -> Self {
        let mut bench = Self::sized(190, 50, set, WorkTarget::file("orbit.work.json"));
        bench.serve();
        bench
    }

    fn tell(&mut self, msg: Msg) {
        self.asked.extend(update(&mut self.m, msg));
        self.asked.extend(update(&mut self.m, Msg::Tick));
    }

    /// What an agent was told, if it was told no.
    fn agent(&mut self, id: &str, option: Option<&str>) -> Option<String> {
        while self.m.take_notice().is_some() {}
        self.tell(Msg::ActionWith {
            id: ActionId::new(id),
            actor: Actor::Agent { run_id: "r".into() },
            panel: None,
            args: ActionArgs {
                input: None,
                option: option.map(str::to_owned),
            },
        });
        self.serve();
        self.m.take_notice().map(|notice| format!("{notice:?}"))
    }

    /// Press each key, and answer what it asks.
    fn press(&mut self, keys: &str) {
        for c in keys.chars() {
            self.key(Key::Char(c));
        }
    }

    fn key(&mut self, key: Key) {
        self.strike(key, Mods::NONE);
        self.serve();
    }

    /// Press a key and leave what it asks unanswered.
    fn strike(&mut self, key: Key, mods: Mods) {
        self.tell(Msg::Key(KeyInput::new(key, mods)));
    }

    fn reply(&mut self, asked: &Effect, outcome: Outcome, payload: Option<Payload>) {
        let mut done = Completion::new(asked.id, asked.resource.clone(), outcome);
        done.payload = payload;
        self.tell(Msg::Completion(done));
    }

    fn refuse(&mut self, asked: &Effect, code: &str, reason: &str) {
        let (code, reason) = (code.to_owned(), reason.to_owned());
        self.reply(asked, Outcome::Refused { code, reason }, None);
    }

    fn answer(&mut self, it: &Effect) {
        let Some((operation, arguments)) = question(&it.body) else {
            return;
        };
        self.log.push((operation, arguments.clone()));
        match self.owner.answer(operation, &arguments) {
            Ok(answer) => {
                if operation == "work.write" {
                    // From now on the file has it.
                    self.owner.set = "after";
                }
                self.reply(it, Outcome::Accepted, payload(operation, answer));
            }
            Err((code, reason)) => self.refuse(it, &code, &reason),
        }
    }

    /// Answer what is asked until nothing is.
    fn serve(&mut self) {
        while !self.asked.is_empty() {
            for it in std::mem::take(&mut self.asked) {
                self.answer(&it);
            }
        }
    }

    /// The one question that is not answered yet.
    fn one(&mut self) -> Effect {
        let asked = std::mem::take(&mut self.asked).into_iter();
        let mut asked: Vec<_> = asked.filter(|it| question(&it.body).is_some()).collect();
        assert_eq!(asked.len(), 1, "{asked:?}");
        asked.remove(0)
    }

    /// What was asked for since the last time this was called.
    fn since(&mut self) -> Vec<&'static str> {
        let log = std::mem::take(&mut self.log);
        log.into_iter().map(|(operation, _)| operation).collect()
    }

    fn pane(&self) -> PanelInstanceId {
        let frame = self.m.frame().expect("laid out");
        let panes = self.m.panel_ids().filter(|(_, kind)| kind.as_str() == KIND);
        let groups = &frame.groups;
        let shown = |id: &PanelInstanceId| {
            let mut active = groups.iter().filter_map(|group| group.active.as_ref());
            active.any(|active| active.0 == id.0)
        };
        let mut shown = panes.map(|(id, _)| id).filter(|id| shown(id));
        shown.next().expect("linked work is in view").clone()
    }

    fn body(&self) -> Rect {
        let id = self.pane();
        let frame = self.m.frame().expect("laid out");
        let shows = |active: &PanelId| active.0 == id.0;
        let group = (frame.groups.iter()).find(|g| g.active.as_ref().is_some_and(shows));
        group.expect("the pane is in view").body
    }

    fn drawn(&self, area: Rect, around: Rect) -> Buffer {
        let theme = Theme::default();
        let workspace = Default::default();
        let mut buf = Buffer::filled(around, ratatui::buffer::Cell::new("#"));
        let cx = ViewCtx::new(&theme, &workspace);
        let id = self.pane();
        let panel = self.m.panel(&id).expect("mounted");
        panel.view(area, &mut buf, &cx);
        buf
    }

    fn rows(&self) -> Vec<String> {
        let area = self.body();
        let mut buf = Buffer::empty(area);
        let theme = Theme::default();
        let workspace = Default::default();
        let cx = ViewCtx::new(&theme, &workspace);
        let id = self.pane();
        let panel = self.m.panel(&id).expect("mounted");
        panel.view(area, &mut buf, &cx);
        (area.top()..area.bottom())
            .map(|y| {
                let row = (area.left()..area.right()).map(|x| buf[(x, y)].symbol());
                row.collect::<String>()
            })
            .collect()
    }

    fn text(&self) -> String {
        self.rows().join("\n")
    }

    fn says(&self, what: &str) {
        let text = self.text();
        assert!(text.contains(what), "expected {what:?} in\n{text}");
    }

    fn hides(&self, what: &str) {
        let text = self.text();
        assert!(!text.contains(what), "{what:?} is in\n{text}");
    }

    fn nodes(&self) -> Vec<Node> {
        semantics(&self.m).nodes
    }

    /// Everything on show as it is read aloud, and the picked one's place.
    fn things(&self) -> (Vec<String>, Option<usize>) {
        let nodes = self.nodes().into_iter();
        let things = nodes.filter(|node| node.id.as_str().contains("thing/"));
        let things: Vec<Node> = things.collect();
        let picked = things.iter().position(|it| it.state.selected);
        (things.into_iter().map(|it| it.name).collect(), picked)
    }

    /// The id of the picked thing.
    fn picked(&self) -> String {
        self.state()["pick"].as_str().expect("one").to_owned()
    }

    fn state(&self) -> Value {
        let id = self.pane();
        self.m.panel(&id).expect("mounted").serialize()
    }

    /// What is in the views of a kind, the last one opened last.
    fn others(&self, kind: &str) -> Vec<Value> {
        let ids = self.m.panel_ids().filter(|(_, it)| it.as_str() == kind);
        let panels = ids.map(|(id, _)| self.m.panel(id).expect("mounted"));
        panels.map(Panel::serialize).collect()
    }

    /// Why an action cannot be done now, if it cannot.
    fn why_not(&self, id: &str) -> Option<String> {
        let nodes = self.nodes().into_iter().flat_map(|node| node.actions);
        let mut found = nodes.filter(|action| action.id.as_str() == id);
        let found = found.next().expect("the pane lists it");
        assert_eq!(found.enabled, found.reason.is_none());
        found.reason
    }

    /// The cell of the screen where `what` is drawn.
    fn cell(&self, what: &str) -> (u16, u16) {
        let body = self.body();
        let rows = self.rows();
        let y = rows.iter().position(|row| row.contains(what)).expect(what);
        let x = rows[y].split(what).next().expect("a start").chars().count();
        (body.x + x as u16, body.y + y as u16)
    }

    fn point(&mut self, kind: PointerKind, (x, y): (u16, u16), clicks: u8) {
        let mods = Mods::NONE;
        self.tell(Msg::Pointer(Pointer {
            kind,
            x,
            y,
            mods,
            clicks,
        }));
    }

    fn click(&mut self, what: &str, clicks: u8) {
        let at = self.cell(what);
        self.point(PointerKind::Down(Button::Left), at, clicks);
        self.point(PointerKind::Up(Button::Left), at, clicks);
        self.serve();
    }

    fn written(&mut self, path: &str) {
        let (workspace, path) = ("w".into(), path.into());
        self.tell(Msg::Host(HostMessage::FileChanged { workspace, path }));
    }

    /// Go to something as an agent or a link does.
    fn at(&mut self, id: &str) {
        assert_eq!(self.agent(actions::PICK, Some(id)), None);
        assert_eq!(self.picked(), id);
    }
}

fn file() -> WorkTarget {
    WorkTarget::file("orbit.work.json")
}

// ---- what it does ----

#[test]
fn it_takes_no_global_key_and_only_a_person_writes_a_relation() {
    let registry = registry();
    let pane = registry.get(&PanelKind::new(KIND)).expect("registered");
    assert!(pane.actions.iter().all(|it| it.default_key.is_none()));
    let human = pane.actions.iter().filter(|it| it.human_only);
    let human: Vec<_> = human.map(|it| it.id.as_str()).collect();
    assert_eq!(human, [actions::WRITE]);
    let destroys = |it: &&_| matches!(it, ActionIntent::Destroy);
    let intents = pane.actions.iter().map(|it| &it.intent);
    assert_eq!(intents.filter(destroys).count(), 0);
}

#[test]
fn a_plan_and_its_file_show_the_same_tasks_by_their_owners_ids() {
    let mut bench = Bench::sized(190, 50, "quiet", WorkTarget::plan(PLAN));
    bench.says("Reading: ");
    bench.serve();
    bench.says("Orbit viewer  2 requirements  2 tasks  1 build  1 deployment");
    for heading in ["Asked for", "Tasks", "Code"] {
        bench.says(heading);
    }
    let of_plan = bench.things();
    for id in [SOLVER, VIEWER] {
        assert!(
            of_plan.0.iter().any(|name| name.contains(id)),
            "{of_plan:?}"
        );
    }
    assert_eq!(Bench::showing("quiet").things(), of_plan);
    // What was asked for is in the order it was asked for.
    assert!(of_plan.0[0].contains("The closest approach is right"));
    assert!(of_plan.0[1].contains("A user opened it"));
}

#[test]
fn a_link_to_a_task_shows_that_task() {
    let target = WorkTarget::plan(PLAN);
    let mut bench = Bench::opened(190, 50, "quiet", target, Some(VIEWER));
    bench.serve();
    assert_eq!(bench.picked(), VIEWER);
    bench.says("Task, from its plan");
    bench.says("Waits for \"Solve the orbit\"");
    // The same pane is gone to when another task of it is meant.
    let open = |bench: &mut Bench, node: &str| {
        let target = WorkTarget::plan(PLAN);
        let (workspace, node) = ("w".into(), Some(node.to_owned()));
        let target = OpenTarget::Work {
            workspace,
            target,
            node,
        };
        assert!(bench.m.open_target_direct(target));
        bench.tell(Msg::Tick);
        bench.serve();
    };
    open(&mut bench, SOLVER);
    assert_eq!(bench.picked(), SOLVER);
    assert_eq!(bench.others(KIND).len(), 1);
    open(&mut bench, "task:gone");
    bench.says("task:gone is not in it.");
    assert_eq!(bench.picked(), SOLVER);
    // One that was gone before anything was read.
    let target = WorkTarget::plan(PLAN);
    let mut bench = Bench::opened(190, 50, "quiet", target, Some("task:gone"));
    bench.serve();
    bench.says("task:gone is not in this linked work any more.");
    assert_eq!(bench.picked(), "ac-1");
}

#[test]
fn a_task_leads_through_its_build_to_whoever_called_it_and_back() {
    let mut bench = Bench::showing("called");
    bench.at(SOLVER);
    for (key, id) in [
        (Key::Right, "solver"),
        (Key::Right, "viewer-bin"),
        (Key::Left, "solver"),
        (Key::Right, "viewer-bin"),
    ] {
        bench.key(key);
        assert_eq!(bench.picked(), id);
    }
    // All of it is of the build that is listed, and said part by part.
    for what in [
        "Built: yes. The file here is this build.",
        "Deployed: as listed. staging (healthy). That it runs does not",
        "Called: yes. First by orbit-web.",
        "1 call was of another build",
        "Checked: as listed. Smoke test (passed).",
        "ELF, 64-bit, little-endian",
        "closest_approach",
    ] {
        bench.says(what);
    }
    // The first one that was verified, not the first that was reported, nor
    // one of another build.
    bench.press("c");
    assert_eq!(bench.picked(), "c4");
    bench.says("Who made it was verified.");
    bench.says("2025-12-17");
    bench.press("g");
    bench.says("What \"orbit-web\" is linked to");
    bench.key(Key::Enter);
    assert_eq!(bench.picked(), "staging");
    // Back the way somebody came.
    bench.key(Key::Backspace);
    assert_eq!(bench.picked(), "c4");
    bench.key(Key::Backspace);
    assert_eq!(bench.picked(), "viewer-bin");
    // Nothing is left to go back to in here, nor was it opened from a view.
    bench.key(Key::Backspace);
    assert_eq!(bench.picked(), "viewer-bin");
    let told = bench.m.notice_line().expect("told why");
    assert!(told.text.contains("not opened from"), "{}", told.text);
    // A check is of a build too.
    bench.at("smoke");
    bench.press("c");
    assert_eq!(bench.picked(), "c4");
}

#[test]
fn a_healthy_deployment_never_shows_a_caller() {
    let mut bench = Bench::showing("quiet");
    bench.says("1 with no caller seen");
    let (names, _) = bench.things();
    let of = |id: &str| names.iter().find(|it| it.ends_with(&format!("({id})")));
    for id in ["ac-1", SOLVER, "solver", "viewer-bin", "staging"] {
        let name = of(id).expect(id);
        assert!(name.contains("no caller seen"), "{name}");
    }
    assert!(of("staging").expect("it").contains("healthy"), "{names:?}");
    // For what was never built nobody can say it.
    assert!(!of("ac-2").expect("it").contains("caller"), "{names:?}");
    bench.at("staging");
    bench.says("No caller seen.");
    bench.says("Called: no. No caller was seen.");
    let why = "No verified caller was seen of exactly this build.";
    assert_eq!(bench.why_not(actions::CALL).as_deref(), Some(why));
    bench.press("c");
    bench.says(why);
    assert_eq!(bench.picked(), "staging");
    bench.at(VIEWER);
    bench.press("c");
    // Its solver is called by nobody either, and it waits for it only.
    bench.says("Nothing is listed that was built of it.");

    // A call that nobody verified, and one of another build.
    let mut bench = Bench::showing("called");
    bench.at("c2");
    bench.says("Nobody verified who made it, so it counts as no caller.");
    bench.at("c1");
    bench.says("No binary that is listed has its digest.");
    bench.press("c");
    bench.says("Nothing is listed that was built of it.");
}

#[test]
fn moving_a_box_changes_this_view_and_nothing_else() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.since();
    let before = bench.cell("Draw the orbit");
    let other = bench.cell("Solve the orbit");
    bench.strike(Key::Down, Mods::SHIFT);
    assert_eq!(bench.cell("Draw the orbit"), (before.0, before.1 + 5));
    assert_eq!(bench.cell("Solve the orbit"), other);
    // Onto another box: the two change places.
    bench.strike(Key::Up, Mods::SHIFT);
    bench.strike(Key::Up, Mods::SHIFT);
    assert_eq!(bench.cell("Draw the orbit"), other);
    assert_eq!(bench.cell("Solve the orbit"), before);
    bench.strike(Key::Up, Mods::SHIFT);
    bench.says("There is no place that way.");
    // An agent does the same in words.
    assert_eq!(bench.agent(actions::MOVE, Some("down")), None);
    assert_eq!(bench.cell("Draw the orbit"), before);
    bench.press("0");
    assert_eq!(bench.cell("Solve the orbit"), other);
    assert_eq!(bench.state()["moved"], json!({}));
    assert_eq!(
        bench.why_not(actions::PUT_BACK).as_deref(),
        Some("No box was moved.")
    );
    bench.press("l");
    bench.strike(Key::Down, Mods::SHIFT);
    bench.says("Boxes are moved in the graph. l shows it.");
    assert!(bench.asked.is_empty(), "{:?}", bench.asked);
    assert_eq!(bench.since(), Vec::<&str>::new());
}

#[test]
fn a_box_goes_where_the_pointer_takes_it() {
    let mut bench = Bench::showing("quiet");
    bench.serve();
    bench.since();
    let from = bench.cell("Draw the orbit");
    let to = (from.0, from.1 + 11);
    bench.point(PointerKind::Down(Button::Left), from, 1);
    bench.point(PointerKind::Move, (from.0 + 1, from.1 + 4), 1);
    bench.says("Let go to put it there. Only this view changes.");
    bench.point(PointerKind::Move, to, 1);
    assert_eq!(
        bench.cell("Draw the orbit"),
        from,
        "not before it is let go"
    );
    bench.point(PointerKind::Up(Button::Left), to, 1);
    assert_eq!(bench.cell("Draw the orbit"), (from.0, from.1 + 10));
    assert_eq!(bench.picked(), VIEWER);
    // What is free is taken hold of to see another part.
    let mut bench = Bench::sized(80, 24, "called", file());
    bench.serve();
    let before = bench.cell("Solve the orbit");
    let free = (before.0 + 5, before.1 - 2);
    bench.point(PointerKind::Down(Button::Left), free, 1);
    bench.point(PointerKind::Move, (free.0 - 12, free.1), 1);
    bench.point(PointerKind::Up(Button::Left), free, 1);
    assert_eq!(bench.cell("Solve the orbit"), (before.0 - 12, before.1));
    assert_eq!(bench.state()["moved"], json!({}));
    assert_eq!(bench.since(), ["work.open"]);
}

#[test]
fn a_relation_is_seen_before_it_is_written_and_written_once() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.press("r");
    bench.says("\"Draw the orbit\" leads to which?");
    bench.press("r");
    bench.says("Pick the other one first.");
    bench.click("src/solver.rs", 1);
    bench.since();
    bench.key(Key::Enter);
    assert_eq!(bench.since(), ["work.relate"]);
    bench.says("\"Draw the orbit\" would lead to \"src/solver.rs\".");
    bench.says("A preview. orbit.work.json was not changed.");
    let line =
        format!("+     {{\"from\":\"{VIEWER}\",\"how\":\"implementedBy\",\"to\":\"solver\"}}");
    bench.says(&line);
    bench.says("Enter writes it");
    // An agent may preview it, and does not write.
    let no = bench.agent(actions::WRITE, None).expect("told no");
    assert!(no.contains("HumanOnly"), "{no}");
    assert_eq!(bench.since(), Vec::<&str>::new());
    // The answer is lost on its way. The second try is the same one.
    bench.strike(Key::Enter, Mods::NONE);
    let sent = bench.one();
    assert_eq!(
        bench.why_not(actions::WRITE).as_deref(),
        Some("It is being written.")
    );
    bench.strike(Key::Enter, Mods::NONE);
    assert!(bench.asked.is_empty(), "{:?}", bench.asked);
    let reason = "The host went away.".to_owned();
    bench.reply(&sent, Outcome::Uncertain { reason }, None);
    bench.says("It is not known whether it was written: The host went away.");
    bench.says("Enter asks again");
    bench.strike(Key::Enter, Mods::NONE);
    let again = bench.one();
    assert_eq!(question(&again.body), question(&sent.body));
    bench.answer(&again);
    // It is told too, and the pane reads what is there now.
    bench.written("orbit.work.json");
    bench.serve();
    assert_eq!(bench.since(), ["work.write", "work.open", "work.show"]);
    bench.says("orbit.work.json was written. Nothing else in it was changed.");
    bench.hides("Something was written since");
    bench.at(VIEWER);
    bench.says("Is implemented by \"src/solver.rs\"");
    // The next write is somebody else's.
    bench.written("orbit.work.json");
    bench.says("Something was written since this was read.");
    // The same two again: what the file says is taken out of it.
    assert_eq!(bench.agent(actions::RELATE, Some("solver")), None);
    bench.says("No longer linked");
    bench.says("-     {\"from\":");
}

#[test]
fn an_agent_does_not_put_another_relation_under_a_persons_hand() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.press("r");
    bench.click("src/solver.rs", 1);
    bench.key(Key::Enter);
    const WOULD: &str = "\"Draw the orbit\" would lead to \"src/solver.rs\".";
    bench.says(WOULD);
    bench.since();
    for to in ["solver", "staging"] {
        let no = bench.agent(actions::RELATE, Some(to)).expect("told no");
        assert!(no.contains("a person may be deciding on it"), "{no}");
    }
    assert_eq!(bench.since(), Vec::<&str>::new());
    bench.says(WOULD);
    bench.key(Key::Esc);
    bench.hides(WOULD);
    bench.at(VIEWER);
    assert_eq!(bench.agent(actions::RELATE, Some("solver")), None);
    bench.says(WOULD);
}

#[test]
fn what_was_told_before_the_answer_is_the_same_write() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.agent(actions::RELATE, Some("solver"));
    bench.strike(Key::Enter, Mods::NONE);
    let sent = bench.one();
    bench.written("orbit.work.json");
    bench.answer(&sent);
    bench.serve();
    bench.says("orbit.work.json was written.");
    bench.hides("Something was written since");
    bench.written("orbit.work.json");
    bench.says("Something was written since this was read.");
}

#[test]
fn a_file_that_moved_on_is_previewed_again_and_not_written() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.agent(actions::RELATE, Some("solver"));
    bench.strike(Key::Enter, Mods::NONE);
    let sent = bench.one();
    let why = "orbit.work.json was changed since this was previewed.";
    bench.refuse(&sent, "moved_on", why);
    bench.says(why);
    bench.says("Working out what would be written");
    bench.since();
    // Not before the new preview is there.
    bench.strike(Key::Enter, Mods::NONE);
    bench.serve();
    assert_eq!(bench.since(), ["work.relate"]);
    bench.says("What would change in orbit.work.json");
    bench.key(Key::Esc);
    bench.hides("What would change");
}

#[test]
fn what_others_say_is_not_changed_from_here() {
    let mut bench = Bench::showing("quiet");
    // What a task waits for is its plan's word.
    let refusals = |bench: &Bench| {
        let of = bench.owner.sets["quiet"].iter();
        let of = of.filter_map(|it| it.get("refusal"));
        let reason = |it: &Value| it["reason"].as_str().expect("words").to_owned();
        of.map(reason).collect::<Vec<String>>()
    };
    for (from, to) in [
        (SOLVER, VIEWER),
        ("viewer-bin", "staging"),
        ("ac-1", SOLVER),
    ] {
        bench.at(from);
        assert_eq!(bench.agent(actions::RELATE, Some(to)), None);
        bench.hides("To be linked");
        let text = bench.text();
        // It begins a line there, so with a capital.
        let says = |why: &String| text.contains(&why[1..why.len().min(80)]);
        assert!(refusals(&bench).iter().any(says), "{text}");
    }
    let no = bench
        .agent(actions::RELATE, Some("nowhere"))
        .expect("told no");
    assert!(no.contains("That is not in it."), "{no}");
    // With only a plan there is nowhere to write, and it is not asked.
    let mut bench = Bench::sized(190, 50, "quiet", WorkTarget::plan(PLAN));
    let sent = bench.one();
    let (operation, arguments) = question(&sent.body).expect("one");
    let mut answer = bench.owner.answer(operation, &arguments).expect("recorded");
    answer.as_object_mut().expect("it").remove("file");
    bench.reply(&sent, Outcome::Accepted, payload(operation, answer));
    bench.serve();
    bench.since();
    bench.press("r");
    bench.says("so a relation has nowhere to be written.");
    assert_eq!(bench.since(), Vec::<&str>::new());
}

#[test]
fn a_filter_leaves_what_has_its_words_and_the_list_has_the_same_things() {
    let mut bench = Bench::showing("quiet");
    bench.press("/");
    let shown = bench
        .nodes()
        .into_iter()
        .find(|it| it.id.as_str().ends_with("typed"));
    assert!(shown.expect("a field").state.focused);
    bench.press("task pend");
    // Typed into the field, and shown while it is typed.
    bench.says("Only with \"task pend\" in it: 1 of 8. Esc shows everything.");
    assert_eq!(bench.picked(), VIEWER);
    bench.key(Key::Enter);
    let (names, picked) = bench.things();
    assert!(names.len() == 1 && names[0].contains(VIEWER), "{names:?}");
    assert_eq!(picked, Some(0));
    // As a list: the same one, by the same id.
    bench.press("l");
    bench.says("> task         Draw the orbit");
    bench.hides("Solve the orbit  ");
    assert_eq!(bench.things(), (names, picked));
    // Gone to by a link, the filter does not hide it.
    bench.at("viewer-bin");
    bench.says("The filter hid it and was taken off.");
    assert_eq!(bench.things().0.len(), 8);
    assert_eq!(bench.agent(actions::FILTER, Some("no caller seen")), None);
    assert_eq!(bench.things().0.len(), 5);
    bench.key(Key::Esc);
    assert_eq!(bench.things().0.len(), 8);
    bench.agent(actions::FILTER, Some("nothing at all"));
    bench.says("Nothing has all of these words in it.");
    bench.press("/");
    bench.key(Key::Esc);
    assert_eq!(bench.things().0.len(), 8);
}

#[test]
fn a_smaller_screen_and_back_leaves_everything_where_it_was() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.strike(Key::Down, Mods::SHIFT);
    bench.agent(actions::FILTER, Some("task"));
    let before = (bench.text(), bench.state());
    let mut to = |cols, rows| {
        bench.tell(Msg::Resize {
            area: Rect::new(0, 0, cols, rows),
            metrics: CellMetrics::new(8.0, 16.0),
        });
        bench.serve();
        (bench.text(), bench.state())
    };
    let small = to(80, 24);
    assert_eq!(small.1, before.1);
    assert!(small.0.contains("Draw the orbit"), "{}", small.0);
    let list = to(50, 24);
    assert!(list.0.contains("> task         Draw"), "{}", list.0);
    assert_eq!(to(190, 50), before);
}

#[test]
fn what_is_known_of_something_is_asked_when_there_is_a_place_for_it() {
    let mut bench = Bench::sized(80, 24, "quiet", file());
    bench.serve();
    bench.at("viewer-bin");
    assert_eq!(bench.since(), ["work.open"]);
    bench.says("Build: orbit-viewer (no caller seen)");
    bench.key(Key::Enter);
    assert_eq!(bench.since(), ["work.show"]);
    bench.says("Build, listed in a file");
    bench.key(Key::End);
    bench.says("Runs as \"staging\"");
    bench.key(Key::Esc);
    bench.key(Key::Enter);
    assert_eq!(bench.since(), Vec::<&str>::new(), "it is known");
    // Whoever runs through them waits for one answer, not for each.
    let mut bench = Bench::showing("quiet");
    bench.since();
    for key in [Key::Right, Key::Right, Key::Right, Key::Right] {
        bench.strike(key, Mods::NONE);
    }
    let first = bench.one();
    bench.answer(&first);
    let last = bench.one();
    assert_eq!(question(&last.body).expect("one").1["node"], "staging");
}

#[test]
fn what_is_shown_is_not_changed_under_whoever_reads_it() {
    let mut bench = Bench::showing("quiet");
    bench.at("viewer-bin");
    bench.since();
    bench.written("src/other.rs");
    bench.hides("Not up to date");
    // The list itself, and the build that is looked at.
    for path in ["orbit.work.json", "target/orbit-viewer"] {
        bench.written(path);
        bench.says("Not up to date  Orbit viewer");
        bench.says("Something was written since this was read. R reads it again.");
        assert_eq!(bench.since(), Vec::<&str>::new());
        bench.press("R");
        bench.hides("Not up to date");
        assert_eq!(bench.since(), ["work.open", "work.show"]);
        assert_eq!(bench.picked(), "viewer-bin");
    }
    bench.strike(Key::Char('R'), Mods::NONE);
    // Nobody answers: what is known stays, and is said to be old.
    let sent = bench.one();
    let reason = "The host went away.".to_owned();
    bench.reply(&sent, Outcome::Failed { reason }, None);
    bench.says("The host went away. Enter tries again.");
    bench.says("orbit-viewer");
    bench.key(Key::Enter);
    bench.hides("Not up to date");
    // The owner says no: nothing that was known is shown any longer.
    bench.strike(Key::Char('R'), Mods::NONE);
    let sent = bench.one();
    bench.refuse(&sent, "not_owned_here", "That is not yours to read.");
    bench.says("That is not yours to read.");
    bench.hides("orbit-viewer");
    let told = bench.nodes().into_iter().any(|it| {
        let text = it.text.unwrap_or_default();
        it.name.contains("orbit-viewer") || text.contains("orbit-viewer")
    });
    assert!(!told);
    bench.key(Key::Enter);
    bench.says("orbit-viewer");
}

#[test]
fn every_file_and_plan_there_is_can_be_opened_or_says_why_not() {
    let mut bench = Bench::sized(120, 36, "quiet", WorkTarget::all());
    bench.serve();
    bench.says("Linked work  2 files  1 plan");
    bench.says("> file         broken.work.json");
    bench.says("It cannot be shown: broken.work.json");
    bench.key(Key::Enter);
    assert_eq!(bench.others(KIND).len(), 1);
    bench.press("jj");
    assert_eq!(bench.picked(), PLAN);
    bench.press("o");
    bench.says("A plan has no file of its own.");
    bench.press("r");
    bench.says("Open one of these first.");
    bench.key(Key::Enter);
    let shown = bench.others(KIND);
    assert_eq!(shown.len(), 2);
    assert_eq!(bench.state()["target"]["what"], PLAN);
    // And back to the list, where somebody was.
    bench.key(Key::Backspace);
    assert_eq!(bench.state()["target"]["what"], "");
    assert_eq!(bench.picked(), PLAN);
}

#[test]
fn the_file_of_something_opens_at_its_line_then_and_by_its_history() {
    let mut bench = Bench::showing("quiet");
    bench.at("solver");
    bench.press("o");
    let opened = bench.others("document");
    let [it] = &opened[..] else {
        panic!("{opened:?}");
    };
    assert_eq!(it["path"], "src/solver.rs");
    bench.agent("workbench.back", None);
    assert_eq!(bench.picked(), "solver");
    let why = bench.why_not(actions::REVISION);
    assert_eq!(why.as_deref(), Some("No revision is known of it."));
    bench.press("h");
    assert_eq!(bench.others("lineage").len(), 1);
    let mut bench = Bench::showing("quiet");
    bench.at("viewer-bin");
    bench.press("o");
    bench.says("It is a binary. Enter shows what is in it.");
    assert!(bench.others("document").is_empty());
}

#[test]
fn a_build_that_is_no_program_opens_as_the_file_it_is() {
    let mut bench = Bench::showing("quiet");
    bench.at("viewer-bin");
    // Read again, it is a document: nothing in it is a program's.
    bench.strike(Key::Char('R'), Mods::NONE);
    let sent = bench.one();
    bench.answer(&sent);
    let sent = bench.one();
    let (operation, arguments) = question(&sent.body).expect("a question");
    let mut answer = bench.owner.answer(operation, &arguments).expect("known");
    answer["binary"]["allSections"] = json!(0);
    answer["binary"]["sections"] = json!([]);
    bench.reply(&sent, Outcome::Accepted, payload(operation, answer));
    bench.press("o");
    let opened = bench.others("document");
    assert_eq!(opened.len(), 1, "{opened:?}");
    assert_eq!(opened[0]["path"], "target/orbit-viewer");
}

#[test]
fn a_link_followed_again_shows_how_it_is_now() {
    let mut bench = Bench::showing("quiet");
    let link = |bench: &mut Bench| {
        let opened = bench.m.open_target_direct(OpenTarget::Work {
            workspace: "w".into(),
            target: file(),
            node: Some("viewer-bin".into()),
        });
        assert!(opened);
        bench.tell(Msg::Tick);
    };
    bench.since();
    link(&mut bench);
    bench.serve();
    assert_eq!(bench.picked(), "viewer-bin");
    assert_eq!(bench.since(), ["work.show"]);
    bench.says("The file here is this build.");
    // Going from one to the next in the pane asks for nothing twice.
    bench.at(VIEWER);
    bench.at("viewer-bin");
    assert_eq!(bench.since(), ["work.show"], "of the other one");
    // Another build is in its place by now. Whoever comes by the link sees it.
    link(&mut bench);
    let sent = bench.one();
    let (operation, arguments) = question(&sent.body).expect("a question");
    let mut answer = bench.owner.answer(operation, &arguments).expect("known");
    let built = &mut answer["standing"][0];
    assert_eq!(built["words"], "The file here is this build.", "{built}");
    let other = "The file here is another build than the one that is listed.";
    built["words"] = json!(other);
    bench.reply(&sent, Outcome::Accepted, payload(operation, answer));
    bench.says(other);
    bench.hides("The file here is this build.");
}

#[test]
fn what_theo_is_told_is_what_is_on_show_and_nothing_is_sent() {
    let mut bench = Bench::showing("quiet");
    bench.at("viewer-bin");
    bench.press("t");
    bench.says("orbit-viewer was added to the message to Theo. Nothing was sent.");
    let drafted = bench.drafted.borrow();
    let [it] = &drafted[..] else {
        panic!("{drafted:?}");
    };
    let told = it.excerpt.as_deref().expect("what it says");
    for what in [
        "Orbit viewer",
        "viewer-bin",
        "No caller was seen.",
        "sha256",
    ] {
        assert!(told.contains(what), "{what:?} is not in\n{told}");
    }
    assert!(!it.excerpt_cut);
}

#[test]
fn a_pane_that_is_opened_again_is_where_it_was() {
    let mut bench = Bench::showing("quiet");
    bench.at(VIEWER);
    bench.strike(Key::Down, Mods::SHIFT);
    bench.agent(actions::FILTER, Some("task"));
    let state = bench.state();
    let restored = theorem_workbench_work::WorkPanel::restore(&state);
    assert_eq!(theorem_workbench_core::Panel::serialize(&restored), state);
    assert_eq!(state["pick"], VIEWER);
    assert_eq!(state["moved"], json!({ VIEWER: [1, 2] }));
    // Nothing of the work itself is in a layout.
    let state = state.to_string();
    assert!(!state.contains("Draw the orbit"), "{state}");
}

#[test]
fn every_size_draws_inside_itself() {
    let mut bench = Bench::showing("called");
    let around = Rect::new(0, 0, 200, 60);
    let check = |bench: &Bench| {
        for (cols, rows) in [
            (1, 1),
            (3, 2),
            (12, 4),
            (24, 6),
            (40, 10),
            (72, 18),
            (80, 24),
            (99, 30),
            (100, 8),
            (190, 50),
        ] {
            let area = Rect::new(5, 5, cols, rows);
            let buf = bench.drawn(area, around);
            for y in 0..around.height {
                for x in 0..around.width {
                    if !area.contains((x, y).into()) {
                        assert_eq!(buf[(x, y)].symbol(), "#", "{cols}x{rows} at {x},{y}");
                    }
                }
            }
            if rows >= 6 && cols >= 24 {
                let first: String = (5..5 + cols).map(|x| buf[(x, 5)].symbol()).collect();
                assert!(first.contains("Orbit viewer"), "{cols}x{rows}: {first:?}");
            }
        }
    };
    for id in ["ac-1", "c4", "viewer-bin"] {
        bench.at(id);
        check(&bench);
    }
    for keys in ["g", "i", "l", "r", "/"] {
        bench.press(keys);
        check(&bench);
        bench.key(Key::Esc);
    }
    bench.key(Key::Enter);
    check(&bench);
    bench.key(Key::Esc);
    bench.owner.set = "quiet";
    bench.at(VIEWER);
    bench.agent(actions::RELATE, Some("solver"));
    check(&bench);
}

#[test]
fn control_characters_of_linked_work_are_shown_and_not_obeyed() {
    let mut bench = Bench::sized(190, 50, "called", file());
    let sent = bench.one();
    let (operation, arguments) = question(&sent.body).expect("one");
    let mut answer = bench.owner.answer(operation, &arguments).expect("recorded");
    answer["title"] = json!("w\u{1b}[31m");
    let nodes = answer["nodes"].as_array_mut().expect("nodes");
    for node in nodes {
        node["title"] = json!("a\u{1b}]52;c;aGk=\u{7}b\u{1b}[2J");
        node["note"] = json!("n\u{1b}[2J");
        node["status"] = json!("s\u{7}");
    }
    answer["gaps"] = json!(["g\u{1b}[2J"]);
    bench.reply(&sent, Outcome::Accepted, payload(operation, answer));
    bench.serve();
    for keys in ["", "g", "i", "l"] {
        bench.press(keys);
        let nodes = bench.nodes().into_iter();
        let said = nodes.map(|it| format!("{} {}", it.name, it.text.unwrap_or_default()));
        let said = said.collect::<String>() + &bench.text();
        let bad = |c: char| c.is_control() && c != '\n';
        assert!(!said.contains(bad), "{said:?}");
        bench.key(Key::Esc);
    }
    bench.says("]52;c;");
}
