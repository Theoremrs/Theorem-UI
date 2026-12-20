//! The orbit pane in a real root: opened as a conversation or the command list would,
//! answered as an owner would, drawn, and driven by keys, pointer and actions.

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use theorem_workbench_core::builtin;
use theorem_workbench_core::completion::{
    Completion, CompletionPayload, Outcome, StudioRuns, StudioTransformations,
};
use theorem_workbench_core::effect::{
    Effect, EffectBody, StudioChange, StudioTransformationApply, StudioTransformationList,
    StudioTransformationPreview, StudioTransformationRef, StudioTransformationSave,
};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, ResourceRef};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::msg::DockMsg;
use theorem_workbench_core::registry::{ActionIntent, Capabilities, Registry};
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::studio::{
    StudioCase, StudioChanged, StudioLifetime, StudioNews, StudioParent, StudioPreview,
    StudioQuantity, StudioReceipt, StudioRun, StudioTransformation,
};
use theorem_workbench_core::{Model, Msg, PanelFactories, Theme, ViewCtx, semantics, update};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, PanelId, Preset};
use theorem_workbench_studio::{ORBIT_KIND, orbit_actions as actions};

const CASES: [(&str, f64, &str, &str); 5] = [
    ("O-01", 0.00, "1.000000", "1.000000"),
    ("O-02", 0.18, "0.820000", "1.180000"),
    ("O-03", 0.36, "0.640000", "1.360000"),
    ("O-04", 0.54, "0.460000", "1.540000"),
    ("O-05", 0.72, "0.280000", "1.720000"),
];

fn run(id: &str, step: u64) -> StudioRun {
    StudioRun {
        id: id.into(),
        title: "Five orbits".into(),
        revision: 1,
        solver: "kepler/1".into(),
        tolerance_au: 1e-9,
        step_days: 0.25,
        steps_per_second: 120,
        step,
        playing: false,
        lifetime: StudioLifetime::Kept,
        parent: None,
        by: None,
        cases: CASES
            .iter()
            .map(|(name, eccentricity, ..)| StudioCase {
                name: (*name).into(),
                semimajor_axis_au: 1.0,
                eccentricity: *eccentricity,
                period_days: 365.25,
                masses: [0.6, 0.4],
            })
            .collect(),
    }
}

fn registry() -> Registry {
    let mut registry = builtin::registry();
    theorem_workbench_studio::extend_registry(&mut registry).expect("once");
    theorem_workbench_studio::extend_registry_with_orbit(&mut registry).expect("once");
    registry
}

/// A workbench with the orbit open in it, and what it has asked for.
struct Bench {
    m: Model,
    asked: Vec<Effect>,
    /// How often a pane asked for the names of the saved transformations, which
    /// it does by itself for the command list.
    names: usize,
}

impl Bench {
    fn sized(cols: u16, rows: u16) -> Self {
        let registry = registry();
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let mut factories = PanelFactories::new();
        theorem_workbench_studio::register(&mut factories);
        theorem_workbench_studio::register_orbit(&mut factories);
        let dock = Dock::from_preset(DockConfig::default(), Preset::Default).0;
        let mut bench = Self {
            m: Model::new(
                registry,
                factories,
                keys,
                Capabilities::of(["studio.run.open"]),
                dock,
            ),
            asked: vec![],
            names: 0,
        };
        bench.tell(Msg::Resize {
            area: Rect::new(0, 0, cols, rows),
            metrics: CellMetrics::new(8.0, 16.0),
        });
        bench.tell(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: None,
        }));
        bench.act(actions::OPEN);
        bench
    }

    /// Open and answered with `run`.
    fn showing(run: StudioRun) -> Self {
        let mut bench = Self::sized(160, 48);
        bench.answer(CompletionPayload::StudioRun(run));
        bench
    }

    fn tell(&mut self, msg: Msg) {
        self.asked.extend(update(&mut self.m, msg));
        self.asked.extend(update(&mut self.m, Msg::Tick));
        let quiet = EffectBody::StudioTransformationList(StudioTransformationList::default());
        let before = self.asked.len();
        self.asked.retain(|asked| asked.body != quiet);
        self.names += before - self.asked.len();
    }

    fn act(&mut self, id: &str) {
        self.tell(Msg::Action {
            id: ActionId::new(id),
            actor: Actor::Human,
        });
    }

    fn press(&mut self, keys: &str) {
        for c in keys.chars() {
            self.key(Key::Char(c));
        }
    }

    fn key(&mut self, key: Key) {
        self.tell(Msg::Key(KeyInput::new(key, Mods::NONE)));
    }

    /// What the pane last asked its owner for; asked once, told once.
    fn last(&mut self) -> Effect {
        let asked = std::mem::take(&mut self.asked);
        let mut studio = asked
            .into_iter()
            .filter(|e| matches!(e.resource, ResourceRef::Studio { .. }));
        let one = studio.next().expect("the pane asked for something");
        assert!(studio.next().is_none(), "and for one thing only");
        one
    }

    fn reply(&mut self, outcome: Outcome, payload: Option<CompletionPayload>) -> EffectBody {
        let asked = self.last();
        let mut done = Completion::new(asked.id, asked.resource.clone(), outcome);
        done.payload = payload;
        self.tell(Msg::Completion(done));
        asked.body
    }

    fn answer(&mut self, payload: CompletionPayload) -> EffectBody {
        self.reply(Outcome::Accepted, Some(payload))
    }

    fn refuse(&mut self, reason: &str) -> EffectBody {
        let (code, reason) = ("no".to_owned(), reason.to_owned());
        self.reply(Outcome::Refused { code, reason }, None)
    }

    fn push(&mut self, run: StudioRun) {
        let resource = resource(&run.id);
        self.hear(resource, StudioNews::Now { run: Box::new(run) });
    }

    fn hear(&mut self, resource: ResourceRef, news: StudioNews) {
        self.tell(Msg::Host(HostMessage::StudioRun { resource, news }));
    }

    fn panes(&self) -> Vec<PanelInstanceId> {
        self.m
            .panel_ids()
            .filter(|(_, kind)| kind.as_str() == ORBIT_KIND)
            .map(|(id, _)| id.clone())
            .collect()
    }

    fn pane(&self) -> PanelInstanceId {
        self.panes().first().expect("the orbit is open").clone()
    }

    fn body(&self, id: &PanelInstanceId) -> Rect {
        let frame = self.m.frame().expect("laid out");
        let shows = |active: &PanelId| active.0 == id.0;
        let group = (frame.groups.iter()).find(|g| g.active.as_ref().is_some_and(shows));
        group.expect("the pane is in view").body
    }

    fn rows_of(&self, id: &PanelInstanceId, area: Rect) -> Vec<String> {
        let theme = Theme::default();
        let workspace = Default::default();
        let mut buf = Buffer::empty(area);
        let cx = ViewCtx::new(&theme, &workspace);
        self.m.panel(id).expect("mounted").view(area, &mut buf, &cx);
        (0..area.height)
            .map(|y| {
                (0..area.width)
                    .map(|x| buf[(area.x + x, area.y + y)].symbol())
                    .collect::<String>()
            })
            .collect()
    }

    fn rows(&self) -> Vec<String> {
        let id = self.pane();
        self.rows_of(&id, self.body(&id))
    }

    fn text(&self) -> String {
        self.rows().join("\n")
    }

    fn says(&self, what: &str) {
        let text = self.text();
        assert!(text.contains(what), "expected {what:?} in\n{text}");
    }

    fn nodes(&self) -> Vec<Node> {
        semantics(&self.m).nodes
    }

    fn node(&self, end: &str) -> Node {
        let nodes = self.nodes();
        let found = nodes.iter().find(|n| n.id.as_str().ends_with(end));
        found.unwrap_or_else(|| panic!("no node {end}")).clone()
    }
}

