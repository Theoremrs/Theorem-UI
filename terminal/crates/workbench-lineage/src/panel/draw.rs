//! What the history pane draws, and the same thing in words.

use std::collections::BTreeSet;

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use serde_json::Value;
use theorem_workbench_core::ViewCtx;
use theorem_workbench_core::ids::ActionId;
use theorem_workbench_core::lineage::{
    LineageAgain, LineageBecame, LineageChange, LineageChoice, LineageHow, LineageKind,
    LineageLine, LineageMark, LineagePreview, LineageShown, LineageStanding, LineageWould,
};
use theorem_workbench_core::semantics::{Node, NodeAction, Role};
use theorem_workbench_core::theme::Tone;
use theorem_workbench_text::visible::visible;
use theorem_workbench_text::words::{
    self, clip, count, fit, pack, short, stamp, whole, width, wrap,
};

use super::{LineagePanel, Opening, Over, Trial};
use crate::{actions, descriptor};

/// The most lines a sentence at the foot takes from the history.
const SAID: usize = 3;
/// From here on what a change did has room beside the list.
const BESIDE: u16 = 100;
/// The rows it needs under the list, and the rows the list keeps.
const UNDER: (u16, u16) = (6, 4);
/// From here on a row has room for when it was.
const DATED: u16 = 72;
/// The longest id that has room in a row.
const NAME: usize = 10;
/// How many links of a change are named before they are counted.
const NAMED: usize = 6;

/// Where each part of the pane is.
pub(super) struct Lay {
    pub status: Rect,
    /// The changes, and what the picked one did.
    pub list: Rect,
    pub aside: Rect,
    /// What is over both, under its title.
    pub title: Rect,
    pub body: Rect,
    pub strip: Rect,
    pub foot: Rect,
}

type Lines = words::Lines<Tone>;

/// A heading with a blank line before it.
fn head(lines: &mut Lines, text: &str) {
    lines.apart(Tone::Plain);
    lines.put(Tone::Strong, text);
}

/// A value as a person writes it.
fn value(value: &Value) -> String {
    match value {
        Value::Null => "nothing".to_owned(),
        Value::String(text) if text.is_empty() => "an empty text".to_owned(),
        Value::String(text) => text.clone(),
        // One that was worked out says 82.0 where a record says 82.
        Value::Number(number) => number.to_string().trim_end_matches(".0").to_owned(),
        other => other.to_string(),
    }
}

fn went(before: &Value, after: &Value) -> String {
    if before.is_null() {
        value(after)
    } else {
        format!("{} \u{2192} {}", value(before), value(after))
    }
}

/// What a change is known from, in one word.
fn how(change: &LineageChange) -> &'static str {
    match (change.kind, change.how) {
        (LineageKind::Gap, _) => "missing",
        (_, LineageHow::Committed) => "commit",
        (_, LineageHow::Recorded) => "recorded",
        (_, LineageHow::Seen) => "on disk",
        (_, LineageHow::Listed) => "listed",
    }
}

/// The same, with what it does and does not say.
fn known_from(how: LineageHow) -> &'static str {
    match how {
        LineageHow::Committed => {
            "From a commit: what was before and after is known, not how it was typed."
        }
        LineageHow::Recorded => "Recorded by its owner when it happened.",
        LineageHow::Seen => "Seen on disk: only what came of it is known.",
        LineageHow::Listed => "Listed in the history file.",
    }
}

fn again(class: LineageAgain) -> &'static str {
    match class {
        LineageAgain::Snapshot => "The result was kept.",
        LineageAgain::Patch => "What it replaced was kept with it.",
        LineageAgain::Computation => "It can be worked out again from its inputs. R does.",
        LineageAgain::Observed => "It happened, and that is all there is of it.",
        LineageAgain::Missing => "",
    }
}

fn became(of: LineageBecame) -> &'static str {
    match of {
        LineageBecame::Same => "stays the same",
        LineageBecame::Restored => "is as it was before",
        LineageBecame::Follows => "follows",
        LineageBecame::Recomputed => "is worked out again",
        LineageBecame::Gone => "would not be there",
        LineageBecame::Unresolved => "is not known",
        LineageBecame::Recorded => "happened, and stays as recorded",
    }
}

/// The lines two texts differ in.
fn difference(lines: &mut Lines, shown: &[LineageLine], more: u32) {
    for line in shown {
        let (mark, tone) = match line.mark {
            LineageMark::Place => {
                lines.put(Tone::Quiet, &format!("Line {}", line.number));
                continue;
            }
            LineageMark::Same => (' ', Tone::Plain),
            LineageMark::Added => ('+', Tone::Added),
            LineageMark::Removed => ('-', Tone::Removed),
        };
        let text = line.text.replace('\t', "    ");
        lines.put(tone, &format!("{mark} {text}"));
    }
    if more > 0 {
        let left = count(u64::from(more), "more line");
        lines.put(Tone::Quiet, &format!("{left}, not shown"));
    }
}

