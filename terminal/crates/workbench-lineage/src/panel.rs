//! The history pane: what it holds of one history, what it asks the history's
//! owner, and what a person or an agent does in it.
//!
//! What is on show belongs to one answer. It is not read again by itself when
//! a file is written: the pane says that it is old, and the change somebody is
//! looking at stays where it is. When the owner says no, nothing that was known
//! is shown any longer; when nobody answers, it stays and is said to be old.

mod draw;

use std::collections::{BTreeMap, BTreeSet};

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use theorem_workbench_core::completion::{Completion, CompletionPayload, Outcome};
use theorem_workbench_core::draft::{EXCERPT_LIMIT, SourceReference};
use theorem_workbench_core::effect::{Effect, EffectBody};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{Actor, EffectId, ResourceRef, client_scoped};
use theorem_workbench_core::lineage::{
    Lineage, LineageApplied, LineageApply, LineageChange, LineageChoice, LineageKind, LineageOne,
    LineagePreview, LineageSeen, LineageShown, LineageTarget, LineageTwo, LineageWithout,
    LineageWorked,
};
use theorem_workbench_core::panel::{PointerKind, TabLabel};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::{Ctx, OpenTarget, Panel, PanelMsg, PanelPointer, ViewCtx};
use theorem_workbench_text::visible::visible;

use crate::actions;

/// How many changes' texts are held at most.
const KNOWN: usize = 64;
/// How far the links of a change are followed at once.
const LEVELS: usize = 4;
/// The most lines the links of a change take.
const LINKS: usize = 300;
const WORKING: &str = "It is still being worked out.";
/// The name of the only repository a workspace has.
const REPOSITORY: &str = "";

#[derive(Clone, Debug, PartialEq, Eq)]
enum Opening {
    /// To be asked for as soon as something may be.
    Needed,
    Asked,
    Shown,
    /// Not shown, and why. Enter asks again.
    Failed(String),
}

/// What an unanswered request was for.
#[derive(Clone, Debug)]
enum Ask {
    Open,
    Show(String),
    /// The earlier and the later of the two.
    Compare(String, String),
    Without(Vec<String>, Vec<LineageChoice>),
    Recompute,
    /// By its request.
    Apply(String),
    Seen,
}

/// What would be without some changes, and how far somebody got with it.
#[derive(Clone, Debug)]
struct Trial {
    without: Vec<String>,
    choices: Vec<LineageChoice>,
    /// The last one that was worked out: it may have fewer choices.
    preview: Option<LineagePreview>,
    /// It is the preview of exactly these choices.
    current: bool,
    /// What the preview was sent with, so that a second try is the same one.
    request: Option<String>,
    /// Something was sent and it is not known what came of it.
    unsure: bool,
}

/// What is over the history.
#[derive(Clone, Debug)]
enum Over {
    Details,
    Compare {
        from: String,
        to: String,
        shown: Option<LineageShown>,
    },
    Trial(Box<Trial>),
    /// What the change is connected to.
    Links(String),
    Objects,
    /// The files of the picked change.
    Files,
    About,
    Worked(LineageWorked),
}

/// A line the pane says until something else is done.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Said {
    text: String,
    problem: bool,
}

/// One line of the links of a change.
#[derive(Clone, Debug)]
struct Link {
    depth: usize,
    /// A heading when it is of no change.
    change: Option<String>,
    how: &'static str,
    /// Listed above already, or with more links than are followed at once.
    note: &'static str,
}

pub struct LineagePanel {
    workspace: String,
    /// What the pane was opened for, and how much of it is listed now.
    target: LineageTarget,
    shown: LineageTarget,
    history: Option<Lineage>,
    opening: Opening,
    /// Why what is shown may be old.
    lost: Option<String>,
    /// Something was written since it was read.
    old: bool,
    /// It was this pane that wrote last.
    mine: bool,
    asked: Vec<(EffectId, Ask)>,

    /// The picked change, and the one it is to be compared with, by their ids.
    pick: String,
    against: Option<String>,
    /// The changes a preview leaves out.
    out: BTreeSet<String>,
    top: usize,
    /// What the changes did, as far as that was read.
    known: BTreeMap<String, LineageShown>,

    over: Option<Over>,
    /// The line picked in a list, or the first line shown of a text.
    line: usize,
    said: Option<Said>,

    area: Rect,
    focused: bool,
}

impl LineagePanel {
    #[must_use]
    pub fn restore(state: &Value) -> Self {
        let word = |key: &str| state.get(key).and_then(Value::as_str).unwrap_or("");
        let target = |key: &str| serde_json::from_value(state.get(key)?.clone()).ok();
        let about: LineageTarget = target("target").unwrap_or_else(LineageTarget::news);
        let shown = target("shown").filter(|shown: &LineageTarget| shown.what == about.what);
        Self {
            workspace: word("workspace").to_owned(),
            shown: shown.unwrap_or_else(|| about.clone()),
            target: about,
            history: None,
            opening: Opening::Needed,
            lost: None,
            old: false,
            mine: false,
            asked: vec![],
            pick: word("pick").to_owned(),
            against: None,
            out: state
                .get("out")
                .and_then(|out| serde_json::from_value(out.clone()).ok())
                .unwrap_or_default(),
            top: 0,
            known: BTreeMap::new(),
            over: None,
            line: 0,
            said: None,
            area: Rect::default(),
            focused: false,
        }
    }

    /// The change somebody looks at.
    #[must_use]
    pub fn picked(&self) -> Option<&LineageChange> {
        self.change(&self.pick)
    }

    fn resource(&self) -> ResourceRef {
        ResourceRef::Lineage {
            workspace: self.workspace.clone(),
            target: self.target.clone(),
        }
    }

