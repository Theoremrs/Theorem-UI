//! What the linked-work pane draws, and the same thing in words.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use ratatui::text::Span;
use theorem_workbench_core::ViewCtx;
use theorem_workbench_core::caret::caret_text;
use theorem_workbench_core::ids::ActionId;
use theorem_workbench_core::lines::{Lines, difference, head, joined, put, put_toned};
use theorem_workbench_core::panel::{Caret, CaretPhase, CaretShape};
use theorem_workbench_core::semantics::{Node, NodeAction, Role};
use theorem_workbench_core::theme::Tone;
use theorem_workbench_core::work::{
    WorkBinary, WorkBinaryIs, WorkBy, WorkCalled, WorkHolds, WorkHow, WorkKind, WorkNode, WorkPart,
    WorkShown,
};
use theorem_workbench_text::field::FieldStyles;
use theorem_workbench_text::visible::visible;
use theorem_workbench_text::words::{clip, count, fit, pack, short, stamp, whole, width, wrap};

use super::graph::{HIGH, WIDE};
use super::{Held, NO_FILE, Opening, Over, WorkPanel};
use crate::{actions, descriptor};

/// The most lines a sentence at the foot takes.
const SAID: usize = 3;
/// From here on all that is known of something has room beside the graph, and
/// from here on under it.
const BESIDE: u16 = 100;
const UNDER: u16 = 26;
/// The rows it takes there.
const DETAILS: u16 = 8;
/// The longest line of it that is easily read.
const READ: u16 = 100;
/// What is asked in front of a typed filter, and the least it is given.
const FILTER: &str = "Filter ";
const TYPED: u16 = 12;
/// The cells the kind of something takes in a row.
const KIND: usize = 11;

/// Where each part of the pane is.
pub(super) struct Lay {
    pub status: Rect,
    /// What each column of the graph is for.
    pub heads: Rect,
    /// The graph or the list, and all that is known of the pick.
    pub main: Rect,
    pub aside: Rect,
    /// What is over both, under its title.
    pub title: Rect,
    pub body: Rect,
    pub strip: Rect,
    pub foot: Rect,
}

/// The column of the graph a thing belongs in.
pub(super) const fn column(kind: WorkKind) -> usize {
    match kind {
        WorkKind::Requirement => 0,
        WorkKind::Task => 1,
        WorkKind::Implementation => 2,
        WorkKind::Artifact => 3,
        WorkKind::Deployment | WorkKind::Check => 4,
        WorkKind::Call => 5,
    }
}

const COLUMNS: [&str; 6] = [
    "Asked for",
    "Tasks",
    "Code",
    "Builds",
    "Runs and checks",
    "Calls",
];

const fn kind(kind: WorkKind) -> &'static str {
    match kind {
        WorkKind::Requirement => "requirement",
        WorkKind::Task => "task",
        WorkKind::Implementation => "code",
        WorkKind::Artifact => "build",
        WorkKind::Deployment => "deployment",
        WorkKind::Check => "check",
        WorkKind::Call => "call",
    }
}

/// Whether anybody was seen using it, where that can be said at all.
const fn called(node: &WorkNode) -> Option<(&'static str, Tone)> {
    match (node.called, node.verified) {
        (Some(WorkCalled::All), _) => Some(("called", Tone::Plain)),
        (Some(WorkCalled::Partly), _) => Some(("partly called", Tone::Warning)),
        (Some(WorkCalled::Never), _) => Some(("no caller seen", Tone::Warning)),
        (None, Some(true)) => Some(("caller verified", Tone::Plain)),
        (None, Some(false)) => Some(("caller not verified", Tone::Warning)),
        (None, None) => None,
    }
}

/// Everything a filter looks in.
pub(super) fn words_of(node: &WorkNode) -> String {
    let called = called(node).map_or("", |it| it.0);
    let path = node.path.as_deref().unwrap_or_default();
    let words = [
        kind(node.kind),
        &node.title,
        &node.status,
        called,
        path,
        &node.id,
    ];
    words.join(" ").to_lowercase()
}

/// What one thing is to the one it leads to, and the other way around.
const fn how(how: WorkHow, forward: bool) -> &'static str {
    match (how, forward) {
        (WorkHow::ServedBy, true) => "is served by",
        (WorkHow::ServedBy, false) => "serves",
        (WorkHow::WaitsFor, true) => "waits for",
        (WorkHow::WaitsFor, false) => "is waited for by",
        (WorkHow::ImplementedBy, true) => "is implemented by",
        (WorkHow::ImplementedBy, false) => "implements",
        (WorkHow::BuiltInto, true) => "is built into",
        (WorkHow::BuiltInto, false) => "was built from",
        (WorkHow::DeployedAs, true) => "runs as",
        (WorkHow::DeployedAs, false) => "runs",
        (WorkHow::CheckedBy, true) => "was checked by",
        (WorkHow::CheckedBy, false) => "checked",
        (WorkHow::CalledIn, true) => "was called by",
        (WorkHow::CalledIn, false) => "called",
    }
}

const fn holds(holds: WorkHolds) -> &'static str {
    match holds {
        WorkHolds::Yes => "yes",
        WorkHolds::No => "no",
        WorkHolds::Said => "as listed",
        WorkHolds::Unknown => "not known",
    }
}

pub(super) fn capital(word: &str) -> String {
    let mut chars = word.chars();
    let first = chars.next().map(|c| c.to_uppercase().to_string());
    first.unwrap_or_default() + chars.as_str()
}