/// What a change did, or what differs between two.
fn differences(lines: &mut Lines, shown: &LineageShown) {
    for it in &shown.fields {
        let words = went(&it.from, &it.to);
        lines.put(Tone::Plain, &format!("{} {}: {words}", it.object, it.field));
    }
    difference(lines, &shown.lines, shown.more);
    for note in &shown.notes {
        lines.put(Tone::Quiet, note);
    }
}

fn would_be(lines: &mut Lines, it: &LineageWould) {
    let name = format!("{} {}", it.object, it.field);
    let words = match it.became {
        LineageBecame::Same | LineageBecame::Recorded => value(&it.now),
        LineageBecame::Unresolved => format!("{} \u{2192} not known", value(&it.now)),
        _ => format!("{} \u{2192} {}", value(&it.now), value(&it.without)),
    };
    let tone = match it.became {
        LineageBecame::Same => Tone::Quiet,
        LineageBecame::Unresolved => Tone::Warning,
        _ => Tone::Plain,
    };
    lines.put(
        tone,
        &if it.why.is_empty() {
            format!("{name}: {words}, {}", became(it.became))
        } else {
            format!("{name}: {words}. {}", it.why)
        },
    );
}

impl LineagePanel {
    pub(super) fn lay(&self, area: Rect) -> Lay {
        let foot = self.foot(area.width).0.len();
        let strip = self.strip(area.width).0.len();
        let mut left = area.height;
        let mut take = |wanted: usize, keep: u16| {
            let room = left.saturating_sub(keep);
            let given = u16::try_from(wanted).unwrap_or(u16::MAX).min(room);
            left -= given;
            given
        };
        // Two changes come before everything but what they are of.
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
        let (status, main, strip, foot) = (next(status), next(left), next(strip), next(foot));
        let (list, aside) = self.split(main);
        let title = Rect {
            height: main.height.min(1),
            ..main
        };
        let body = Rect {
            y: title.bottom(),
            height: main.height - title.height,
            ..main
        };
        Lay {
            status,
            list,
            aside,
            title,
            body,
            strip,
            foot,
        }
    }

    /// The list, and beside or under it what the picked change did, when there
    /// is room for both.
    fn split(&self, main: Rect) -> (Rect, Rect) {
        let none = Rect::new(main.right(), main.y, 0, 0);
        if self.changes().is_empty() {
            return (main, none);
        }
        if main.width >= BESIDE {
            let list = Rect {
                width: main.width / 2 - 1,
                ..main
            };
            let aside = Rect {
                x: list.right() + 2,
                width: main.width - list.width - 2,
                ..main
            };
            return (list, aside);
        }
        let (least, keep) = UNDER;
        if main.height < least + keep {
            return (main, none);
        }
        let wanted = u16::try_from(self.changes().len()).unwrap_or(u16::MAX);
        let height = wanted.clamp(keep, (main.height / 2).max(keep));
        let list = Rect { height, ..main };
        // One blank line is between the two.
        let aside = Rect {
            y: list.bottom() + 1,
            height: main.height - height - 1,
            ..main
        };
        (list, aside)
    }

    pub(super) fn list_top(&self, height: u16) -> usize {
        (self.line + 1).saturating_sub(usize::from(height))
    }

    // ---- the words ----

    fn title(&self) -> String {
        match &self.history {
            Some(history) if self.target.is_news() => match history.since_ms {
                Some(since) => format!("What changed since {}", stamp(since)),
                None => visible(&history.title),
            },
            Some(history) => format!("How {} got here", visible(&history.title)),
            None if self.target.is_news() => "What changed since you last looked".to_owned(),
            None => match self.target.path() {
                Some(path) => format!("How {} got here", visible(path)),
                None => "How this got here".to_owned(),
            },
        }
    }

    /// The line above the changes: what they explain, and how many.
    fn status_parts(&self) -> (Vec<String>, Tone) {
        let title = self.title();
        let line = |text: String, tone| (vec![text], tone);
        let Some(history) = &self.history else {
            return match self.opening {
                Opening::Failed(_) => line(format!("{title}: not shown"), Tone::Problem),
                _ => line(format!("Reading: {title}"), Tone::Quiet),
            };
        };
        let gaps = history.changes.iter();
        let gaps = gaps.filter(|it| it.kind == LineageKind::Gap).count();
        let changes = history.changes.len() - gaps;
        let mut parts = vec![];
        if matches!(self.opening, Opening::Needed | Opening::Asked) {
            parts.push("Reading it again".to_owned());
        } else if self.lost.is_some() || self.old {
            parts.push("Not up to date".to_owned());
        }
        parts.push(title);
        parts.push(count(changes as u64, "change"));
        if gaps > 0 {
            parts.push(count(gaps as u64, "gap"));
        }
        match self.shown.lines {
            Some((from, to)) if from == to => parts.push(format!("only line {from}")),
            Some((from, to)) => parts.push(format!("only lines {from} to {to}")),
            None => {}
        }
        if let Some(object) = &self.shown.object {
            parts.push(format!("only {}", visible(object)));
        }
        let old = self.lost.is_some() || self.old;
        (parts, if old { Tone::Warning } else { Tone::Plain })
    }

