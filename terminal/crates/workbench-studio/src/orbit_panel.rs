//! The orbit pane: one Studio run of two bodies, seen through a camera of the
//! pane's own.
//!
//! The run belongs to its owner. The pane is told the run's conditions and how
//! many steps it has taken, and computes what it shows ([`crate::orbit`]), so
//! two panes on one run always agree, whatever they did not see. The camera,
//! the case and body picked, the moment being looked back at and the run being
//! compared with are the pane's alone and reach no one else.
//!
//! Everything in the picture is also in the numbers below it, and `v` leaves
//! only those, for a font without Braille dots.

mod saved;

use std::cell::Cell;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Modifier, Style};
use serde_json::{Value, json};
use theorem_workbench_core::caret::caret_text;
use theorem_workbench_core::completion::{Completion, CompletionPayload, Outcome};
use theorem_workbench_core::effect::{
    Effect, EffectBody, StudioChange, StudioRunBranch, StudioRunControl, StudioRunRef,
};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Actor, EffectId, ResourceRef};
use theorem_workbench_core::panel::{Caret, CaretPhase, CaretShape, PointerKind, TabLabel};
use theorem_workbench_core::semantics::{Node, NodeAction, Role};
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::studio::{
    ORBIT_VIEW, StudioCase, StudioLifetime, StudioNews, StudioPreview, StudioRun,
    StudioTransformation, WORKSPACE_RUN, run_of, view_of,
};
use theorem_workbench_core::{Ctx, OpenTarget, Panel, PanelMsg, PanelPointer, ViewCtx};
use theorem_workbench_text::field::{Field, FieldStyles};
use theorem_workbench_text::visible::visible;

use crate::orbit::{self, Camera, State};
use crate::orbit_actions as actions;

const PRIMARY: &str = "\u{25cf}";
const COMPANION: &str = "\u{25cb}";
const BODIES: [&str; 2] = ["Primary", "Companion"];

/// The least a picture is worth drawing in, its label included.
const LEAST: (u16, u16) = (12, 5);

/// Fewer new pictures a second than this is said to be slow.
const SLOW: u64 = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Opening {
    /// To be asked for at the next tick.
    Needed,
    Asked,
    Shown,
    /// Not shown, and why. Enter asks again.
    Failed(String),
}

/// What an unanswered request was for.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Ask {
    Open,
    Control,
    /// The new run is opened when it is there, unless the person left.
    Branch,
    List,
    End,
    /// The run of this id is compared with when it is there.
    Compare(String),
    /// The saved transformations' names, which nobody asked for.
    Names,
    Saved,
    /// Under this name.
    Save(String),
    Preview,
    Forget,
}

/// What is listed, `None` until the owner answers.
#[derive(Debug)]
enum Listed {
    Runs(Option<Vec<StudioRun>>),
    Saved(Option<Vec<StudioTransformation>>),
}

#[derive(Debug)]
struct List {
    what: Listed,
    at: usize,
}

impl List {
    fn is_answered(&self) -> bool {
        match &self.what {
            Listed::Runs(runs) => runs.is_some(),
            Listed::Saved(saved) => saved.is_some(),
        }
    }

    fn len(&self) -> usize {
        match &self.what {
            Listed::Runs(runs) => runs.as_ref().map_or(0, Vec::len),
            Listed::Saved(saved) => saved.as_ref().map_or(0, Vec::len),
        }
    }

    fn heading(&self) -> &'static str {
        match (&self.what, self.is_answered(), self.len()) {
            (Listed::Runs(_), false, _) => "Reading the runs",
            (Listed::Runs(_), ..) => "Runs in this workspace",
            (Listed::Saved(_), false, _) => "Reading the saved transformations",
            (Listed::Saved(_), true, 0) => {
                "No saved transformations. Compare two runs and press S to save what differs."
            }
            (Listed::Saved(_), ..) => "Saved transformations",
        }
    }
}

/// What the line at the foot is typed for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Typing {
    Eccentricity,
    /// What to save the difference between two runs under.
    Name,
}

/// What is about to go for good, by its id and what it is called.
#[derive(Clone, Debug)]
enum Ending {
    Run(String, String),
    Saved(String, String),
}

/// A line the pane says until something else is done.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Said {
    text: String,
    problem: bool,
}

pub struct OrbitPanel {
    workspace: String,
    /// The Studio view: which run the pane is for. It never changes.
    view: String,
    run: Option<StudioRun>,
    opening: Opening,
    /// Why the run cannot be read for now. What is shown is how it was.
    lost: Option<String>,
    asked: Vec<(EffectId, Ask)>,

    camera: Camera,
    case: usize,
    body: usize,
    /// One case over the whole picture instead of all of them side by side.
    one: bool,
    /// No picture.
    numbers: bool,
    /// The step being looked back at. The run goes on.
    back: Option<u64>,
    against: Option<StudioRun>,
    /// What the run would be after a saved transformation. It stands where the
    /// run compared with does while it is there.
    preview: Option<StudioPreview>,

    entry: Option<(Typing, Field)>,
    list: Option<List>,
    /// What is being confirmed.
    ending: Option<Ending>,
    said: Option<Said>,

    area: Rect,
    cell: (f64, f64),
    focused: bool,
    reduced: bool,
    drag: Option<(i32, i32)>,
    /// The step last drawn, the steps between the last two pictures, and how
    /// many pictures in a row were late.
    drawn: Cell<Option<u64>>,
    skipped: Cell<u64>,
    late: Cell<u8>,
}

/// Where everything goes in a body. Every rect is inside it.
struct Lay {
    status: Rect,
    picture: Rect,
    table: Rect,
    values: Rect,
    foot: Rect,
}

impl OrbitPanel {
    #[must_use]
    pub fn restore(state: &Value) -> Self {
        let word = |key: &str| state.get(key).and_then(Value::as_str);
        let number = |key: &str, other: i16| {
            state
                .get(key)
                .and_then(Value::as_i64)
                .and_then(|n| i16::try_from(n).ok())
                .unwrap_or(other)
        };
        let is = |key: &str| state.get(key).and_then(Value::as_bool).unwrap_or(false);
        let home = Camera::default();
        let saved = Camera {
            turn: number("turn", home.turn),
            tilt: number("tilt", home.tilt),
            zoom: number("zoom", home.zoom),
        };
        Self {
            workspace: word("workspace").unwrap_or("").to_owned(),
            view: word("view")
                .filter(|view| run_of(view).is_some())
                .unwrap_or(ORBIT_VIEW)
                .to_owned(),
            run: None,
            opening: Opening::Needed,
            lost: None,
            asked: vec![],
            // Moved by nothing: a value no camera can have becomes one it can.
            camera: saved.moved(0, 0, 0),
            case: usize::try_from(number("case", 0)).unwrap_or(0),
            body: usize::try_from(number("body", 1)).unwrap_or(1).min(1),
            one: is("one"),
            numbers: is("numbers"),
            back: None,
            against: None,
            preview: None,
            entry: None,
            list: None,
            ending: None,
            said: None,
            area: Rect::default(),
            cell: (8.0, 16.0),
            focused: false,
            reduced: false,
            drag: None,
            drawn: Cell::new(None),
            skipped: Cell::new(0),
            late: Cell::new(0),
        }
    }

