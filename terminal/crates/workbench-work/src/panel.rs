//! The linked-work pane: what it holds of one answer, what it asks the owner,
//! and what a person or an agent does in it.
//!
//! What is on show belongs to one answer. When a file it is read from is
//! written, the pane says that it is old and leaves it where it is. Where a box
//! was moved to is kept here and asked of nobody; a relation is written by its
//! owner, after the person saw exactly what would change.

mod draw;
mod graph;

use std::collections::{BTreeMap, BTreeSet};

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use theorem_workbench_core::completion::{Completion, CompletionPayload, Outcome};
use theorem_workbench_core::draft::{EXCERPT_LIMIT, SourceReference};
use theorem_workbench_core::effect::{Effect, EffectBody};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{Actor, EffectId, ResourceRef};
use theorem_workbench_core::lineage::LineageTarget;
use theorem_workbench_core::panel::{Caret, PointerKind, TabLabel};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::work::{
    Work, WorkAll, WorkBy, WorkHow, WorkKind, WorkNode, WorkOne, WorkProposed, WorkRelation,
    WorkShown, WorkTarget, WorkWrite, WorkWritten, is_work_file,
};
use theorem_workbench_core::{Ctx, OpenTarget, Panel, PanelMsg, PanelPointer, ViewCtx};
use theorem_workbench_text::field::Field;
use theorem_workbench_text::visible::visible;

use self::graph::{Graph, HIGH, Slot, WIDE, Way};
use crate::actions;

/// How many things' details are held at most.
const KNOWN: usize = 64;
/// How many steps back are kept.
const STEPS: usize = 64;
/// The last row a box can be moved to.
const ROWS: usize = 9999;
/// The only repository a workspace has.
const REPOSITORY: &str = "";
const NO_FILE: &str =
    "No file of this workspace lists work for this plan, so a relation has nowhere to be written.";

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
    Relate(WorkRelation),
    Write(WorkRelation),
}

/// A relation that is looked at before it is written.
#[derive(Clone, Debug)]
struct Proposal {
    relation: WorkRelation,
    shown: Option<WorkProposed>,
    /// It was sent, and it is not known what came of it.
    unsure: bool,
}

/// What is over the graph.
#[derive(Clone, Debug)]
enum Over {
    Details,
    /// What the picked thing is linked to.
    Links,
    Proposal(Box<Proposal>),
    About,
}

/// A line the pane says until something else is done.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Said {
    text: String,
    problem: bool,
}

/// What something is linked to, by its id, and how.
type Ends<'a> = Vec<(&'a str, WorkHow)>;

/// What the pointer holds.
#[derive(Clone, Debug)]
enum Held {
    /// A box, and where it would go now.
    Box { node: usize, to: Option<Slot> },
    /// The canvas, by the cell of it that was pressed.
    Canvas((i32, i32)),
}

pub struct WorkPanel {
    workspace: String,
    target: WorkTarget,
    /// What there is, when nothing was asked for by name.
    all: Option<WorkAll>,
    work: Option<Work>,
    opening: Opening,
    /// Why what is shown may be old.
    lost: Option<String>,
    /// Something was written since it was read.
    old: bool,
    /// It was this pane that wrote last.
    mine: bool,
    asked: Vec<(EffectId, Ask)>,

    // Of what is on show, worked out once.
    /// The id of everything in it, and the words a filter looks in.
    ids: Vec<String>,
    words: Vec<String>,
    pairs: Vec<(usize, usize)>,
    graph: Graph,
    /// What the filter leaves, in the order of the list.
    rows: Vec<usize>,

    pick: String,
    /// Where somebody was before they followed a link.
    trail: Vec<String>,
    known: BTreeMap<String, WorkShown>,
    filter: String,
    /// A filter that is being typed.
    entry: Option<Field>,
    /// As a list or as a graph, when somebody said which.
    as_list: Option<bool>,
    /// Where boxes were put, by the id of what is in them.
    moved: BTreeMap<String, Slot>,
    /// What is to lead to the next one that is picked.
    relating: Option<String>,
    over: Option<Over>,

    /// The line picked over the graph, or the first line shown of a text.
    line: usize,
    /// The first row shown of the list.
    top: usize,
    /// The cell of the canvas that is at the top left.
    at: (i32, i32),
    held: Option<Held>,
    said: Option<Said>,
    area: Rect,
    focused: bool,
}

impl WorkPanel {
    #[must_use]
    pub fn restore(state: &Value) -> Self {
        let word = |key: &str| {
            let word = state.get(key).and_then(Value::as_str);
            word.unwrap_or_default().to_owned()
        };
        let target = state.get("target").cloned().unwrap_or_default();
        let moved = state.get("moved").cloned().unwrap_or_default();
        Self {
            workspace: word("workspace"),
            target: serde_json::from_value(target).unwrap_or_default(),
            all: None,
            work: None,
            opening: Opening::Needed,
            lost: None,
            old: false,
            mine: false,
            asked: vec![],
            ids: vec![],
            words: vec![],
            pairs: vec![],
            graph: Graph::default(),
            rows: vec![],
            pick: word("pick"),
            trail: vec![],
            known: BTreeMap::new(),
            filter: word("filter"),
            entry: None,
            as_list: state.get("list").and_then(Value::as_bool),
            moved: serde_json::from_value(moved).unwrap_or_default(),
            relating: None,
            over: None,
            line: 0,
            top: 0,
            at: (0, 0),
            held: None,
            said: None,
            area: Rect::default(),
            focused: false,
        }
    }