/// The parts of a binary, its sizes one under the other.
fn parts(lines: &mut Lines, heading: &str, parts: &[WorkPart], all: u32) {
    if all == 0 {
        return;
    }
    head(lines, heading);
    for part in parts {
        let detail = if part.detail.is_empty() {
            String::new()
        } else {
            format!("  {}", part.detail)
        };
        let words = format!("{:>8}  {}{detail}", part.size, part.name);
        lines.put(Tone::Plain, &words);
    }
    let more = u64::from(all).saturating_sub(parts.len() as u64);
    if more > 0 {
        lines.put(Tone::Quiet, &format!("{more} more, not listed"));
    }
}

fn binary(lines: &mut Lines, of: &WorkBinary) {
    head(lines, "The file that is here");
    let tone = match of.state {
        WorkBinaryIs::Same => Tone::Plain,
        _ => Tone::Warning,
    };
    if !of.words.is_empty() {
        lines.put(tone, &of.words);
    }
    // The one that is listed is above already.
    let other = of.state != WorkBinaryIs::Same;
    if let Some(digest) = of.sha256.as_ref().filter(|_| other) {
        lines.put(Tone::Quiet, &format!("sha256: {digest}"));
    }
    for fact in &of.facts {
        lines.put(Tone::Plain, &format!("{}: {}", fact.name, fact.value));
    }
    parts(lines, "Its functions", &of.symbols, of.all_symbols);
    parts(lines, "Its sections", &of.sections, of.all_sections);
}

impl WorkPanel {
    /// Whether what is known of the pick has a place of its own.
    fn has_aside(&self, area: Rect) -> bool {
        !self.nodes_of().is_empty() && (area.width >= BESIDE || area.height >= UNDER)
    }

    pub(super) fn lay(&self, area: Rect) -> Lay {
        let foot = self.foot(area.width).0.len();
        let strip = self.strip(area).0.len();
        let mut left = area.height;
        let mut take = |wanted: usize, keep: u16| {
            let room = left.saturating_sub(keep);
            let given = u16::try_from(wanted).unwrap_or(u16::MAX).min(room);
            left -= given;
            given
        };
        // Two things come before everything but what they are of.
        let status = take(1, 0);
        let more = self.status_lines(area).len().saturating_sub(1);
        let foot = take(1, 0) + take(foot.saturating_sub(1), 4);
        let strip = take(strip, 2);
        let status = status + take(more, 4);
        let mut y = area.y;
        let mut next = |height: u16| {
            let rect = Rect::new(area.x, y, area.width, height);
            y += height;
            rect
        };
        let (status, all, strip, foot) = (next(status), next(left), next(strip), next(foot));
        let title = Rect {
            height: all.height.min(1),
            ..all
        };
        let body = Rect {
            y: title.bottom(),
            height: all.height - title.height,
            ..all
        };
        let (main, aside) = self.split(all, area);
        let heads = u16::from(!self.is_list() && main.height >= 2 * HIGH);
        let heads = Rect {
            height: heads,
            ..main
        };
        let main = Rect {
            y: heads.bottom(),
            height: main.height - heads.height,
            ..main
        };
        Lay {
            status,
            heads,
            main,
            aside,
            title,
            body,
            strip,
            foot,
        }
    }

    fn split(&self, all: Rect, area: Rect) -> (Rect, Rect) {
        let none = Rect::new(all.right(), all.y, 0, 0);
        if !self.has_aside(area) {
            return (all, none);
        }
        let side = (all.width * 2 / 5).min(64);
        // A graph that would only fit without anything beside it is seen whole
        // when all that is known has room under it.
        let (wide, high) = self.graph.size();
        let high = u16::try_from(high).unwrap_or(u16::MAX).saturating_add(1);
        let whole = !self.is_list()
            && wide > i32::from(all.width - side)
            && wide <= i32::from(all.width)
            && high <= all.height.saturating_sub(2 * DETAILS);
        if all.width >= BESIDE && !whole {
            let main = Rect {
                width: all.width - side - 3,
                ..all
            };
            let aside = Rect {
                x: main.right() + 3,
                width: side,
                ..all
            };
            return (main, aside);
        }
        if all.height < DETAILS * 2 {
            return (all, none);
        }
        // One blank line is between the two.
        let under = if whole {
            all.height - high - 1
        } else {
            DETAILS
        };
        let main = Rect {
            height: all.height - under - 1,
            ..all
        };
        let aside = Rect {
            y: main.bottom() + 1,
            height: under,
            width: all.width.min(READ),
            ..all
        };
        (main, aside)
    }

    pub(super) fn list_top(&self, height: u16) -> usize {
        (self.line + 1).saturating_sub(usize::from(height))
    }

    // ---- the words ----

    fn title(&self) -> String {
        let named = self.work.as_ref().map(|work| visible(&work.title));
        match (named, self.target.path()) {
            (Some(title), _) if !title.is_empty() => title,
            (_, Some(path)) => visible(path),
            _ if self.target.is_all() => "Linked work".to_owned(),
            _ => visible(&self.target.what),
        }
    }

    /// The line above everything: what it is of, and how much there is.
    fn status_parts(&self) -> (Vec<String>, Tone) {
        let title = self.title();
        if self.work.is_none() && self.all.is_none() {
            return match self.opening {
                Opening::Failed(_) => (vec![format!("{title}: not shown")], Tone::Problem),
                _ => (vec![format!("Reading: {title}")], Tone::Quiet),
            };
        }
        let mut parts = vec![];
        let old = self.lost.is_some() || self.old;
        if matches!(self.opening, Opening::Needed | Opening::Asked) {
            parts.push("Reading it again".to_owned());
        } else if old {
            parts.push("Not up to date".to_owned());
        }
        parts.push(title);
        if let Some(all) = &self.all {
            parts.push(count(all.files.len() as u64, "file"));
            parts.push(count(all.plans.len() as u64, "plan"));
        }
        let many = |of: WorkKind| self.nodes_of().iter().filter(move |it| it.kind == of);
        for (of, name) in [
            (WorkKind::Requirement, "requirement"),
            (WorkKind::Task, "task"),
            (WorkKind::Artifact, "build"),
            (WorkKind::Deployment, "deployment"),
        ] {
            let all = many(of).count() as u64;
            if all > 0 {
                parts.push(count(all, name));
            }
        }
        let quiet = many(WorkKind::Artifact).filter(|it| it.called == Some(WorkCalled::Never));
        let quiet = quiet.count();
        if quiet > 0 {
            parts.push(format!("{quiet} with no caller seen"));
        }
        (parts, if old { Tone::Warning } else { Tone::Plain })
    }