    #[must_use]
    pub fn run(&self) -> Option<&StudioRun> {
        self.run.as_ref()
    }

    #[must_use]
    pub fn camera(&self) -> Camera {
        self.camera
    }

    fn id(&self) -> &str {
        run_of(&self.view).unwrap_or(WORKSPACE_RUN)
    }

    fn resource(&self) -> ResourceRef {
        ResourceRef::Studio {
            workspace: self.workspace.clone(),
            view: self.view.clone(),
        }
    }

    /// The step the pane shows: the one looked back at, or the run's own.
    #[must_use]
    pub fn shown_step(&self) -> u64 {
        let Some(run) = &self.run else { return 0 };
        match self.back {
            Some(step) => step,
            // With less motion asked for, a picture a second.
            None if self.reduced && run.playing => {
                run.step - run.step % u64::from(run.steps_per_second.max(1))
            }
            None => run.step,
        }
    }

    /// What each case is at the step shown.
    #[must_use]
    pub fn states(&self) -> Vec<State> {
        let Some(run) = &self.run else { return vec![] };
        let day = orbit::day(run, self.shown_step());
        run.cases
            .iter()
            .map(|case| orbit::state(case, day))
            .collect()
    }

    /// The run shown beside this one: what a preview would make, or the one
    /// compared with.
    fn other(&self) -> Option<&StudioRun> {
        let preview = self.preview.as_ref().map(|preview| &preview.run);
        preview.or(self.against.as_ref())
    }

    /// The case of the run beside this one that goes with `case`, by name.
    fn beside(&self, case: &StudioCase) -> Option<&StudioCase> {
        self.other()?
            .cases
            .iter()
            .find(|other| other.name == case.name)
    }

    // ---- what is said and asked ----

    fn say(&mut self, text: impl Into<String>) {
        self.said = Some(Said {
            text: text.into(),
            problem: false,
        });
    }

    fn say_unreadable(&mut self, ids: &[String]) {
        if !ids.is_empty() {
            self.said = Some(Said {
                text: format!(
                    "Not listed, because their files cannot be used: {}",
                    visible(&ids.join(", "))
                ),
                problem: true,
            });
        }
    }

    /// Say why something was not done: to the agent that asked for it, else in
    /// the pane.
    fn refuse(&mut self, why: impl Into<String>, cx: &mut Ctx) {
        let why = why.into();
        if matches!(cx.actor(), Actor::Agent { .. }) {
            cx.refuse(why);
        } else {
            self.said = Some(Said {
                text: why,
                problem: true,
            });
        }
    }

    fn ask(&mut self, body: EffectBody, ask: Ask, cx: &mut Ctx) {
        let resource = self.resource();
        match cx.emit(|id| Effect::new(id, resource, body)) {
            Ok(id) => self.asked.push((id, ask)),
            Err(error) => self.refuse(format!("That was not sent: {error}."), cx),
        }
    }

    fn control(&mut self, change: StudioChange, cx: &mut Ctx) {
        if self.run.is_none() {
            return self.refuse("No run is open here.", cx);
        }
        // What the run does next is now, not then.
        self.back = None;
        let run = self.id().to_owned();
        self.ask(
            EffectBody::StudioRunControl(StudioRunControl { run, change }),
            Ask::Control,
            cx,
        );
    }

    fn take(&mut self, run: StudioRun) {
        self.lost = None;
        if self.run.as_ref().is_some_and(|held| run.precedes(held)) {
            return;
        }
        // A reset: what was being looked at has not happened yet.
        if self.back.is_some_and(|step| step >= run.step) {
            self.back = None;
        }
        self.case = self.case.min(run.cases.len().saturating_sub(1));
        self.run = Some(run);
        self.opening = Opening::Shown;
    }

    fn gone(&mut self) {
        self.run = None;
        self.back = None;
        self.forget_preview();
        self.entry = None;
        self.ending = None;
        self.lost = None;
        self.said = None;
        self.opening = Opening::Failed("This run was ended.".to_owned());
    }

    fn on_completion(&mut self, done: Completion, cx: &mut Ctx) {
        let Some(at) = self.asked.iter().position(|(id, _)| *id == done.effect) else {
            return;
        };
        let (_, ask) = self.asked.remove(at);
        let why = match done.outcome {
            Outcome::Accepted => return self.on_answer(ask, done.payload, cx),
            Outcome::Refused { reason, .. } | Outcome::Failed { reason } => reason,
            Outcome::Uncertain { reason } => {
                format!("It is not known whether that was done: {reason}")
            }
        };
        match ask {
            Ask::Open => self.opening = Opening::Failed(why),
            Ask::Names => {}
            Ask::List | Ask::Saved => {
                self.list = None;
                self.forget_preview();
                self.refuse(why, cx);
            }
            Ask::Control
            | Ask::Branch
            | Ask::End
            | Ask::Compare(_)
            | Ask::Save(_)
            | Ask::Preview
            | Ask::Forget => self.refuse(why, cx),
        }
    }

    fn on_answer(&mut self, ask: Ask, payload: Option<CompletionPayload>, cx: &mut Ctx) {
        match (ask, payload) {
            (Ask::Open, Some(CompletionPayload::StudioRun(run))) => {
                self.take(run);
                self.learn_names(cx);
            }
            (Ask::Control, Some(CompletionPayload::StudioRun(run))) => self.take(run),
            (Ask::Branch, Some(CompletionPayload::StudioRun(run))) => {
                // It never takes the keyboard from someone who moved on.
                if self.focused {
                    self.show(&run.id, false, cx);
                } else {
                    self.say(format!(
                        "{} is ready. Press l to find it.",
                        visible(&run.title)
                    ));
                }
            }
            (Ask::List | Ask::End, Some(CompletionPayload::StudioRuns(runs))) => {
                if let Some(List { what, at }) = &mut self.list
                    && let Listed::Runs(held) = what
                {
                    *at = (*at).min(runs.runs.len().saturating_sub(1));
                    *held = Some(runs.runs);
                    self.say_unreadable(&runs.unreadable);
                }
            }
            (Ask::Compare(id), Some(CompletionPayload::StudioRuns(runs))) => {
                match runs.runs.into_iter().find(|run| run.id == id) {
                    Some(run) => self.compare(run, cx),
                    None => self.refuse("The run to compare with is not here any more.", cx),
                }
            }
            (Ask::Saved, Some(CompletionPayload::StudioTransformations(known))) => {
                self.on_saved(known);
            }
            (Ask::Save(name), Some(CompletionPayload::StudioTransformations(_))) => {
                self.say(format!(
                    "Saved as \"{}\". Press u on another run to use it there.",
                    visible(&name)
                ));
            }
            (Ask::Forget, Some(CompletionPayload::StudioTransformations(_))) => {
                self.on_forgotten(cx);
            }
            (Ask::Preview, Some(CompletionPayload::StudioPreview(preview))) => {
                self.on_preview(*preview);
            }
            (Ask::Open, _) => {
                self.opening = Opening::Failed("The run could not be read.".to_owned());
            }
            _ => {}
        }
    }

    fn show(&mut self, run: &str, again: bool, cx: &mut Ctx) {
        let (workspace, view) = (self.workspace.clone(), view_of(run));
        cx.open(if again {
            OpenTarget::StudioView { workspace, view }
        } else {
            OpenTarget::Studio { workspace, view }
        });
    }