    fn status_lines(&self, area: Rect) -> Vec<String> {
        let lines = if area.height >= 10 { 2 } else { 1 };
        pack(&self.status_parts().0, usize::from(area.width), lines)
    }

    /// Whether every change is of the same thing, so that its name says
    /// nothing in each row.
    fn of_one(&self) -> bool {
        let names = self.changes().iter().map(|it| it.object.as_str());
        let names: BTreeSet<&str> = names.filter(|name| !name.is_empty()).collect();
        names.len() <= 1 && !self.target.is_news()
    }

    /// What a change did, as its source calls it or else by its values.
    fn did(change: &LineageChange) -> String {
        let fields = || {
            let fields = change.fields.iter();
            let fields = fields.map(|it| format!("{} {}", it.name, went(&it.before, &it.after)));
            fields.collect::<Vec<_>>().join(", ")
        };
        let words = match change.kind {
            LineageKind::Gap => change.note.clone(),
            _ if !change.title.is_empty() => change.title.clone(),
            _ if !change.fields.is_empty() => fields(),
            _ => change.op.clone(),
        };
        visible(if words.is_empty() { &change.id } else { &words })
    }

    /// A change, as it is named wherever it is not in its own row.
    fn called(&self, id: &str) -> String {
        let Some(change) = self.change(id) else {
            return "a change that is not listed here".to_owned();
        };
        let did = Self::did(change);
        if self.of_one() || change.object.is_empty() {
            did
        } else {
            format!("{}: {did}", visible(&change.object))
        }
    }

    /// The part of a row after its marks.
    fn row(&self, change: &LineageChange, wide: u16) -> String {
        let mut parts = vec![format!("{:<8}", how(change))];
        let all = || self.changes().iter();
        // An exported history calls its changes by their ids.
        let listed = all().filter(|it| it.how == LineageHow::Listed && it.kind != LineageKind::Gap);
        let ids = listed.map(|it| width(&visible(&it.id))).max();
        if let Some(ids) = ids.filter(|ids| *ids <= NAME) {
            let own = match change.kind {
                LineageKind::Gap => String::new(),
                _ => visible(&change.id),
            };
            parts.push(own.clone() + &" ".repeat(ids.saturating_sub(width(&own))));
        }
        if wide >= DATED && all().any(|it| it.at_ms.is_some()) {
            let when = change.at_ms.map_or(String::new(), |at| {
                stamp(at).trim_end_matches(" UTC").to_owned()
            });
            parts.push(format!("{when:<16}"));
        }
        parts.push(self.called(&change.id));
        let standing = match change.standing {
            LineageStanding::Disputed => "(does not hold together)",
            LineageStanding::Superseded => "(its source started over)",
            LineageStanding::Sound | LineageStanding::Missing => "",
        };
        if !standing.is_empty() {
            parts.push(standing.to_owned());
        }
        if change.early {
            parts.push("(its clock is off)".to_owned());
        }
        parts.join("  ")
    }

    /// What is marked in front of a row: picked, left out or compared, and
    /// whether it is known to come after the one above.
    fn marks(&self, at: usize, change: &LineageChange) -> String {
        let picked = if change.id == self.pick { ">" } else { " " };
        let marked = if self.out.contains(&change.id) {
            "x"
        } else if self.against.as_ref() == Some(&change.id) {
            "*"
        } else {
            " "
        };
        let order = match (at, change.follows) {
            (0, _) => " ",
            (_, true) => "\u{2502}",
            (_, false) => "~",
        };
        format!("{picked}{marked} {order} ")
    }

    /// Why something may be old, or what is marked.
    fn strip(&self, width: u16) -> (Vec<String>, Tone) {
        let said = |words: &str| clip(words, width, SAID);
        if let Some(why) = &self.lost {
            let words = format!("{why} Enter tries again.");
            return (said(&words), Tone::Warning);
        }
        if self.old {
            let words = "Something was written since this was read. r reads it again.";
            return (said(words), Tone::Warning);
        }
        if self.over.is_some() || self.history.is_none() {
            return (vec![], Tone::Plain);
        }
        if !self.out.is_empty() {
            let mut words = format!("{} left out", count(self.out.len() as u64, "change"));
            // Nothing is worked out yet, and this is known already.
            if self.history.as_ref().is_some_and(|it| !it.applies) {
                let after = self.dependents(&self.out).len();
                if after > 0 {
                    let after = count(after as u64, "other");
                    words += &format!(". Taking that out touches {after}");
                }
            }
            return (
                said(&format!("{words}. p shows what would be.")),
                Tone::Quiet,
            );
        }
        match &self.against {
            Some(id) => {
                let words = format!(
                    "\"{}\" is marked to compare with. c on another change compares them.",
                    self.called(id)
                );
                (said(&words), Tone::Quiet)
            }
            None => (vec![], Tone::Plain),
        }
    }