fn resource(run: &str) -> ResourceRef {
    ResourceRef::Studio {
        workspace: "w".into(),
        view: theorem_workbench_core::studio::view_of(run),
    }
}

fn braille(text: &str) -> bool {
    text.chars().any(|c| ('\u{2801}'..='\u{28ff}').contains(&c))
}

#[test]
fn the_orbit_is_a_kind_of_its_own_and_takes_no_global_key() {
    let registry = registry();
    let orbit = registry
        .get(&theorem_workbench_core::ids::PanelKind::new(ORBIT_KIND))
        .expect("registered");
    assert!(orbit.actions.iter().all(|a| a.default_key.is_none()));
    let destroys: Vec<_> = orbit
        .actions
        .iter()
        .filter(|a| a.intent == ActionIntent::Destroy)
        .map(|a| (a.id.as_str(), a.human_only))
        .collect();
    assert_eq!(destroys, [(actions::FORGET, true), (actions::END, true)]);
}

#[test]
fn it_asks_for_the_workspaces_run_and_shows_all_five_cases() {
    let mut bench = Bench::sized(160, 48);
    bench.says("Opening the run");
    let EffectBody::StudioRunOpen(asked) =
        bench.answer(CompletionPayload::StudioRun(run("orbits", 0)))
    else {
        panic!("it opens a run")
    };
    assert_eq!(asked.run, "orbits");
    let text = bench.text();
    for (name, _, closest, farthest) in CASES {
        let row = text
            .lines()
            .find(|l| l.contains(name) && l.contains("365.25"))
            .unwrap_or_else(|| panic!("no row for {name} in\n{text}"));
        // At the first step every case is at its closest.
        let values: Vec<_> = row.split_whitespace().filter(|w| *w != ">").collect();
        assert_eq!(
            values,
            [name, closest, closest, farthest, "365.25"],
            "{name}"
        );
    }
    assert!(braille(&text), "and a picture:\n{text}");
    assert_eq!(
        text.matches('\u{25cf}').count(),
        6,
        "five primaries and the key"
    );
    bench.says("Kept until you end it");
    bench.says("Paused  day 0.00  step 0");
}

#[test]
fn half_a_period_on_every_case_is_at_its_farthest() {
    let bench = Bench::showing(run("orbits", 365 * 2 + 1));
    let text = bench.text();
    for (name, _, _, farthest) in CASES {
        let row = text
            .lines()
            .find(|l| l.contains(name) && l.contains("365.25"))
            .expect("a row");
        // 182.75 days is an eighth of a day past the far point.
        let apart: f64 = row
            .split_whitespace()
            .find_map(|w| w.contains('.').then(|| w.parse().ok()).flatten())
            .expect("a distance");
        let far: f64 = farthest.parse().expect("a number");
        assert!((apart - far).abs() < 1e-5, "{name}: {apart} and {far}");
    }
}