    // ---- what the person does ----

    fn pick_case(&mut self, at: usize) {
        if let Some(run) = &self.run
            && at < run.cases.len()
        {
            self.case = at;
        }
    }

    /// Look `steps` earlier (negative) or later, never past now.
    fn look(&mut self, steps: i64, cx: &mut Ctx) {
        let Some(run) = &self.run else {
            return self.refuse("No run is open here.", cx);
        };
        let to = self.back.unwrap_or(run.step).saturating_add_signed(steps);
        self.back = (to < run.step).then_some(to);
    }

    /// A tenth of the picked case's period, in steps.
    fn stride(&self) -> i64 {
        let Some(run) = &self.run else { return 1 };
        let period = run
            .cases
            .get(self.case)
            .map_or(0.0, |case| case.period_days);
        ((period / run.step_days / 10.0).round() as i64).max(1)
    }

    fn start_branch(&mut self) {
        if let Some(case) = self.run.as_ref().and_then(|run| run.cases.get(self.case)) {
            let mut field = Field::new(&format!("{:.2}", case.eccentricity));
            field.select_all();
            self.forget_preview();
            self.entry = Some((Typing::Eccentricity, field));
        }
    }

    fn branch(&mut self, said: &str, cx: &mut Ctx) {
        let Some(case) = self.run.as_ref().and_then(|run| run.cases.get(self.case)) else {
            return self.refuse("No run is open here.", cx);
        };
        let eccentricity = match said.trim().parse::<f64>() {
            Ok(e) if (0.0..1.0).contains(&e) => e,
            _ => {
                return self.refuse("An eccentricity is a number from 0 to below 1.", cx);
            }
        };
        if eccentricity == case.eccentricity {
            let same = format!("{} already has that eccentricity.", visible(&case.name));
            return self.refuse(same, cx);
        }
        let body = StudioRunBranch {
            run: self.id().to_owned(),
            case: case.name.clone(),
            eccentricity,
        };
        self.entry = None;
        self.ask(EffectBody::StudioRunBranch(body), Ask::Branch, cx);
    }

    fn open_list(&mut self, cx: &mut Ctx) {
        self.forget_preview();
        self.list = Some(List {
            what: Listed::Runs(None),
            at: 0,
        });
        self.ask(EffectBody::StudioRunList, Ask::List, cx);
    }

    fn listed(&self) -> Option<&StudioRun> {
        let list = self.list.as_ref()?;
        let Listed::Runs(Some(runs)) = &list.what else {
            return None;
        };
        runs.get(list.at)
    }

    fn open_listed(&mut self, cx: &mut Ctx) {
        let Some(run) = self.listed().map(|run| run.id.clone()) else {
            return;
        };
        self.list = None;
        if run != self.id() {
            self.show(&run, false, cx);
        }
    }

    fn compare(&mut self, run: StudioRun, cx: &mut Ctx) {
        if run.id == self.id() {
            return self.refuse("That is the run shown here.", cx);
        }
        self.list = None;
        self.forget_preview();
        self.say(format!(
            "Compared with {} on the same day. Press c to stop, S to save what differs.",
            visible(&run.title)
        ));
        self.against = Some(run);
    }

    /// Compare with the run of that id, or with the one this was made from.
    fn compare_with(&mut self, run: Option<String>, cx: &mut Ctx) {
        let parent = self.run.as_ref().and_then(|run| run.parent.as_ref());
        let Some(id) = run.or_else(|| parent.map(|parent| parent.run.clone())) else {
            return self.refuse(
                "This run was made from no other. Press l, pick a run and press c.",
                cx,
            );
        };
        self.ask(EffectBody::StudioRunList, Ask::Compare(id), cx);
    }

    fn on_list_key(&mut self, key: &KeyInput, cx: &mut Ctx) {
        let Some(list) = &mut self.list else { return };
        let last = list.len().saturating_sub(1);
        let saved = matches!(list.what, Listed::Saved(_));
        match key.key() {
            Key::Up | Key::Char('k') => list.at = list.at.saturating_sub(1),
            Key::Down | Key::Char('j') => list.at = (list.at + 1).min(last),
            Key::Home => list.at = 0,
            Key::End => list.at = last,
            Key::Esc => {
                self.list = None;
                self.forget_preview();
            }
            Key::Enter if saved => self.preview_picked(cx),
            Key::Char('x') if saved => self.start_forgetting(cx),
            Key::Char('u') if saved => {
                self.list = None;
                self.forget_preview();
            }
            Key::Enter => self.open_listed(cx),
            Key::Char('c') => {
                if let Some(run) = self.listed().cloned() {
                    self.compare(run, cx);
                }
            }
            Key::Char('x') => {
                let run = self.listed();
                self.ending = run.map(|run| Ending::Run(run.id.clone(), run.title.clone()));
            }
            Key::Char('l') => self.list = None,
            _ => {}
        }
    }