    fn status_lines(&self, area: Rect) -> Vec<String> {
        let lines = if area.height >= 10 { 2 } else { 1 };
        pack(&self.status_parts().0, usize::from(area.width), lines)
    }

    /// Something, as it is named wherever it is not in its own box.
    fn name(&self, id: &str) -> String {
        let node = self.node(id);
        node.map_or_else(|| visible(id), |node| visible(&node.title))
    }

    /// How something is, and whether anybody calls it.
    fn state(node: &WorkNode) -> String {
        let mut words = vec![];
        if !node.status.is_empty() {
            words.push(visible(&node.status));
        }
        words.extend(called(node).map(|it| it.0.to_owned()));
        words.join(", ")
    }

    /// The pick in one line.
    fn brief(&self, node: &WorkNode) -> String {
        let state = Self::state(node);
        let state = if state.is_empty() {
            String::new()
        } else {
            format!(" ({state})")
        };
        format!(
            "{}: {}{state}",
            capital(kind(node.kind)),
            visible(&node.title)
        )
    }

    /// Why something may be old, what is being done, or what is picked.
    fn strip(&self, area: Rect) -> (Vec<String>, Tone) {
        let said = |words: &str| clip(words, area.width, SAID);
        if let Some(why) = &self.lost {
            let words = format!("{why} Enter tries again.");
            return (said(&words), Tone::Warning);
        }
        if self.old {
            let words = "Something was written since this was read. R reads it again.";
            return (said(words), Tone::Warning);
        }
        if self.over.is_some() || (self.work.is_none() && self.all.is_none()) {
            return (vec![], Tone::Plain);
        }
        if let Some(from) = &self.relating {
            let words = format!(
                "\"{}\" leads to which? Pick it and press Enter. Esc leaves it.",
                self.name(from)
            );
            let mut lines = said(&words);
            if !self.filter.is_empty() {
                lines.extend(said(&self.filtered()));
            }
            return (lines, Tone::Strong);
        }
        if let Some(Held::Box { to: Some(_), .. }) = &self.held {
            let words = "Let go to put it there. Only this view changes.";
            return (said(words), Tone::Quiet);
        }
        let mut lines = vec![];
        if !self.filter.is_empty() {
            lines.extend(said(&format!("{} Esc shows everything.", self.filtered())));
        }
        if let Some(why) = self.problem() {
            lines.extend(said(&format!("It cannot be shown: {}", visible(why))));
        }
        let gaps = self.gaps().len() as u64;
        if gaps > 0 {
            let words = format!("{} could not be read or did not fit. i shows it.", {
                count(gaps, "thing")
            });
            lines.extend(said(&words));
        }
        if let Some(node) = self.picked().filter(|_| !self.has_aside(area)) {
            lines.extend(clip(&self.brief(node), area.width, 2));
        }
        (lines, Tone::Quiet)
    }

    fn filtered(&self) -> String {
        let (shown, all) = (self.rows.len(), self.ids.len());
        let filter = visible(&self.filter);
        format!("Only with \"{filter}\" in it: {shown} of {all}.")
    }

    /// Why the picked one of the files there are cannot be shown.
    pub(super) fn problem(&self) -> Option<&str> {
        let files = &self.all.as_ref()?.files;
        files.get(self.index(&self.pick)?)?.problem.as_deref()
    }

    fn gaps(&self) -> &[String] {
        match (&self.work, &self.all) {
            (Some(work), _) => &work.gaps,
            (_, Some(all)) => &all.gaps,
            _ => &[],
        }
    }

    /// The last lines: an answer, or what the keys do.
    fn foot(&self, wide: u16) -> (Vec<String>, Tone) {
        let said = self.said.as_ref();
        let mut lines = said.map_or(vec![], |it| clip(&it.text, wide, SAID));
        let previewed = matches!(self.over, Some(Over::Proposal(_)));
        if said.is_none() || previewed {
            lines.push(whole(&self.hints(), usize::from(wide)));
        }
        let tone = match said {
            Some(it) if it.problem => Tone::Problem,
            Some(_) => Tone::Plain,
            None => Tone::Quiet,
        };
        (lines, tone)
    }

    fn hints(&self) -> Vec<String> {
        let hints: Vec<&str> = match &self.over {
            _ if matches!(self.opening, Opening::Failed(_)) => vec!["Enter tries again"],
            Some(Over::Proposal(it)) => {
                let mut hints = vec![];
                if it.unsure {
                    hints.push("Enter asks again");
                } else if self.not_written().is_none() {
                    hints.push("Enter writes it");
                }
                hints.push("Esc leave it");
                hints
            }
            Some(Over::Links) => vec!["Enter go there", "Esc close"],
            Some(Over::Details) => vec!["t add to Theo", "o open its file", "Esc close"],
            Some(Over::About) => vec!["Esc close"],
            None if self.target.is_all() => vec![
                "Enter open it",
                "o open its file",
                "/ filter",
                "i about",
                "R read again",
            ],
            None if self.relating.is_some() => vec!["Enter leads to this one", "Esc leave it"],
            None => {
                let mut hints = vec![
                    "Enter details",
                    "g links",
                    "o open its file",
                    "c first call",
                    "/ filter",
                    "Backspace back",
                ];
                if self.is_list() {
                    hints.push("l graph");
                } else {
                    hints.extend(["l list", "Shift+arrows move it"]);
                    if !self.moved.is_empty() {
                        hints.push("0 put all back");
                    }
                }
                hints.extend([
                    "r relate",
                    "t add to Theo",
                    "h how it got here",
                    "O as it was then",
                    "i about",
                    "R read again",
                ]);
                hints
            }
        };
        hints.into_iter().map(str::to_owned).collect()
    }