    /// The last lines: an answer, or what the keys do.
    fn foot(&self, wide: u16) -> (Vec<String>, Tone) {
        if let Some(it) = &self.said {
            let tone = if it.problem {
                Tone::Problem
            } else {
                Tone::Plain
            };
            return (clip(&it.text, wide, SAID), tone);
        }
        let news = self.shown.is_news();
        let hints: Vec<&str> = match &self.over {
            _ if matches!(self.opening, Opening::Failed(_)) => vec!["Enter tries again"],
            Some(Over::Trial(trial)) => self.trial_hints(trial),
            Some(Over::Links(_)) => vec!["Enter goes on from there", "t add to Theo", "Esc close"],
            Some(Over::Objects) => vec![
                "Enter go to its last change",
                "e only this one",
                "t add to Theo",
                "Esc close",
            ],
            Some(Over::Files) => vec![
                "Enter how it got here",
                "o open it",
                "O as it was then",
                "Esc close",
            ],
            Some(Over::Details | Over::Compare { .. } | Over::Worked(_)) => {
                vec!["t add to Theo", "Esc close"]
            }
            Some(Over::About) => vec!["Esc close"],
            None if self.changes().is_empty() => vec!["r read it again"],
            None if news => vec![
                "Space next",
                "h how the file got here",
                "o open the file",
                "O as it was then",
                "m I have seen these",
                "t add to Theo",
                "Enter details",
                "g links",
                "i about",
                "r read again",
            ],
            None => vec![
                "Space next",
                "Enter details",
                "g links",
                "p without it",
                "x leave out",
                "c compare",
                "t add to Theo",
                "O as it was then",
                "o open the file",
                "d objects",
                "e only this object",
                "a all of it",
                "R work it out again",
                "i about",
                "r read again",
            ],
        };
        let hints: Vec<String> = hints.into_iter().map(str::to_owned).collect();
        (vec![whole(&hints, usize::from(wide))], Tone::Quiet)
    }