    fn changes(&self) -> &[LineageChange] {
        self.history.as_ref().map_or(&[], |it| &it.changes)
    }

    fn change(&self, id: &str) -> Option<&LineageChange> {
        self.changes().iter().find(|it| it.id == id)
    }

    fn place(&self) -> usize {
        let at = self.changes().iter().position(|it| it.id == self.pick);
        at.unwrap_or(0)
    }

    // ---- what is said and asked ----

    fn say(&mut self, text: impl Into<String>) {
        self.said = Some(Said {
            text: text.into(),
            problem: false,
        });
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

    fn ask(&mut self, body: EffectBody, ask: Ask, cx: &mut Ctx) -> bool {
        let resource = self.resource();
        match cx.emit(|id| Effect::new(id, resource, body)) {
            Ok(id) => {
                self.asked.push((id, ask));
                true
            }
            Err(error) => {
                self.refuse(format!("That was not sent: {error}."), cx);
                false
            }
        }
    }

    fn one(&self, change: String) -> LineageOne {
        LineageOne {
            target: self.shown.whole(),
            change,
        }
    }

    /// Ask for whatever is missing now. Called after every message that may
    /// ask for something.
    fn fetch(&mut self, cx: &mut Ctx) {
        if cx.is_silent() || !cx.workspace().is_set() {
            return;
        }
        if self.opening == Opening::Needed {
            self.opening = Opening::Asked;
            let body = if self.shown.is_news() {
                EffectBody::LineageSince
            } else {
                EffectBody::LineageOpen(self.shown.clone())
            };
            if !self.ask(body, Ask::Open, cx) {
                self.opening = Opening::Failed("The history was not asked for.".to_owned());
            }
            return;
        }
        // One at a time: whoever runs through the list wants the last of them.
        let reading = self
            .asked
            .iter()
            .any(|(_, ask)| matches!(ask, Ask::Show(_)));
        if self.opening != Opening::Shown || self.lost.is_some() || reading {
            return;
        }
        if let Some(change) = self.unread() {
            let body = EffectBody::LineageShow(self.one(change.clone()));
            self.ask(body, Ask::Show(change), cx);
        }
    }

    /// The picked change, when there is more to read of it.
    fn unread(&self) -> Option<String> {
        let picked = self.picked()?;
        // The list of what is new says all that it knows.
        let more = picked.kind != LineageKind::Gap && !self.shown.is_news();
        (more && !self.known.contains_key(&picked.id)).then(|| picked.id.clone())
    }

    fn read_again(&mut self) {
        self.lost = None;
        self.opening = Opening::Needed;
    }

    // ---- what is answered ----

    fn on_completion(&mut self, done: Completion, cx: &mut Ctx) {
        let Some(at) = self.asked.iter().position(|(id, _)| *id == done.effect) else {
            return;
        };
        let (_, ask) = self.asked.remove(at);
        match done.outcome {
            Outcome::Accepted => self.on_answer(ask, done.payload, cx),
            Outcome::Refused { code, reason } => self.on_refusal(ask, &code, reason, cx),
            Outcome::Failed { reason } => self.on_silence(ask, reason, cx),
            Outcome::Uncertain { reason } => self.on_silence(ask, reason, cx),
        }
    }

    fn on_answer(&mut self, ask: Ask, payload: Option<CompletionPayload>, cx: &mut Ctx) {
        use CompletionPayload as P;
        match (ask, payload) {
            (Ask::Open, Some(P::Lineage(history))) => self.take(*history),
            (Ask::Open, _) => self.fail("The history could not be read.".to_owned()),
            (Ask::Show(change), Some(P::LineageShown(shown))) => self.keep(change, *shown),
            (Ask::Show(change), _) => self.unreadable(change, "What it did could not be read."),
            (Ask::Compare(from, to), Some(P::LineageShown(answer))) => {
                if let Some(shown) = self.comparison_of(&from, &to) {
                    *shown = Some(*answer);
                }
            }
            (Ask::Without(without, choices), Some(P::LineagePreview(preview))) => {
                if let Some(trial) = self.trial_of(&without, &choices) {
                    trial.preview = Some(*preview);
                    trial.current = true;
                    if self.said.as_ref().is_some_and(|it| it.text == WORKING) {
                        self.said = None;
                    }
                }
            }
            // What a person is trying stays in front: they may be about to apply it.
            (Ask::Recompute, Some(P::LineageWorked(_)))
                if matches!(self.over, Some(Over::Trial(_))) =>
            {
                self.say("That was worked out. Close this and ask again to see it.");
            }
            (Ask::Recompute, Some(P::LineageWorked(worked))) => self.show(Over::Worked(worked)),
            (Ask::Apply(_), Some(P::LineageApplied(applied))) => self.applied(&applied),
            (Ask::Apply(request), _) => {
                let why = "The answer could not be read.".to_owned();
                self.on_silence(Ask::Apply(request), why, cx);
            }
            (Ask::Seen, _) => {
                self.say("All of this was seen. The next time, only what comes after it is here.");
            }
            _ => {}
        }
    }

    /// The owner was asked and said no.
    fn on_refusal(&mut self, ask: Ask, code: &str, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open => self.fail(reason),
            Ask::Show(change) => {
                self.old |= code == "change_unknown";
                self.unreadable(change, &reason);
            }
            Ask::Compare(from, to) => {
                if self.comparison_of(&from, &to).is_some() {
                    self.over = None;
                }
                self.refuse(reason, cx);
            }
            Ask::Without(without, choices) => {
                if self.trial_of(&without, &choices).is_some() {
                    self.over = None;
                }
                self.refuse(reason, cx);
            }
            // Its owner does not know either, so a second try has to be the
            // same one.
            Ask::Apply(_) if code == "uncertain" => self.on_silence(ask, reason, cx),
            Ask::Apply(request) => {
                let moved = matches!(code, "moved_on" | "undecided");
                if let Some(trial) = self.trial_sent(&request) {
                    trial.unsure = false;
                    if moved || code == "request_reused" {
                        trial.request = None;
                    }
                }
                self.refuse(reason, cx);
                if moved && let Some(Over::Trial(trial)) = &mut self.over {
                    // Written since: other places may disagree now.
                    trial.choices.clear();
                    self.old = true;
                    self.preview(cx);
                }
            }
            Ask::Recompute | Ask::Seen => self.refuse(reason, cx),
        }
    }