    /// The name of what is over the graph.
    fn over_title(&self) -> String {
        match &self.over {
            Some(Over::Details) => self.name(&self.pick),
            Some(Over::Links) => format!("What \"{}\" is linked to", self.name(&self.pick)),
            Some(Over::Proposal(it)) if it.relation.remove => "No longer linked".to_owned(),
            Some(Over::Proposal(_)) => "To be linked".to_owned(),
            Some(Over::About) => "About this linked work".to_owned(),
            None => String::new(),
        }
    }

    /// The text over the graph, line by line.
    pub(super) fn over_lines(&self, width: u16) -> Vec<(String, Tone)> {
        let mut lines = Lines::new(width);
        match &self.over {
            Some(Over::Details) => {
                if let Some(node) = self.picked() {
                    self.details(&mut lines, node);
                }
            }
            Some(Over::Proposal(it)) => match &it.shown {
                None => lines.put(Tone::Quiet, "Working out what would be written"),
                Some(shown) => {
                    lines.put(Tone::Plain, &shown.words);
                    lines.put(
                        Tone::Quiet,
                        &format!("A preview. {} was not changed.", shown.file),
                    );
                    head(&mut lines, &format!("What would change in {}", shown.file));
                    difference(&mut lines, &shown.lines, shown.more);
                }
            },
            Some(Over::About) => self.about(&mut lines),
            Some(Over::Links) | None => {}
        }
        lines.done()
    }

    /// Everything that is known of something but its name.
    fn details(&self, lines: &mut Lines, node: &WorkNode) {
        let by = match node.by {
            WorkBy::Plan => "from its plan",
            WorkBy::File | WorkBy::Digest => "listed in a file",
        };
        lines.put(Tone::Plain, &format!("{}, {by}", capital(kind(node.kind))));
        if !node.status.is_empty() {
            lines.put(Tone::Plain, &format!("state: {}", node.status));
        }
        match called(node) {
            Some((words, tone)) if node.kind != WorkKind::Call => {
                lines.put(tone, &format!("{}.", capital(words)));
            }
            Some((_, tone)) => {
                let words = if node.verified == Some(true) {
                    "Who made it was verified."
                } else {
                    "Nobody verified who made it, so it counts as no caller."
                };
                lines.put(tone, words);
            }
            None => {}
        }
        if let Some(at) = node.at_ms {
            lines.put(Tone::Plain, &stamp(at));
        }
        if !node.note.is_empty() {
            lines.put(Tone::Warning, &node.note);
        }
        match self.known.get(&node.id) {
            Some(shown) => Self::shown(lines, node, shown),
            None => Self::basics(lines, node),
        }
        self.links_in_words(lines);
    }

    /// What is known without asking for more.
    fn basics(lines: &mut Lines, node: &WorkNode) {
        if let Some(path) = &node.path {
            let line = node.line.map_or(String::new(), |line| format!(":{line}"));
            lines.put(Tone::Plain, &format!("{path}{line}"));
        }
        if let Some(revision) = &node.revision {
            lines.put(Tone::Plain, &format!("revision {}", short(revision)));
        }
        if let Some(digest) = &node.sha256 {
            lines.put(Tone::Plain, &format!("sha256: {digest}"));
        }
    }

    fn shown(lines: &mut Lines, node: &WorkNode, shown: &WorkShown) {
        // How it is, and who made a call, are said above already.
        let said = |name: &str| ["state", "caller"].contains(&name);
        for fact in shown.facts.iter().filter(|it| !said(&it.name)) {
            lines.put(Tone::Plain, &format!("{}: {}", fact.name, fact.value));
        }
        if !shown.standing.is_empty() {
            head(lines, "What is known of this build");
        }
        for it in &shown.standing {
            let tone = match (it.holds, it.what.as_str()) {
                (WorkHolds::No, _) => Tone::Warning,
                (WorkHolds::Unknown, _) => Tone::Quiet,
                _ => Tone::Plain,
            };
            let words = format!("{}: {}. {}", capital(&it.what), holds(it.holds), it.words);
            lines.put(tone, &words);
        }
        if let Some(of) = &shown.binary {
            binary(lines, of);
        }
        // Its own note is above already.
        for note in shown.notes.iter().filter(|it| **it != node.note) {
            lines.put(Tone::Warning, note);
        }
    }

    fn links_in_words(&self, lines: &mut Lines) {
        let (before, after) = self.links();
        if before.is_empty() && after.is_empty() {
            return;
        }
        head(lines, "Linked to");
        for (links, forward) in [(before, false), (after, true)] {
            for (id, by) in links {
                let words = format!("{} \"{}\"", capital(how(by, forward)), self.name(id));
                lines.put(Tone::Plain, &words);
            }
        }
    }

