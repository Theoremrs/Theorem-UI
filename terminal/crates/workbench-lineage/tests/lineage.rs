//! The history pane in a real root: opened as the command list would, drawn,
//! and driven by keys, pointer and actions.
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
use theorem_workbench_core::lineage::{Lineage, LineageTarget};
use theorem_workbench_core::msg::Pointer;
use theorem_workbench_core::panel::{Button, PointerKind};
use theorem_workbench_core::registry::{ActionIntent, Capabilities, Registry};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::{
    Ctx, Model, Msg, OpenTarget, Panel, PanelFactories, PanelMsg, Theme, ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, PanelId, Preset};
use theorem_workbench_lineage::{KIND, actions};

/// Conversations only take what is added to their draft here.
struct Draft(Rc<RefCell<Vec<SourceReference>>>);

impl Panel for Draft {
    fn update(&mut self, msg: PanelMsg, _: &mut Ctx) {
        if let PanelMsg::Reference(it) = msg {
            self.0.borrow_mut().push(it);
        }
    }
    fn view(&self, _: Rect, _: &mut Buffer, _: &ViewCtx) {}
    fn semantics(&self, _: Rect, _: &ViewCtx) -> Vec<Node> {
        vec![]
    }
    fn serialize(&self) -> Value {
        Value::Null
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

    /// What was answered to this question, or with what it was refused. The id
    /// a request has is the pane's own.
    fn answer(&self, operation: &str, arguments: &Value) -> Result<Value, (String, String)> {
        let same = |arguments: &Value| {
            let mut arguments = arguments.clone();
            if let Some(arguments) = arguments.as_object_mut() {
                arguments.remove("request");
            }
            arguments
        };
        let found = self.sets[self.set]
            .iter()
            .find(|it| it["operation"] == operation && same(&it["arguments"]) == same(arguments));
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
        Body::LineageOpen(target) => ("changes.of", json!({ "target": target })),
        Body::LineageShow(it) => ("changes.show", json!(it)),
        Body::LineageCompare(it) => ("changes.compare", json!(it)),
        Body::LineageWithout(it) => ("changes.without", json!(it)),
        Body::LineageRecompute(it) => ("changes.recompute", json!(it)),
        Body::LineageApply(it) => ("changes.apply", json!(it)),
        Body::LineageSince => ("changes.since", json!({})),
        Body::LineageSeen(it) => ("changes.seen", json!(it)),
        _ => return None,
    })
}

fn payload(operation: &str, answer: Value) -> Option<Payload> {
    let is = "as the contract says";
    Some(match operation {
        "changes.of" => Payload::Lineage(serde_json::from_value(answer).expect(is)),
        "changes.since" => Payload::Lineage(Box::new(Lineage::since(answer).expect(is))),
        "changes.show" | "changes.compare" => {
            Payload::LineageShown(serde_json::from_value(answer).expect(is))
        }
        "changes.without" => Payload::LineagePreview(serde_json::from_value(answer).expect(is)),
        "changes.recompute" => Payload::LineageWorked(serde_json::from_value(answer).expect(is)),
        "changes.apply" => Payload::LineageApplied(serde_json::from_value(answer).expect(is)),
        _ => return None,
    })
}

// ---- the bench ----