    fn trial_hints(&self, trial: &Trial) -> Vec<&'static str> {
        let text = trial.preview.as_ref().and_then(|it| it.text.as_ref());
        let mut hints = vec![];
        if trial.unsure {
            hints.push("Enter asks again");
        } else if self.not_applied().is_none() {
            hints.push("Enter writes it");
        } else if text.is_some_and(|text| text.to.is_none()) {
            hints.extend(["1 keep what is there", "2 take what was before"]);
        }
        if !trial.choices.is_empty() && !trial.unsure {
            hints.push("u decide again");
        }
        hints.extend(["t add to Theo", "Esc leave it"]);
        hints
    }

    /// The name of what is over the history.
    fn over_title(&self) -> String {
        match &self.over {
            Some(Over::Details) => self.called(&self.pick),
            Some(Over::Compare { from, to, .. }) => {
                format!("From \"{}\" to \"{}\"", self.called(from), self.called(to))
            }
            Some(Over::Trial(trial)) => match &trial.without[..] {
                [one] => format!("Without \"{}\"", self.called(one)),
                some => format!("Without {}", count(some.len() as u64, "change")),
            },
            Some(Over::Links(_)) => "What it is connected to".to_owned(),
            Some(Over::Objects) => "How everything ended up".to_owned(),
            Some(Over::Files) => "The files it changed".to_owned(),
            Some(Over::About) => "About this history".to_owned(),
            Some(Over::Worked(of)) => format!("Worked out again: {}", self.called(&of.change)),
            None => String::new(),
        }
    }

    /// The text over the history, line by line.
    pub(super) fn over_lines(&self, width: u16) -> Vec<(String, Tone)> {
        let mut lines = Lines::new(width);
        match &self.over {
            Some(Over::Details) => {
                if let Some(change) = self.picked() {
                    self.details(&mut lines, change);
                }
            }
            Some(Over::Compare { shown: None, .. }) => {
                lines.put(Tone::Quiet, "Reading what differs");
            }
            Some(Over::Compare {
                shown: Some(shown), ..
            }) => {
                differences(&mut lines, shown);
                if lines.is_empty() {
                    lines.put(Tone::Plain, "Nothing differs.");
                }
            }
            Some(Over::Trial(trial)) => self.trial(&mut lines, trial),
            Some(Over::Worked(worked)) => {
                for it in &worked.results {
                    let (tone, same) = if it.same {
                        (Tone::Plain, "the same")
                    } else {
                        (Tone::Warning, "not the same")
                    };
                    let (recorded, computed) = (value(&it.recorded), value(&it.computed));
                    let words = format!(
                        "{}: {recorded} was recorded, {computed} worked out now, {same}",
                        it.field
                    );
                    lines.put(tone, &words);
                }
                let when = stamp(worked.at_ms);
                lines.put(
                    Tone::Quiet,
                    &format!("Worked out {when}. The history is as it was."),
                );
            }
            Some(Over::About) => self.about(&mut lines),
            Some(Over::Links(_) | Over::Objects | Over::Files) | None => {}
        }
        lines.done()
    }

    /// Everything that is known of a change but its name.
    fn details(&self, lines: &mut Lines, change: &LineageChange) {
        let sound = change.standing == LineageStanding::Sound;
        if change.kind == LineageKind::Gap {
            lines.put(Tone::Warning, &change.note);
            return;
        }
        let when = change.at_ms.map(stamp);
        let by = match (change.actor.is_empty(), when) {
            (false, Some(when)) => format!("By {}, {when}", change.actor),
            (false, None) => format!("By {}", change.actor),
            (true, Some(when)) => when,
            (true, None) => String::new(),
        };
        if !by.is_empty() {
            lines.put(Tone::Plain, &by);
        }
        lines.put(Tone::Quiet, known_from(change.how));
        match change.standing {
            LineageStanding::Disputed => lines.put(
                Tone::Warning,
                "Its record does not hold together, so nothing is built on it.",
            ),
            LineageStanding::Superseded => {
                lines.put(Tone::Warning, "Its source has started over since.");
            }
            LineageStanding::Sound | LineageStanding::Missing => {}
        }
        if !change.note.is_empty() {
            let tone = if sound { Tone::Plain } else { Tone::Warning };
            lines.put(tone, &change.note);
        }
        if change.early {
            lines.put(
                Tone::Warning,
                "Its clock is before that of something it came from. The order is as declared, \
                 not as the clocks say.",
            );
        }
        let first = self.changes().first().is_some_and(|it| it.id == change.id);
        if !change.follows && !first {
            lines.put(
                Tone::Quiet,
                "Nothing says whether it came after the change listed above it.",
            );
        }
        lines.apart(Tone::Plain);
        self.what_it_did(lines, change);
        self.links_in_words(lines, change);
        head(lines, "Can it be made again");
        let engine = change.replay.engine.as_deref();
        let engine = engine.map_or(String::new(), |engine| format!(" With {engine}."));
        let words = format!(
            "{}{engine} {}",
            again(change.replay.class),
            change.replay.why
        );
        lines.put(Tone::Plain, words.trim());
        if !change.evidence.is_empty() {
            lines.put(Tone::Quiet, &format!("Evidence: {}", change.evidence));
        }
        if change.how == LineageHow::Listed {
            lines.put(Tone::Quiet, &format!("Its id is {}.", change.id));
        }
    }

    fn what_it_did(&self, lines: &mut Lines, change: &LineageChange) {
        match self.known.get(&change.id) {
            Some(shown) if *shown == LineageShown::default() => {
                lines.put(Tone::Quiet, "What it did is not recorded.");
            }
            Some(shown) => differences(lines, shown),
            // What its history says is all there is.
            None if self.shown.is_news() => {
                for it in &change.fields {
                    let words = went(&it.before, &it.after);
                    lines.put(Tone::Plain, &format!("{}: {words}", it.name));
                }
            }
            None => lines.put(Tone::Quiet, "Reading what it did"),
        }
    }

    fn links_in_words(&self, lines: &mut Lines, change: &LineageChange) {
        let links = [
            (self.causes(&change.id), "Came from"),
            (self.results(&change.id), "Led to"),
        ];
        for (links, heading) in links {
            if links.is_empty() {
                continue;
            }
            head(lines, heading);
            for (id, how) in links.iter().take(NAMED) {
                lines.put(Tone::Plain, &format!("{how} {}", self.called(id)));
            }
            if links.len() > NAMED {
                let more = count((links.len() - NAMED) as u64, "more");
                let more = more.trim_end_matches('s');
                lines.put(Tone::Quiet, &format!("{more}. g shows them."));
            }
        }
    }

    fn trial(&self, lines: &mut Lines, trial: &Trial) {
        if !trial.current {
            lines.put(Tone::Quiet, "Working it out");
        }
        let Some(preview) = &trial.preview else {
            return;
        };
        lines.put(
            Tone::Quiet,
            "A preview. Nothing was changed, written or sent.",
        );
        if trial.without.len() > 1 {
            head(lines, "Left out");
            for id in &trial.without {
                lines.put(Tone::Plain, &self.called(id));
            }
        }
        self.trial_text(lines, trial, preview);
        if !preview.values.is_empty() {
            head(lines, "What would be");
            for it in &preview.values {
                would_be(lines, it);
            }
        }
        if !preview.touched.is_empty() {
            head(lines, "What depends on it");
            for it in &preview.touched {
                let tone = match it.became {
                    LineageBecame::Same => Tone::Quiet,
                    LineageBecame::Unresolved => Tone::Warning,
                    _ => Tone::Plain,
                };
                let words = format!("\"{}\" {}", self.called(&it.change), became(it.became));
                lines.put(tone, &words);
            }
        }
        if !preview.corrections.is_empty() {
            head(lines, "A correction would be needed");
            for it in &preview.corrections {
                lines.put(Tone::Warning, &it.why);
            }
            lines.put(
                Tone::Quiet,
                "What went out stays as it was recorded. t adds this to the message to Theo; \
                 sending anything is up to you.",
            );
        }
        for note in &preview.notes {
            lines.put(Tone::Quiet, note);
        }
    }

    /// The file without the changes, and where somebody has to decide.
    fn trial_text(&self, lines: &mut Lines, trial: &Trial, preview: &LineagePreview) {
        let Some(text) = &preview.text else { return };
        for (at, clash) in text.clashes.iter().enumerate() {
            head(
                lines,
                &format!(
                    "Line {}: this was written over the change that is left out",
                    clash.line
                ),
            );
            let mut side = |of: LineageChoice, key: &str, words: &str, text: &str| {
                let (tone, words) = match trial.choices.get(at) {
                    Some(choice) if *choice == of => (Tone::Plain, format!("Taken: {words}")),
                    Some(_) => return,
                    None => (Tone::Warning, format!("{key} takes {words}")),
                };
                lines.put(tone, &words);
                if text.is_empty() {
                    lines.put(Tone::Quiet, "  no text");
                }
                for line in text.lines() {
                    lines.put(Tone::Plain, &format!("  {}", line.replace('\t', "    ")));
                }
            };
            side(LineageChoice::Now, "1", "what is there now", &clash.now);
            side(
                LineageChoice::Before,
                "2",
                "what was there before",
                &clash.before,
            );
        }
        match &text.to {
            Some(to) if *to == text.from => {
                lines.apart(Tone::Plain);
                lines.put(Tone::Plain, "Nothing in the file would change.");
            }
            _ if !text.lines.is_empty() => {
                head(lines, "What would change in the file");
                difference(lines, &text.lines, text.more);
            }
            _ => {}
        }
    }

    fn about(&self, lines: &mut Lines) {
        let Some(history) = &self.history else { return };
        if !history.scope.is_empty() {
            lines.put(Tone::Plain, &format!("Scope: {}", history.scope));
        }
        let scope = match self.target.path() {
            Some(path) => path.to_owned(),
            None if self.target.is_news() => "The whole workspace".to_owned(),
            None => "A table that was brought back".to_owned(),
        };
        lines.put(Tone::Plain, &scope);
        head(lines, "Read from");
        for source in &history.sources {
            let through = match source.how {
                LineageHow::Committed => short(&source.through),
                _ => source.through.clone(),
            };
            let through = if through.is_empty() {
                String::new()
            } else {
                format!(", up to {through}")
            };
            lines.put(Tone::Plain, &format!("{}{through}", source.name));
            lines.put(Tone::Quiet, known_from(source.how));
        }
        if !history.notes.is_empty() {
            head(lines, "What to know of it");
            for note in &history.notes {
                lines.put(Tone::Plain, note);
            }
        }
        head(lines, "How to read the list");
        lines.put(
            Tone::Plain,
            "A change with \u{2502} before it is known to come after the one above it. With ~ \
             nothing says which came first.",
        );
        lines.put(Tone::Plain, "Nothing here is done again by looking at it.");
    }

    /// What somebody looks at, for a message: what it is called, and all of it.
    pub(super) fn in_words(&self) -> Option<(String, String)> {
        let change = self.picked();
        let mut lines = Lines::new(u16::MAX);
        let label = match &self.over {
            Some(Over::Compare { .. } | Over::Trial(_) | Over::Worked(_)) => {
                let said = self.over_lines(u16::MAX).into_iter();
                for (line, _) in said {
                    lines.line(Tone::Plain, line);
                }
                self.over_title()
            }
            _ => {
                self.details(&mut lines, change?);
                self.called(&change?.id)
            }
        };
        let text: Vec<String> = lines.done().into_iter().map(|(line, _)| line).collect();
        let text = format!("{}\n{label}\n{}", self.title(), text.join("\n"));
        Some((label, text))
    }

    /// The lines of the list over the history, each with whether it is a
    /// heading.
    fn listed(&self) -> Vec<(String, bool)> {
        match &self.over {
            Some(Over::Links(root)) => {
                let links = self.links(root);
                let words = links.iter().map(|it| {
                    let pad = "  ".repeat(it.depth);
                    let Some(id) = &it.change else {
                        return (format!("{pad}{}", it.how), true);
                    };
                    let how = if it.how.is_empty() {
                        String::new()
                    } else {
                        format!("{}  ", it.how)
                    };
                    let note = if it.note.is_empty() {
                        String::new()
                    } else {
                        format!("  ({})", it.note)
                    };
                    (format!("{pad}{how}{}{note}", self.called(id)), false)
                });
                words.collect()
            }
            Some(Over::Objects) => {
                let objects = self.history.iter().flat_map(|it| &it.objects);
                let words = objects.map(|it| {
                    let fields = it.fields.iter();
                    let fields = fields.map(|it| format!("{} {}", it.name, value(&it.after)));
                    let fields = fields.collect::<Vec<_>>().join(", ");
                    let words = format!("{}  {fields}", it.name);
                    (visible(&words), false)
                });
                words.collect()
            }
            Some(Over::Files) => {
                let files = self.files().into_iter();
                files.map(|it| (visible(it), false)).collect()
            }
            _ => vec![],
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
            put(buf, lay.list, lines.iter(), cx.theme.text);
        } else if self.over.is_some() {
            let wide = usize::from(area.width);
            let mut title = fit(&self.over_title(), wide);
            let (shown, all) = (usize::from(lay.body.height), self.lines());
            let first = if self.lists() {
                self.list_top(lay.body.height)
            } else {
                self.line
            };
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
            if self.lists() {
                self.draw_list(lay.body, buf, cx);
            } else {
                let lines = self.over_lines(area.width);
                draw_text(lay.body, &lines[self.line.min(lines.len())..], buf, cx);
            }
        } else if self.history.is_some() {
            self.draw_changes(&lay, buf, cx);
        }
        let (strip, tone) = self.strip(area.width);
        put(buf, lay.strip, strip.iter(), cx.theme.tone(tone));
        let (foot, tone) = self.foot(area.width);
        put(buf, lay.foot, foot.iter(), cx.theme.tone(tone));
    }

    fn draw_changes(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        if self.changes().is_empty() {
            let notes = self.history.iter().flat_map(|it| &it.notes);
            let mut lines = Lines::new(lay.list.width);
            lines.put(Tone::Plain, self.nothing());
            for note in notes {
                lines.put(Tone::Quiet, note);
            }
            return draw_text(lay.list, &lines.done(), buf, cx);
        }
        let wide = usize::from(lay.list.width);
        let shown = self.changes().iter().enumerate().skip(self.top);
        for (y, (at, change)) in (lay.list.y..lay.list.bottom()).zip(shown) {
            let picked = change.id == self.pick;
            let style = match change.standing {
                _ if picked => cx.theme.selected,
                LineageStanding::Sound => cx.theme.text,
                LineageStanding::Missing => cx.theme.warning,
                LineageStanding::Disputed | LineageStanding::Superseded => cx.theme.muted,
            };
            if picked {
                buf.set_style(Rect::new(lay.list.x, y, lay.list.width, 1), style);
            }
            let words = self.marks(at, change) + &self.row(change, lay.list.width);
            buf.set_string(lay.list.x, y, fit(&words, wide), style);
        }
        if lay.aside.height == 0 {
            return;
        }
        if lay.aside.y == lay.list.y {
            for y in lay.aside.y..lay.aside.bottom() {
                buf.set_string(lay.aside.x - 2, y, "\u{2502}", cx.theme.muted);
            }
        }
        let mut lines = self.aside(lay.aside.width);
        let height = usize::from(lay.aside.height);
        if lines.len() > height {
            lines.truncate(height - 1);
            lines.push(("\u{2026} Enter shows all of it".to_owned(), Tone::Quiet));
        }
        draw_text(lay.aside, &lines, buf, cx);
    }

    fn nothing(&self) -> &'static str {
        if self.target.is_news() {
            "Nothing changed since you last looked."
        } else {
            "Nothing is recorded of it."
        }
    }

    /// What is known of the picked change, beside or under the list.
    fn aside(&self, width: u16) -> Vec<(String, Tone)> {
        let mut lines = Lines::new(width);
        if let Some(change) = self.picked() {
            lines.put(Tone::Strong, &self.called(&change.id));
            self.details(&mut lines, change);
        }
        lines.done()
    }

    fn draw_list(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let top = self.list_top(area.height);
        let lines = self.listed();
        let shown = lines.iter().enumerate().skip(top);
        for (y, (at, (text, heading))) in (area.y..area.bottom()).zip(shown) {
            let picked = at == self.line && !heading;
            let style = match (picked, heading) {
                (true, _) => cx.theme.selected,
                (_, true) => cx.theme.tone(Tone::Quiet),
                _ => cx.theme.text,
            };
            if picked {
                buf.set_style(Rect::new(area.x, y, area.width, 1), style);
            }
            let text = format!("{} {text}", if picked { ">" } else { " " });
            buf.set_string(area.x, y, fit(&text, usize::from(area.width)), style);
        }
    }

    // ---- what is read aloud, and what an agent reads ----

    pub(super) fn nodes(&self, area: Rect, cx: &ViewCtx) -> Vec<Node> {
        let lay = self.lay(area);
        let mut root = Node::new("lineage", Role::Region, &self.title(), area);
        root.binding = self.resource();
        root.state.focused = cx.focused;
        let trial = matches!(&self.over, Some(Over::Trial(trial)) if !trial.current);
        root.state.busy =
            matches!(self.opening, Opening::Needed | Opening::Asked) || trial || self.writing();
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
        if self.over.is_some() && self.lists() {
            let lines = self.listed();
            let all = lines.len() as u64;
            let items = lines.into_iter().enumerate().map(|(at, (text, _))| {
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
        } else if self.history.is_some() {
            if self.changes().is_empty() {
                children.push(Node::new("none", Role::Status, self.nothing(), lay.list));
            }
            let items = self.change_nodes(&lay);
            children.push(Node::list("changes", "Changes", lay.list, &items));
            under = items;
            if let Some(change) = self.picked() {
                let mut lines = Lines::new(u16::MAX);
                self.details(&mut lines, change);
                let name = self.called(&change.id);
                let place = Node::new("change", Role::Document, &name, lay.aside);
                children.push(place.with_text(&joined(&lines.done())));
            }
        }
        children.extend(self.buttons());
        let strip = self.strip(u16::MAX).0.join(" ");
        if !strip.is_empty() {
            children.push(Node::new("marked", Role::Status, &strip, lay.strip));
        }
        if self.said.is_some() {
            let words = self.foot(u16::MAX).0.join(" ");
            children.push(Node::new("said", Role::Alert, &words, lay.foot));
        }
        root.children = children.iter().map(|node| node.id.clone()).collect();
        let mut out = vec![root];
        out.extend(children);
        out.extend(under);
        out
    }

    /// The changes on show. The ids are in their names, since an agent picks
    /// one by it.
    fn change_nodes(&self, lay: &Lay) -> Vec<Node> {
        let all = self.changes().len() as u64;
        let shown = self.changes().iter().enumerate().skip(self.top);
        let shown = (lay.list.y..lay.list.bottom()).zip(shown);
        shown
            .map(|(y, (at, change))| {
                let order = if change.follows || at == 0 {
                    ""
                } else {
                    ", in no known order with the one before"
                };
                let name = format!(
                    "{}{order} ({})",
                    self.row(change, u16::MAX)
                        .split("  ")
                        .filter(|it| !it.trim().is_empty())
                        .map(str::trim)
                        .collect::<Vec<_>>()
                        .join(", "),
                    visible(&change.id)
                );
                let rect = Rect::new(lay.list.x, y, lay.list.width, 1);
                let mut node = Node::item(&format!("change/{at}"), &name, rect, (at as u64, all));
                node.state.selected = change.id == self.pick;
                node
            })
            .collect()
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
    fn why_not(&self, id: &str) -> Option<&'static str> {
        let news = self.shown.is_news();
        let picked = self.picked();
        let trial = match &self.over {
            Some(Over::Trial(trial)) => Some(trial),
            _ => None,
        };
        let objects = self
            .history
            .as_ref()
            .is_some_and(|it| !it.objects.is_empty());
        let in_file = "A file's own history does that. h opens it.";
        let (can, why) = match id {
            actions::AGAIN => return None,
            _ if self.history.is_none() => (false, "No history is open here."),
            actions::APPLY => return self.not_applied(),
            actions::KEEP_NOW | actions::TAKE_BEFORE => {
                let text = trial.and_then(|it| Some((it, it.preview.as_ref()?.text.as_ref()?)));
                let open = text.is_some_and(|(it, text)| it.choices.len() < text.clashes.len());
                (open, "Nothing has to be decided here.")
            }
            actions::UNDECIDE => (
                trial.is_some_and(|it| !it.choices.is_empty()),
                "Nothing was decided yet.",
            ),
            actions::WHOLE => (self.shown != self.shown.whole(), "This is all of it."),
            actions::SEEN => (news, "Only the list of what is new is marked as seen."),
            actions::HISTORY => (news, "This is its history."),
            actions::OBJECTS | actions::OBJECT => (objects, "This history is of one thing only."),
            actions::ABOUT => return None,
            _ if picked.is_none() => (false, "Pick a change first."),
            actions::COMPARE | actions::LEAVE_OUT | actions::WITHOUT if news => (false, in_file),
            actions::RECOMPUTE => (
                picked.is_some_and(|it| it.replay.class == LineageAgain::Computation),
                "Nothing says how it could be worked out again.",
            ),
            actions::REVISION => (
                picked.is_some_and(|it| it.source == "git"),
                "Pick a commit first.",
            ),
            _ => (true, ""),
        };
        (!can).then_some(why)
    }
}

fn joined(lines: &[(String, Tone)]) -> String {
    let lines: Vec<&str> = lines.iter().map(|(line, _)| line.as_str()).collect();
    lines.join("\n")
}

/// `lines` from the top of `area`.
fn put<'a>(buf: &mut Buffer, area: Rect, lines: impl Iterator<Item = &'a String>, style: Style) {
    for (y, line) in (area.y..area.bottom()).zip(lines) {
        buf.set_stringn(area.x, y, line, usize::from(area.width), style);
    }
}

/// The same, each line with its own tone.
fn draw_text(area: Rect, lines: &[(String, Tone)], buf: &mut Buffer, cx: &ViewCtx) {
    for (y, (text, tone)) in (area.y..area.bottom()).zip(lines) {
        debug_assert!(width(text) <= usize::from(area.width) || area.width < 2);
        buf.set_stringn(
            area.x,
            y,
            text,
            usize::from(area.width),
            cx.theme.tone(*tone),
        );
    }
}