    fn about(&self, lines: &mut Lines) {
        if let Some(work) = &self.work {
            if let Some(plan) = &work.plan {
                lines.put(Tone::Plain, &format!("Its tasks are those of {plan}."));
            }
            match &work.file {
                Some(file) => lines.put(
                    Tone::Plain,
                    &format!(
                        "Everything else is read from {file}, and relations are written there."
                    ),
                ),
                None => lines.put(Tone::Plain, NO_FILE),
            }
        }
        if !self.gaps().is_empty() {
            head(lines, "What could not be read, or did not fit");
            for gap in self.gaps() {
                lines.put(Tone::Warning, gap);
            }
        }
        head(lines, "How to read it");
        for words in [
            "A build, a deployment, a check and a call belong together only when they name the \
             same digest.",
            "That something runs does not say that anybody uses it. It is called when a call of \
             exactly that build was recorded and its caller was verified.",
            "A ! stands before what does not fit with the rest. Enter says why.",
            "Moving a box changes this view and nothing else. r previews a relation, and only \
             Enter after that writes it.",
        ] {
            lines.put(Tone::Plain, words);
        }
    }

    /// What somebody looks at, for a message: what it is called, and all of it.
    pub(super) fn in_words(&self) -> Option<(String, String)> {
        let mut lines = Lines::new(u16::MAX);
        let label = if let Some(Over::Proposal(it)) = &self.over {
            let words = it.shown.as_ref().map(|it| visible(&it.words));
            for (line, _) in self.over_lines(u16::MAX) {
                lines.line(Tone::Plain, line);
            }
            words.unwrap_or_else(|| self.over_title())
        } else {
            let node = self.picked()?;
            self.details(&mut lines, node);
            self.name(&node.id)
        };
        let text = joined(&lines.done());
        Some((
            label.clone(),
            format!("{}\n{label}\n{}\n{text}", self.title(), visible(&self.pick)),
        ))
    }

    /// What the pick is linked to, each with its id unless it is a heading.
    pub(super) fn linked(&self) -> Vec<(Option<String>, String)> {
        let (before, after) = self.links();
        let mut out = vec![];
        for (links, forward, heading, none) in [
            (before, false, "It came from", "Nothing leads to it."),
            (
                after,
                true,
                "It leads to",
                "It leads to nothing that is listed.",
            ),
        ] {
            let title = if links.is_empty() { none } else { heading };
            out.push((None, title.to_owned()));
            for (id, by) in links {
                let Some(node) = self.node(id) else { continue };
                let words = format!("  {:<17}  {}", how(by, forward), self.brief(node));
                out.push((Some(id.to_owned()), words));
            }
        }
        out
    }

    /// The parts of a row: what it is, its name, and how it is.
    fn row(&self, at: usize) -> (&'static str, String, String) {
        if let Some(node) = self.nodes_of().get(at) {
            return (kind(node.kind), visible(&node.title), Self::state(node));
        }
        let Some(all) = &self.all else {
            return ("", String::new(), String::new());
        };
        if let Some(file) = all.files.get(at) {
            let state = if file.problem.is_some() {
                "cannot be shown".to_owned()
            } else {
                visible(&file.path)
            };
            let title = if file.title.is_empty() {
                &file.path
            } else {
                &file.title
            };
            return ("file", visible(title), state);
        }
        let plan = all.plans.get(at - all.files.len());
        let words = plan.map(|it| (visible(&it.title), visible(&it.status)));
        let (title, state) = words.unwrap_or_default();
        ("plan", title, state)
    }

    fn row_text(&self, at: usize, wide: usize) -> String {
        let (kind, title, state) = self.row(at);
        let mark = match (self.ids[at] == self.pick, &self.relating) {
            (true, _) => ">",
            (_, Some(from)) if *from == self.ids[at] => "*",
            _ => " ",
        };
        let front = format!("{mark} {kind:<KIND$}  ");
        // How it is stands against the right, as far as its name leaves room.
        let room = wide.saturating_sub(width(&front));
        let state = fit(&state, room / 2);
        let title = fit(&title, room.saturating_sub(width(&state) + 2));
        let free = room.saturating_sub(width(&title) + width(&state));
        fit(&format!("{front}{title}{}{state}", " ".repeat(free)), wide)
    }