fn registry() -> Registry {
    let mut registry = builtin::registry();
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
    fn sized(cols: u16, rows: u16, set: &'static str, target: LineageTarget) -> Self {
        let registry = registry();
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let mut factories = PanelFactories::new();
        theorem_workbench_lineage::register(&mut factories);
        let drafted = Rc::new(RefCell::new(vec![]));
        let drafts = drafted.clone();
        factories.register("theo", move |_, _| Box::new(Draft(drafts.clone())));
        let granted = Capabilities::of(["changes.of"]);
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
        let workspace = "w".into();
        let opened = bench
            .m
            .open_target_direct(OpenTarget::Lineage { workspace, target });
        assert!(opened);
        bench.tell(Msg::Tick);
        bench
    }

    fn showing(set: &'static str, target: LineageTarget) -> Self {
        let mut bench = Self::sized(190, 50, set, target);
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
        self.strike(key);
        self.serve();
    }

    /// Press a key and leave what it asks unanswered.
    fn strike(&mut self, key: Key) {
        self.tell(Msg::Key(KeyInput::new(key, Mods::NONE)));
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
        if operation == "changes.apply" {
            // From now on the file has it.
            self.owner.set = "after";
        }
        match self.owner.answer(operation, &arguments) {
            Ok(mut answer) => {
                if operation == "changes.apply" {
                    answer["request"] = arguments["request"].clone();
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

    /// The operations that were asked for so far, once each.
    fn operations(&self) -> Vec<&'static str> {
        let mut all: Vec<_> = self.log.iter().map(|(operation, _)| *operation).collect();
        all.sort_unstable();
        all.dedup();
        all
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
        shown.next().expect("a history is in view").clone()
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

    /// The changes on show as they are read aloud, and the picked one's place.
    fn changes(&self) -> (Vec<String>, Option<usize>) {
        let nodes = self.nodes().into_iter();
        let changes = nodes.filter(|node| node.id.as_str().contains("change/"));
        let changes: Vec<Node> = changes.collect();
        let picked = changes.iter().position(|it| it.state.selected);
        (changes.into_iter().map(|it| it.name).collect(), picked)
    }

    /// The id of the picked change.
    fn picked(&self) -> String {
        let (names, picked) = self.changes();
        let name = &names[picked.expect("one is picked")];
        let id = name.rsplit_once('(').expect("its id").1;
        id.trim_end_matches(')').to_owned()
    }

    /// Why an action cannot be done now, if it cannot.
    fn why_not(&self, id: &str) -> Option<String> {
        let nodes = self.nodes().into_iter().flat_map(|node| node.actions);
        let mut found = nodes.filter(|action| action.id.as_str() == id);
        let found = found.next().expect("the pane lists it");
        assert_eq!(found.enabled, found.reason.is_none());
        found.reason
    }

    fn click(&mut self, what: &str, clicks: u8) {
        let body = self.body();
        let rows = self.rows();
        let y = rows.iter().position(|row| row.contains(what)).expect(what);
        let x = rows[y].split(what).next().expect("a start").chars().count();
        self.tell(Msg::Pointer(Pointer {
            kind: PointerKind::Down(Button::Left),
            x: body.x + x as u16,
            y: body.y + y as u16,
            mods: Mods::NONE,
            clicks,
        }));
        self.serve();
    }

    fn written(&mut self, path: &str) {
        let (workspace, path) = ("w".into(), path.into());
        self.tell(Msg::Host(HostMessage::FileChanged { workspace, path }));
    }
}

fn walk() -> Bench {
    Bench::showing("walk", LineageTarget::ledger("walk.json"))
}

fn notes() -> Bench {
    Bench::showing("notes", LineageTarget::file("notes.md"))
}

/// Pick the change whose title is `what`.
fn at(bench: &mut Bench, what: &str) {
    bench.click(what, 1);
    let (names, picked) = bench.changes();
    assert!(names[picked.expect("picked")].contains(what), "{names:?}");
}

// ---- what it does ----

#[test]
fn it_takes_no_global_key_and_only_a_person_writes_or_says_what_was_seen() {
    let registry = registry();
    let pane = registry.get(&PanelKind::new(KIND)).expect("registered");
    assert!(pane.actions.iter().all(|it| it.default_key.is_none()));
    let human = pane.actions.iter().filter(|it| it.human_only);
    let human: Vec<_> = human.map(|it| it.id.as_str()).collect();
    assert_eq!(human, [actions::APPLY, actions::SEEN]);
    let destroys = |it: &&_| matches!(it, ActionIntent::Destroy);
    let intents = pane.actions.iter().map(|it| &it.intent);
    assert_eq!(intents.filter(destroys).count(), 0);
}

#[test]
fn a_file_is_explained_from_its_last_change_backwards() {
    let mut bench = Bench::sized(190, 50, "notes", LineageTarget::file("notes.md"));
    bench.says("Reading: How notes.md got here");
    bench.serve();
    bench.says("How notes.md got here  4 changes");
    assert_eq!(bench.picked(), "disk");
    // What each is known from is said in its row, and never mixed up.
    let (names, _) = bench.changes();
    assert!(names[0].starts_with("commit, 2026-12-19"), "{names:?}");
    assert!(names[0].contains("Write the notes"), "{names:?}");
    assert!(names[3].starts_with("on disk, Not committed"), "{names:?}");
    bench.says("Seen on disk: only what came of it is known.");
    bench.says("Who wrote it is not known.");
    bench.says("- Nobody checked this.");
    bench.says("+ Checked by hand.");
    // One step back, and what that commit did is read.
    bench.key(Key::Backspace);
    bench.says("From a commit: what was before and after is known, not how it was typed.");
    bench.says("- Five runs, one AU across.");
    bench.says("+ Five runs of one year each.");
    // Reading is all that was ever asked for.
    assert_eq!(bench.operations(), ["changes.of", "changes.show"]);
}

#[test]
fn a_line_is_explained_by_the_changes_that_made_it() {
    let mut target = LineageTarget::file("notes.md");
    target.lines = Some((5, 5));
    let mut bench = Bench::sized(190, 50, "notes", target);
    let asked = bench.one();
    assert_eq!(
        question(&asked.body).expect("one").1,
        json!({"target": {"what": "file:notes.md", "lines": [5, 5]}})
    );
    bench.answer(&asked);
    bench.says("2 changes  only line 5");
    bench.says("Say it is the closest of all");
    bench.hides("Say how long a run is");
    bench.serve();
    // The whole history is one key away, with the same change picked.
    let before = bench.picked();
    bench.press("a");
    bench.says("4 changes");
    bench.hides("only line");
    assert_eq!(bench.picked(), before);
}

#[test]
fn links_go_back_to_what_something_came_from_and_on_to_what_came_of_it() {
    let mut bench = walk();
    bench.says("How walk.json got here  7 changes");
    assert_eq!(bench.picked(), "e7");
    bench.key(Key::Left);
    assert_eq!(bench.picked(), "e6");
    bench.key(Key::Left);
    assert_eq!(bench.picked(), "e3");
    bench.key(Key::Right);
    assert_eq!(bench.picked(), "e4");
    bench.press("g");
    let text = bench.text();
    let links: Vec<&str> = text.lines().skip(2).map(str::trim_end).collect();
    assert_eq!(
        links[..9],
        [
            ">poster: time 14:00 \u{2192} 15:00".replace('>', "> "),
            "  Came from".into(),
            "    made from  walk: time 14:00 \u{2192} 15:00".into(),
            "      continues  walk: time 14:00".into(),
            "    continues  poster: ink teal, time 14:00".into(),
            "      made from  walk: time 14:00  (listed above)".into(),
            "  Led to".into(),
            "    continued by  poster: ink teal \u{2192} violet".into(),
            String::new(),
        ],
        "{text}"
    );
    // Going down the list picks the change; nothing is lost by closing it.
    bench.press("jj");
    bench.key(Key::Esc);
    assert_eq!(bench.picked(), "e1");
}

#[test]
fn a_change_that_nothing_places_is_shown_so() {
    let bench = walk();
    let text = bench.text();
    let mark = |what: &str| {
        let row = text.lines().find(|row| row.contains(what)).expect(what);
        row.chars().nth(3).expect("a mark")
    };
    // The invitation and the walk are connected; the poster's first version
    // and the second walk are not, whatever is listed first.
    assert_eq!(
        mark("walk: time 14:00 \u{2192} 15:00"),
        '\u{2502}',
        "{text}"
    );
    assert_eq!(mark("poster: ink teal, time 14:00"), '~', "{text}");
    let (names, _) = bench.changes();
    assert!(names[2].contains("in no known order with the one before"));
    assert!(!names[1].contains("in no known order"));
}

#[test]
fn gaps_disputes_and_wrong_clocks_are_marked() {
    let mut bench = Bench::showing("readings", LineageTarget::ledger("readings.json"));
    bench.says("4 changes  1 gap");
    bench.says("missing");
    bench.says("Records 2 to 3 of lab are missing.");
    bench.says("(does not hold together)");
    bench.says("(its clock is off)");
    at(&mut bench, "Records 2 to 3");
    // Nothing more is asked of what nobody knows.
    let before = bench.log.len();
    bench.key(Key::Enter);
    assert_eq!(bench.log.len(), before);
    bench.key(Key::Esc);
    bench.press("x");
    bench.says("Nothing is known here to leave out.");
    at(&mut bench, "report: double 82");
    bench.says("Its clock is before that of something it came from.");
    bench.says("It can be worked out again from its inputs. R does.");
    assert!(!bench.operations().contains(&"changes.recompute"));
    bench.press("R");
    bench.says("double: 82 was recorded, 82 worked out now, the same");
    bench.says("The history is as it was.");
}

#[test]
fn without_the_second_walk_only_what_followed_it_changes() {
    let mut bench = walk();
    at(&mut bench, "walk: time 14:00 \u{2192} 15:00");
    bench.press("x");
    bench.says("1 change left out. Taking that out touches 4 others. p shows what would be.");
    // Nothing is worked out until somebody asks.
    assert!(!bench.operations().contains(&"changes.without"));
    bench.press("p");
    bench.says("Without \"walk: time 14:00 \u{2192} 15:00\"");
    bench.says("A preview. Nothing was changed, written or sent.");
    bench.says("walk time: 15:00 \u{2192} 14:00.");
    bench.says("poster time: 15:00 \u{2192} 14:00.");
    bench.says("draft time: 15:00 \u{2192} 14:00.");
    // What somebody chose afterwards is kept, and what went out is what it was.
    bench.says("poster ink: violet, stays the same");
    bench.says("sent delivered: 12.");
    bench.says("sent time: 15:00.");
    bench.says("sent-12: it said time 15:00, and draft would say 14:00.");
    let text = bench.text();
    assert_eq!(text.matches("it said time").count(), 1, "{text}");
    // It is a record of it: there is nothing to write, and nothing is.
    bench.key(Key::Enter);
    bench.says("This is a record of it. Nothing is written from here.");
    assert_eq!(
        bench.why_not(actions::APPLY).as_deref(),
        Some("This is a record of it. Nothing is written from here.")
    );
    bench.key(Key::Esc);
    let reads = ["changes.of", "changes.show", "changes.without"];
    assert_eq!(bench.operations(), reads);
    // The original is there as it was.
    bench.press("d");
    bench.says("walk  time 15:00");
    bench.says("sent  delivered 12, receipt sent-12, time 15:00");
}

#[test]
fn stepping_through_it_twice_does_nothing_twice() {
    let mut bench = walk();
    for _ in 0..2 {
        bench.key(Key::Home);
        bench.press("       ");
        bench.says("This is the last change.");
        assert_eq!(bench.picked(), "e7");
        bench.says("happened");
    }
    // Each change was read once, and nothing but that was asked for.
    assert_eq!(bench.operations(), ["changes.of", "changes.show"]);
    let shown = bench.log.iter().filter(|(it, _)| *it == "changes.show");
    assert_eq!(shown.count(), 7);
}

#[test]
fn what_went_out_is_not_taken_back() {
    let mut bench = walk();
    bench.press("x");
    bench.says("What went out cannot be taken back here.");
    bench.hides("left out");
    bench.press("p");
    bench.says("What went out cannot be taken back here. A correction is a new message.");
    bench.hides("Working it out");
}

#[test]
fn two_changes_are_compared_in_the_order_they_happened() {
    let mut bench = walk();
    at(&mut bench, "poster: ink teal \u{2192} violet");
    bench.press("c");
    at(&mut bench, "poster: ink teal, time 14:00");
    bench.says("is marked to compare with.");
    bench.press("c");
    bench.says("poster ink: teal \u{2192} violet");
    bench.says("poster time: 14:00 \u{2192} 15:00");
    bench.says("Made from e1, then from nothing.");
    bench.key(Key::Esc);
    let mut bench = notes();
    at(&mut bench, "Write the notes");
    bench.press("c");
    at(&mut bench, "Say how long a run is");
    bench.press("c");
    bench.says("+ The closest pass of all is 0.28 AU.");
}

#[test]
fn an_answer_about_two_others_is_not_shown_as_the_comparison_that_is_open() {
    let mut bench = walk();
    at(&mut bench, "poster: ink teal \u{2192} violet");
    bench.press("c");
    at(&mut bench, "poster: ink teal, time 14:00");
    bench.strike(Key::Char('c'));
    let first = bench.one();
    // Somebody does not wait for it, and compares with another one.
    bench.key(Key::Esc);
    at(&mut bench, "walk: time 14:00 \u{2192} 15:00");
    bench.strike(Key::Char('c'));
    let second = bench.one();
    let (operation, arguments) = question(&first.body).expect("asked");
    assert_ne!(question(&second.body).expect("asked").1, arguments);
    let answer = bench.owner.answer(operation, &arguments).expect("recorded");
    let answer = || payload(operation, answer.clone());
    const DID: &str = "poster ink: teal \u{2192} violet";
    bench.reply(&first, Outcome::Accepted, answer());
    bench.hides(DID);
    // The same words in answer to what is open are shown.
    bench.reply(&second, Outcome::Accepted, answer());
    bench.says(DID);
}

#[test]
fn what_was_worked_out_does_not_take_the_place_of_what_somebody_is_trying() {
    let mut bench = walk();
    assert_eq!(bench.agent(actions::PICK, Some("e4")), None);
    bench.strike(Key::Char('R'));
    let slow = bench.one();
    let asked = question(&slow.body).expect("asked").0;
    assert_eq!(asked, "changes.recompute");
    at(&mut bench, "walk: time 14:00 \u{2192} 15:00");
    bench.press("p");
    const TRYING: &str = "Without \"walk: time 14:00 \u{2192} 15:00\"";
    bench.says(TRYING);
    let mut worked = bench.owner.sets["readings"].iter();
    let worked = worked.find(|it| it["operation"] == asked);
    let worked = worked.expect("recorded")["answer"].clone();
    bench.reply(&slow, Outcome::Accepted, payload(asked, worked));
    bench.says(TRYING);
    bench.says("That was worked out. Close this and ask again to see it.");
}

#[test]
fn one_object_is_looked_at_by_itself() {
    let mut bench = walk();
    bench.press("d");
    bench.says("How everything ended up");
    bench.press("j");
    let picked = bench.rows().into_iter().find(|row| row.starts_with('>'));
    let picked = picked.expect("a picked line");
    let object = picked.trim_start_matches("> ").split("  ").next();
    assert_eq!(object, Some("poster"), "{picked}");
    bench.press("e");
    bench.says("5 changes  only poster");
    bench.hides("draft: time");
    bench.press("i");
    bench.says("2 records have nothing to do with poster.");
    bench.says("Scope: demo.house-walk");
    bench.key(Key::Esc);
    bench.press("a");
    bench.says("7 changes");
}

#[test]
fn a_commit_is_taken_out_of_the_file_once() {
    let mut bench = notes();
    at(&mut bench, "Say it is the closest of all");
    bench.press("p");
    bench.says("What would change in the file");
    bench.says("- The closest pass of all is 0.28 AU.");
    bench.says("+ The closest pass is 0.28 AU.");
    bench.says("Enter writes it");
    assert_eq!(bench.why_not(actions::APPLY), None);
    // An agent may look, and does not write.
    let no = bench.agent(actions::APPLY, None).expect("told no");
    assert!(no.contains("HumanOnly"), "{no}");
    assert!(!bench.operations().contains(&"changes.apply"));
    // The answer is lost on its way.
    bench.strike(Key::Enter);
    let sent = bench.one();
    let Body::LineageApply(first) = &sent.body else {
        panic!("{sent:?}");
    };
    let first = first.request.clone();
    let reason = "The host went away.".to_owned();
    bench.reply(&sent, Outcome::Uncertain { reason }, None);
    bench.says("It is not known whether it was written: The host went away.");
    // Nothing else is decided meanwhile, and the second try is the same one.
    bench.press("2");
    bench.says("It may be written already.");
    bench.strike(Key::Enter);
    let sent = bench.one();
    let Body::LineageApply(second) = &sent.body else {
        panic!("{sent:?}");
    };
    assert_eq!(second.request, first);
    assert!((1..=100).contains(&first.len()), "{first}");
    bench.answer(&sent);
    // Told about it, the pane reads what is there now and shows its own change.
    bench.written("notes.md");
    bench.serve();
    bench.says("notes.md was written. That is a change of its own");
    bench.says("5 changes");
    bench.says("Taken out: Say it is the closest of all");
    assert_eq!(bench.picked(), "here:r-1");
    bench.hides("Not up to date");
    // The next write is somebody else's.
    bench.written("notes.md");
    bench.says("Not up to date");
}

#[test]
fn a_file_that_moved_on_is_previewed_again_and_not_written() {
    let mut bench = notes();
    at(&mut bench, "Say it is the closest of all");
    bench.press("p");
    bench.strike(Key::Enter);
    let sent = bench.one();
    let Body::LineageApply(first) = &sent.body else {
        panic!("{sent:?}");
    };
    let first = first.request.clone();
    let why = "notes.md was changed since this was previewed.";
    bench.refuse(&sent, "moved_on", why);
    bench.says(why);
    bench.says("Working it out");
    // Not before the new preview is there.
    bench.strike(Key::Enter);
    bench.serve();
    assert!(!bench.operations().contains(&"changes.apply"));
    bench.says("Enter writes it");
    bench.strike(Key::Enter);
    let sent = bench.one();
    let Body::LineageApply(second) = &sent.body else {
        panic!("{sent:?}");
    };
    assert_ne!(second.request, first, "another text is another change");
}

#[test]
fn where_the_texts_disagree_somebody_decides() {
    let mut bench = Bench::showing("plan", LineageTarget::file("plan.md"));
    at(&mut bench, "Say it is the closest of all");
    bench.press("p");
    bench.says("Line 1: this was written over the change that is left out");
    bench.says("1 takes what is there now");
    bench.says("Fly on Tuesday.");
    bench.says("2 takes what was there before");
    bench.says("Nothing is planned.");
    bench.hides("Enter writes it");
    bench.key(Key::Enter);
    bench.says("Decide first which text to have");
    assert!(!bench.operations().contains(&"changes.apply"));
    bench.press("1");
    bench.says("Taken: what is there now");
    bench.says("Nothing in the file would change.");
    bench.hides("Enter writes it");
    bench.press("u");
    bench.says("2 takes what was there before");
    bench.press("2");
    bench.says("Taken: what was there before");
    bench.says("- Fly on Tuesday.");
    bench.says("+ Nothing is planned.");
    bench.says("Enter writes it");
    bench.key(Key::Esc);
    assert!(!bench.operations().contains(&"changes.apply"));
}

#[test]
fn what_is_new_moves_on_only_when_somebody_says_they_saw_it() {
    let mut bench = Bench::showing("news", LineageTarget::news());
    bench.says("What changed since 2026-12-20");
    bench.says("2 changes");
    // It starts where somebody left off.
    assert!(bench.picked().starts_with("git:232a7d40"));
    bench.says("notes.md: changed");
    bench.says("plan.md: changed");
    bench.press("p");
    bench.says("A file's own history takes a change out. h opens it.");
    assert_eq!(bench.operations(), ["changes.since"]);
    let no = bench.agent(actions::SEEN, None).expect("told no");
    assert!(no.contains("HumanOnly"), "{no}");
    assert_eq!(bench.operations(), ["changes.since"]);
    bench.press("m");
    assert_eq!(bench.operations(), ["changes.seen", "changes.since"]);
    bench.says("All of this was seen.");
    // Of several files one is picked, and its history is another pane.
    bench.press("h");
    bench.says("The files it changed");
    bench.press("j");
    bench.owner.set = "plan";
    bench.key(Key::Enter);
    bench.says("How plan.md got here");
}

#[test]
fn what_theo_is_told_is_what_is_on_show_and_nothing_is_sent() {
    let mut bench = walk();
    at(&mut bench, "walk: time 14:00 \u{2192} 15:00");
    bench.press("p");
    bench.press("t");
    bench.says("was added to the message to Theo. Nothing was sent.");
    let drafted = bench.drafted.borrow();
    let [it] = &drafted[..] else {
        panic!("{drafted:?}");
    };
    assert_eq!(it.path, "walk.json");
    let told = it.excerpt.as_deref().expect("what it says");
    for what in [
        "How walk.json got here",
        "Without \"walk: time 14:00 \u{2192} 15:00\"",
        "poster time: 15:00 \u{2192} 14:00.",
        "sent-12: it said time 15:00, and draft would say 14:00.",
        "Nothing was changed, written or sent.",
    ] {
        assert!(told.contains(what), "{what:?} is not in\n{told}");
    }
    assert!(!it.excerpt_cut);
}

#[test]
fn an_agent_does_what_a_person_may_look_at_and_is_told_no_in_words() {
    let mut bench = walk();
    assert_eq!(bench.agent(actions::PICK, Some("e2")), None);
    assert_eq!(bench.picked(), "e2");
    let no = bench.agent(actions::PICK, Some("e99")).expect("told no");
    assert!(no.contains("There is no such change"), "{no}");
    assert_eq!(bench.agent(actions::WITHOUT, Some("e3")), None);
    bench.says("draft time: 15:00 \u{2192} 14:00.");
    let no = bench.agent(actions::WITHOUT, Some("e3, e99"));
    assert!(no.expect("told no").contains("no such change"));
    // What it reads is all of it, with what it can do from there.
    let nodes = bench.nodes();
    let over = nodes.iter().find(|it| it.id.as_str().ends_with("over"));
    let text = over.expect("the preview").text.clone().unwrap_or_default();
    assert!(text.contains("sent-12"), "{text}");
}

#[test]
fn what_is_shown_is_not_changed_under_whoever_reads_it() {
    let mut bench = notes();
    at(&mut bench, "Write the notes");
    let asked = bench.log.len();
    bench.written("plan.md");
    bench.hides("Not up to date");
    bench.written("notes.md");
    bench.serve();
    bench.says("Not up to date  How notes.md got here");
    bench.says("Something was written since this was read. r reads it again.");
    assert_eq!(bench.log.len(), asked);
    let before = bench.picked();
    bench.strike(Key::Char('r'));
    // Nobody answers: what is known stays, and is said to be old.
    let sent = bench.one();
    let reason = "The host went away.".to_owned();
    bench.reply(&sent, Outcome::Failed { reason }, None);
    bench.says("Not up to date");
    bench.says("The host went away. Enter tries again.");
    bench.says("Write the notes");
    bench.key(Key::Enter);
    bench.hides("Not up to date");
    assert_eq!(bench.picked(), before);
    // The owner says no: nothing that was known is shown any longer.
    bench.strike(Key::Char('r'));
    let sent = bench.one();
    bench.refuse(&sent, "not_owned_here", "That is not yours to read.");
    bench.says("That is not yours to read.");
    bench.hides("Write the notes");
    let nodes = bench.nodes();
    let told = nodes.iter().any(|it| {
        let text = it.text.as_deref().unwrap_or_default();
        it.name.contains("Write the notes") || text.contains("Write the notes")
    });
    assert!(!told, "{nodes:?}");
    bench.key(Key::Enter);
    bench.says("Write the notes");
}

#[test]
fn a_pane_that_is_opened_again_is_where_it_was() {
    let mut bench = walk();
    at(&mut bench, "poster: ink teal, time 14:00");
    bench.press("x");
    let id = bench.pane();
    let state = bench.m.panel(&id).expect("mounted").serialize();
    let restored = theorem_workbench_lineage::LineagePanel::restore(&state);
    assert_eq!(restored.serialize(), state);
    assert_eq!(state["pick"], "e2");
    // Nothing of the history itself is in a layout.
    let state = state.to_string();
    assert!(
        !state.contains("teal") && !state.contains("14:00"),
        "{state}"
    );
}

#[test]
fn every_size_draws_inside_itself() {
    let mut bench = walk();
    at(&mut bench, "walk: time 14:00 \u{2192} 15:00");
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
            (99, 14),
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
                assert!(first.contains("How walk.json"), "{cols}x{rows}: {first:?}");
            }
        }
    };
    check(&bench);
    for keys in ["g", "d", "i", "p"] {
        bench.press(keys);
        check(&bench);
        bench.key(Key::Esc);
    }
    bench.key(Key::Enter);
    check(&bench);
}

#[test]
fn a_small_pane_shows_the_changes_and_says_the_rest_in_the_details() {
    let mut bench = Bench::sized(80, 24, "notes", LineageTarget::file("notes.md"));
    bench.serve();
    let text = bench.text();
    for what in ["Write the notes", "Not committed"] {
        assert!(text.contains(what), "{text}");
    }
    at(&mut bench, "Say it is the closest of all");
    bench.key(Key::Enter);
    bench.says("From a commit");
    bench.key(Key::End);
    bench.says("Can it be made again");
    bench.key(Key::Esc);
    bench.says("Write the notes");
}

#[test]
fn control_characters_of_a_history_are_shown_and_not_obeyed() {
    let mut bench = walk();
    bench.press("r");
    let asked = {
        bench.strike(Key::Char('r'));
        bench.one()
    };
    let mut answer = bench
        .owner
        .answer("changes.of", &question(&asked.body).expect("one").1)
        .expect("recorded");
    answer["changes"][0]["title"] = json!("a\u{1b}]52;c;aGk=\u{7}b\u{1b}[2J");
    answer["title"] = json!("w\u{1b}[31m");
    bench.reply(&asked, Outcome::Accepted, payload("changes.of", answer));
    bench.key(Key::Home);
    let nodes = bench.nodes().into_iter();
    let said = nodes.map(|it| format!("{} {}", it.name, it.text.unwrap_or_default()));
    let said = said.collect::<String>() + &bench.text();
    let bad = |c: char| c.is_control() && c != '\n';
    assert!(!said.contains(bad), "{said:?}");
    assert!(said.contains("]52;c;aGk="), "{said:?}");
}