    fn on_key(&mut self, key: &KeyInput, cx: &mut Ctx) {
        if key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT) {
            if let Some((_, field)) = &mut self.entry {
                field.key(key);
            }
            return;
        }
        self.said = None;
        if let Some(ending) = self.ending.clone() {
            match key.key() {
                Key::Char('y') => {
                    self.ending = None;
                    match ending {
                        Ending::Run(run, _) => {
                            self.ask(EffectBody::StudioRunEnd(StudioRunRef { run }), Ask::End, cx);
                        }
                        Ending::Saved(transformation, _) => self.forget(transformation, cx),
                    }
                }
                Key::Esc | Key::Char('n') => self.ending = None,
                _ => {}
            }
            return;
        }
        if let Some((typing, field)) = &mut self.entry {
            match key.key() {
                Key::Esc => self.entry = None,
                Key::Enter => {
                    let said = field.value().to_owned();
                    match typing {
                        Typing::Eccentricity => self.branch(&said, cx),
                        Typing::Name => self.save_difference(Some(said), cx),
                    }
                }
                _ => {
                    field.key(key);
                }
            }
            return;
        }
        if self.list.is_some() {
            return self.on_list_key(key, cx);
        }
        if let Opening::Failed(_) = self.opening {
            match key.key() {
                Key::Enter => self.opening = Opening::Needed,
                Key::Char('l') => self.open_list(cx),
                _ => {}
            }
            return;
        }
        let id = match key.key() {
            Key::Enter if self.preview.is_some() => actions::APPLY,
            Key::Esc if self.preview.is_some() => {
                self.forget_preview();
                return self.say("Left as it is. Nothing was made.");
            }
            Key::Left => actions::TURN_LEFT,
            Key::Right => actions::TURN_RIGHT,
            Key::Up => actions::TILT_UP,
            Key::Down => actions::TILT_DOWN,
            Key::Esc => actions::NOW,
            Key::Char(' ') if self.run.as_ref().is_some_and(|run| run.playing) => actions::PAUSE,
            Key::Char(c) => match c {
                ' ' => actions::PLAY,
                's' => actions::STEP,
                'r' => actions::RESET,
                '+' | '=' => actions::ZOOM_IN,
                '-' | '_' => actions::ZOOM_OUT,
                'h' => actions::HOME,
                'a' => actions::ALL,
                'o' => actions::BODY,
                'v' => actions::NUMBERS,
                '[' => actions::BACK,
                ']' => actions::FORWARD,
                '{' => return self.look(-self.stride(), cx),
                '}' => return self.look(self.stride(), cx),
                'b' => actions::BRANCH,
                'l' => actions::RUNS,
                't' => actions::ANOTHER,
                'c' if self.against.is_some() => {
                    self.against = None;
                    return;
                }
                'c' => actions::COMPARE,
                'S' => actions::SAVE,
                'u' => actions::TRANSFORMATION,
                '1'..='9' => return self.pick_case(c as usize - '1' as usize),
                _ => return,
            },
            _ => return,
        };
        self.act(id, cx);
    }

    fn act(&mut self, id: &str, cx: &mut Ctx) {
        let turn = |turn, tilt, zoom| self.camera.moved(turn, tilt, zoom);
        match id {
            actions::TURN_LEFT => self.camera = turn(-1, 0, 0),
            actions::TURN_RIGHT => self.camera = turn(1, 0, 0),
            actions::TILT_UP => self.camera = turn(0, -1, 0),
            actions::TILT_DOWN => self.camera = turn(0, 1, 0),
            actions::ZOOM_IN => self.camera = turn(0, 0, 1),
            actions::ZOOM_OUT => self.camera = turn(0, 0, -1),
            actions::HOME => self.camera = Camera::default(),
            actions::ALL => self.one = !self.one,
            actions::BODY => self.body = 1 - self.body,
            actions::NUMBERS => self.numbers = !self.numbers,
            actions::CASE => {
                let wanted = cx.args().option.clone();
                let cases = self.run.as_ref().map_or(&[][..], |run| &run.cases);
                match wanted {
                    None if !cases.is_empty() => self.case = (self.case + 1) % cases.len(),
                    Some(name) if cases.iter().any(|case| case.name == name) => {
                        self.case = cases.iter().position(|c| c.name == name).unwrap_or(0);
                    }
                    _ => self.refuse("The run has no such case.", cx),
                }
            }
            actions::BACK => self.look(-1, cx),
            actions::FORWARD => self.look(1, cx),
            actions::NOW => self.back = None,
            actions::PLAY => self.control(StudioChange::Play, cx),
            actions::PAUSE => self.control(StudioChange::Pause, cx),
            actions::STEP => self.control(StudioChange::Step, cx),
            actions::RESET => self.control(StudioChange::Reset, cx),
            actions::BRANCH => match cx.args().input.clone() {
                Some(said) => self.branch(&said, cx),
                None if self.run.is_none() => self.refuse("No run is open here.", cx),
                None if matches!(cx.actor(), Actor::Agent { .. }) => {
                    self.refuse("Give the new eccentricity as the input.", cx);
                }
                None => self.start_branch(),
            },
            actions::RUNS => self.open_list(cx),
            actions::COMPARE => {
                let run = cx.args().option.clone();
                self.compare_with(run, cx);
            }
            actions::SAVE => {
                let name = cx.args().input.clone();
                self.save_difference(name, cx);
            }
            actions::TRANSFORMATION => match cx.args().option.clone() {
                Some(id) => self.ask_for_preview(id, cx),
                None => self.open_saved(cx),
            },
            actions::APPLY => self.apply(cx),
            actions::FORGET => self.start_forgetting(cx),
            actions::ANOTHER => {
                let run = self.id().to_owned();
                self.show(&run, true, cx);
            }
            actions::END => {
                self.forget_preview();
                let run = self.run.as_ref();
                self.ending = run.map(|run| Ending::Run(run.id.clone(), run.title.clone()));
            }
            _ => {}
        }
    }

    fn on_pointer(&mut self, p: PanelPointer, cx: &mut Ctx) {
        let lay = self.lay(self.area);
        let inside = |r: Rect| {
            p.x >= i32::from(r.x)
                && p.y >= i32::from(r.y)
                && p.x < i32::from(r.right())
                && p.y < i32::from(r.bottom())
        };
        match p.kind {
            PointerKind::Down(_) if self.list.is_some() => {
                let body = self.list_area(&lay);
                let row = usize::try_from(p.y - i32::from(body.y)).unwrap_or(usize::MAX);
                let from = self.list_top(body.height);
                if let Some(list) = &mut self.list
                    && inside(body)
                    && from + row < list.len()
                {
                    list.at = from + row;
                    if p.clicks >= 2 {
                        let enter = KeyInput::new(Key::Enter, Mods::NONE);
                        self.on_list_key(&enter, cx);
                    }
                }
            }
            PointerKind::Down(_) => {
                let facets = self.facets(lay.picture);
                if let Some((case, _)) = facets.iter().find(|(_, r)| inside(*r)) {
                    self.pick_case(*case);
                    self.drag = Some((p.x, p.y));
                } else if inside(lay.table) && p.y > i32::from(lay.table.y) {
                    let row = usize::try_from(p.y - i32::from(lay.table.y) - 1).unwrap_or(0);
                    self.pick_case(self.table_top(lay.table.height) + row);
                } else if inside(lay.values) {
                    self.body = usize::from(p.y != i32::from(lay.values.y));
                }
            }
            PointerKind::Move => {
                if let Some((x, y)) = self.drag {
                    let by = |now: i32, was: i32| i16::try_from(now - was).unwrap_or(0);
                    // The near side follows the hand.
                    self.camera = self.camera.moved(by(p.x, x), -by(p.y, y), 0);
                    self.drag = Some((p.x, p.y));
                }
            }
            PointerKind::Up(_) => self.drag = None,
            PointerKind::Wheel { dy, .. } if inside(lay.picture) => {
                self.camera = self.camera.moved(0, 0, -dy.signum());
            }
            PointerKind::Wheel { .. } => {}
        }
    }

    // ---- where things go ----

    fn lay(&self, area: Rect) -> Lay {
        let cases = self.run.as_ref().map_or(0, |run| run.cases.len());
        let cases = u16::try_from(cases).unwrap_or(u16::MAX);
        let row = |y: u16, height: u16| Rect::new(area.x, y, area.width, height);
        let status = row(area.y, area.height.min(1));
        let foot = row(
            area.bottom().saturating_sub(1).max(area.y),
            area.height.saturating_sub(1).min(1),
        );
        let left = area.height.saturating_sub(2);
        let table = left.min(cases + 1);
        let values = (left - table).min(2);
        let spare = left - table - values;
        let room = !self.numbers && spare >= LEAST.1 && area.width >= LEAST.0;
        let picture = if room { spare } else { 0 };
        let top = area.y + status.height;
        Lay {
            status,
            picture: row(top, picture),
            table: row(top + picture, table),
            values: row(top + picture + table, values),
            foot,
        }
    }

    /// The pictures drawn in `area`: the case each is of, and its place with
    /// the label on top. All of them when each gets a useful size, else one.
    fn facets(&self, area: Rect) -> Vec<(usize, Rect)> {
        let cases = self.run.as_ref().map_or(0, |run| run.cases.len());
        if cases == 0 || area.height == 0 {
            return vec![];
        }
        let whole = vec![(self.case, area)];
        if self.one || cases == 1 {
            return whole;
        }
        // Wide enough for what each is called: half a number says another one.
        let label = (0..cases).map(|case| self.facet_label(case).chars().count() + 1);
        let least = label.max().unwrap_or(0).max(usize::from(LEAST.0));
        // As many columns as makes the smallest side of a picture largest.
        let side = |columns: usize| {
            let (w, h) = self.facet_size(area, cases, columns);
            (f64::from(w) * self.cell.0).min(f64::from(h.saturating_sub(1)) * self.cell.1)
        };
        let columns = (1..=cases)
            .filter(|columns| {
                let (w, h) = self.facet_size(area, cases, *columns);
                usize::from(w) >= least && h >= LEAST.1
            })
            .max_by(|a, b| side(*a).total_cmp(&side(*b)).then(b.cmp(a)));
        let Some(columns) = columns else {
            return whole;
        };
        let (w, h) = self.facet_size(area, cases, columns);
        (0..cases)
            .map(|case| {
                let x = area.x + (case % columns) as u16 * w;
                let y = area.y + (case / columns) as u16 * h;
                (case, Rect::new(x, y, w, h))
            })
            .collect()
    }

    /// What stands over the picture of the case at `at`.
    fn facet_label(&self, at: usize) -> String {
        let case = self.run.as_ref().and_then(|run| run.cases.get(at));
        case.map_or_else(String::new, |case| {
            format!(
                "{} {}  e {:.2}",
                if at == self.case { ">" } else { " " },
                visible(&case.name),
                case.eccentricity
            )
        })
    }

    fn facet_size(&self, area: Rect, cases: usize, columns: usize) -> (u16, u16) {
        let share = |whole: u16, parts: usize| whole / u16::try_from(parts).unwrap_or(u16::MAX);
        (
            share(area.width, columns),
            share(area.height, cases.div_ceil(columns)),
        )
    }

    /// The first case a table of `height` rows shows, its heading included:
    /// the picked one is always among them.
    fn table_top(&self, height: u16) -> usize {
        (self.case + 1).saturating_sub(usize::from(height.saturating_sub(1)))
    }

    fn list_area(&self, lay: &Lay) -> Rect {
        let height = lay.foot.y.saturating_sub(lay.picture.y);
        Rect::new(
            lay.status.x,
            lay.picture.y + height.min(1),
            lay.status.width,
            height.saturating_sub(1),
        )
    }

    fn list_top(&self, height: u16) -> usize {
        let at = self.list.as_ref().map_or(0, |list| list.at);
        (at + 1).saturating_sub(usize::from(height))
    }

    // ---- the words ----

    /// Whether the run plays, and when the pane shows.
    fn state_words(&self) -> String {
        let Some(run) = &self.run else {
            return match &self.opening {
                Opening::Failed(why) => format!("{why} Press Enter to try again."),
                _ => "Opening the run".to_owned(),
            };
        };
        let step = self.shown_step();
        let day = orbit::day(run, step);
        if let Some(why) = &self.lost {
            return format!(
                "Not up to date: {}  Last seen at day {day:.2}, step {step}",
                visible(why)
            );
        }
        if self.back.is_some() {
            return format!(
                "Looking back at day {day:.2}, step {step}. The run {} at day {:.2}",
                if run.playing { "goes on" } else { "is paused" },
                orbit::day(run, run.step),
            );
        }
        format!(
            "{}  day {day:.2}  step {step}",
            if run.playing { "Playing" } else { "Paused" },
        )
    }

    fn lifetime_words(&self) -> &'static str {
        match self.run.as_ref().map(|run| run.lifetime) {
            Some(StudioLifetime::Kept) => "Kept until you end it",
            Some(StudioLifetime::Session) => "Not kept: it ends when Theorem closes",
            None => "",
        }
    }

    /// Said only while the pane falls behind: the run does not wait for it.
    fn slow_words(&self) -> Option<String> {
        (self.late.get() >= 2)
            .then(|| format!("Slow display: one step in {} is drawn", self.skipped.get()))
    }

    /// Notes how far the run went since the last picture.
    fn note_drawn(&self) {
        let Some(run) = &self.run else { return };
        let before = self.drawn.replace(Some(run.step));
        if !run.playing || self.reduced {
            self.late.set(0);
            return;
        }
        let Some(gone) = before.and_then(|step| run.step.checked_sub(step)) else {
            return self.late.set(0);
        };
        if gone == 0 {
            return;
        }
        self.skipped.set(gone);
        let late = gone * SLOW > u64::from(run.steps_per_second);
        self.late.set(if late {
            self.late.get().saturating_add(1)
        } else {
            0
        });
    }

    fn foot_words(&self) -> String {
        match &self.ending {
            Some(Ending::Run(_, title)) => {
                return format!("End \"{}\" for good? y ends it, n keeps it", visible(title));
            }
            Some(Ending::Saved(_, name)) => {
                return format!(
                    "Forget \"{}\" for good? y forgets it, n keeps it",
                    visible(name)
                );
            }
            None => {}
        }
        if let Some(said) = &self.said {
            return said.text.clone();
        }
        match self.list.as_ref().map(|list| &list.what) {
            Some(Listed::Runs(_)) => return "Enter open  c compare  x end  Esc close".to_owned(),
            Some(Listed::Saved(_)) => {
                return "Enter preview it here  x forget  Esc close".to_owned();
            }
            None => {}
        }
        if self.preview.is_some() {
            return "A preview: nothing was made  Enter make this run  Esc leave it".to_owned();
        }
        if self.back.is_some() {
            return "Esc now  [ ] one step  { } a tenth of a period".to_owned();
        }
        // The other keys are for a run, and there is none.
        if matches!(self.opening, Opening::Failed(_)) {
            return "Enter try again  l the runs that are here".to_owned();
        }
        [
            "Space play or pause",
            "s step",
            "r start again",
            "arrows turn",
            "+ - zoom",
            "1-9 case",
            "o body",
            "[ look back",
            "b branch",
            "l runs",
            "c compare",
            "S save what differs",
            "u use a saved change",
            "a one or all",
            "v numbers",
            "t another view",
            "h first view",
        ]
        .join("  ")
    }

    /// What a row of the table says under each heading, as many as fit.
    fn columns(&self, width: u16) -> Vec<(String, Vec<String>)> {
        let Some(run) = &self.run else { return vec![] };
        let states = self.states();
        let day = orbit::day(run, self.shown_step());
        let au = |value: f64| format!("{value:.6}");
        let mut all: Vec<(String, Vec<String>)> = vec![
            (
                "Case".to_owned(),
                run.cases.iter().map(|case| visible(&case.name)).collect(),
            ),
            (
                "Apart (AU)".to_owned(),
                states.iter().map(|s| au(s.distance_au)).collect(),
            ),
        ];
        if self.other().is_some() {
            let other = |case: &StudioCase| {
                self.beside(case)
                    .map(|other| orbit::state(other, day).distance_au)
            };
            // How this run is different from the other, or how it would be
            // different after the change.
            let previews = self.preview.is_some();
            let difference = |here: f64, there: f64| {
                if previews { there - here } else { here - there }
            };
            all.push((
                if previews { "After it" } else { "In the other" }.to_owned(),
                run.cases
                    .iter()
                    .map(|case| other(case).map_or("not in it".to_owned(), au))
                    .collect(),
            ));
            all.push((
                "Difference".to_owned(),
                run.cases
                    .iter()
                    .zip(&states)
                    .map(|(case, s)| {
                        other(case).map_or(String::new(), |d| {
                            format!("{:+.6}", difference(s.distance_au, d))
                        })
                    })
                    .collect(),
            ));
        }
        all.push((
            "Closest".to_owned(),
            run.cases.iter().map(|c| au(orbit::closest_au(c))).collect(),
        ));
        all.push((
            "Farthest".to_owned(),
            run.cases
                .iter()
                .map(|c| au(orbit::farthest_au(c)))
                .collect(),
        ));
        all.push((
            "Period (days)".to_owned(),
            run.cases
                .iter()
                .map(|c| format!("{:.2}", c.period_days))
                .collect(),
        ));
        let mut used = 2;
        all.into_iter()
            .take_while(|column| {
                used += column_width(column) + 2;
                // The last one needs no space after it.
                used <= usize::from(width) + 2
            })
            .collect()
    }

    fn value_words(&self, body: usize, states: &[State]) -> String {
        let Some(state) = states.get(self.case) else {
            return String::new();
        };
        let b = state.bodies[body];
        format!(
            "{:<9} {:.6} AU from the centre  {:.3} km/s",
            BODIES[body], b.distance_au, b.speed_km_s
        )
    }

    // ---- drawing ----

    fn draw_picture(&self, area: Rect, states: &[State], buf: &mut Buffer, cx: &ViewCtx) {
        let Some(run) = &self.run else { return };
        let reach = orbit::reach_au(&run.cases);
        for (at, rect) in self.facets(area) {
            let (Some(case), Some(state)) = (run.cases.get(at), states.get(at)) else {
                continue;
            };
            let picked = at == self.case;
            let label = self.facet_label(at);
            let label = whole(&label, usize::from(rect.width));
            let style = if picked {
                cx.theme.selected
            } else {
                cx.theme.muted
            };
            buf.set_stringn(rect.x, rect.y, label, usize::from(rect.width), style);
            let (cols, rows) = (rect.width, rect.height - 1);
            let picture = orbit::picture(case, state, self.camera, reach, cols, rows, self.cell);
            for (i, cell) in picture.cells.iter().enumerate() {
                let i = i as u16;
                let (x, y) = (rect.x + i % cols, rect.y + 1 + i / cols);
                let (symbol, style) = match *cell {
                    orbit::Cell::Empty => continue,
                    orbit::Cell::Path { dots, near } => (
                        orbit::braille(dots).to_string(),
                        if near { cx.theme.text } else { cx.theme.muted },
                    ),
                    orbit::Cell::Body(which) => (
                        if which == 0 { PRIMARY } else { COMPANION }.to_owned(),
                        if picked && which == self.body {
                            cx.theme.selected.add_modifier(Modifier::BOLD)
                        } else {
                            cx.theme.text.add_modifier(Modifier::BOLD)
                        },
                    ),
                };
                if let Some(cell) = buf.cell_mut((x, y)) {
                    cell.set_symbol(&symbol).set_style(style);
                }
            }
        }
    }

    fn draw_table(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        if area.height == 0 {
            return;
        }
        let columns = self.columns(area.width);
        let top = self.table_top(area.height);
        let picked = self.case.saturating_sub(top);
        if area.height > 1 {
            let row = Rect::new(area.x, area.y + 1 + picked as u16, area.width, 1);
            buf.set_style(row, cx.theme.selected);
            buf.set_string(row.x, row.y, ">", cx.theme.selected);
        }
        let mut x = area.x + 2;
        for (n, column) in columns.iter().enumerate() {
            let width = column_width(column);
            let put = |buf: &mut Buffer, y: u16, text: &str, style: Style| {
                let text = if n == 0 {
                    text.to_owned()
                } else {
                    format!("{text:>width$}")
                };
                let room = usize::from(area.right().saturating_sub(x)).min(width);
                buf.set_stringn(x, y, text, room, style);
            };
            put(buf, area.y, &column.0, cx.theme.muted);
            let rows = column.1.iter().skip(top);
            for (row, text) in rows.take(usize::from(area.height - 1)).enumerate() {
                let style = if row == picked {
                    cx.theme.selected
                } else {
                    cx.theme.text
                };
                put(buf, area.y + 1 + row as u16, text, style);
            }
            x = x.saturating_add(width as u16 + 2).min(area.right());
        }
    }

    fn draw_values(&self, area: Rect, states: &[State], buf: &mut Buffer, cx: &ViewCtx) {
        if self.preview.is_some() {
            let width = usize::from(area.width);
            for (y, (text, warns)) in (area.y..).zip(self.preview_words(area.height)) {
                let style = if warns {
                    cx.theme.warning
                } else {
                    cx.theme.text
                };
                buf.set_stringn(area.x, y, text, width, style);
            }
            return;
        }
        let shown: &[usize] = match area.height {
            0 => &[],
            1 => &[self.body],
            _ => &[0, 1],
        };
        for (row, body) in shown.iter().enumerate() {
            let mark = match (self.numbers || area.height == 0, body) {
                (true, _) => " ",
                (_, 0) => PRIMARY,
                _ => COMPANION,
            };
            let picked = *body == self.body;
            let text = format!(
                "{}{mark} {}",
                if picked { ">" } else { " " },
                self.value_words(*body, states)
            );
            let style = if picked {
                cx.theme.text
            } else {
                cx.theme.muted
            };
            buf.set_stringn(
                area.x,
                area.y + row as u16,
                text,
                usize::from(area.width),
                style,
            );
        }
    }

    fn draw_list(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        let area = self.list_area(lay);
        let Some(list) = &self.list else { return };
        if area.y == lay.status.y {
            return;
        }
        let width = usize::from(area.width);
        buf.set_stringn(area.x, area.y - 1, list.heading(), width, cx.theme.muted);
        let top = self.list_top(area.height);
        let rows = self.list_rows().into_iter().enumerate().skip(top);
        for (row, (at, (words, usable))) in rows.take(usize::from(area.height)).enumerate() {
            let picked = at == list.at;
            let style = match (picked, usable) {
                (true, _) => cx.theme.selected,
                (false, true) => cx.theme.text,
                (false, false) => cx.theme.muted,
            };
            let y = area.y + row as u16;
            if picked {
                buf.set_style(Rect::new(area.x, y, area.width, 1), style);
            }
            let text = format!("{} {words}", if picked { ">" } else { " " });
            buf.set_stringn(area.x, y, text, width, style);
        }
    }

    /// What each row of the list says, and whether it can be used here.
    fn list_rows(&self) -> Vec<(String, bool)> {
        match self.list.as_ref().map(|list| &list.what) {
            Some(Listed::Runs(Some(runs))) => {
                runs.iter().map(|run| (self.run_words(run), true)).collect()
            }
            Some(Listed::Saved(Some(known))) => known
                .iter()
                .map(|it| (saved::saved_words(it), it.unfit.is_empty()))
                .collect(),
            _ => vec![],
        }
    }

    fn run_words(&self, run: &StudioRun) -> String {
        let here = if run.id == self.id() {
            "  shown here"
        } else {
            ""
        };
        format!(
            "{}  {} at day {:.2}{here}",
            visible(&run.title),
            if run.playing { "playing" } else { "paused" },
            orbit::day(run, run.step),
        )
    }

    fn entry_label(&self) -> String {
        if matches!(self.entry, Some((Typing::Name, _))) {
            return "Save what this run has different as: ".to_owned();
        }
        let case = self.run.as_ref().and_then(|run| run.cases.get(self.case));
        let name = case.map_or(String::new(), |case| visible(&case.name));
        format!("New eccentricity for {name}: ")
    }

    /// Where the line is typed.
    fn entry_area(&self, foot: Rect) -> Rect {
        let label = u16::try_from(self.entry_label().chars().count()).unwrap_or(u16::MAX);
        // Narrow panes keep the number and lose the question.
        let label = if label + 8 > foot.width { 0 } else { label };
        let most = match self.entry {
            Some((Typing::Name, _)) => 40,
            _ => 12,
        };
        let width = foot.width - label;
        Rect::new(foot.x + label, foot.y, width.min(most), foot.height)
    }

    fn draw_foot(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        if area.height == 0 {
            return;
        }
        let width = usize::from(area.width);
        if let Some((typing, field)) = self.entry.as_ref().filter(|_| self.said.is_none()) {
            let (empty, hint) = match typing {
                Typing::Eccentricity => ("0.60", "Enter makes a new run  Esc cancels"),
                Typing::Name => ("A name", "Enter saves it  Esc cancels"),
            };
            let at = self.entry_area(area);
            if at.x > area.x {
                buf.set_stringn(area.x, area.y, self.entry_label(), width, cx.theme.text);
            }
            let styles = FieldStyles {
                text: cx.theme.text,
                selection: cx.theme.selection,
                caret: cx.theme.caret,
                hint: cx.theme.muted,
            };
            field.draw(buf, at, &styles, cx.focused, empty);
            let rest = area.right().saturating_sub(at.right() + 2);
            if usize::from(rest) >= hint.len() {
                buf.set_string(at.right() + 2, area.y, hint, cx.theme.muted);
            }
            return;
        }
        let problem = self.said.as_ref().is_some_and(|said| said.problem);
        let style = if self.ending.is_some() {
            cx.theme.warning
        } else if problem {
            cx.theme.error
        } else if self.said.is_some() {
            cx.theme.text
        } else {
            cx.theme.muted
        };
        let words = self.foot_words();
        buf.set_stringn(area.x, area.y, whole(&words, width), width, style);
    }

    /// A moment worth reading aloud: while the run plays, one that changes
    /// twice a second at most.
    fn spoken_step(&self) -> u64 {
        let step = self.shown_step();
        match &self.run {
            Some(run) if run.playing && self.back.is_none() => {
                step - step % u64::from(run.steps_per_second / 2).max(1)
            }
            _ => step,
        }
    }

    fn button(id: &str, name: &str, action: &str) -> Node {
        let mut node = Node::new(id, Role::Button, name, Rect::default());
        node.actions = vec![NodeAction {
            id: ActionId::new(action),
            enabled: true,
            reason: None,
            title: None,
        }];
        node
    }
}