    fn nothing(&self) -> &'static str {
        match () {
            () if !self.ids.is_empty() => "Nothing has all of these words in it.",
            () if self.target.is_all() => {
                "There is no plan, and no file whose name ends in .work.json."
            }
            () => "Nothing is listed in it.",
        }
    }

    // ---- the cells ----

    pub(super) fn draw(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let area = area.intersection(buf.area);
        if area.width == 0 || area.height == 0 {
            return;
        }
        buf.set_style(area, cx.theme.text.patch(cx.theme.bg));
        let lay = self.lay(area);
        let style = cx.theme.tone(self.status_parts().1);
        put(buf, lay.status, self.status_lines(area).iter(), style);
        if let Opening::Failed(why) = &self.opening {
            let lines = wrap(&visible(why), area.width);
            put(buf, lay.body, lines.iter(), cx.theme.text);
        } else if self.over.is_some() {
            self.draw_over(&lay, buf, cx);
        } else if self.work.is_some() || self.all.is_some() {
            if self.rows.is_empty() && (self.is_list() || self.ids.is_empty()) {
                put(
                    buf,
                    lay.main,
                    wrap(self.nothing(), lay.main.width).iter(),
                    cx.theme.muted,
                );
            } else if self.is_list() {
                self.draw_rows(lay.main, buf, cx);
            } else {
                self.draw_graph(&lay, buf, cx);
            }
            self.draw_aside(&lay, buf, cx);
        }
        let (strip, tone) = self.strip(area);
        put(buf, lay.strip, strip.iter(), cx.theme.tone(tone));
        self.draw_foot(lay.foot, buf, cx);
    }

    fn draw_over(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        let wide = usize::from(lay.title.width);
        let (shown, all) = (usize::from(lay.body.height), self.lines());
        let first = if self.lists() {
            self.list_top(lay.body.height)
        } else {
            self.line
        };
        let mut title = fit(&self.over_title(), wide);
        if all > shown {
            let part = format!("  {} to {} of {all}", first + 1, (first + shown).min(all));
            if let Some(left) = wide.checked_sub(part.len() + 12) {
                title = fit(&self.over_title(), left) + &part;
            }
        }
        if lay.title.height > 0 {
            let style = cx.theme.tone(Tone::Strong);
            buf.set_string(lay.title.x, lay.title.y, title, style);
        }
        if !self.lists() {
            let lines = self.over_lines(lay.body.width);
            return put_toned(lay.body, &lines[first.min(lines.len())..], buf, cx);
        }
        let linked = self.linked();
        let rows = (lay.body.y..lay.body.bottom()).zip(linked.iter().enumerate().skip(first));
        for (y, (at, (id, words))) in rows {
            let picked = at == self.line && id.is_some();
            let style = match (picked, id) {
                (true, _) => cx.theme.selected,
                (_, None) => cx.theme.tone(Tone::Quiet),
                _ => cx.theme.text,
            };
            if picked {
                buf.set_style(Rect::new(lay.body.x, y, lay.body.width, 1), style);
            }
            let mark = if picked { ">" } else { " " };
            buf.set_string(lay.body.x, y, fit(&format!("{mark} {words}"), wide), style);
        }
    }

    fn draw_rows(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let wide = usize::from(area.width);
        let rows = (area.y..area.bottom()).zip(self.rows.iter().skip(self.top));
        for (y, at) in rows {
            let style = if self.ids[*at] == self.pick {
                cx.theme.selected
            } else {
                cx.theme.text
            };
            buf.set_style(Rect::new(area.x, y, area.width, 1), style);
            buf.set_string(area.x, y, self.row_text(*at, wide), style);
        }
    }

    fn draw_aside(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        if lay.aside.height == 0 {
            return;
        }
        if lay.aside.x > lay.main.x {
            for y in lay.aside.y..lay.aside.bottom() {
                buf.set_string(lay.aside.x - 2, y, "\u{2502}", cx.theme.muted);
            }
        }
        let mut lines = Lines::new(lay.aside.width);
        if let Some(node) = self.picked() {
            lines.put(Tone::Strong, &visible(&node.title));
            self.details(&mut lines, node);
        }
        let mut lines = lines.done();
        let height = usize::from(lay.aside.height);
        if lines.len() > height {
            lines.truncate(height - 1);
            lines.push(("\u{2026} Enter shows all of it".to_owned(), Tone::Quiet));
        }
        put_toned(lay.aside, &lines, buf, cx);
    }

    fn draw_graph(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        let area = lay.main;
        let picked = self.index(&self.pick);
        let lit = |link: usize| {
            let ends = self.pairs[link];
            picked.is_some_and(|picked| ends.0 == picked || ends.1 == picked)
        };
        let styles = (cx.theme.muted, cx.theme.text);
        self.graph.draw_lines(area, self.at, buf, styles, &lit);
        let mut canvas = Canvas {
            area,
            at: self.at,
            buf,
        };
        for (at, fits) in self.fitting().into_iter().enumerate() {
            self.draw_box(at, picked == Some(at), fits, &mut canvas, cx);
        }
        if let Some(Held::Box { to: Some(to), .. }) = &self.held
            && let Some((x, y)) = self.graph.corner_of(*to)
        {
            let line = "\u{254c}".repeat(usize::from(WIDE) - 2);
            let bottom = y + i32::from(HIGH) - 1;
            canvas.put(x, y, &format!("\u{250c}{line}\u{2510}"), cx.theme.text);
            canvas.put(x, bottom, &format!("\u{2514}{line}\u{2518}"), cx.theme.text);
        }
        if lay.heads.height > 0 {
            let mut heads = Canvas {
                area: lay.heads,
                at: (self.at.0, 0),
                buf: canvas.buf,
            };
            for (x, rank) in self.graph.columns() {
                let name = COLUMNS.get(rank).copied().unwrap_or_default();
                heads.put(x, 0, name, cx.theme.tone(Tone::Strong));
            }
        }
    }

    /// For each thing whether the filter leaves it.
    fn fitting(&self) -> Vec<bool> {
        let mut fits = vec![false; self.ids.len()];
        for at in &self.rows {
            fits[*at] = true;
        }
        fits
    }

    fn draw_box(&self, at: usize, picked: bool, fits: bool, canvas: &mut Canvas, cx: &ViewCtx) {
        let (Some(node), Some((x, y))) = (self.nodes_of().get(at), self.graph.corner(at)) else {
            return;
        };
        if !canvas.shows(x, y) {
            return;
        }
        let (edge, text) = match (picked, fits) {
            (true, _) => (cx.theme.selected, cx.theme.selected),
            (_, true) => (cx.theme.muted, cx.theme.text),
            (_, false) => (cx.theme.muted, cx.theme.muted),
        };
        let [line, side, corners @ ..] = if picked {
            [
                "\u{2501}", "\u{2503}", "\u{250f}", "\u{2513}", "\u{2517}", "\u{251b}",
            ]
        } else {
            [
                "\u{2500}", "\u{2502}", "\u{250c}", "\u{2510}", "\u{2514}", "\u{2518}",
            ]
        };
        let inner = usize::from(WIDE) - 4;
        let border = |left: &str, label: &str, right: &str| {
            let label = fit(label, inner);
            let label = if label.is_empty() {
                line.repeat(2)
            } else {
                format!(" {label} ")
            };
            let rest = line.repeat(usize::from(WIDE).saturating_sub(width(&label) + 2));
            format!("{left}{label}{rest}{right}")
        };
        let mut label = kind(node.kind).to_owned();
        if !node.status.is_empty() {
            label = format!("{label}, {}", visible(&node.status));
        }
        if !node.note.is_empty() {
            label.insert_str(0, "! ");
        }
        let (under, tone) = if self.relating.as_ref() == Some(&node.id) {
            ("leads to which?", cx.theme.tone(Tone::Strong))
        } else {
            let of = called(node);
            of.map_or(("", edge), |(words, tone)| (words, cx.theme.tone(tone)))
        };
        canvas.put(x, y, &border(corners[0], &label, corners[1]), edge);
        let mut words = clip(&node.title, inner as u16, 2);
        // A name of one line leaves room for where it is.
        let path = node.path.as_deref().map(visible);
        let path = path.filter(|path| words.len() == 1 && *path != visible(&node.title));
        let quiet = path.is_some();
        words.extend(path.map(|path| from_the_end(&path, inner)));
        words.resize(2, String::new());
        for (row, words) in (y + 1..).zip(&words) {
            let pad = " ".repeat(inner.saturating_sub(width(words)));
            canvas.put(x, row, &format!("{side} {words}{pad} {side}"), edge);
            let quiet = quiet && row > y + 1 && !picked;
            let style = if quiet { cx.theme.muted } else { text };
            canvas.put(x + 2, row, words, style);
        }
        let bottom = y + i32::from(HIGH) - 1;
        canvas.put(x, bottom, &border(corners[2], under, corners[3]), edge);
        if !picked && fits {
            canvas.put(x + 2, bottom, &fit(under, inner), tone);
        }
    }

    fn typed_at(foot: Rect) -> Rect {
        let label = width(FILTER) as u16;
        let label = if label + TYPED > foot.width { 0 } else { label };
        Rect::new(foot.x + label, foot.y, foot.width - label, foot.height)
    }

    fn draw_foot(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        if area.height == 0 {
            return;
        }
        let Some(field) = &self.entry else {
            let (lines, tone) = self.foot(area.width);
            return put(buf, area, lines.iter(), cx.theme.tone(tone));
        };
        let at = Self::typed_at(area);
        if at.x > area.x {
            buf.set_string(area.x, area.y, FILTER, cx.theme.text);
        }
        let styles = FieldStyles {
            text: cx.theme.text,
            selection: cx.theme.selection,
            caret: cx.theme.caret,
            hint: cx.theme.muted,
        };
        let example = "task done";
        let end = field.draw(buf, at, &styles, cx.focused, example);
        let end = if field.is_empty() {
            at.x + width(example) as u16
        } else {
            end
        };
        let hint = "Enter keeps it  Esc shows everything";
        let from = area.right().saturating_sub(width(hint) as u16);
        if from >= end + 3 {
            buf.set_string(from, area.y, hint, cx.theme.muted);
        }
    }

    pub(super) fn caret_at(&self, area: Rect) -> Option<Caret> {
        let field = self.entry.as_ref()?;
        let at = Self::typed_at(self.lay(area).foot);
        let column = field.cursor_cells() - field.scroll(usize::from(at.width));
        (at.height > 0).then_some(Caret {
            x: at.x + u16::try_from(column).ok()?,
            y: at.y,
            shape: CaretShape::Bar,
            phase: CaretPhase::Steady,
        })
    }

    // ---- what is read aloud, and what an agent reads ----

    pub(super) fn nodes(&self, area: Rect, cx: &ViewCtx) -> Vec<Node> {
        let lay = self.lay(area);
        let mut root = Node::new("work", Role::Region, &self.title(), area);
        root.binding = self.resource();
        root.state.focused = cx.focused;
        let proposed = matches!(&self.over, Some(Over::Proposal(it)) if it.shown.is_none());
        root.state.busy =
            matches!(self.opening, Opening::Needed | Opening::Asked) || proposed || self.writing();
        let (mut children, mut under) = (vec![], vec![]);
        let words = self.status_parts().0.join(", ");
        let state = match &self.opening {
            Opening::Failed(why) => {
                let words = format!("{words} {}", visible(why));
                Node::new("state", Role::Alert, "What is shown", lay.status).with_text(&words)
            }
            _ => Node::new("state", Role::Status, "What is shown", lay.status).with_text(&words),
        };
        children.push(state);
        if self.lists() {
            let lines = self.linked();
            let all = lines.len() as u64;
            let items = lines.into_iter().enumerate().map(|(at, (_, text))| {
                let id = format!("line/{at}");
                let mut node = Node::item(&id, text.trim(), Rect::default(), (at as u64, all));
                node.state.selected = at == self.line;
                node
            });
            let items: Vec<Node> = items.collect();
            children.push(Node::list("list", &self.over_title(), lay.body, &items));
            under = items;
        } else if self.over.is_some() {
            let text = joined(&self.over_lines(u16::MAX));
            let place = Node::new("over", Role::Document, &self.over_title(), lay.body);
            children.push(place.with_text(&text));
        } else if self.work.is_some() || self.all.is_some() {
            if self.rows.is_empty() {
                children.push(Node::new("none", Role::Status, self.nothing(), lay.main));
            }
            let items = self.item_nodes(&lay);
            children.push(Node::list("things", "Linked work", lay.main, &items));
            under = items;
            if let Some(node) = self.picked() {
                let mut lines = Lines::new(u16::MAX);
                self.details(&mut lines, node);
                let place = Node::new("thing", Role::Document, &self.name(&node.id), lay.aside);
                children.push(place.with_text(&joined(&lines.done())));
            }
        }
        children.extend(self.buttons());
        if let Some(field) = &self.entry {
            let at = Self::typed_at(lay.foot);
            let mut node = Node::new("typed", Role::TextBox, FILTER.trim(), at);
            caret_text(field.value(), field.anchor(), field.cursor()).put(&mut node);
            node.state.focused = cx.focused;
            children.push(node);
        }
        let wide = Rect {
            width: u16::MAX,
            ..area
        };
        let strip = self.strip(wide).0.join(" ");
        if !strip.is_empty() {
            children.push(Node::new("marked", Role::Status, &strip, lay.strip));
        }
        if let Some(said) = self.said.as_ref().filter(|_| self.entry.is_none()) {
            let words = clip(&said.text, u16::MAX, SAID).join(" ");
            children.push(Node::new("said", Role::Alert, &words, lay.foot));
        }
        root.children = children.iter().map(|node| node.id.clone()).collect();
        let mut out = vec![root];
        out.extend(children);
        out.extend(under);
        out
    }

    /// What is on show, as a list in the order of the columns. The ids are in
    /// the names, since an agent picks one by it.
    fn item_nodes(&self, lay: &Lay) -> Vec<Node> {
        let all = self.rows.len() as u64;
        let list = self.is_list();
        let item = |(place, at): (usize, &usize)| {
            let rect = if list {
                let row = place.checked_sub(self.top)?;
                let y = lay.main.y + u16::try_from(row).ok()?;
                (y < lay.main.bottom()).then(|| Rect::new(lay.main.x, y, lay.main.width, 1))?
            } else {
                let (x, y) = self.graph.corner(*at)?;
                let cell = |at: i32, from: i32, start: u16| {
                    u16::try_from(at - from).ok().map(|at| start + at)
                };
                let x = cell(x, self.at.0, lay.main.x)?;
                let y = cell(y, self.at.1, lay.main.y)?;
                let rect = Rect::new(x, y, WIDE, HIGH).intersection(lay.main);
                (rect.area() > 0).then_some(rect)?
            };
            let (kind, title, state) = self.row(*at);
            let parts = [kind, &title, &state];
            let parts: Vec<&str> = parts.into_iter().filter(|it| !it.is_empty()).collect();
            let id = visible(&self.ids[*at]);
            let name = format!("{} ({id})", parts.join(", "));
            let mut node = Node::item(&format!("thing/{at}"), &name, rect, (place as u64, all));
            node.state.selected = self.ids[*at] == self.pick;
            Some(node)
        };
        self.rows.iter().enumerate().filter_map(item).collect()
    }

    /// Every action the pane has now, for the command list and for an agent.
    fn buttons(&self) -> Vec<Node> {
        let known = descriptor().actions.into_iter();
        known
            .filter(|known| known.id.as_str() != actions::OPEN)
            .map(|known| {
                let reason = self.why_not(known.id.as_str());
                let id = known.id.as_str().replace('.', "/");
                let mut node = Node::new(&id, Role::Button, &known.title, Rect::default());
                node.actions = vec![NodeAction {
                    id: ActionId::new(known.id.as_str()),
                    enabled: reason.is_none(),
                    reason: reason.map(str::to_owned),
                    title: Some(known.title),
                }];
                node
            })
            .collect()
    }

    /// Why an action cannot be done now.
    pub(super) fn why_not(&self, id: &str) -> Option<&'static str> {
        let listed = self.all.is_some();
        let picked = if listed {
            self.index(&self.pick).is_some()
        } else {
            self.picked().is_some()
        };
        match id {
            actions::AGAIN | actions::BACK => None,
            _ if self.work.is_none() && !listed => Some("No linked work is open here."),
            actions::PICK | actions::FILTER | actions::ABOUT => None,
            actions::OPEN_ONE if !listed => Some("It is open already."),
            actions::WRITE => self.not_written(),
            _ if !picked => Some("Pick something first."),
            actions::FILE | actions::HISTORY => self.file().err(),
            _ if listed => (id != actions::OPEN_ONE).then_some("Open one of these first."),
            actions::CALL => self.first_call().err(),
            actions::REVISION => {
                let known = self.picked().is_some_and(|node| node.revision.is_some());
                let known = known.then_some(()).ok_or("No revision is known of it.");
                self.file().and(known).err()
            }
            actions::MOVE => self.not_moved(),
            actions::PUT_BACK => self.moved.is_empty().then_some("No box was moved."),
            actions::RELATE => {
                let file = self.work.as_ref().and_then(|work| work.file.as_ref());
                file.is_none().then_some(NO_FILE)
            }
            _ => None,
        }
    }
}