#[test]
fn without_braille_the_numbers_are_the_same() {
    let mut bench = Bench::showing(run("orbits", 300));
    let with = bench.text();
    bench.press("v");
    let without = bench.text();
    assert!(braille(&with) && !braille(&without), "{without}");
    assert!(without.is_ascii(), "nothing a plain font lacks:\n{without}");
    let table = |text: &str| -> Vec<String> {
        text.lines()
            .filter(|l| l.contains("365.25") || l.contains("from the centre"))
            .map(|l| {
                let words = l.split_whitespace();
                words
                    .filter(|w| w.is_ascii() && *w != ">")
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .map(|l| l.trim_start_matches('>').trim().to_owned())
            .collect()
    };
    assert_eq!(table(&with).len(), 7);
    let clean = |rows: Vec<String>| -> Vec<String> {
        // The key's mark is glued to the picked body's arrow.
        rows.iter()
            .map(|r| r.replace('>', "").trim().to_owned())
            .collect()
    };
    assert_eq!(clean(table(&with)), clean(table(&without)));
}

#[test]
fn the_clock_is_the_runs_and_the_camera_is_the_panes() {
    let mut bench = Bench::showing(run("orbits", 40));
    let before = bench.text();
    for key in [Key::Left, Key::Left, Key::Up, Key::Char('+')] {
        bench.key(key);
    }
    assert_ne!(bench.text(), before, "the picture turned");
    assert!(bench.asked.is_empty(), "and nobody was asked anything");
    let numbers = |text: &str| -> Vec<String> {
        text.lines()
            .filter(|l| !braille(l))
            .map(str::to_owned)
            .collect::<Vec<_>>()
            .into_iter()
            .filter(|l| l.contains("AU") || l.contains("365.25"))
            .collect()
    };
    assert_eq!(
        numbers(&bench.text()),
        numbers(&before),
        "nor any number changed"
    );
    bench.press("h");
    assert_eq!(bench.text(), before, "back where it began");

    // Play, pause, step and reset are the owner's to do.
    for (key, change) in [
        (' ', StudioChange::Play),
        ('s', StudioChange::Step),
        ('r', StudioChange::Reset),
    ] {
        bench.press(&key.to_string());
        let now = bench.text();
        assert!(
            now.contains("step 40"),
            "nothing is claimed before it is so"
        );
        let mut then = run("orbits", 40);
        then.revision = 2;
        let EffectBody::StudioRunControl(asked) = bench.answer(CompletionPayload::StudioRun(then))
        else {
            panic!("{key} asks for a change")
        };
        assert_eq!((asked.run.as_str(), asked.change), ("orbits", change));
    }
}

#[test]
fn an_older_state_never_replaces_a_newer_one() {
    let mut bench = Bench::showing(run("orbits", 40));
    bench.push(run("orbits", 60));
    bench.says("step 60");
    bench.push(run("orbits", 50));
    bench.says("step 60");
    // A reset goes back, and says so by its revision.
    let mut reset = run("orbits", 0);
    reset.revision = 2;
    bench.push(reset);
    bench.says("step 0");
    bench.push(run("orbits", 61));
    bench.says("step 0");
}

#[test]
fn looking_back_is_not_the_runs_clock() {
    let mut playing = run("orbits", 1000);
    playing.playing = true;
    let mut bench = Bench::showing(playing.clone());
    bench.says("Playing  day 250.00  step 1000");
    bench.press("[[");
    bench.says("Looking back at day 249.50, step 998. The run goes on at day 250.00");
    playing.step = 1100;
    bench.push(playing.clone());
    bench.says("Looking back at day 249.50, step 998. The run goes on at day 275.00");
    let row = |b: &Bench| b.rows().iter().find(|r| r.contains("O-05")).cloned();
    let then = row(&bench);
    bench.press("{");
    bench.says("step 852");
    bench.press("}");
    assert_eq!(row(&bench), then, "the same moment has the same state");
    assert!(bench.asked.is_empty(), "the owner heard nothing of it");
    bench.key(Key::Esc);
    bench.says("Playing  day 275.00  step 1100");
    // Forward never runs past now.
    bench.press("]");
    bench.says("Playing  day 275.00  step 1100");
    // A control is about now.
    bench.press("[ ");
    bench.says("Playing  day 275.00  step 1100");
    let EffectBody::StudioRunControl(asked) = bench.last().body else {
        panic!("a change")
    };
    assert_eq!(asked.change, StudioChange::Pause);
}

#[test]
fn picking_a_case_and_a_body_shows_its_values() {
    let mut bench = Bench::showing(run("orbits", 0));
    let values = |b: &Bench| -> Vec<String> {
        let rows = b.rows();
        rows.into_iter()
            .filter(|r| r.contains("from the centre"))
            .collect()
    };
    let first = values(&bench);
    assert!(first[0].contains("Primary   0.400000 AU"), "{first:?}");
    assert!(first[1].contains("Companion 0.600000 AU"), "{first:?}");
    assert!(
        first[1].trim_start().starts_with('>'),
        "the companion is picked: {first:?}"
    );
    bench.press("5o");
    let fifth = values(&bench);
    // 0.28 apart, shared four to six.
    assert!(fifth[0].contains("0.112000 AU"), "{fifth:?}");
    assert!(fifth[1].contains("0.168000 AU"), "{fifth:?}");
    assert!(fifth[0].trim_start().starts_with('>'), "{fifth:?}");
    bench.press("9");
    assert_eq!(values(&bench), fifth, "there is no ninth case");
    let picked = bench.node("case/4");
    assert!(picked.state.selected && picked.name.contains("closest 0.280000 AU"));
}

#[test]
fn a_branch_is_a_new_run_in_a_view_of_its_own() {
    let mut bench = Bench::showing(run("orbits", 77));
    bench.press("4b");
    bench.says("New eccentricity for O-04:");
    assert!(bench.node("eccentricity").role == Role::TextBox);
    // It begins with the value there is, picked to be typed over.
    bench.press("1.2");
    bench.key(Key::Enter);
    bench.says("An eccentricity is a number from 0 to below 1.");
    assert!(bench.asked.is_empty());
    for _ in 0..3 {
        bench.key(Key::Backspace);
    }
    bench.press("0.6");
    bench.key(Key::Enter);
    let mut branch = run("b1", 77);
    branch.title = "O-04 at e 0.60".into();
    branch.parent = Some(StudioParent {
        run: "orbits".into(),
        step: 77,
    });
    branch.cases[3].eccentricity = 0.6;
    let EffectBody::StudioRunBranch(asked) =
        bench.answer(CompletionPayload::StudioRun(branch.clone()))
    else {
        panic!("a branch")
    };
    assert_eq!(
        (asked.run.as_str(), asked.case.as_str(), asked.eccentricity),
        ("orbits", "O-04", 0.6)
    );
    assert_eq!(bench.panes().len(), 2, "its own pane");
    let EffectBody::StudioRunOpen(opened) = bench.answer(CompletionPayload::StudioRun(branch))
    else {
        panic!("the new pane opens its run")
    };
    assert_eq!(opened.run, "b1");
}

#[test]
fn a_branch_never_takes_the_keyboard_from_someone_who_left() {
    let mut bench = Bench::showing(run("orbits", 77));
    bench.press("b0.6");
    bench.key(Key::Enter);
    let asked = bench.last();
    bench.act("studio.open");
    let mut done = Completion::new(asked.id, asked.resource.clone(), Outcome::Accepted);
    done.payload = Some(CompletionPayload::StudioRun(run("b1", 77)));
    bench.tell(Msg::Completion(done));
    assert_eq!(bench.panes().len(), 1);
}

#[test]
fn runs_are_listed_opened_compared_and_ended() {
    let mut other = run("b1", 200);
    other.title = "O-04 at e 0.60".into();
    other.cases[3].eccentricity = 0.6;
    let runs = StudioRuns {
        runs: vec![run("orbits", 0), other],
        unreadable: vec![],
    };
    let mut bench = Bench::showing(run("orbits", 0));
    bench.press("l");
    bench.says("Reading the runs");
    assert!(matches!(
        bench.answer(CompletionPayload::StudioRuns(runs.clone())),
        EffectBody::StudioRunList
    ));
    bench.says("Five orbits  paused at day 0.00  shown here");
    bench.says("O-04 at e 0.60  paused at day 50.00");

    // Compared on the same day, whatever day the other run is at.
    bench.press("jc");
    bench.says("In the other");
    let row = bench
        .rows()
        .into_iter()
        .find(|r| r.contains("O-04") && r.contains("365.25"));
    let row = row.expect("the changed case");
    assert!(
        row.contains("0.400000") && row.contains("+0.060000"),
        "{row}"
    );
    bench.press("c");
    assert!(!bench.text().contains("In the other"));

    // Ending asks first.
    bench.press("l");
    bench.answer(CompletionPayload::StudioRuns(runs.clone()));
    bench.press("jx");
    bench.says("End \"O-04 at e 0.60\" for good? y ends it, n keeps it");
    bench.press("n");
    assert!(bench.asked.is_empty());
    bench.press("xy");
    let EffectBody::StudioRunEnd(ended) = bench.answer(CompletionPayload::StudioRuns(StudioRuns {
        runs: vec![run("orbits", 0)],
        unreadable: vec!["run-1f".into()],
    })) else {
        panic!("it ends")
    };
    assert_eq!(ended.run, "b1");
    assert!(!bench.text().contains("O-04 at e 0.60"));
    bench.says("Not listed, because their files cannot be used: run-1f");

    // Opening one leaves this pane as it is.
    bench.key(Key::Esc);
    bench.press("l");
    bench.answer(CompletionPayload::StudioRuns(runs));
    bench.press("j");
    bench.key(Key::Enter);
    assert_eq!(bench.panes().len(), 2);
}

#[test]
fn another_view_shows_the_same_run_through_its_own_camera() {
    let mut bench = Bench::showing(run("orbits", 30));
    bench.press("t");
    assert_eq!(bench.panes().len(), 2);
    bench.answer(CompletionPayload::StudioRun(run("orbits", 30)));
    let area = Rect::new(0, 0, 120, 40);
    let both = |b: &Bench| -> Vec<Vec<String>> {
        b.panes().iter().map(|id| b.rows_of(id, area)).collect()
    };
    let views = both(&bench);
    assert_eq!(views[0], views[1]);
    bench.key(Key::Right);
    let views = both(&bench);
    assert_ne!(views[0], views[1], "one camera moved");
    // One message moves both on, to the same numbers.
    bench.push(run("orbits", 90));
    let numbers = |rows: &[String]| -> Vec<String> {
        rows.iter()
            .filter(|r| r.contains("365.25") || r.contains("step"))
            .cloned()
            .collect()
    };
    let views = both(&bench);
    assert_eq!(numbers(&views[0]), numbers(&views[1]));
    assert!(views[0][0].contains("step 90"));
}

#[test]
fn closing_a_view_leaves_the_run_alone() {
    let mut bench = Bench::showing(run("orbits", 30));
    bench.press("t");
    bench.answer(CompletionPayload::StudioRun(run("orbits", 30)));
    let close = |b: &mut Bench| {
        let id = b.panes()[0].clone();
        b.tell(Msg::Dock(DockMsg::ClosePanel(id)));
    };
    close(&mut bench);
    assert!(bench.asked.is_empty(), "the other view still shows it");
    close(&mut bench);
    let EffectBody::StudioRunLeave(left) = bench.last().body else {
        panic!("the last view says it is gone, and no more than that")
    };
    assert_eq!(left.run, "orbits");
}

#[test]
fn a_refusal_is_said_and_can_be_tried_again() {
    let mut bench = Bench::sized(160, 48);
    bench.refuse("This workbench keeps no runs.");
    bench.says("This workbench keeps no runs. Press Enter to try again.");
    assert_eq!(bench.node("state").role, Role::Alert);
    bench.key(Key::Enter);
    bench.answer(CompletionPayload::StudioRun(run("orbits", 3)));
    bench.says("step 3");
    bench.press("s");
    bench.refuse("The run's file could not be written.");
    bench.says("The run's file could not be written.");
    bench.says("step 3");

    // Ended somewhere else.
    bench.hear(resource("orbits"), StudioNews::Ended);
    bench.says("This run was ended. Press Enter to try again.");

    // No key is offered that needs a run, and the way to another one is.
    assert!(!bench.text().contains("play or pause"));
    bench.says("l the runs that are here");
    bench.press("l");
    bench.answer(CompletionPayload::StudioRuns(StudioRuns {
        runs: vec![run("b1", 12)],
        unreadable: vec![],
    }));
    bench.says("paused at day");
    bench.key(Key::Enter);
    assert_eq!(bench.panes().len(), 2);
}

#[test]
fn a_run_that_cannot_be_read_is_not_shown_as_if_it_went_on() {
    let mut playing = run("orbits", 400);
    playing.playing = true;
    let mut bench = Bench::showing(playing.clone());
    bench.says("Playing  day 100.00  step 400");
    let reason = "The workspace host does not answer.".to_owned();
    bench.hear(resource("orbits"), StudioNews::Lost { reason });
    bench.says("Not up to date: The workspace host does not answer.");
    bench.says("Last seen at day 100.00, step 400");
    assert!(!bench.text().contains("Playing"));
    assert!(braille(&bench.text()), "how it was stays in view");
    // It answers again, with a step the pane had already been told of.
    bench.push(StudioRun {
        step: 399,
        ..playing
    });
    bench.says("Playing  day 100.00  step 400");
}

#[test]
fn a_run_that_will_not_be_kept_says_so() {
    let mut short = run("orbits", 0);
    short.lifetime = StudioLifetime::Session;
    let bench = Bench::showing(short);
    bench.says("Not kept: it ends when Theorem closes");
    let root = bench.node("state");
    assert_eq!(root.text.as_deref(), Some("Paused  day 0.00  step 0"));
}

#[test]
fn a_display_that_falls_behind_says_so_and_skips_to_now() {
    let mut now = run("orbits", 0);
    now.playing = true;
    let mut bench = Bench::showing(now.clone());
    bench.text();
    for step in [8, 16, 24] {
        now.step = step;
        bench.push(now.clone());
        assert!(!bench.text().contains("Slow display"), "in time");
    }
    for step in [100, 190] {
        now.step = step;
        bench.push(now.clone());
        bench.text();
    }
    now.step = 280;
    bench.push(now.clone());
    bench.says("Slow display: one step in 90 is drawn");
    bench.says("step 280");
    for step in [288, 296] {
        now.step = step;
        bench.push(now.clone());
        bench.text();
    }
    assert!(!bench.text().contains("Slow display"), "it caught up");
}

#[test]
fn less_motion_is_a_picture_a_second() {
    let mut now = run("orbits", 130);
    now.playing = true;
    let mut bench = Bench::showing(now.clone());
    bench.tell(Msg::ReducedMotion(true));
    bench.says("step 120");
    now.step = 239;
    bench.push(now.clone());
    bench.says("step 120");
    now.step = 240;
    bench.push(now.clone());
    bench.says("step 240");
    // Stopped, it is exactly where it stopped.
    now.step = 250;
    now.revision = 2;
    now.playing = false;
    bench.push(now);
    bench.says("step 250");
}

#[test]
fn a_reader_is_not_told_every_step() {
    let mut now = run("orbits", 600);
    now.playing = true;
    let mut bench = Bench::showing(now.clone());
    let state = bench.node("state");
    let values = bench.node("values");
    assert_eq!(state.text.as_deref(), Some("Playing"));
    assert!(
        values
            .text
            .as_deref()
            .is_some_and(|t| t.starts_with("Day 150.00."))
    );
    now.step = 630;
    bench.push(now.clone());
    assert_eq!(bench.node("state").text, state.text);
    assert_eq!(
        bench.node("values").text,
        values.text,
        "a quarter second later"
    );
    now.step = 660;
    bench.push(now);
    assert_ne!(bench.node("values").text, values.text);
}

#[test]
fn an_agent_is_told_why_and_may_not_end_a_run() {
    let mut bench = Bench::showing(run("orbits", 5));
    let agent = Actor::Agent { run_id: "r".into() };
    let mut act = |id: &str, input: Option<&str>| {
        let args = theorem_workbench_core::agent::ActionArgs {
            input: input.map(str::to_owned),
            option: None,
        };
        while bench.m.take_notice().is_some() {}
        bench.tell(Msg::ActionWith {
            id: ActionId::new(id),
            actor: agent.clone(),
            panel: None,
            args,
        });
        bench.m.take_notice().map(|notice| format!("{notice:?}"))
    };
    assert!(
        act(actions::END, None).is_some(),
        "only a person ends a run"
    );
    let why = act(actions::BRANCH, None).expect("refused");
    assert!(why.contains("eccentricity"), "{why}");
    assert!(act(actions::BRANCH, Some("0.61")).is_none());
    let effect = bench.last();
    assert_eq!(effect.actor, agent);
    let EffectBody::StudioRunBranch(asked) = effect.body else {
        panic!("a branch")
    };
    assert_eq!(asked.eccentricity, 0.61);
}

#[test]
fn every_size_draws_inside_itself() {
    let mut bench = Bench::showing(run("orbits", 100));
    for list in [false, true] {
        for (cols, rows) in [
            (1, 1),
            (5, 3),
            (24, 6),
            (40, 12),
            (80, 21),
            (120, 33),
            (180, 45),
        ] {
            let id = bench.pane();
            let rows = bench.rows_of(&id, Rect::new(0, 0, cols, rows));
            if cols >= 24 {
                assert!(rows[0].contains("Paused"), "{rows:?}");
            }
        }
        if !list {
            bench.press("l");
            bench.answer(CompletionPayload::StudioRuns(StudioRuns {
                runs: (0..40).map(|n| run(&format!("r{n}"), n)).collect(),
                unreadable: vec![],
            }));
        }
    }
    // In a small pane one case is shown large instead of five too small.
    bench.key(Key::Esc);
    let id = bench.pane();
    let small = bench.rows_of(&id, Rect::new(0, 0, 40, 21)).join("\n");
    assert!(braille(&small), "{small}");
    assert_eq!(small.matches(" e 0.").count(), 1, "{small}");
}

/// What "Rounder" does: O-04 from 0.54 to 0.6.
fn rounder(unfit: &[&str]) -> StudioTransformation {
    StudioTransformation {
        id: "t1".into(),
        name: "Rounder".into(),
        changes: vec![StudioChanged {
            case: "O-04".into(),
            what: StudioQuantity::Eccentricity,
            from: 0.54,
            to: 0.6,
        }],
        fallback: "Changes O-04's eccentricity from 0.54 to 0.6.".into(),
        unfit: unfit.iter().map(|why| (*why).to_owned()).collect(),
    }
}

fn known(transformations: Vec<StudioTransformation>) -> CompletionPayload {
    CompletionPayload::StudioTransformations(StudioTransformations {
        transformations,
        unreadable: vec![],
    })
}

/// What the owner says `of` would be after [`rounder`].
fn previewed(of: &StudioRun, unmet: &[&str]) -> CompletionPayload {
    let transformation = rounder(&[]);
    let mut run = of.clone();
    run.id = "preview".into();
    run.title = format!("Rounder on {}", of.title);
    run.cases[3].eccentricity = 0.6;
    run.by = Some(StudioReceipt {
        transformation: "t1".into(),
        name: "Rounder".into(),
        changes: transformation.changes.clone(),
    });
    run.parent = Some(StudioParent {
        run: of.id.clone(),
        step: of.step,
    });
    CompletionPayload::StudioPreview(Box::new(StudioPreview {
        transformation,
        run,
        unmet: unmet.iter().map(|why| (*why).to_owned()).collect(),
    }))
}

#[test]
fn what_two_runs_differ_in_is_saved_under_a_name() {
    let mut branch = run("b1", 0);
    branch.cases[3].eccentricity = 0.6;
    let mut bench = Bench::showing(branch.clone());
    // Nothing is compared with, and this run was made from no other.
    bench.press("S");
    bench.says("Nothing to save yet. Press l, pick a run and press c");
    assert!(bench.asked.is_empty());

    bench.press("l");
    bench.answer(CompletionPayload::StudioRuns(StudioRuns {
        runs: vec![run("r7", 0)],
        unreadable: vec![],
    }));
    bench.press("c");
    bench.says("S to save what differs");
    bench.press("S");
    bench.says("Save what this run has different as:");
    assert!(bench.node("name").role == Role::TextBox);
    bench.key(Key::Enter);
    bench.says("It needs a name.");
    bench.press("Rounder");
    bench.key(Key::Enter);
    assert_eq!(
        bench.answer(known(vec![rounder(&[])])),
        EffectBody::StudioTransformationSave(StudioTransformationSave {
            // From the one compared with to the one shown.
            from: "r7".into(),
            to: "orbits".into(),
            name: "Rounder".into(),
        })
    );
    bench.says("Saved as \"Rounder\". Press u on another run to use it there.");
}

#[test]
fn a_run_made_from_another_is_compared_with_it_and_saved_against_it() {
    let mut branch = run("orbits", 0);
    branch.parent = Some(StudioParent {
        run: "r7".into(),
        step: 0,
    });
    let mut bench = Bench::showing(branch);
    bench.press("c");
    assert_eq!(
        bench.answer(CompletionPayload::StudioRuns(StudioRuns {
            runs: vec![run("orbits", 0), run("r7", 0)],
            unreadable: vec![],
        })),
        EffectBody::StudioRunList
    );
    bench.says("In the other");
    bench.press("c");
    assert!(!bench.text().contains("In the other"));
    bench.press("SSame");
    bench.key(Key::Enter);
    let EffectBody::StudioTransformationSave(saved) =
        bench.refuse("These two runs began the same, so there is nothing to save.")
    else {
        panic!("it saves")
    };
    assert_eq!((saved.from.as_str(), saved.to.as_str()), ("r7", "orbits"));
    bench.says("These two runs began the same, so there is nothing to save.");
    // Its parent may have been ended since.
    bench.press("c");
    bench.answer(CompletionPayload::StudioRuns(StudioRuns {
        runs: vec![run("orbits", 0)],
        unreadable: vec![],
    }));
    bench.says("The run to compare with is not here any more.");
}

#[test]
fn a_saved_transformation_is_previewed_before_a_run_is_made_of_it() {
    let here = run("orbits", 0);
    let mut bench = Bench::showing(here.clone());
    bench.press("u");
    bench.says("Reading the saved transformations");
    let mut other = rounder(&["This run has no orbit called \"P-1\"."]);
    other.id = "t2".into();
    other.name = "Wider P-1".into();
    assert_eq!(
        bench.answer(known(vec![rounder(&[]), other])),
        EffectBody::StudioTransformationList(StudioTransformationList {
            run: Some("orbits".into())
        })
    );
    bench.says("Rounder  O-04's eccentricity 0.54 to 0.6");
    bench.says("Wider P-1  not for this run: This run has no orbit called \"P-1\".");
    // One that does not fit is told why, and asks the owner for nothing.
    bench.press("j");
    bench.key(Key::Enter);
    bench.says("\"Wider P-1\" is not for this run.");
    assert!(bench.asked.is_empty());

    bench.press("k");
    bench.key(Key::Enter);
    let asked = EffectBody::StudioTransformationPreview(StudioTransformationPreview {
        transformation: "t1".into(),
        run: "orbits".into(),
    });
    assert_eq!(bench.answer(previewed(&here, &[])), asked);
    bench.says("\"Rounder\": O-04's eccentricity 0.54 to 0.6");
    bench.says("O-04 closest 0.460000 AU now, 0.400000 AU after it");
    bench.says("After it");
    bench.says("0.460000  0.400000   -0.060000");
    bench.says("A preview: nothing was made  Enter make this run  Esc leave it");
    let said = bench.node("preview").text.expect("in words too");
    assert!(said.ends_with("Nothing was made."), "{said}");
    // The case it changes is the one picked.
    assert!(bench.node("case/3").state.selected);

    // Left, nothing is asked of the owner, and the run is as it was.
    bench.key(Key::Esc);
    bench.says("Left as it is. Nothing was made.");
    assert!(bench.asked.is_empty());
    assert!(!bench.text().contains("After it"));

    // Taken, it makes one run, however often Enter is pressed.
    bench.press("u");
    bench.answer(known(vec![rounder(&[])]));
    bench.key(Key::Enter);
    bench.answer(previewed(&here, &[]));
    bench.key(Key::Enter);
    bench.key(Key::Enter);
    let mut made = run("r8", 0);
    made.title = "Rounder on Five orbits".into();
    made.by = Some(StudioReceipt {
        transformation: "t1".into(),
        name: "Rounder".into(),
        changes: rounder(&[]).changes,
    });
    assert_eq!(
        bench.answer(CompletionPayload::StudioRun(made.clone())),
        EffectBody::StudioTransformationApply(StudioTransformationApply {
            transformation: "t1".into(),
            run: "orbits".into(),
            anyway: false,
        })
    );
    assert_eq!(bench.panes().len(), 2, "in a pane of its own");
    bench.answer(CompletionPayload::StudioRun(made));
    let panes = bench.panes();
    let of_it = panes.iter().find(|id| {
        let shown = bench.m.panel(id).expect("mounted").serialize();
        shown["view"] == "orbit/r8"
    });
    let rows = bench.rows_of(of_it.expect("it is open"), Rect::new(0, 0, 160, 40));
    assert!(
        rows[0].contains("Made by \"Rounder\": O-04's eccentricity 0.54 to 0.6"),
        "{}",
        rows[0]
    );
}

#[test]
fn a_preview_nobody_waits_for_any_more_is_not_there_to_be_made() {
    let here = run("orbits", 0);
    // Left with Esc or u, or for the next eccentricity.
    for (close, away) in [(Key::Esc, ""), (Key::Char('u'), ""), (Key::Esc, "b")] {
        let mut bench = Bench::showing(here.clone());
        bench.press("u");
        bench.answer(known(vec![rounder(&[])]));
        bench.key(Key::Enter);
        let late = bench.last();
        assert!(matches!(
            late.body,
            EffectBody::StudioTransformationPreview(_)
        ));
        bench.key(close);
        bench.press(away);
        let mut done = Completion::new(late.id, late.resource.clone(), Outcome::Accepted);
        done.payload = Some(previewed(&here, &[]));
        bench.tell(Msg::Completion(done));
        assert!(!bench.text().contains("After it"), "{}", bench.text());
        if away.is_empty() {
            bench.key(Key::Enter);
            assert!(bench.asked.is_empty(), "{:?}", bench.asked);
        } else {
            bench.press("0.5");
            bench.key(Key::Enter);
            let asked = bench.last().body;
            assert!(matches!(asked, EffectBody::StudioRunBranch(_)), "{asked:?}");
        }
    }

    // Or when forgetting the picked transformation instead of waiting for its preview.
    let mut bench = Bench::showing(here.clone());
    bench.press("u");
    bench.answer(known(vec![rounder(&[])]));
    bench.key(Key::Enter);
    let late = bench.last();
    assert!(matches!(
        late.body,
        EffectBody::StudioTransformationPreview(_)
    ));
    bench.press("x");
    let mut done = Completion::new(late.id, late.resource.clone(), Outcome::Accepted);
    done.payload = Some(previewed(&here, &[]));
    bench.tell(Msg::Completion(done));
    assert!(!bench.text().contains("After it"), "{}", bench.text());
    bench.says("Forget \"Rounder\" for good? y forgets it, n keeps it");
}

#[test]
fn an_agent_does_not_change_what_a_person_is_about_to_decide() {
    let here = run("orbits", 0);
    let agent = |bench: &mut Bench| {
        while bench.m.take_notice().is_some() {}
        bench.tell(Msg::ActionWith {
            id: ActionId::new(actions::TRANSFORMATION),
            actor: Actor::Agent { run_id: "r".into() },
            panel: None,
            args: theorem_workbench_core::agent::ActionArgs {
                input: None,
                option: Some("t1".into()),
            },
        });
        bench.m.take_notice().map(|notice| format!("{notice:?}"))
    };
    const WAITS: &str = "Something waits for a person's decision here.";
    let mut bench = Bench::showing(here.clone());
    bench.press("u");
    bench.answer(known(vec![rounder(&[])]));
    bench.key(Key::Enter);
    bench.answer(previewed(&here, &[]));
    let no = agent(&mut bench).expect("told no");
    assert!(no.contains(WAITS), "{no}");
    assert!(bench.asked.is_empty());
    bench.says("A preview: nothing was made");
    bench.key(Key::Esc);
    // Nor over what is being typed.
    bench.press("b");
    let no = agent(&mut bench).expect("told no");
    assert!(no.contains(WAITS), "{no}");
    bench.key(Key::Esc);
    assert_eq!(agent(&mut bench), None);
    bench.answer(previewed(&here, &[]));
    bench.says("A preview: nothing was made");
}

#[test]
fn what_is_not_as_expected_is_said_and_only_a_person_goes_on() {
    let here = run("orbits", 0);
    let unmet = ["O-04's eccentricity is 0.5 here. It was 0.54 where this was saved."];
    let mut bench = Bench::showing(here.clone());
    let agent = Actor::Agent { run_id: "r".into() };
    let act = |bench: &mut Bench, id: &str, option: Option<&str>| {
        while bench.m.take_notice().is_some() {}
        bench.tell(Msg::ActionWith {
            id: ActionId::new(id),
            actor: agent.clone(),
            panel: None,
            args: theorem_workbench_core::agent::ActionArgs {
                input: None,
                option: option.map(str::to_owned),
            },
        });
        bench.m.take_notice().map(|notice| format!("{notice:?}"))
    };
    let why = act(&mut bench, actions::APPLY, None).expect("refused");
    assert!(
        why.contains("Preview a saved transformation first."),
        "{why}"
    );
    assert!(act(&mut bench, actions::SAVE, None).is_some());
    assert!(act(&mut bench, actions::FORGET, None).is_some());
    assert!(act(&mut bench, actions::TRANSFORMATION, Some("t1")).is_none());
    bench.answer(previewed(&here, &unmet));
    bench.says(unmet[0]);
    let why = act(&mut bench, actions::APPLY, None).expect("refused");
    assert!(why.contains("a person has to decide"), "{why}");
    assert!(bench.asked.is_empty());

    bench.key(Key::Enter);
    let EffectBody::StudioTransformationApply(asked) = bench.last().body else {
        panic!("it is made")
    };
    assert!(asked.anyway, "the person was shown how");
}

#[test]
fn a_transformation_is_forgotten_only_when_that_is_meant() {
    let mut bench = Bench::showing(run("orbits", 0));
    bench.act(actions::FORGET);
    bench.answer(known(vec![rounder(&[])]));
    bench.says("Pick one and press x to forget it.");
    bench.press("x");
    bench.says("Forget \"Rounder\" for good? y forgets it, n keeps it");
    bench.press("n");
    assert!(bench.asked.is_empty());
    bench.press("xy");
    assert_eq!(
        bench.answer(known(vec![])),
        EffectBody::StudioTransformationRemove(StudioTransformationRef {
            transformation: "t1".into()
        })
    );
    // Which of those left are for this run is asked again.
    bench.answer(known(vec![]));
    bench.says("No saved transformations. Compare two runs and press S to save what differs.");
}

#[test]
fn a_saved_transformation_is_in_the_command_list_by_its_name() {
    let mut bench = Bench::sized(160, 48);
    bench.answer(CompletionPayload::StudioRun(run("orbits", 0)));
    assert_eq!(bench.names, 1, "a pane that opens learns the names");
    // Any answer with them brings the list up to date.
    bench.press("u");
    bench.answer(known(vec![rounder(&[])]));
    bench.key(Key::Esc);
    bench.act("picker.commands");
    bench.tell(Msg::Text("transformation: rounder".into()));
    bench.key(Key::Enter);
    let EffectBody::StudioTransformationPreview(asked) = bench.last().body else {
        panic!("it previews")
    };
    assert_eq!(
        (asked.transformation.as_str(), asked.run.as_str()),
        ("t1", "orbits")
    );

    // On a Studio view that is no run it is listed with why it cannot be used.
    bench.act("studio.open");
    bench.act("picker.commands");
    let rows = bench.nodes();
    let row = rows
        .iter()
        .find(|node| node.name.contains("Transformation: Rounder"))
        .expect("listed");
    let why = format!("{:?}", row);
    assert!(
        why.contains("It changes an orbit run, and this pane shows another Studio view."),
        "{why}"
    );
    bench.tell(Msg::Text("transformation: rounder".into()));
    bench.key(Key::Enter);
    assert!(bench.asked.is_empty());
}

#[test]
fn what_a_transformation_is_called_is_never_a_command_to_the_terminal() {
    let here = run("orbits", 0);
    let mut bench = Bench::showing(here.clone());
    let mut bad = rounder(&["no \u{1b}]0;owned\u{7} case"]);
    bad.name = "Round\u{1b}[2Jer".into();
    bad.changes[0].case = "\u{202e}40-O".into();
    bench.press("u");
    bench.answer(known(vec![bad.clone()]));
    let mut seen = bench.text();
    bench.key(Key::Enter);
    seen += &bench.text();
    bench.press("x");
    seen += &bench.text();
    bench.press("n");
    bad.unfit.clear();
    let CompletionPayload::StudioPreview(mut preview) = previewed(&here, &["\u{9b}31m"]) else {
        unreachable!()
    };
    preview.transformation = bad;
    bench.key(Key::Esc);
    bench.tell(Msg::ActionWith {
        id: ActionId::new(actions::TRANSFORMATION),
        actor: Actor::Human,
        panel: None,
        args: theorem_workbench_core::agent::ActionArgs {
            input: None,
            option: Some("t1".into()),
        },
    });
    bench.answer(CompletionPayload::StudioPreview(preview));
    bench.says("A preview");
    seen += &bench.text();
    for node in bench.nodes() {
        seen += &node.name;
        seen += node.text.as_deref().unwrap_or("");
    }
    let bad = |c: char| (c.is_control() && c != '\n') || c == '\u{202e}';
    assert!(!seen.contains(bad), "{seen:?}");
}