    /// What somebody looks at.
    #[must_use]
    pub fn picked(&self) -> Option<&WorkNode> {
        self.node(&self.pick)
    }

    fn resource(&self) -> ResourceRef {
        ResourceRef::Work {
            workspace: self.workspace.clone(),
            target: self.target.clone(),
        }
    }

    fn nodes_of(&self) -> &[WorkNode] {
        self.work.as_ref().map_or(&[], |work| &work.nodes)
    }

    fn node(&self, id: &str) -> Option<&WorkNode> {
        self.nodes_of().iter().find(|node| node.id == id)
    }

    fn index(&self, id: &str) -> Option<usize> {
        self.ids.iter().position(|it| it == id)
    }

    /// Where the pick is among what the filter leaves.
    fn place(&self) -> Option<usize> {
        self.rows.iter().position(|at| self.ids[*at] == self.pick)
    }

    /// Whether what is on show is drawn as a list.
    fn is_list(&self) -> bool {
        if self.target.is_all() {
            return true;
        }
        // A few boxes say less than as many lines.
        let small = self.area.width < 60 || self.area.height < 12;
        self.as_list.unwrap_or(small)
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

    /// Ask for whatever is missing now. Called after every message that may
    /// ask for something.
    fn fetch(&mut self, cx: &mut Ctx) {
        if cx.is_silent() || !cx.workspace().is_set() {
            return;
        }
        if self.opening == Opening::Needed {
            self.opening = Opening::Asked;
            let body = if self.target.is_all() {
                EffectBody::WorkList
            } else {
                EffectBody::WorkOpen(self.target.clone())
            };
            if !self.ask(body, Ask::Open, cx) {
                self.opening = Opening::Failed("Linked work was not asked for.".to_owned());
            }
            return;
        }
        // One at a time: whoever runs through the boxes wants the last of them.
        let reading = |(_, ask): &(EffectId, Ask)| matches!(ask, Ask::Show(_));
        if self.opening != Opening::Shown
            || self.lost.is_some()
            || self.asked.iter().any(reading)
            || !self.details_show()
        {
            return;
        }
        let picked = self.picked().map(|node| node.id.clone());
        if let Some(node) = picked.filter(|id| !self.known.contains_key(id)) {
            let body = EffectBody::WorkShow(WorkOne {
                target: self.target.clone(),
                node: node.clone(),
            });
            self.ask(body, Ask::Show(node), cx);
        }
    }

    /// Whether there is a place for all that is known of the pick. Its file may
    /// have to be read for that, so it is not asked for otherwise.
    fn details_show(&self) -> bool {
        matches!(self.over, Some(Over::Details)) || self.lay(self.area).aside.height > 0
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
            (Ask::Open, Some(P::Work(work))) => self.take(*work),
            (Ask::Open, Some(P::WorkAll(all))) => self.take_all(*all),
            (Ask::Open, _) => self.fail("Linked work could not be read.".to_owned()),
            (Ask::Show(node), Some(P::WorkShown(shown))) => self.keep(node, *shown),
            (Ask::Show(node), _) => self.unreadable(node, "What is known of it could not be read."),
            (Ask::Relate(relation), Some(P::WorkProposed(shown))) => {
                if let Some(proposal) = self.proposal_of(&relation) {
                    proposal.shown = Some(*shown);
                }
            }
            (Ask::Relate(relation), _) => {
                if self.proposal_of(&relation).is_some() {
                    self.over = None;
                }
                self.refuse("What would be written could not be read.", cx);
            }
            (Ask::Write(relation), Some(P::WorkWritten(written))) => {
                self.written(&relation, &written);
            }
            (Ask::Write(relation), _) => {
                let why = "The answer could not be read.".to_owned();
                self.on_silence(Ask::Write(relation), why, cx);
            }
        }
    }