/// The last part of `path` that fits, since that is what tells two apart.
fn from_the_end(path: &str, wide: usize) -> String {
    if width(path) <= wide {
        return path.to_owned();
    }
    let mut from = 0;
    for (at, c) in path.char_indices() {
        if width(&path[at..]) < wide {
            from = at;
            break;
        }
        from = at + c.len_utf8();
    }
    format!("\u{2026}{}", &path[from..])
}

/// A part of the graph, and the cells it is drawn in.
struct Canvas<'a> {
    area: Rect,
    /// The cell of the graph that is at the top left.
    at: (i32, i32),
    buf: &'a mut Buffer,
}

impl Canvas<'_> {
    fn shows(&self, x: i32, y: i32) -> bool {
        let (x, y) = (x - self.at.0, y - self.at.1);
        x < i32::from(self.area.width)
            && y < i32::from(self.area.height)
            && x + i32::from(WIDE) > 0
            && y + i32::from(HIGH) > 0
    }

    /// What of `text` is in view. A character that is cut in two is left out.
    fn put(&mut self, x: i32, y: i32, text: &str, style: Style) {
        let (mut x, y) = (x - self.at.0, y - self.at.1);
        let Some(row) = u16::try_from(y).ok().filter(|y| *y < self.area.height) else {
            return;
        };
        let room = i32::from(self.area.width);
        let span = Span::raw(text);
        for it in span.styled_graphemes(style) {
            let wide = width(it.symbol) as i32;
            if let Ok(column) = u16::try_from(x)
                && x + wide <= room
            {
                let at = (self.area.x + column, self.area.y + row);
                self.buf.set_string(at.0, at.1, it.symbol, style);
            }
            x += wide;
        }
    }
}