/// `text` up to the last whole hint (they are two spaces apart) that fits.
fn whole(text: &str, width: usize) -> &str {
    if text.len() <= width || !text.is_ascii() {
        return text;
    }
    let cut = &text[..width];
    if text[width..].starts_with("  ") {
        return cut;
    }
    cut.rfind("  ").map_or(cut, |end| &cut[..end])
}

fn column_width((heading, rows): &(String, Vec<String>)) -> usize {
    rows.iter()
        .map(|text| text.chars().count())
        .chain([heading.chars().count()])
        .max()
        .unwrap_or(0)
}

impl Panel for OrbitPanel {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        match msg {
            PanelMsg::Key(key) => self.on_key(&key, cx),
            // The browser sends what was typed as text, never as keys.
            PanelMsg::Text(text) | PanelMsg::Paste(text) if self.entry.is_some() => {
                self.said = None;
                if let Some((_, field)) = &mut self.entry {
                    field.insert(&text);
                }
            }
            PanelMsg::Text(text) => {
                let mut chars = text.chars();
                if let (Some(c), None) = (chars.next(), chars.next()) {
                    self.on_key(&KeyInput::new(Key::Char(c), Mods::NONE), cx);
                }
            }
            PanelMsg::Pointer(p) => self.on_pointer(p, cx),
            PanelMsg::Action(id) => self.act(id.as_str(), cx),
            PanelMsg::Resize { area, metrics } => {
                self.area = Rect::new(0, 0, area.width, area.height);
                self.cell = (f64::from(metrics.width_px), f64::from(metrics.height_px));
            }
            PanelMsg::Focus(focused) => self.focused = focused,
            PanelMsg::Motion { reduced } => self.reduced = reduced,
            PanelMsg::Workspace(identity) => {
                if self.workspace != identity.workspace {
                    self.workspace = identity.workspace;
                    self.run = None;
                    self.back = None;
                    self.against = None;
                    self.preview = None;
                    self.list = None;
                    self.entry = None;
                    self.ending = None;
                    self.asked.clear();
                    self.opening = Opening::Needed;
                }
            }
            PanelMsg::Completion(done) => self.on_completion(done, cx),
            PanelMsg::Host(HostMessage::StudioRun { news, .. }) => match news {
                StudioNews::Now { run } if run.id == self.id() => self.take(*run),
                StudioNews::Now { .. } => {}
                StudioNews::Ended => self.gone(),
                StudioNews::Lost { reason } => self.lost = Some(reason),
            },
            PanelMsg::Tick if self.opening == Opening::Needed && cx.workspace().is_set() => {
                self.opening = Opening::Asked;
                let run = self.id().to_owned();
                self.ask(
                    EffectBody::StudioRunOpen(StudioRunRef { run }),
                    Ask::Open,
                    cx,
                );
            }
            _ => {}
        }
    }

    fn view(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let area = area.intersection(buf.area);
        if area.width == 0 || area.height == 0 {
            return;
        }
        buf.set_style(area, cx.theme.text.patch(cx.theme.bg));
        self.note_drawn();
        let lay = self.lay(area);
        let width = usize::from(area.width);
        let words = self.state_words();
        let style = match &self.opening {
            Opening::Failed(_) => cx.theme.error,
            _ if self.back.is_some() || self.lost.is_some() => cx.theme.warning,
            _ => cx.theme.text,
        };
        buf.set_stringn(area.x, lay.status.y, &words, width, style);
        // What does not fit whole beside it is left to the description.
        let mut x = words.chars().count() + 3;
        for (text, style) in [
            (self.slow_words(), cx.theme.warning),
            (Some(self.lifetime_words().to_owned()), cx.theme.muted),
            (self.receipt_words(), cx.theme.muted),
        ] {
            if let Some(text) = text
                && x + text.len() <= width
            {
                buf.set_string(area.x + x as u16, lay.status.y, &text, style);
                x += text.len() + 3;
            }
        }
        if self.list.is_some() {
            self.draw_list(&lay, buf, cx);
        } else if self.run.is_some() {
            let states = self.states();
            self.draw_picture(lay.picture, &states, buf, cx);
            self.draw_table(lay.table, buf, cx);
            self.draw_values(lay.values, &states, buf, cx);
        }
        self.draw_foot(lay.foot, buf, cx);
    }

    fn semantics(&self, area: Rect, cx: &ViewCtx) -> Vec<Node> {
        let lay = self.lay(area);
        let title = self.run.as_ref().map(|run| visible(&run.title));
        let name = title.map_or("Orbit".to_owned(), |title| format!("Orbit: {title}"));
        let mut root = Node::new("orbit", Role::Region, &name, area);
        root.binding = self.resource();
        root.state.focused = cx.focused;
        root.state.busy = matches!(self.opening, Opening::Needed | Opening::Asked);
        let words: Vec<_> = [Some(self.lifetime_words().to_owned()), self.receipt_words()]
            .into_iter()
            .flatten()
            .filter(|words| !words.is_empty())
            .collect();
        root.state.description = Some(words.join(". ")).filter(|words| !words.is_empty());
        let mut out = vec![];
        let mut put = |node: Node| {
            root.children.push(node.id.clone());
            out.push(node);
        };
        let playing = self.run.as_ref().is_some_and(|run| run.playing);
        // Spoken when it changes, so it names no moving number.
        let state = match (&self.run, self.back, playing) {
            (Some(_), None, true) => "Playing".to_owned(),
            _ => self.state_words(),
        };
        let role = match self.opening {
            Opening::Failed(_) => Role::Alert,
            _ => Role::Status,
        };
        put(Node::new("state", role, "Run", lay.status).with_text(&state));
        if let Some(run) = &self.run {
            let (id, words) = if playing {
                (actions::PAUSE, "Pause the run")
            } else {
                (actions::PLAY, "Play the run")
            };
            put(Self::button("play", words, id));
            put(Self::button("step", "Take one step", actions::STEP));
            put(Self::button("reset", "Start again", actions::RESET));
            let mut list = Node::new("cases", Role::List, "Cases", lay.table);
            let rows: Vec<Node> = run
                .cases
                .iter()
                .enumerate()
                .map(|(at, case)| {
                    let name = format!(
                        "{}: eccentricity {:.2}, closest {:.6} AU, farthest {:.6} AU, period {:.2} days",
                        visible(&case.name),
                        case.eccentricity,
                        orbit::closest_au(case),
                        orbit::farthest_au(case),
                        case.period_days,
                    );
                    let id = format!("case/{at}");
                    let mut node = Node::new(&id, Role::ListItem, &name, Rect::default());
                    node.state.selected = at == self.case;
                    node.pos_in_set = Some(at as u16 + 1);
                    node.set_size = Some(run.cases.len() as u16);
                    node
                })
                .collect();
            list.children = rows.iter().map(|row| row.id.clone()).collect();
            put(list);
            let day = orbit::day(run, self.spoken_step());
            let mut words = format!("Day {day:.2}.");
            for (at, case) in run.cases.iter().enumerate() {
                let now = orbit::state(case, day);
                words += &format!("\n{}: {:.6} AU apart", visible(&case.name), now.distance_au);
                if let Some(other) = self.beside(case) {
                    let there = orbit::state(other, day).distance_au;
                    let which = if self.preview.is_some() {
                        "after the previewed change"
                    } else {
                        "in the run compared with"
                    };
                    words += &format!(", {there:.6} AU {which}");
                }
                if at == self.case {
                    let body = now.bodies[self.body];
                    words += &format!(
                        "; {} {:.6} AU from the centre at {:.3} km/s",
                        BODIES[self.body].to_lowercase(),
                        body.distance_au,
                        body.speed_km_s
                    );
                }
                words.push('.');
            }
            put(Node::new("values", Role::Document, "Values", lay.values).with_text(&words));
            if self.preview.is_some() {
                let words = self.preview_words(2).into_iter().map(|(words, _)| words);
                let words: Vec<_> = words.map(|words| words.trim().to_owned()).collect();
                let words = format!("{}\nNothing was made.", words.join("\n"));
                put(Node::new("preview", Role::Status, "Preview", lay.values).with_text(&words));
                put(Self::button("apply", "Make this run", actions::APPLY));
            }
            out.extend(rows);
        }
        let mut put = |node: Node| {
            root.children.push(node.id.clone());
            out.push(node);
        };
        if let Some(list) = &self.list {
            let place = self.list_area(&lay);
            let (id, row) = match list.what {
                Listed::Runs(_) => ("runs", "run"),
                Listed::Saved(_) => ("transformations", "transformation"),
            };
            let mut node = Node::new(id, Role::List, list.heading(), place);
            node.state.busy = !list.is_answered();
            let rows: Vec<Node> = self
                .list_rows()
                .into_iter()
                .enumerate()
                .map(|(at, (name, _))| {
                    let id = format!("{row}/{at}");
                    let mut node = Node::new(&id, Role::ListItem, &name, Rect::default());
                    node.state.selected = at == list.at;
                    node.pos_in_set = Some(at as u16 + 1);
                    node.set_size = Some(list.len() as u16);
                    node
                })
                .collect();
            node.children = rows.iter().map(|row| row.id.clone()).collect();
            put(node);
            out.extend(rows);
        }
        let mut put = |node: Node| {
            root.children.push(node.id.clone());
            out.push(node);
        };
        if let Some((typing, field)) = &self.entry {
            let at = self.entry_area(lay.foot);
            let id = match typing {
                Typing::Eccentricity => "eccentricity",
                Typing::Name => "name",
            };
            let mut node = Node::new(id, Role::TextBox, self.entry_label().trim(), at);
            caret_text(field.value(), field.anchor(), field.cursor()).put(&mut node);
            node.state.focused = cx.focused;
            put(node);
        }
        if self.said.is_some() || self.ending.is_some() {
            put(Node::new("said", Role::Alert, &self.foot_words(), lay.foot));
        }
        out.insert(0, root);
        out
    }

    fn serialize(&self) -> Value {
        json!({
            "workspace": self.workspace,
            "view": self.view,
            "turn": self.camera.turn,
            "tilt": self.camera.tilt,
            "zoom": self.camera.zoom,
            "case": self.case,
            "body": self.body,
            "one": self.one,
            "numbers": self.numbers,
        })
    }

    fn tab_label(&self) -> Option<TabLabel> {
        Some(TabLabel {
            title: format!("Orbit: {}", visible(&self.run.as_ref()?.title)),
            modified: false,
        })
    }

    fn binding(&self) -> Option<Binding> {
        Some(Binding {
            resource: self.resource(),
            revision: None,
            generation: None,
        })
    }

    fn caret(&self, area: Rect) -> Option<Caret> {
        let (_, field) = self.entry.as_ref().filter(|_| self.said.is_none())?;
        let at = self.entry_area(self.lay(area).foot);
        let column = field.cursor_cells() - field.scroll(usize::from(at.width));
        Some(Caret {
            x: at.x + u16::try_from(column).ok()?,
            y: at.y,
            shape: CaretShape::Bar,
            phase: CaretPhase::Steady,
        })
    }

    fn text_entry(&self) -> bool {
        self.entry.is_some()
    }

    fn holds_escape(&self) -> bool {
        self.entry.is_some()
            || self.list.is_some()
            || self.ending.is_some()
            || self.back.is_some()
            || self.preview.is_some()
    }

    fn close_last_view(&mut self, cx: &mut Ctx) {
        let (resource, run) = (self.resource(), self.id().to_owned());
        let _ = cx.emit(|id| {
            Effect::new(
                id,
                resource,
                EffectBody::StudioRunLeave(StudioRunRef { run }),
            )
        });
    }
}