    /// Nobody answered: what is shown stays, and is said to be old.
    fn on_silence(&mut self, ask: Ask, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open if self.history.is_none() => self.fail(reason),
            Ask::Open => {
                self.opening = Opening::Shown;
                self.lost = Some(reason);
            }
            Ask::Show(change) => self.unreadable(change, &reason),
            Ask::Apply(request) => {
                if let Some(trial) = self.trial_sent(&request) {
                    trial.unsure = true;
                    self.refuse(
                        format!(
                            "It is not known whether it was written: {reason} Enter asks again, \
                             and it happens at most once."
                        ),
                        cx,
                    );
                } else {
                    // Nobody waits for it here any more; the history says.
                    self.read_again();
                }
            }
            Ask::Compare(from, to) => {
                if self.comparison_of(&from, &to).is_some() {
                    self.over = None;
                }
                self.refuse(reason, cx);
            }
            Ask::Without(without, choices) => {
                if self.trial_of(&without, &choices).is_some() {
                    self.over = None;
                }
                self.refuse(reason, cx);
            }
            Ask::Recompute | Ask::Seen => self.refuse(reason, cx),
        }
    }

    /// Nothing that was known of it is shown any longer.
    fn fail(&mut self, reason: String) {
        self.history = None;
        self.known.clear();
        self.against = None;
        self.over = None;
        self.lost = None;
        self.old = false;
        self.opening = Opening::Failed(reason);
    }

    fn take(&mut self, history: Lineage) {
        let has = |id: &str| history.changes.iter().any(|it| it.id == id);
        self.out.retain(|id| has(id));
        self.against = self.against.take().filter(|id| has(id));
        if !has(&self.pick) {
            // What explains something is at its end; what is new starts where
            // somebody left off.
            let first = if self.shown.is_news() {
                history.changes.first()
            } else {
                history.changes.last()
            };
            self.pick = first.map_or(String::new(), |it| it.id.clone());
        }
        if !matches!(self.over, Some(Over::Details)) {
            self.over = None;
        }
        self.line = 0;
        self.known.clear();
        // What was asked of the one before says nothing of this one.
        self.asked.retain(|(_, ask)| matches!(ask, Ask::Apply(_)));
        self.opening = Opening::Shown;
        self.lost = None;
        self.old = false;
        self.history = Some(history);
        self.keep_in_view();
    }

    fn keep(&mut self, change: String, shown: LineageShown) {
        if self.known.len() >= KNOWN {
            self.known.clear();
        }
        self.known.insert(change, shown);
    }

    fn unreadable(&mut self, change: String, why: &str) {
        let notes = vec![why.to_owned()];
        self.keep(
            change,
            LineageShown {
                notes,
                ..LineageShown::default()
            },
        );
    }

    /// The place of the answer in the comparison on show, when it is of these two.
    fn comparison_of(&mut self, a: &str, b: &str) -> Option<&mut Option<LineageShown>> {
        match &mut self.over {
            Some(Over::Compare { from, to, shown }) if from == a && to == b => Some(shown),
            _ => None,
        }
    }

    /// The preview on show, when it is of these changes and choices.
    fn trial_of(&mut self, without: &[String], choices: &[LineageChoice]) -> Option<&mut Trial> {
        match &mut self.over {
            Some(Over::Trial(trial)) if trial.without == without && trial.choices == choices => {
                Some(trial)
            }
            _ => None,
        }
    }

    fn trial_sent(&mut self, request: &str) -> Option<&mut Trial> {
        match &mut self.over {
            Some(Over::Trial(trial)) if trial.request.as_deref() == Some(request) => Some(trial),
            _ => None,
        }
    }

    fn applied(&mut self, applied: &LineageApplied) {
        if self.trial_sent(&applied.request).is_some() {
            self.over = None;
        }
        let path = visible(&applied.path);
        self.say(if applied.again {
            format!("{path} was written the first time already. Nothing was done twice.")
        } else {
            format!("{path} was written. That is a change of its own, and can be taken out again.")
        });
        self.pick.clone_from(&applied.change);
        self.out.clear();
        // What was written is told too, before this answer or after it.
        self.mine = !self.old;
        self.read_again();
    }

    // ---- going about ----

    fn height(&self) -> usize {
        usize::from(self.lay(self.area).list.height)
    }

    fn keep_in_view(&mut self) {
        let height = self.height().max(1);
        let at = self.place();
        self.top = self.top.clamp((at + 1).saturating_sub(height), at);
    }

    fn go_to(&mut self, at: usize) {
        let at = at.min(self.changes().len().saturating_sub(1));
        if let Some(change) = self.changes().get(at) {
            self.pick = change.id.clone();
            self.keep_in_view();
        }
    }

    fn pick_change(&mut self, id: &str, cx: &mut Ctx) {
        if self.change(id).is_none() {
            return self.refuse("There is no such change in this history.", cx);
        }
        id.clone_into(&mut self.pick);
        self.keep_in_view();
    }

    /// One step through the changes: what is on show is read, never done again.
    fn step(&mut self, forward: bool, cx: &mut Ctx) {
        let at = self.place();
        if self.changes().is_empty() {
            return self.refuse("No history is open here.", cx);
        }
        match (forward, at.checked_sub(1)) {
            (true, _) if at + 1 == self.changes().len() => {
                self.refuse("This is the last change.", cx);
            }
            (true, _) => self.go_to(at + 1),
            (false, Some(before)) => self.go_to(before),
            (false, None) => self.refuse("This is the first change.", cx),
        }
    }

    /// What came directly of `id`: what was made from it first, then what
    /// continues it.
    fn results(&self, id: &str) -> Vec<(&str, &'static str)> {
        let of = |picks: fn(&LineageChange) -> &[String], how| {
            let all = self.changes().iter();
            all.filter(move |it| picks(it).iter().any(|from| from == id))
                .map(move |it| (it.id.as_str(), how))
        };
        of(|it| &it.inputs, "used by")
            .chain(of(|it| &it.parents, "continued by"))
            .collect()
    }

    /// What `id` came directly from.
    fn causes(&self, id: &str) -> Vec<(&str, &'static str)> {
        let Some(change) = self.change(id) else {
            return vec![];
        };
        let made = change.inputs.iter().map(|id| (id.as_str(), "made from"));
        let after = change.parents.iter().map(|id| (id.as_str(), "continues"));
        made.chain(after).collect()
    }

    fn follow(&mut self, forward: bool, cx: &mut Ctx) {
        let links = if forward {
            self.results(&self.pick)
        } else {
            self.causes(&self.pick)
        };
        let to = links.iter().find(|(id, _)| self.change(id).is_some());
        match to.map(|(id, _)| (*id).to_owned()) {
            Some(id) => self.pick_change(&id, cx),
            None if forward => self.refuse("Nothing is known to have come of it.", cx),
            None => self.refuse("Nothing it came from is known.", cx),
        }
    }

    /// Everything that depends on `ids`, through whatever is between.
    fn dependents(&self, ids: &BTreeSet<String>) -> Vec<&str> {
        // Each is listed after everything it is known to come after.
        let mut found: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
        let mut out = vec![];
        for change in self.changes() {
            let mut from = change.inputs.iter().chain(&change.parents);
            if !found.contains(change.id.as_str()) && from.any(|id| found.contains(id.as_str())) {
                found.insert(&change.id);
                out.push(change.id.as_str());
            }
        }
        out
    }

    /// The links of `root`, as far as they are followed at once.
    fn links(&self, root: &str) -> Vec<Link> {
        let line = |depth, change: Option<&str>, how, note| Link {
            depth,
            change: change.map(str::to_owned),
            how,
            note,
        };
        let mut out = vec![line(0, Some(root), "", "")];
        for (heading, none, forward) in [
            ("Came from", "Nothing it came from is known.", false),
            ("Led to", "Nothing is known to have come of it.", true),
        ] {
            out.push(line(0, None, heading, ""));
            let next = |id: &str| {
                if forward {
                    self.results(id)
                } else {
                    self.causes(id)
                }
            };
            let mut seen = BTreeSet::from([root]);
            let before = out.len();
            // Borrowed from the history and not from `root`'s own links.
            let root = self.change(root).map_or("", |it| it.id.as_str());
            // The last of it is the next to be listed.
            let first = next(root).into_iter().rev();
            let mut rest: Vec<(usize, &str, &str)> = first.map(|(id, how)| (1, id, how)).collect();
            while let Some((depth, id, how)) = rest.pop() {
                if out.len() >= LINKS {
                    out.push(line(
                        0,
                        None,
                        "There is more. Enter on a change goes on there.",
                        "",
                    ));
                    break;
                }
                let more = next(id);
                let note = if !seen.insert(id) {
                    "listed above"
                } else if self.change(id).is_none() {
                    "not listed here"
                } else if depth == LEVELS && !more.is_empty() {
                    "goes on"
                } else {
                    ""
                };
                if note.is_empty() {
                    let more = more.into_iter().rev();
                    rest.extend(more.map(|(id, how)| (depth + 1, id, how)));
                }
                out.push(line(depth, Some(id), how, note));
            }
            if out.len() == before {
                out.push(line(1, None, none, ""));
            }
        }
        out
    }

    // ---- what a person or an agent does ----

    fn show(&mut self, over: Over) {
        self.over = Some(over);
        self.line = 0;
    }

    fn compare(&mut self, with: Option<&str>, cx: &mut Ctx) {
        if self.shown.is_news() {
            let why = "A file's own history compares two of its changes. h opens it.";
            return self.refuse(why, cx);
        }
        let Some(picked) = self.picked().map(|it| it.id.clone()) else {
            return self.refuse("Pick a change first.", cx);
        };
        let other = with.map(str::to_owned).or_else(|| self.against.clone());
        match other {
            Some(other) if other == picked => {
                self.against = None;
                self.say("Nothing is compared now.");
            }
            Some(other) if self.change(&other).is_none() => {
                self.refuse("There is no such change in this history.", cx);
            }
            Some(other) => {
                let mut pair = [other, picked];
                pair.sort_by_key(|id| self.changes().iter().position(|it| it.id == *id));
                let [from, to] = pair;
                let body = EffectBody::LineageCompare(LineageTwo {
                    target: self.shown.whole(),
                    from: from.clone(),
                    to: to.clone(),
                });
                if self.ask(body, Ask::Compare(from.clone(), to.clone()), cx) {
                    self.show(Over::Compare {
                        from,
                        to,
                        shown: None,
                    });
                }
            }
            None => {
                self.say("This is kept to compare with. Pick another change and press c.");
                self.against = Some(picked);
            }
        }
    }

    fn leave_out(&mut self, change: Option<&str>, cx: &mut Ctx) {
        let id = change.unwrap_or(&self.pick).to_owned();
        match self.change(&id).map(|it| it.kind) {
            None => self.refuse("There is no such change in this history.", cx),
            Some(LineageKind::Gap) => self.refuse("Nothing is known here to leave out.", cx),
            Some(LineageKind::Receipt) => {
                self.refuse("What went out cannot be taken back here.", cx);
            }
            Some(_) if self.shown.is_news() => {
                let why = "A file's own history takes a change out. h opens it.";
                self.refuse(why, cx);
            }
            Some(_) => {
                if !self.out.remove(&id) {
                    self.out.insert(id);
                }
            }
        }
    }

    /// Show what would be without `named`, without the changes that were marked,
    /// or without the picked one.
    fn without(&mut self, named: Option<&str>, cx: &mut Ctx) {
        let wanted: BTreeSet<String> = match named {
            Some(named) => named.split(',').map(|it| it.trim().to_owned()).collect(),
            None if self.out.is_empty() => BTreeSet::from([self.pick.clone()]),
            None => self.out.clone(),
        };
        let all = self.changes().iter().map(|it| it.id.clone());
        let without: Vec<String> = all.filter(|id| wanted.contains(id)).collect();
        if without.is_empty() || without.len() < wanted.len() {
            return self.refuse("There is no such change in this history.", cx);
        }
        if self.shown.is_news() {
            let why = "A file's own history takes a change out. h opens it.";
            return self.refuse(why, cx);
        }
        self.show(Over::Trial(Box::new(Trial {
            without,
            choices: vec![],
            preview: None,
            current: false,
            request: None,
            unsure: false,
        })));
        self.preview(cx);
    }

    /// Work the preview out with the choices as they are now.
    fn preview(&mut self, cx: &mut Ctx) {
        let Some(Over::Trial(trial)) = &mut self.over else {
            return;
        };
        trial.current = false;
        trial.request = None;
        let (without, choices) = (trial.without.clone(), trial.choices.clone());
        let body = EffectBody::LineageWithout(LineageWithout {
            target: self.shown.whole(),
            without: without.clone(),
            choices: choices.clone(),
        });
        self.ask(body, Ask::Without(without, choices), cx);
    }

    /// Whether the previewed text is being written now.
    fn writing(&self) -> bool {
        self.asked
            .iter()
            .any(|(_, ask)| matches!(ask, Ask::Apply(_)))
    }

    /// Decide the next place where the texts disagree, or the last one again.
    fn choose(&mut self, choice: Option<LineageChoice>, cx: &mut Ctx) {
        let writing = self.writing();
        let Some(Over::Trial(trial)) = &mut self.over else {
            return self.refuse("Nothing is previewed here.", cx);
        };
        if writing || trial.unsure {
            let why = "It may be written already. Enter asks for that first.";
            return self.refuse(why, cx);
        }
        let text = trial.preview.as_ref().and_then(|it| it.text.as_ref());
        let clashes = text.map_or(0, |text| text.clashes.len());
        match choice {
            Some(_) if trial.choices.len() >= clashes => {
                return self.refuse("Everything is decided.", cx);
            }
            Some(choice) => trial.choices.push(choice),
            None if trial.choices.pop().is_none() => {
                return self.refuse("Nothing was decided yet.", cx);
            }
            None => {}
        }
        self.preview(cx);
    }

    /// Why the previewed text cannot be written now.
    fn not_applied(&self) -> Option<&'static str> {
        let Some(Over::Trial(trial)) = &self.over else {
            return Some("Nothing is previewed here.");
        };
        let Some(preview) = trial.preview.as_ref().filter(|_| trial.current) else {
            return Some(WORKING);
        };
        let applies = self.history.as_ref().is_some_and(|it| it.applies);
        match &preview.text {
            Some(_) if self.writing() => Some("It is being written."),
            Some(text) if applies => match &text.to {
                None => {
                    Some("Decide first which text to have: 1 keeps it, 2 takes the one before.")
                }
                Some(to) if *to == text.from => Some("Nothing in the file would change."),
                Some(_) => None,
            },
            // Each thing in it is somebody else's, and has its own way to be
            // changed.
            _ => Some("This is a record of it. Nothing is written from here."),
        }
    }

    /// Write the previewed text into the file. However often it is sent, it
    /// happens once.
    fn apply(&mut self, cx: &mut Ctx) {
        if let Some(why) = self.not_applied() {
            return self.refuse(why, cx);
        }
        let Some(Over::Trial(trial)) = &self.over else {
            return;
        };
        let text = trial.preview.as_ref().and_then(|it| it.text.as_ref());
        let Some((from, Some(to))) = text.map(|text| (text.from.clone(), text.to.clone())) else {
            return;
        };
        let apply = LineageApply {
            target: self.shown.whole(),
            without: trial.without.clone(),
            choices: trial.choices.clone(),
            from,
            to,
            request: trial.request.clone().unwrap_or_default(),
        };
        let (panel, client) = (cx.panel().0.clone(), cx.client().to_owned());
        let resource = self.resource();
        let mut request = String::new();
        let sent = cx.emit(|id| {
            let mut apply = apply;
            if apply.request.is_empty() {
                apply.request = client_scoped(&client, &format!("{panel}.{}", id.0));
            }
            request.clone_from(&apply.request);
            Effect::new(id, resource, EffectBody::LineageApply(apply))
        });
        match sent {
            Ok(id) => {
                self.asked.push((id, Ask::Apply(request.clone())));
                if let Some(Over::Trial(trial)) = &mut self.over {
                    trial.request = Some(request);
                    trial.unsure = false;
                }
            }
            Err(error) => self.refuse(format!("That was not sent: {error}."), cx),
        }
    }

    fn recompute(&mut self, cx: &mut Ctx) {
        let Some(id) = self.picked().map(|it| it.id.clone()) else {
            return self.refuse("Pick a change first.", cx);
        };
        let body = EffectBody::LineageRecompute(self.one(id));
        self.ask(body, Ask::Recompute, cx);
    }

    fn narrow(&mut self, object: Option<&str>, cx: &mut Ctx) {
        let name = match (object, &self.over) {
            (Some(object), _) => Some(object.to_owned()),
            (None, Some(Over::Objects)) => self.listed_object().map(|(name, _)| name.to_owned()),
            (None, _) => self.picked().map(|it| it.object.clone()),
        };
        let objects = self.history.iter().flat_map(|it| &it.objects);
        let name = name.filter(|name| objects.into_iter().any(|it| it.name == *name));
        match name {
            Some(name) => {
                self.shown = self.shown.whole();
                self.shown.object = Some(name);
                self.over = None;
                self.read_again();
            }
            None => self.refuse("This history has no such object.", cx),
        }
    }

    fn widen(&mut self, cx: &mut Ctx) {
        if self.shown == self.shown.whole() {
            return self.refuse("This is all of it.", cx);
        }
        self.shown = self.shown.whole();
        self.read_again();
    }

    /// The object picked in the list of them, and the change it is at.
    fn listed_object(&self) -> Option<(&str, &str)> {
        let object = self.history.as_ref()?.objects.get(self.line)?;
        Some((&object.name, &object.change))
    }

    // ---- files ----

    /// The files the picked change is about.
    fn files(&self) -> Vec<&str> {
        let Some(change) = self.picked().filter(|_| self.shown.is_news()) else {
            return self.shown.path().into_iter().collect();
        };
        if change.object.is_empty() {
            change.fields.iter().map(|it| it.name.as_str()).collect()
        } else {
            vec![&change.object]
        }
    }

    /// The one file something is asked of. With several, they are listed first.
    fn file(&mut self, named: Option<&str>, cx: &mut Ctx) -> Option<String> {
        let files = self.files();
        let found = match (named, &self.over) {
            (Some(named), _) => files.iter().find(|it| **it == named),
            (None, Some(Over::Files)) => files.get(self.line),
            (None, _) if files.len() == 1 => files.first(),
            (None, _) if files.len() > 1 => {
                self.show(Over::Files);
                return None;
            }
            (None, _) => None,
        };
        let found = found.map(|it| (*it).to_owned());
        if found.is_none() {
            self.refuse("No file is known here.", cx);
        }
        found
    }

    fn open_file(&mut self, named: Option<&str>, cx: &mut Ctx) {
        let workspace = self.workspace.clone();
        if let Some(table) = self.shown.what.strip_prefix("table:") {
            let table = table.to_owned();
            return cx.open(OpenTarget::Table { workspace, table });
        }
        if let Some(path) = self.file(named, cx) {
            cx.open(OpenTarget::File { workspace, path });
        }
    }

    /// The file as it was at the picked commit, with the name it had then.
    fn open_revision(&mut self, named: Option<&str>, cx: &mut Ctx) {
        let picked = self.picked().filter(|it| it.source == "git");
        let Some(commit) = picked.and_then(|it| it.cursor.clone()) else {
            return self.refuse("Pick a commit first.", cx);
        };
        let then = picked.map(|it| it.object.clone());
        let path = match then.filter(|then| !then.is_empty() && named.is_none()) {
            Some(then) => Some(then),
            None => self.file(named, cx),
        };
        if let Some(path) = path {
            cx.open(OpenTarget::Revision {
                workspace: self.workspace.clone(),
                repository: REPOSITORY.to_owned(),
                commit,
                path,
            });
        }
    }

    fn open_history(&mut self, named: Option<&str>, cx: &mut Ctx) {
        if !self.shown.is_news() {
            return self.refuse("This is its history.", cx);
        }
        if let Some(path) = self.file(named, cx) {
            cx.open(OpenTarget::Lineage {
                workspace: self.workspace.clone(),
                target: LineageTarget::file(&path),
            });
        }
    }

    fn seen(&mut self, cx: &mut Ctx) {
        let cursor = self.history.as_ref().and_then(|it| it.cursor.clone());
        match cursor {
            Some(cursor) => {
                let body = EffectBody::LineageSeen(LineageSeen { cursor });
                self.ask(body, Ask::Seen, cx);
            }
            None => self.refuse("Only the list of what is new is marked as seen.", cx),
        }
    }

    /// Put what is on show into the message to Theo. It is the person who
    /// sends it.
    fn refer(&mut self, cx: &mut Ctx) {
        let Some((label, text)) = self.in_words() else {
            return self.refuse("Pick a change first.", cx);
        };
        let title = self.history.as_ref().map(|it| it.title.clone());
        let path = self.files().first().map(|it| (*it).to_owned());
        let excerpt: String = text.chars().take(EXCERPT_LIMIT).collect();
        let excerpt_cut = excerpt.len() < text.len();
        cx.refer(SourceReference {
            path: path.or(title).unwrap_or_default(),
            range: None,
            label: Some(label.clone()),
            excerpt: Some(excerpt),
            excerpt_cut,
        });
        self.say(format!(
            "{} was added to the message to Theo. Nothing was sent.",
            visible(&label)
        ));
    }

    // ---- keys ----

    /// Whether what is over the history is a list with a picked line.
    fn lists(&self) -> bool {
        matches!(
            self.over,
            Some(Over::Links(_) | Over::Objects | Over::Files)
        )
    }

    /// How many lines what is over the history has.
    fn lines(&self) -> usize {
        match &self.over {
            Some(Over::Links(root)) => self.links(root).len(),
            Some(Over::Objects) => self.history.as_ref().map_or(0, |it| it.objects.len()),
            Some(Over::Files) => self.files().len(),
            Some(_) => self.over_lines(self.area.width).len(),
            None => 0,
        }
    }

    fn go_to_line(&mut self, to: usize, down: bool) {
        let page = usize::from(self.lay(self.area).body.height).max(1);
        let lines = self.lines();
        // A list ends at its last line; a text when its last line is in view.
        let last = lines.saturating_sub(if self.lists() { 1 } else { page });
        self.line = to.min(last);
        let Some(Over::Links(root)) = &self.over else {
            return;
        };
        // A heading is not a change to be at.
        let links = self.links(root);
        let is = |at: &usize| links.get(*at).is_some_and(|it| it.change.is_some());
        let found = if down {
            (self.line..links.len()).find(is)
        } else {
            (0..=self.line).rev().find(is)
        };
        let found = found.or_else(|| (0..links.len()).find(is));
        self.line = found.unwrap_or(0);
        if let Some(id) = links.get(self.line).and_then(|it| it.change.clone())
            && self.change(&id).is_some()
        {
            self.pick = id;
            self.keep_in_view();
        }
    }

    fn on_over_key(&mut self, key: Key, cx: &mut Ctx) {
        let page = usize::from(self.lay(self.area).body.height).max(2) - 1;
        let trial = matches!(self.over, Some(Over::Trial(_)));
        let id = match key {
            Key::Up | Key::Char('k') => {
                return self.go_to_line(self.line.saturating_sub(1), false);
            }
            Key::Down | Key::Char('j') => return self.go_to_line(self.line + 1, true),
            Key::PageUp => return self.go_to_line(self.line.saturating_sub(page), false),
            Key::PageDown => return self.go_to_line(self.line + page, true),
            Key::Home => return self.go_to_line(0, true),
            Key::End => return self.go_to_line(usize::MAX, false),
            Key::Esc => return self.leave(),
            Key::Enter if trial => actions::APPLY,
            Key::Enter => return self.enter(cx),
            Key::Backspace if trial => actions::UNDECIDE,
            Key::Char(c) => match c {
                '1' if trial => actions::KEEP_NOW,
                '2' if trial => actions::TAKE_BEFORE,
                'u' if trial => actions::UNDECIDE,
                't' => actions::REFER,
                'e' if matches!(self.over, Some(Over::Objects)) => actions::OBJECT,
                'o' => actions::FILE,
                'O' => actions::REVISION,
                'h' if matches!(self.over, Some(Over::Files)) => actions::HISTORY,
                'c' if matches!(self.over, Some(Over::Details | Over::Links(_))) => {
                    actions::COMPARE
                }
                'p' if matches!(self.over, Some(Over::Details | Over::Links(_))) => {
                    actions::WITHOUT
                }
                _ => return,
            },
            _ => return,
        };
        self.act(id, cx);
    }

    /// What Enter does in what is over the history.
    fn enter(&mut self, cx: &mut Ctx) {
        match &self.over {
            Some(Over::Links(_)) => {
                let root = self.pick.clone();
                self.show(Over::Links(root));
            }
            Some(Over::Objects) => {
                let at = self.listed_object().map(|(_, change)| change.to_owned());
                self.over = None;
                if let Some(at) = at {
                    self.pick_change(&at, cx);
                }
            }
            Some(Over::Files) => self.act(actions::HISTORY, cx),
            _ => self.leave(),
        }
    }

    /// Close what is over the history. Nothing is undone by that.
    fn leave(&mut self) {
        if let Some(Over::Trial(trial)) = self.over.take()
            && trial.unsure
        {
            self.say("Reading the history again: it has the change if it was written.");
            self.read_again();
        }
        self.line = 0;
    }

    fn on_key(&mut self, key: &KeyInput, cx: &mut Ctx) {
        if key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT) {
            return;
        }
        self.said = None;
        if let Opening::Failed(_) = self.opening {
            if key.key() == Key::Enter {
                self.opening = Opening::Needed;
            }
            return;
        }
        if self.over.is_some() {
            return self.on_over_key(key.key(), cx);
        }
        let page = self.height().max(2) - 1;
        let at = self.place();
        let id = match key.key() {
            Key::Up | Key::Char('k') => return self.go_to(at.saturating_sub(1)),
            Key::Down | Key::Char('j') => return self.go_to(at + 1),
            Key::PageUp => return self.go_to(at.saturating_sub(page)),
            Key::PageDown => return self.go_to(at + page),
            Key::Home => return self.go_to(0),
            Key::End => return self.go_to(usize::MAX),
            Key::Left => actions::CAUSE,
            Key::Right => actions::RESULT,
            Key::Enter if self.lost.is_some() => actions::AGAIN,
            Key::Enter => actions::DETAILS,
            Key::Backspace => actions::BACK,
            Key::Char(c) => match c {
                ' ' => actions::NEXT,
                'c' => actions::COMPARE,
                'x' => actions::LEAVE_OUT,
                'p' => actions::WITHOUT,
                'R' => actions::RECOMPUTE,
                't' => actions::REFER,
                'g' => actions::LINKS,
                'd' => actions::OBJECTS,
                'i' => actions::ABOUT,
                'e' => actions::OBJECT,
                'a' => actions::WHOLE,
                'o' => actions::FILE,
                'O' => actions::REVISION,
                'h' => actions::HISTORY,
                'r' => actions::AGAIN,
                'm' => actions::SEEN,
                _ => return,
            },
            _ => return,
        };
        self.act(id, cx);
    }

    fn act(&mut self, id: &str, cx: &mut Ctx) {
        let option = cx.args().option().map(str::to_owned);
        let option = option.as_deref();
        match id {
            actions::PICK => match option {
                Some(change) => self.pick_change(change, cx),
                None => self.refuse("Give the change's id as the option.", cx),
            },
            actions::NEXT => self.step(true, cx),
            actions::BACK => self.step(false, cx),
            actions::CAUSE => self.follow(false, cx),
            actions::RESULT => self.follow(true, cx),
            actions::DETAILS | actions::LINKS if self.picked().is_none() => {
                self.refuse("Pick a change first.", cx);
            }
            actions::DETAILS => self.show(Over::Details),
            actions::LINKS => self.show(Over::Links(self.pick.clone())),
            actions::COMPARE => self.compare(option, cx),
            actions::LEAVE_OUT => self.leave_out(option, cx),
            actions::WITHOUT => self.without(option, cx),
            actions::KEEP_NOW => self.choose(Some(LineageChoice::Now), cx),
            actions::TAKE_BEFORE => self.choose(Some(LineageChoice::Before), cx),
            actions::UNDECIDE => self.choose(None, cx),
            actions::APPLY => self.apply(cx),
            actions::RECOMPUTE => self.recompute(cx),
            actions::OBJECTS if self.history.as_ref().is_none_or(|it| it.objects.is_empty()) => {
                self.refuse("This history is of one thing only.", cx);
            }
            actions::OBJECTS => self.show(Over::Objects),
            actions::OBJECT => self.narrow(option, cx),
            actions::WHOLE => self.widen(cx),
            actions::ABOUT if self.history.is_none() => {
                self.refuse("No history is open here.", cx);
            }
            actions::ABOUT => self.show(Over::About),
            actions::REFER => self.refer(cx),
            actions::FILE => self.open_file(option, cx),
            actions::REVISION => self.open_revision(option, cx),
            actions::HISTORY => self.open_history(option, cx),
            actions::AGAIN => self.read_again(),
            actions::SEEN => self.seen(cx),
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
        let below = |r: Rect| usize::try_from(p.y - i32::from(r.y)).unwrap_or(0);
        match p.kind {
            PointerKind::Wheel { dy, .. } if self.over.is_some() => {
                let by = if self.lists() { 1 } else { 3 };
                let to = if dy < 0 {
                    self.line.saturating_sub(by)
                } else {
                    self.line + by
                };
                self.go_to_line(to, dy > 0);
            }
            PointerKind::Wheel { dy, .. } => {
                let last = self.changes().len().saturating_sub(self.height().max(1));
                let to = self.top.saturating_add_signed(dy.signum() as isize * 3);
                self.top = to.min(last);
            }
            PointerKind::Down(_) if self.lists() && inside(lay.body) => {
                let at = self.list_top(lay.body.height) + below(lay.body);
                if at < self.lines() {
                    self.go_to_line(at, true);
                    if p.clicks >= 2 {
                        self.enter(cx);
                    }
                }
            }
            PointerKind::Down(_) if self.over.is_none() && inside(lay.list) => {
                let at = self.top + below(lay.list);
                if at < self.changes().len() {
                    self.go_to(at);
                    if p.clicks >= 2 {
                        self.act(actions::DETAILS, cx);
                    }
                }
            }
            _ => {}
        }
    }

    /// Something was written. What is shown is not changed under somebody who
    /// reads it.
    fn on_written(&mut self, path: &str) {
        let about = path == "." || self.target.is_news() || self.target.path() == Some(path);
        if about && self.history.is_some() {
            if std::mem::take(&mut self.mine) {
                self.read_again();
            } else {
                self.old = true;
            }
        }
    }
}