    /// The owner was asked and said no.
    fn on_refusal(&mut self, ask: Ask, code: &str, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open => self.fail(reason),
            Ask::Show(node) => {
                self.old |= code == "no_such_node";
                self.unreadable(node, &reason);
            }
            Ask::Relate(relation) => {
                if self.proposal_of(&relation).is_some() {
                    self.over = None;
                }
                self.refuse(draw::capital(&reason), cx);
            }
            Ask::Write(relation) => {
                let moved = code == "moved_on";
                self.refuse(reason, cx);
                if let Some(proposal) = self.proposal_of(&relation) {
                    proposal.unsure = false;
                    if moved {
                        // Written since: what would be written is another text.
                        self.old = true;
                        self.preview(relation, cx);
                    }
                }
            }
        }
    }

    /// Nobody answered: what is shown stays, and is said to be old.
    fn on_silence(&mut self, ask: Ask, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open if self.work.is_none() && self.all.is_none() => self.fail(reason),
            Ask::Open => {
                self.opening = Opening::Shown;
                self.lost = Some(reason);
            }
            Ask::Show(node) => self.unreadable(node, &reason),
            Ask::Relate(relation) => {
                if self.proposal_of(&relation).is_some() {
                    self.over = None;
                }
                self.refuse(reason, cx);
            }
            Ask::Write(relation) => {
                if let Some(proposal) = self.proposal_of(&relation) {
                    proposal.unsure = true;
                    self.refuse(
                        format!(
                            "It is not known whether it was written: {reason} Enter asks again, \
                             and it happens at most once."
                        ),
                        cx,
                    );
                } else {
                    // Nobody waits for it here any more; the file says.
                    self.read_again();
                }
            }
        }
    }

    /// Nothing that was known is shown any longer.
    fn fail(&mut self, reason: String) {
        self.all = None;
        self.work = None;
        self.known.clear();
        self.over = None;
        self.relating = None;
        self.held = None;
        self.lost = None;
        self.old = false;
        self.opening = Opening::Failed(reason);
        self.number(vec![], vec![]);
    }

    fn take(&mut self, work: Work) {
        let ids = work.nodes.iter().map(|it| it.id.clone()).collect();
        let words = work.nodes.iter().map(draw::words_of).collect();
        self.work = Some(work);
        self.number(ids, words);
        self.taken();
    }

    fn take_all(&mut self, all: WorkAll) {
        let files = all.files.iter().map(|it| {
            let plan = it.plan.as_deref().unwrap_or_default();
            let words = format!("file {} {} {plan}", it.title, it.path);
            (WorkTarget::file(&it.path).what, words)
        });
        let plans = all.plans.iter().map(|it| {
            let words = format!("plan {} {} {}", it.title, it.status, it.id);
            (it.id.clone(), words)
        });
        let lower = |(id, words): (String, String)| (id, words.to_lowercase());
        let (ids, words) = files.chain(plans).map(lower).unzip();
        self.all = Some(all);
        self.number(ids, words);
        self.taken();
    }

    /// After an answer was taken in: the pick is in it, or somebody is told.
    fn taken(&mut self) {
        let gone = !self.pick.is_empty() && self.index(&self.pick).is_none();
        if gone {
            let id = visible(&self.pick);
            self.said = Some(Said {
                text: format!("{id} is not in this linked work any more."),
                problem: true,
            });
            self.pick.clear();
        }
        self.trail.retain(|id| self.ids.contains(id));
        self.relating = (self.relating.take()).filter(|id| self.ids.contains(id));
        if !matches!(self.over, Some(Over::Details | Over::Links)) || gone {
            self.over = None;
            self.line = 0;
        }
        self.held = None;
        self.known.clear();
        // What was asked of the one before says nothing of this one.
        self.asked.retain(|(_, ask)| matches!(ask, Ask::Write(_)));
        self.opening = Opening::Shown;
        self.lost = None;
        self.old = false;
        self.show_pick();
    }

    /// Everything that is worked out of an answer.
    fn number(&mut self, ids: Vec<String>, words: Vec<String>) {
        self.ids = ids;
        self.words = words;
        let at: BTreeMap<&str, usize> = (self.ids.iter().enumerate())
            .map(|(at, id)| (id.as_str(), at))
            .collect();
        let links = self.work.iter().flat_map(|work| &work.links);
        self.pairs = links
            .filter_map(|it| Some((*at.get(it.from.as_str())?, *at.get(it.to.as_str())?)))
            .collect();
        self.arrange();
        self.sift();
    }

    /// Put every box where it goes.
    fn arrange(&mut self) {
        let ranks: Vec<usize> = (self.nodes_of().iter())
            .map(|node| draw::column(node.kind))
            .collect();
        let moved = self.moved.iter();
        let moved = moved.filter_map(|(id, slot)| Some((self.index(id)?, *slot)));
        let moved: BTreeMap<usize, Slot> = moved.collect();
        self.graph = Graph::new(&ranks, &self.pairs, &moved);
    }

    /// What has every word of the filter in it.
    fn sift(&mut self) {
        let filter = self.filter.to_lowercase();
        let wanted: Vec<&str> = filter.split_whitespace().collect();
        let fits = |at: &usize| wanted.iter().all(|word| self.words[*at].contains(word));
        let rows = if self.work.is_some() {
            let order = self.graph.order().iter();
            order.copied().filter(fits).collect()
        } else {
            (0..self.ids.len()).filter(fits).collect()
        };
        self.rows = rows;
    }

    fn keep(&mut self, node: String, shown: WorkShown) {
        if self.known.len() >= KNOWN {
            self.known.clear();
        }
        self.known.insert(node, shown);
    }

    fn unreadable(&mut self, node: String, why: &str) {
        let shown = WorkShown {
            node: node.clone(),
            facts: vec![],
            standing: vec![],
            binary: None,
            notes: vec![why.to_owned()],
        };
        self.keep(node, shown);
    }

    /// The preview on show, when it is of this relation.
    fn proposal_of(&mut self, relation: &WorkRelation) -> Option<&mut Proposal> {
        match &mut self.over {
            Some(Over::Proposal(proposal)) if proposal.relation == *relation => Some(proposal),
            _ => None,
        }
    }

    fn written(&mut self, relation: &WorkRelation, written: &WorkWritten) {
        if self.proposal_of(relation).is_some() {
            self.over = None;
        }
        let path = visible(&written.path);
        self.say(if written.again {
            format!("{path} said so already. Nothing was written twice.")
        } else {
            format!("{path} was written. Nothing else in it was changed.")
        });
        // What was written is told too, before this answer or after it.
        self.mine = !self.old;
        self.read_again();
    }

    // ---- going about ----

    /// Bring the pick into view, or pick the first there is.
    fn show_pick(&mut self) {
        if self.pick.is_empty()
            && let Some(first) = self.rows.first()
        {
            self.pick = self.ids[*first].clone();
        }
        let lay = self.lay(self.area);
        let height = usize::from(lay.main.height).max(1);
        let at = self.place().unwrap_or(0);
        self.top = self.top.clamp((at + 1).saturating_sub(height), at);
        let corner = self.index(&self.pick).and_then(|it| self.graph.corner(it));
        let Some((x, y)) = corner else { return };
        let room = (i32::from(lay.main.width), i32::from(lay.main.height));
        // A box with the free cells around it, so that its lines are seen too.
        let seen = |at: i32, from: i32, long: u16, room: i32| {
            let (from, to) = (from - 1, from + i32::from(long) + 1);
            if at > from || room < to - from {
                from
            } else {
                at.max(to - room)
            }
        };
        let to = (
            seen(self.at.0, x, WIDE, room.0),
            seen(self.at.1, y, HIGH, room.1),
        );
        self.scroll_to(to);
    }

    /// Show the canvas from this cell on, as far as there is one.
    fn scroll_to(&mut self, to: (i32, i32)) {
        let room = self.lay(self.area).main;
        let (wide, high) = self.graph.size();
        self.at = (
            to.0.clamp(0, (wide - i32::from(room.width)).max(0)),
            to.1.clamp(0, (high - i32::from(room.height)).max(0)),
        );
    }

    fn go_to(&mut self, at: usize) {
        let at = at.min(self.rows.len().saturating_sub(1));
        if let Some(index) = self.rows.get(at) {
            self.pick = self.ids[*index].clone();
            self.show_pick();
        }
    }

    /// Go to something by its id, wherever it is.
    fn pick_one(&mut self, id: &str, cx: &mut Ctx) -> bool {
        if self.index(id).is_none() {
            self.refuse(format!("{} is not in it.", visible(id)), cx);
            return false;
        }
        id.clone_into(&mut self.pick);
        if self.place().is_none() {
            self.filter.clear();
            self.sift();
            self.say("The filter hid it and was taken off.");
        }
        self.show_pick();
        true
    }

    /// Follow a link to something, and remember from where.
    fn follow(&mut self, id: &str, cx: &mut Ctx) {
        let from = self.pick.clone();
        if from != id && self.pick_one(id, cx) {
            self.trail.push(from);
            if self.trail.len() > STEPS {
                self.trail.remove(0);
            }
        }
    }

    /// Back to where the last link was followed from, and before the first to
    /// the view this one was opened from.
    fn back(&mut self, cx: &mut Ctx) {
        match self.trail.pop() {
            Some(id) => {
                self.pick_one(&id, cx);
            }
            None => cx.go_back(),
        }
    }

    /// What the pick is linked to, and how: what it came from, then what came
    /// of it.
    fn links(&self) -> (Ends<'_>, Ends<'_>) {
        let links = || self.work.iter().flat_map(|work| &work.links);
        let before = links().filter(|it| it.to == self.pick);
        let after = links().filter(|it| it.from == self.pick);
        (
            before.map(|it| (it.from.as_str(), it.how)).collect(),
            after.map(|it| (it.to.as_str(), it.how)).collect(),
        )
    }

    fn step(&mut self, way: Way, cx: &mut Ctx) {
        let Some(from) = self.index(&self.pick) else {
            return self.go_to(0);
        };
        if !self.is_list() {
            let shows: BTreeSet<usize> = self.rows.iter().copied().collect();
            let shows = |node: usize| shows.contains(&node);
            let to = self.graph.toward(from, way, &self.pairs, &shows);
            if let Some(to) = to {
                self.pick = self.ids[to].clone();
                self.show_pick();
            }
            return;
        }
        let at = self.place();
        let (before, after) = self.links();
        let first = |links: &[(&str, WorkHow)]| links.first().map(|(id, _)| (*id).to_owned());
        match way {
            Way::Up => self.go_to(at.map_or(0, |at| at.saturating_sub(1))),
            Way::Down => self.go_to(at.map_or(0, |at| at + 1)),
            _ if self.target.is_all() => {}
            Way::Left => match first(&before) {
                Some(id) => self.follow(&id, cx),
                None => self.refuse("Nothing leads to it.", cx),
            },
            Way::Right => match first(&after) {
                Some(id) => self.follow(&id, cx),
                None => self.refuse("It leads to nothing that is listed.", cx),
            },
        }
    }

    /// The first call of what came of the pick whose caller was verified.
    fn first_call(&self) -> Result<String, &'static str> {
        let Some(node) = self.picked() else {
            return Err("Pick something first.");
        };
        let links = || self.work.iter().flat_map(|work| &work.links);
        // A check and a call are of a build: the ones of that very digest.
        let of_build = matches!(node.kind, WorkKind::Check | WorkKind::Call);
        let mut rest: Vec<&str> = if of_build {
            let all = self.nodes_of().iter();
            let same = all.filter(|it| it.kind == WorkKind::Artifact && it.sha256 == node.sha256);
            let same = same.filter(|it| it.sha256.is_some());
            same.map(|it| it.id.as_str()).collect()
        } else {
            vec![&node.id]
        };
        let mut seen: BTreeSet<&str> = rest.iter().copied().collect();
        let (mut built, mut calls) = (false, vec![]);
        while let Some(id) = rest.pop() {
            let Some(at) = self.node(id) else { continue };
            built |= matches!(at.kind, WorkKind::Artifact | WorkKind::Deployment);
            if at.kind == WorkKind::Call && at.verified == Some(true) {
                calls.push(at);
            }
            // What a task waits for is not what came of it.
            let on = links().filter(|it| it.from == id && it.how != WorkHow::WaitsFor);
            rest.extend(on.map(|it| it.to.as_str()).filter(|to| seen.insert(to)));
        }
        let first = calls.iter().min_by_key(|it| it.at_ms.unwrap_or(u64::MAX));
        match first {
            Some(call) => Ok(call.id.clone()),
            None if built => Err("No verified caller was seen of exactly this build."),
            None => Err("Nothing is listed that was built of it."),
        }
    }

    fn set_filter(&mut self, filter: &str) {
        filter.trim().clone_into(&mut self.filter);
        self.sift();
        if self.place().is_none() {
            self.go_to(0);
        } else {
            self.show_pick();
        }
    }

    // ---- where boxes are ----

    /// Why no box can be moved now.
    fn not_moved(&self) -> Option<&'static str> {
        if self.target.is_all() || self.work.is_none() {
            return Some("No graph is open here.");
        }
        (self.is_list()).then_some("Boxes are moved in the graph. l shows it.")
    }

    fn nudge(&mut self, way: Way, cx: &mut Ctx) {
        if let Some(why) = self.not_moved() {
            return self.refuse(why, cx);
        }
        let Some(node) = self.index(&self.pick) else {
            return self.refuse("Pick something first.", cx);
        };
        let Some((column, row)) = self.graph.slot(node) else {
            return;
        };
        let to = match way {
            Way::Left => column.checked_sub(1).map(|column| (column, row)),
            Way::Right => Some((column + 1, row)),
            Way::Up => row.checked_sub(1).map(|row| (column, row)),
            Way::Down => Some((column, row + 1)),
        };
        match to.filter(|to| self.has_slot(*to)) {
            Some(to) => self.put(node, to),
            None => self.refuse("There is no place that way.", cx),
        }
    }

    fn has_slot(&self, (column, row): Slot) -> bool {
        column < self.graph.columns().count() && row <= ROWS
    }

    /// Put a box somewhere. Whoever is there goes where it was. Nobody is asked
    /// and nothing is written: this is how the work is drawn here.
    fn put(&mut self, node: usize, to: Slot) {
        let Some(from) = self.graph.slot(node).filter(|from| *from != to) else {
            return;
        };
        if let Some(other) = self.graph.holder(to) {
            self.moved.insert(self.ids[other].clone(), from);
        }
        self.moved.insert(self.ids[node].clone(), to);
        self.arrange();
        self.show_pick();
    }

    // ---- relations ----

    /// Begin to say what the pick leads to, or preview it with the other one.
    fn relate(&mut self, to: Option<&str>, cx: &mut Ctx) {
        let reading = matches!(self.over, Some(Over::Proposal(_)));
        if reading && matches!(cx.actor(), Actor::Agent { .. }) {
            return self.refuse("Something is previewed here and a person may be deciding on it. Ask again when it is closed.", cx);
        }
        let (from, to) = match (to, self.relating.take()) {
            (Some(to), _) => (self.pick.clone(), to.to_owned()),
            (None, Some(from)) => (from, self.pick.clone()),
            (None, None) => {
                self.relating = Some(self.pick.clone());
                return;
            }
        };
        let (Some(one), Some(other)) = (self.node(&from), self.node(&to)) else {
            return self.refuse("That is not in it.", cx);
        };
        if from == to {
            self.relating = Some(from);
            return self.refuse("Pick the other one first.", cx);
        }
        // One kind of thing leads to another, never the other way around.
        let (from, to) = if one.kind > other.kind {
            (to, from)
        } else {
            (from, to)
        };
        let mut links = self.work.iter().flat_map(|work| &work.links);
        let remove = links.any(|it| it.from == from && it.to == to && it.by == WorkBy::File);
        let relation = WorkRelation {
            target: self.target.clone(),
            from,
            to,
            remove,
        };
        self.preview(relation, cx);
    }

    fn preview(&mut self, relation: WorkRelation, cx: &mut Ctx) {
        self.over = Some(Over::Proposal(Box::new(Proposal {
            relation: relation.clone(),
            shown: None,
            unsure: false,
        })));
        self.line = 0;
        let body = EffectBody::WorkRelate(relation.clone());
        if !self.ask(body, Ask::Relate(relation), cx) {
            self.over = None;
        }
    }

    /// Whether a relation is being written now.
    fn writing(&self) -> bool {
        let mut asked = self.asked.iter();
        asked.any(|(_, ask)| matches!(ask, Ask::Write(_)))
    }

    /// Why the previewed relation cannot be written now.
    fn not_written(&self) -> Option<&'static str> {
        match &self.over {
            Some(Over::Proposal(_)) if self.writing() => Some("It is being written."),
            Some(Over::Proposal(it)) if it.shown.is_none() => {
                Some("What would be written is still being worked out.")
            }
            Some(Over::Proposal(_)) => None,
            _ => Some("Nothing is previewed here."),
        }
    }

    /// Write exactly what was previewed. However often it is sent, it happens
    /// once.
    fn write(&mut self, cx: &mut Ctx) {
        let Some(Over::Proposal(proposal)) = &mut self.over else {
            return;
        };
        let Some(shown) = &proposal.shown else { return };
        proposal.unsure = false;
        let relation = proposal.relation.clone();
        let body = EffectBody::WorkWrite(WorkWrite {
            target: relation.target.clone(),
            from: relation.from.clone(),
            to: relation.to.clone(),
            remove: relation.remove,
            file: shown.file.clone(),
            before: shown.before.clone(),
            after: shown.after.clone(),
        });
        self.ask(body, Ask::Write(relation), cx);
    }

    // ---- other views ----

    /// Whether `node` is a program that was looked into.
    fn is_program(&self, node: &WorkNode) -> bool {
        let known = self.known.get(&node.id);
        let binary = known.and_then(|shown| shown.binary.as_ref());
        binary.is_some_and(|binary| binary.all_sections > 0)
    }

    /// The file of the pick. A build may be a document or a picture, and what
    /// is there says itself what it is; for a program this pane knows better.
    fn file(&self) -> Result<String, &'static str> {
        if let Some(all) = &self.all {
            let listed = self.index(&self.pick).and_then(|at| all.files.get(at));
            let listed = listed.map(|it| it.path.clone());
            return listed.ok_or("A plan has no file of its own.");
        }
        match self.picked() {
            None => Err("Pick something first."),
            Some(node) if self.is_program(node) => {
                Err("It is a binary. Enter shows what is in it.")
            }
            Some(node) => node.path.clone().ok_or("No file is known of it."),
        }
    }

    fn open_file(&mut self, cx: &mut Ctx) {
        let workspace = self.workspace.clone();
        match self.file() {
            Err(why) => self.refuse(why, cx),
            Ok(path) => cx.open(match self.picked().and_then(|node| node.line) {
                Some(line) => OpenTarget::FileAt {
                    workspace,
                    path,
                    line: line.max(1),
                    column: 1,
                },
                None => OpenTarget::File { workspace, path },
            }),
        }
    }

    fn open_revision(&mut self, cx: &mut Ctx) {
        let commit = self.picked().and_then(|node| node.revision.clone());
        match (self.file(), commit) {
            (Err(why), _) => self.refuse(why, cx),
            (_, None) => self.refuse("No revision is known of it.", cx),
            (Ok(path), Some(commit)) => cx.open(OpenTarget::Revision {
                workspace: self.workspace.clone(),
                repository: REPOSITORY.to_owned(),
                commit,
                path,
            }),
        }
    }

    fn open_history(&mut self, cx: &mut Ctx) {
        match self.file() {
            Err(why) => self.refuse(why, cx),
            Ok(path) => cx.open(OpenTarget::Lineage {
                workspace: self.workspace.clone(),
                target: LineageTarget::file(&path),
            }),
        }
    }

    /// Open one of the files and plans there are.
    fn open_listed(&mut self, cx: &mut Ctx) {
        if let Some(why) = self.problem() {
            return self.refuse(format!("It cannot be shown: {why}"), cx);
        }
        cx.open(OpenTarget::Work {
            workspace: self.workspace.clone(),
            target: WorkTarget {
                what: self.pick.clone(),
            },
            node: None,
        });
    }

    /// Put what is on show into the message to Theo. It is the person who
    /// sends it.
    fn refer(&mut self, cx: &mut Ctx) {
        let Some((label, text)) = self.in_words() else {
            return self.refuse("Pick something first.", cx);
        };
        let file = self.work.as_ref().and_then(|work| work.file.clone());
        let title = self.work.as_ref().map(|work| work.title.clone());
        // A build is no text: what is told of it is in the list that names it.
        let built = self
            .picked()
            .is_some_and(|node| node.kind == WorkKind::Artifact);
        let its_own = self.file().ok().filter(|_| !built);
        let excerpt: String = text.chars().take(EXCERPT_LIMIT).collect();
        let excerpt_cut = excerpt.len() < text.len();
        cx.refer(SourceReference {
            path: its_own.or(file).or(title).unwrap_or_default(),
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

    fn show(&mut self, over: Over) {
        self.over = Some(over);
        self.line = 0;
        if matches!(self.over, Some(Over::Links)) {
            self.go_to_line(0, true);
        }
    }

    fn lists(&self) -> bool {
        matches!(self.over, Some(Over::Links))
    }

    /// How many lines what is over the graph has.
    fn lines(&self) -> usize {
        match &self.over {
            Some(Over::Links) => self.linked().len(),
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
        if !self.lists() {
            return;
        }
        // A heading is nothing to go to.
        let linked = self.linked();
        let is = |at: &usize| linked.get(*at).is_some_and(|it| it.0.is_some());
        let found = if down {
            (self.line..linked.len()).find(is)
        } else {
            (0..=self.line).rev().find(is)
        };
        let found = found.or_else(|| (0..linked.len()).find(is));
        self.line = found.unwrap_or(0);
    }

    fn on_over_key(&mut self, key: Key, cx: &mut Ctx) {
        let page = usize::from(self.lay(self.area).body.height).max(2) - 1;
        match key {
            Key::Up | Key::Char('k') => self.go_to_line(self.line.saturating_sub(1), false),
            Key::Down | Key::Char('j') => self.go_to_line(self.line + 1, true),
            Key::PageUp => self.go_to_line(self.line.saturating_sub(page), false),
            Key::PageDown => self.go_to_line(self.line + page, true),
            Key::Home => self.go_to_line(0, true),
            Key::End => self.go_to_line(usize::MAX, false),
            Key::Esc => self.leave(),
            Key::Enter => self.enter(cx),
            Key::Char('t') => self.act(actions::REFER, cx),
            Key::Char('o') if !matches!(self.over, Some(Over::Proposal(_))) => {
                self.act(actions::FILE, cx);
            }
            _ => {}
        }
    }

    /// What Enter does in what is over the graph.
    fn enter(&mut self, cx: &mut Ctx) {
        match &self.over {
            Some(Over::Proposal(_)) => self.act(actions::WRITE, cx),
            Some(Over::Links) => {
                let to = self.linked().get(self.line).and_then(|it| it.0.clone());
                self.leave();
                if let Some(to) = to {
                    self.follow(&to, cx);
                }
            }
            _ => self.leave(),
        }
    }

    /// Close what is over the graph. Nothing is undone by that.
    fn leave(&mut self) {
        if let Some(Over::Proposal(proposal)) = self.over.take()
            && proposal.unsure
        {
            self.say("Reading it again: it is there if it was written.");
            self.read_again();
        }
        self.line = 0;
    }

    fn escape(&mut self) {
        if self.relating.take().is_none() && !self.filter.is_empty() {
            self.set_filter("");
        }
    }

    fn on_entry_key(&mut self, key: &KeyInput) {
        let Some(field) = &mut self.entry else { return };
        match key.key() {
            Key::Esc => {
                self.entry = None;
                return self.set_filter("");
            }
            Key::Enter => {
                self.entry = None;
                return;
            }
            _ => {
                field.key(key);
            }
        }
        self.typed();
    }

    /// What is left is seen while the filter is typed.
    fn typed(&mut self) {
        if let Some(field) = &self.entry {
            let filter = field.value().to_owned();
            self.set_filter(&filter);
        }
    }

    fn on_key(&mut self, key: &KeyInput, cx: &mut Ctx) {
        if key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT) {
            if let Some(field) = &mut self.entry {
                field.key(key);
                self.typed();
            }
            return;
        }
        self.said = None;
        if self.entry.is_some() {
            return self.on_entry_key(key);
        }
        if let Opening::Failed(_) = self.opening {
            match key.key() {
                Key::Enter => self.opening = Opening::Needed,
                Key::Backspace => self.back(cx),
                _ => {}
            }
            return;
        }
        if self.over.is_some() {
            return self.on_over_key(key.key(), cx);
        }
        let way = match key.key() {
            Key::Up => Some(Way::Up),
            Key::Down => Some(Way::Down),
            Key::Left => Some(Way::Left),
            Key::Right => Some(Way::Right),
            _ => None,
        };
        if let Some(way) = way {
            return if key.mods().contains(Mods::SHIFT) {
                self.nudge(way, cx);
            } else {
                self.step(way, cx);
            };
        }
        let id = match key.key() {
            Key::Char('k') => return self.step(Way::Up, cx),
            Key::Char('j') => return self.step(Way::Down, cx),
            Key::PageUp | Key::PageDown => {
                let way = if key.key() == Key::PageUp {
                    Way::Up
                } else {
                    Way::Down
                };
                return self.page(way, cx);
            }
            Key::Home => return self.go_to(0),
            Key::End => return self.go_to(usize::MAX),
            Key::Esc => return self.escape(),
            Key::Enter if self.lost.is_some() => actions::AGAIN,
            Key::Enter if self.target.is_all() => actions::OPEN_ONE,
            Key::Enter if self.relating.is_some() => actions::RELATE,
            Key::Enter => actions::DETAILS,
            Key::Backspace => actions::BACK,
            Key::Char(c) => match c {
                'g' => actions::LINKS,
                'c' => actions::CALL,
                'l' => actions::LIST,
                '/' => actions::FILTER,
                '0' => actions::PUT_BACK,
                'o' => actions::FILE,
                'O' => actions::REVISION,
                'h' => actions::HISTORY,
                'r' => actions::RELATE,
                't' => actions::REFER,
                'i' => actions::ABOUT,
                'R' => actions::AGAIN,
                _ => return,
            },
            _ => return,
        };
        self.act(id, cx);
    }

    fn page(&mut self, way: Way, cx: &mut Ctx) {
        let height = self.lay(self.area).main.height;
        let each = if self.is_list() { 1 } else { HIGH + 1 };
        for _ in 0..(height / each).max(2) - 1 {
            self.step(way, cx);
        }
    }

    fn act(&mut self, id: &str, cx: &mut Ctx) {
        let option = cx.args().option().map(str::to_owned);
        let option = option.as_deref();
        if let Some(why) = self.why_not(id) {
            return self.refuse(why, cx);
        }
        match id {
            actions::PICK => match option {
                Some(id) => {
                    self.pick_one(id, cx);
                }
                None => self.refuse("Give its id as the option.", cx),
            },
            actions::OPEN_ONE => self.open_listed(cx),
            actions::DETAILS => self.show(Over::Details),
            actions::LINKS => self.show(Over::Links),
            actions::CALL => match self.first_call() {
                Ok(id) => self.follow(&id, cx),
                Err(why) => self.refuse(why, cx),
            },
            actions::BACK => self.back(cx),
            actions::LIST => {
                self.as_list = Some(!self.is_list());
                self.held = None;
                self.show_pick();
            }
            actions::FILTER => match option {
                Some(filter) => self.set_filter(filter),
                None if matches!(cx.actor(), Actor::Agent { .. }) => self.set_filter(""),
                None => self.entry = Some(Field::new(&self.filter)),
            },
            actions::MOVE => match option {
                Some("left") => self.nudge(Way::Left, cx),
                Some("right") => self.nudge(Way::Right, cx),
                Some("up") => self.nudge(Way::Up, cx),
                Some("down") => self.nudge(Way::Down, cx),
                _ => self.refuse(
                    "Hold Shift with an arrow key to move the picked box, or drag it.",
                    cx,
                ),
            },
            actions::PUT_BACK => {
                self.moved.clear();
                self.arrange();
                self.show_pick();
            }
            actions::FILE => self.open_file(cx),
            actions::REVISION => self.open_revision(cx),
            actions::HISTORY => self.open_history(cx),
            actions::RELATE => self.relate(option, cx),
            actions::WRITE => self.write(cx),
            actions::REFER => self.refer(cx),
            actions::ABOUT => self.show(Over::About),
            actions::AGAIN => self.read_again(),
            _ => {}
        }
    }

    // ---- the pointer ----

    fn on_pointer(&mut self, p: PanelPointer, cx: &mut Ctx) {
        let lay = self.lay(self.area);
        let inside = |r: Rect| {
            p.x >= i32::from(r.x)
                && p.y >= i32::from(r.y)
                && p.x < i32::from(r.right())
                && p.y < i32::from(r.bottom())
        };
        let below = |r: Rect| usize::try_from(p.y - i32::from(r.y)).unwrap_or(0);
        let cell = (
            p.x - i32::from(lay.main.x) + self.at.0,
            p.y - i32::from(lay.main.y) + self.at.1,
        );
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
            PointerKind::Wheel { dy, .. } if self.is_list() => {
                let height = usize::from(lay.main.height).max(1);
                let last = self.rows.len().saturating_sub(height);
                let to = self.top.saturating_add_signed(dy.signum() as isize * 3);
                self.top = to.min(last);
            }
            PointerKind::Wheel { dx, dy } => {
                let (dx, dy) = (i32::from(dx.signum()), i32::from(dy.signum()));
                let (dx, dy) = if p.mods.contains(Mods::SHIFT) {
                    (dx + dy, 0)
                } else {
                    (dx, dy)
                };
                self.scroll_to((self.at.0 + dx * 6, self.at.1 + dy * 3));
            }
            PointerKind::Down(_) => {
                self.said = None;
                self.entry = None;
                if self.lists() && inside(lay.body) {
                    let at = self.list_top(lay.body.height) + below(lay.body);
                    if at < self.lines() {
                        self.go_to_line(at, true);
                        if p.clicks >= 2 {
                            self.enter(cx);
                        }
                    }
                } else if self.over.is_none() && inside(lay.main) {
                    self.press(p, cell, self.top + below(lay.main), cx);
                }
            }
            PointerKind::Move => match &mut self.held {
                Some(Held::Canvas(from)) => {
                    let to = (self.at.0 + from.0 - cell.0, self.at.1 + from.1 - cell.1);
                    self.scroll_to(to);
                }
                Some(Held::Box { to, .. }) => {
                    *to = self.graph.slot_at(cell.0, cell.1);
                }
                None => {}
            },
            PointerKind::Up(_) => {
                if let Some(Held::Box { node, to: Some(to) }) = self.held.take()
                    && self.has_slot(to)
                {
                    self.put(node, to);
                }
            }
        }
    }

    fn press(&mut self, p: PanelPointer, cell: (i32, i32), row: usize, cx: &mut Ctx) {
        let hit = if self.is_list() {
            self.rows.get(row).copied()
        } else {
            self.graph.under(cell.0, cell.1)
        };
        let Some(hit) = hit else {
            if !self.is_list() {
                self.held = Some(Held::Canvas(cell));
            }
            return;
        };
        let id = self.ids[hit].clone();
        self.pick_one(&id, cx);
        if p.clicks >= 2 {
            match (self.target.is_all(), self.relating.is_some()) {
                (true, _) => self.open_listed(cx),
                (false, true) => self.act(actions::RELATE, cx),
                (false, false) => self.act(actions::DETAILS, cx),
            }
        } else if !self.is_list() {
            self.held = Some(Held::Box {
                node: hit,
                to: None,
            });
        }
    }

    /// Something was written. What is shown is not changed under somebody who
    /// reads it.
    fn on_written(&mut self, path: &str) {
        let file = self.work.as_ref().and_then(|work| work.file.as_deref());
        let built =
            |node: &WorkNode| node.kind == WorkKind::Artifact && node.path.as_deref() == Some(path);
        let about = path == "."
            || self.target.path() == Some(path)
            || file == Some(path)
            || (self.target.is_all() && is_work_file(path))
            || self.nodes_of().iter().any(built);
        if about && (self.work.is_some() || self.all.is_some()) {
            if !std::mem::take(&mut self.mine) {
                self.old = true;
            } else if self.opening == Opening::Shown {
                self.read_again();
            }
        }
    }
}

impl Panel for WorkPanel {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        match msg {
            PanelMsg::Key(key) => self.on_key(&key, cx),
            PanelMsg::Text(text) | PanelMsg::Paste(text) if self.entry.is_some() => {
                self.said = None;
                if let Some(field) = &mut self.entry {
                    field.insert(&text);
                }
                self.typed();
            }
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
            PanelMsg::Pick(id) => {
                // Before the first answer it is looked for in that.
                if self.work.is_some() {
                    self.over = None;
                    self.trail.clear();
                    // A link is followed to see how it is now.
                    self.known.remove(&id);
                    self.pick_one(&id, cx);
                } else {
                    self.pick = id;
                }
            }
            PanelMsg::Resize { area, .. } => {
                self.area = Rect::new(0, 0, area.width, area.height);
                self.show_pick();
                if self.over.is_some() {
                    self.go_to_line(self.line, false);
                }
            }
            PanelMsg::Focus(focused) => {
                self.focused = focused;
                self.held = None;
            }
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
            "pick": self.pick,
            "filter": self.filter,
            "list": self.as_list,
            "moved": self.moved,
        })
    }

    fn tab_label(&self) -> Option<TabLabel> {
        let title = self.work.as_ref().map(|work| work.title.clone());
        let title = title.filter(|title| !title.is_empty()).unwrap_or_else(|| {
            OpenTarget::Work {
                workspace: self.workspace.clone(),
                target: self.target.clone(),
                node: None,
            }
            .title()
        });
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

    fn caret(&self, area: Rect) -> Option<Caret> {
        self.caret_at(area)
    }

    fn text_entry(&self) -> bool {
        self.entry.is_some()
    }

    fn holds_escape(&self) -> bool {
        self.entry.is_some()
            || self.over.is_some()
            || self.relating.is_some()
            || !self.filter.is_empty()
    }
}