impl Panel for LineagePanel {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        match msg {
            PanelMsg::Key(key) => self.on_key(&key, cx),
            // The browser sends what was typed as text, never as keys.
            PanelMsg::Text(text) => {
                let mut chars = text.chars();
                if let (Some(c), None) = (chars.next(), chars.next()) {
                    self.on_key(&KeyInput::new(Key::Char(c), Mods::NONE), cx);
                }
            }
            PanelMsg::Pointer(p) => self.on_pointer(p, cx),
            PanelMsg::Action(id) => {
                self.said = None;
                self.act(id.as_str(), cx);
            }
            PanelMsg::Resize { area, .. } => {
                let at = self.place();
                let seen = at >= self.top && at < self.top + self.height().max(1);
                self.area = Rect::new(0, 0, area.width, area.height);
                if seen {
                    self.keep_in_view();
                }
                if self.over.is_some() {
                    self.go_to_line(self.line, false);
                }
            }
            PanelMsg::Focus(focused) => self.focused = focused,
            PanelMsg::Workspace(identity) => {
                if self.workspace != identity.workspace {
                    self.workspace = identity.workspace;
                    self.fail(String::new());
                    self.opening = Opening::Needed;
                    self.asked.clear();
                }
            }
            PanelMsg::Completion(done) => self.on_completion(done, cx),
            PanelMsg::Host(HostMessage::FileChanged { path, .. }) => self.on_written(&path),
            _ => {}
        }
        self.fetch(cx);
    }

    fn view(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        self.draw(area, buf, cx);
    }

    fn semantics(&self, area: Rect, cx: &ViewCtx) -> Vec<Node> {
        self.nodes(area, cx)
    }

    fn serialize(&self) -> Value {
        json!({
            "workspace": self.workspace,
            "target": self.target,
            "shown": self.shown,
            "pick": self.pick,
            "out": self.out,
        })
    }

    fn tab_label(&self) -> Option<TabLabel> {
        // A table that was brought back has a name only its owner knows.
        let title = match &self.history {
            Some(history) if !self.target.is_news() => format!("How {} got here", history.title),
            _ => OpenTarget::Lineage {
                workspace: self.workspace.clone(),
                target: self.target.clone(),
            }
            .title(),
        };
        Some(TabLabel {
            title: visible(&title),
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

    fn holds_escape(&self) -> bool {
        self.over.is_some()
    }
}
