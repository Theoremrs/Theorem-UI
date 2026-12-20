//! What the table pane draws, and the same thing in words.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use theorem_workbench_core::ViewCtx;
use theorem_workbench_core::caret::caret_text;
use theorem_workbench_core::ids::ActionId;
use theorem_workbench_core::panel::{Caret, CaretPhase, CaretShape};
use theorem_workbench_core::semantics::{Node, NodeAction, Role};
use theorem_workbench_core::table::{
    TableColumn, TableDerived, TableLink, TablePickState, TableRow, TableValueKind, TableView,
};
use theorem_workbench_text::field::FieldStyles;
use theorem_workbench_text::visible::visible;

use super::{Asking, Col, Ending, GUTTER, Opening, Over, TablePanel};
use crate::rows;
use crate::text::{count, difference, fit, grouped, pack, short, stamp, whole, width, wrap};
use crate::{actions, descriptor};

/// The most lines a sentence at the foot takes from the rows.
const SAID: usize = 3;
/// The least a typed line is given beside its question.
const TYPED: u16 = 16;

/// Where each part of the pane is.
pub(super) struct Lay {
    pub status: Rect,
    pub head: Rect,
    pub rows: Rect,
    pub strip: Rect,
    pub foot: Rect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Tone {
    Plain,
    Quiet,
    Strong,
    Warning,
    Problem,
}

impl Tone {
    fn style(self, cx: &ViewCtx) -> Style {
        match self {
            Self::Plain => cx.theme.text,
            Self::Quiet => cx.theme.muted,
            Self::Strong => cx.theme.section_heading,
            Self::Warning => cx.theme.warning,
            Self::Problem => cx.theme.error,
        }
    }
}

/// Lines of text, wrapped to the pane.
struct Lines {
    width: u16,
    out: Vec<(String, Tone)>,
}

impl Lines {
    fn new(width: u16) -> Self {
        Self { width, out: vec![] }
    }

    fn put(&mut self, tone: Tone, text: &str) {
        let text = visible(text);
        self.out
            .extend(wrap(&text, self.width).into_iter().map(|line| (line, tone)));
    }

    /// A heading with a blank line before it.
    fn head(&mut self, text: &str) {
        if !self.out.is_empty() {
            self.out.push((String::new(), Tone::Plain));
        }
        self.put(Tone::Strong, text);
    }
}

/// `words` in at most [`SAID`] lines.
fn said(words: &str, width: u16) -> Vec<String> {
    let mut lines = wrap(words, width);
    if lines.len() > SAID {
        let rest = lines.split_off(SAID - 1).join(" ");
        lines.push(fit(&rest, usize::from(width)));
    }
    lines
}

fn kind(kind: TableValueKind) -> &'static str {
    match kind {
        TableValueKind::Integer => "whole number",
        TableValueKind::Number => "number",
        TableValueKind::Flag => "yes or no",
        TableValueKind::Text => "text",
    }
}

fn link(derived: &TableDerived) -> String {
    let from = visible(&derived.source.title);
    match derived.link {
        TableLink::Rows => format!("rows of {from}"),
        TableLink::Aggregate => format!("worked out from {from}"),
        TableLink::Unlinked => format!("not linked to {from}"),
    }
}

fn columns_in_words(columns: &[TableColumn]) -> String {
    let named = columns
        .iter()
        .map(|column| format!("{} ({})", column.name, kind(column.kind)));
    named.collect::<Vec<_>>().join(", ")
}

/// Where a result came from, and what its rows are.
fn provenance(lines: &mut Lines, derived: &TableDerived) {
    let (source, export) = (&derived.source, &derived.export);
    lines.put(Tone::Plain, &derived.why);
    lines.put(Tone::Plain, &derived.coverage);
    for note in &derived.notes {
        lines.put(Tone::Warning, note);
    }
    lines.head("Made from");
    let keyed = source
        .key
        .as_ref()
        .map_or("no column tells its rows apart".to_owned(), |key| {
            format!("told apart by {key}")
        });
    lines.put(
        Tone::Plain,
        &format!("{}: {}, {keyed}", source.title, count(source.rows, "row")),
    );
    lines.put(
        Tone::Quiet,
        &format!("revision {}", short(&source.revision)),
    );
    lines.head("The exported file");
    lines.put(
        Tone::Plain,
        &format!("{}: {}", export.file, count(export.rows, "row")),
    );
    lines.put(Tone::Plain, &columns_in_words(&export.columns));
    lines.put(
        Tone::Quiet,
        &format!("revision {}", short(&export.revision)),
    );
    if let Some(recipe) = &derived.recipe {
        lines.head(if recipe.incomplete {
            "How it was made, in part"
        } else {
            "How it was made"
        });
        lines.put(Tone::Plain, &format!("{} ({})", recipe.name, recipe.file));
        for step in &recipe.steps {
            lines.put(Tone::Plain, &format!("- {step}"));
        }
        lines.put(
            if recipe.incomplete {
                Tone::Warning
            } else {
                Tone::Quiet
            },
            &recipe.why,
        );
    }
}

fn view_in_words(lines: &mut Lines, view: &TableView) {
    if !view.filter.is_empty() {
        lines.put(Tone::Plain, &format!("Rows where {}", view.filter));
    }
    for value in &view.parameters {
        let bound = |word: &str, bound: Option<f64>| {
            bound.map_or(String::new(), |bound| format!(", {word} {bound}"))
        };
        lines.put(
            Tone::Plain,
            &format!(
                "{} = {}{}{}",
                value.name,
                value.value,
                bound("at least", value.least),
                bound("at most", value.most)
            ),
        );
    }
    for pin in &view.pins {
        lines.put(Tone::Plain, &format!("{} = {}", pin.name, pin.expression));
    }
    for sort in &view.sort {
        lines.put(Tone::Plain, &sorted(&sort.column, sort.descending));
    }
    if !view.hidden.is_empty() {
        let hidden = view.hidden.join(", ");
        lines.put(Tone::Plain, &format!("Hidden columns: {hidden}"));
    }
    for why in &view.unfit {
        lines.put(Tone::Warning, why);
    }
}

fn sorted(column: &str, descending: bool) -> String {
    let way = if descending { "down" } else { "up" };
    format!("sorted by {column} {way}")
}

impl TablePanel {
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
        // Two rows of the table come before everything but its own name and
        // what is typed.
        let status = take(1, 0);
        let more = self.status_lines(area).len().saturating_sub(1);
        let foot = take(1, 0) + take(foot.saturating_sub(1), 4);
        let head = take(1, 2);
        let strip = take(strip, 2);
        let status = status + take(more, 4);
        let mut y = area.y;
        let mut next = |height: u16| {
            let rect = Rect::new(area.x, y, area.width, height);
            y += height;
            rect
        };
        Lay {
            status: next(status),
            head: next(head),
            rows: next(left),
            strip: next(strip),
            foot: next(foot),
        }
    }

    pub(super) fn list_top(&self, height: u16) -> usize {
        (self.line + 1).saturating_sub(usize::from(height))
    }

    // ---- the words ----

    /// The line above the rows: what they are, and which.
    fn status_parts(&self) -> (Vec<String>, Tone) {
        let title = self.title();
        let line = |text: String, tone| (vec![text], tone);
        match &self.opening {
            Opening::Failed(_) => return line(format!("{title} is not shown"), Tone::Problem),
            Opening::Needed | Opening::Asked if self.info.is_none() && !self.is_list() => {
                return line(format!("Reading {title}"), Tone::Quiet);
            }
            _ => {}
        }
        let old = self.lost.as_ref().map(|_| "Not up to date".to_owned());
        let tone = if old.is_some() {
            Tone::Warning
        } else {
            Tone::Plain
        };
        let mut parts = vec![old.unwrap_or_default(), title];
        if let Some(info) = &self.info {
            let query = self.good.as_ref().unwrap_or(&self.query);
            parts.push(if query.filter.is_empty() {
                count(info.rows, "row")
            } else {
                format!(
                    "{} of {}",
                    grouped(self.rows.matched),
                    count(self.rows.total, "row")
                )
            });
            if let Some(derived) = &info.derived {
                parts.push(link(derived));
            }
            if !self.hidden.is_empty() {
                parts.push(format!(
                    "{} hidden",
                    count(self.hidden.len() as u64, "column")
                ));
            }
            if !query.filter.is_empty() {
                parts.push(format!("where {}", visible(&query.filter)));
                let values = query.parameters.iter();
                let values: Vec<String> = values.map(|(n, v)| format!("{n} = {v}")).collect();
                parts.push(visible(&values.join(", ")));
            }
            // The owner orders all of it, not the rows on show.
            let mut order = query.sort.iter();
            if let Some(first) = order.next() {
                let mut words = format!(
                    "whole table {}",
                    sorted(&visible(&first.column), first.descending)
                );
                for then in order {
                    let way = if then.descending { "down" } else { "up" };
                    words += &format!(", then {} {way}", visible(&then.column));
                }
                parts.push(words);
            }
            if let Some((_, name)) = &self.view {
                parts.push(format!("view \"{}\"", visible(name)));
            }
            if self.working() {
                parts.insert(0, "Working it out".to_owned());
            }
        }
        (parts, tone)
    }

    /// A tall pane gives what is shown a second line when one is too short.
    fn status_lines(&self, area: Rect) -> Vec<String> {
        let lines = if area.height >= 10 { 2 } else { 1 };
        pack(&self.status_parts().0, usize::from(area.width), lines)
    }

    /// Whether the rows on show are not the ones last asked for.
    fn working(&self) -> bool {
        self.lost.is_none() && self.info.is_some() && self.good.as_ref() != Some(&self.query)
    }

    fn title(&self) -> String {
        match &self.info {
            Some(info) => visible(&info.title),
            None if self.is_list() => "Tables brought back".to_owned(),
            None => visible(&self.table),
        }
    }

    /// What is said about the picked row, or why the line being typed is not
    /// taken.
    fn strip(&self, width: u16) -> (Vec<String>, Tone) {
        if self.entry.is_some() {
            let problem = self.said.as_ref().filter(|said| said.problem);
            let lines = problem.map_or(vec![], |problem| said(&problem.text, width));
            return (lines, Tone::Problem);
        }
        if let Some(why) = &self.lost {
            let words = format!("{why} Enter tries again.");
            return (said(&words, width), Tone::Warning);
        }
        if self.over.is_some() || self.info.is_none() {
            return (vec![], Tone::Plain);
        }
        let picked = self.picked.as_ref();
        let name = match (&self.pick, picked.and_then(|picked| picked.row.as_ref())) {
            (_, Some(row)) => self.row_name(row),
            (Some(theorem_workbench_core::table::TablePick::Key { key }), None) => visible(key),
            _ => "The picked row".to_owned(),
        };
        let words = match picked.map(|picked| picked.state) {
            Some(TablePickState::Filtered) => {
                format!("{name} is picked and the filter hides it. r shows every row.")
            }
            Some(TablePickState::Gone) => format!("{name} was picked and is not in the table."),
            _ => match &self.against {
                Some(row) => format!(
                    "{} is marked to compare with. c on another row compares them.",
                    self.row_name(row)
                ),
                None => return (vec![], Tone::Plain),
            },
        };
        let tone = if self.hidden_pick() {
            Tone::Warning
        } else {
            Tone::Quiet
        };
        (said(&words, width), tone)
    }

    /// The last lines: a question, an answer, or what the keys do.
    fn foot(&self, width: u16) -> (Vec<String>, Tone) {
        if self.entry.is_some() {
            return (vec![String::new()], Tone::Plain);
        }
        if let Some(ending) = &self.ending {
            let (Ending::Table(_, name) | Ending::View(_, name)) = ending;
            let words = format!("Forget \"{}\"? y forgets it, n keeps it", visible(name));
            return (said(&words, width), Tone::Warning);
        }
        if let Some(it) = &self.said {
            let tone = if it.problem {
                Tone::Problem
            } else {
                Tone::Plain
            };
            return (said(&it.text, width), tone);
        }
        let hints: &[&str] = match (&self.opening, &self.over) {
            (Opening::Failed(_), _) => &["Enter tries again"],
            (_, Some(Over::Row)) => &["t add it to Theo", "Esc close"],
            (_, Some(Over::Compare)) => &["t add both to Theo", "Esc close"],
            (_, Some(Over::About)) => &["o open the file", "Esc close"],
            (_, Some(Over::Views)) => &[
                "Enter use it",
                "e write to a file",
                "l read one from a file",
                "x forget",
                "Esc close",
            ],
            (_, Some(Over::Preview { .. })) => &["Enter brings it in", "Esc leaves it"],
            (_, Some(Over::Migration { .. })) => &["Enter keeps it", "Esc leaves it"],
            (_, None) if self.is_list() => &["Enter open", "x forget"],
            (_, None) if self.info.is_none() => &[],
            (_, None) => &[
                "/ filter",
                "s sort",
                "Enter whole row",
                "= pin a computation",
                "c compare",
                "t add to Theo",
                "v views",
                "w save view",
                "b bring a result back",
                "d about",
                "p values",
                "- unpin",
                "a every row",
                "o open file",
                "K key",
                "[ ] width",
                "h hide",
                "H all columns",
            ],
        };
        let hints: Vec<String> = hints.iter().map(|hint| (*hint).to_owned()).collect();
        (vec![whole(&hints, usize::from(width))], Tone::Quiet)
    }

    /// The name of what is over the rows.
    fn over_title(&self) -> String {
        match &self.over {
            Some(Over::Row) => self
                .picked_row()
                .map_or("Row".to_owned(), |row| self.row_name(row)),
            Some(Over::Compare) => match (&self.against, self.picked_row()) {
                (Some(one), Some(other)) => {
                    format!("{} and {}", self.row_name(one), self.row_name(other))
                }
                _ => "Compare".to_owned(),
            },
            Some(Over::About) => "About this table".to_owned(),
            Some(Over::Views) => match &self.views {
                None => "Reading the saved views".to_owned(),
                Some(views) if views.is_empty() => {
                    "No view is saved yet. w in the table saves one.".to_owned()
                }
                Some(_) => "Saved views".to_owned(),
            },
            Some(Over::Preview { preview, .. }) => {
                format!("Bring back \"{}\"?", visible(&preview.title))
            }
            Some(Over::Migration { view, .. }) => format!(
                "\"{}\" is from before views had a version. Keep it as this?",
                visible(&view.name)
            ),
            None => String::new(),
        }
    }

    /// The text over the rows, line by line.
    pub(super) fn over_lines(&self, width: u16) -> Vec<(String, Tone)> {
        let mut lines = Lines::new(width);
        match &self.over {
            Some(Over::Row) => self.row_in_words(&mut lines),
            Some(Over::Compare) => self.two_rows(&mut lines),
            Some(Over::About) => self.about(&mut lines),
            Some(Over::Preview { preview, .. }) => provenance(&mut lines, preview),
            Some(Over::Migration { view, .. }) => view_in_words(&mut lines, view),
            Some(Over::Views) | None => {}
        }
        lines.out
    }

    /// Every column by its name, the hidden ones too, then the computations.
    fn names(&self) -> Vec<&str> {
        let columns = self.info.iter().flat_map(|info| &info.columns);
        let pins = self.good.iter().flat_map(|good| &good.pins);
        columns
            .map(|column| column.name.as_str())
            .chain(pins.map(|pin| pin.name.as_str()))
            .collect()
    }

    fn row_in_words(&self, lines: &mut Lines) {
        let Some(row) = self.picked_row() else {
            return lines.put(
                Tone::Warning,
                "The picked row is not in the table any more.",
            );
        };
        let names = self.names();
        for (at, cell) in row.cells.iter().enumerate() {
            let name = names.get(at).copied().unwrap_or("");
            lines.put(Tone::Plain, &format!("{name}: {cell}"));
        }
        let place = u64::from(row.row) + 1;
        lines.put(Tone::Quiet, &format!("Row {} of the file", grouped(place)));
    }

    /// Two rows beside each other when they fit, else one under the other.
    fn two_rows(&self, lines: &mut Lines) {
        let (Some(one), Some(other)) = (&self.against, self.picked_row()) else {
            return lines.put(Tone::Warning, "One of the two rows is not here any more.");
        };
        let mut table = vec![[
            String::new(),
            self.row_name(one),
            self.row_name(other),
            "Apart".to_owned(),
        ]];
        let none = String::new();
        let cells = one.cells.len().max(other.cells.len());
        for (at, name) in self.names().into_iter().enumerate().take(cells) {
            let cell = |row: &TableRow| visible(row.cells.get(at).unwrap_or(&none));
            let (first, second) = (cell(one), cell(other));
            let apart = difference(&first, &second).unwrap_or_else(|| {
                let same = first == second;
                (if same { "the same" } else { "different" }).to_owned()
            });
            table.push([visible(name), first, second, apart]);
        }
        let wide = |at: usize| table.iter().map(|row| width(&row[at])).max().unwrap_or(0);
        let wide = [wide(0), wide(1), wide(2), wide(3)];
        let beside = wide.iter().sum::<usize>() + 6 <= usize::from(lines.width);
        for (at, row) in table.iter().enumerate() {
            let tone = match at {
                0 => Tone::Quiet,
                _ if row[3] == "the same" => Tone::Quiet,
                _ => Tone::Plain,
            };
            if beside {
                let cells = row.iter().zip(wide).enumerate().map(|(at, (cell, wide))| {
                    let pad = " ".repeat(wide - width(cell));
                    if at == 0 {
                        format!("{cell}{pad}")
                    } else {
                        format!("{pad}{cell}")
                    }
                });
                let line = cells.collect::<Vec<_>>().join("  ");
                lines.out.push((line, tone));
            } else if at > 0 {
                let [name, first, second, apart] = row;
                lines.put(tone, &format!("{name}: {first} and {second}, {apart}"));
            }
        }
    }

    fn about(&self, lines: &mut Lines) {
        let Some(info) = &self.info else { return };
        match &info.derived {
            Some(derived) => {
                let when = stamp(derived.made_at_ms);
                lines.put(Tone::Plain, &format!("Brought back {when}."));
                provenance(lines, derived);
                lines.head("The table");
            }
            None => lines.put(Tone::Plain, &format!("The file {}", info.table)),
        }
        lines.put(Tone::Plain, &count(info.rows, "row"));
        lines.put(Tone::Plain, &columns_in_words(&info.columns));
        match (&info.key, &info.key_problem) {
            (Some(key), _) => lines.put(Tone::Plain, &format!("Rows are told apart by {key}.")),
            (None, Some(why)) => lines.put(Tone::Warning, why),
            (None, None) => lines.put(Tone::Warning, "Nothing tells its rows apart."),
        }
        lines.put(Tone::Quiet, &format!("revision {}", short(&info.revision)));
        let pins = self.good.iter().flat_map(|good| &good.pins);
        for (at, pin) in pins.enumerate() {
            if at == 0 {
                lines.head("Pinned computations");
            }
            lines.put(Tone::Plain, &format!("{} = {}", pin.name, pin.expression));
            if let Some(of) = self.receipts.iter().find(|of| of.name == pin.name) {
                let words = format!(
                    "{} worked out for the last page, {} known already",
                    count(of.evaluated, "value"),
                    grouped(of.reused)
                );
                lines.put(Tone::Quiet, &words);
            }
        }
        if let Some(memory) = &self.memory {
            let mib = |bytes: u64| format!("{:.1} MiB", bytes as f64 / 1_048_576.0);
            lines.head("Memory");
            lines.put(
                Tone::Plain,
                &format!(
                    "{} held here. The tables' owner holds {} of at most {}.",
                    count(self.rows.held() as u64, "row"),
                    mib(memory.bytes),
                    mib(memory.limit)
                ),
            );
        }
    }

    /// The lines of the list on show, and whether each can be used.
    fn listed(&self) -> Vec<(String, bool)> {
        if self.over.is_none() {
            let tables = self.brought.iter().flat_map(|list| &list.tables);
            return tables
                .map(|table| {
                    let rows = count(table.export.rows, "row");
                    let words = format!("{}  {rows}  {}", visible(&table.title), link(table));
                    (words, true)
                })
                .collect();
        }
        let views = self.views.iter().flatten();
        views
            .map(|view| {
                let name = visible(&view.name);
                if view.unfit.is_empty() {
                    (format!("{name}  {}", visible(&view.fallback)), true)
                } else {
                    let why = visible(&view.unfit.join(" "));
                    (format!("{name}  does not fit: {why}"), false)
                }
            })
            .collect()
    }

    // ---- the cells ----

    pub(super) fn draw(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let area = area.intersection(buf.area);
        if area.width == 0 || area.height == 0 {
            return;
        }
        buf.set_style(area, cx.theme.text.patch(cx.theme.bg));
        let lay = self.lay(area);
        let wide = usize::from(area.width);
        let style = self.status_parts().1.style(cx);
        put(buf, lay.status, self.status_lines(area).iter(), style);
        if let Opening::Failed(why) = &self.opening {
            let height = usize::from(lay.rows.height);
            let lines = wrap(&visible(why), area.width);
            put(buf, lay.rows, lines.iter().take(height), cx.theme.text);
        } else if matches!(self.over, Some(Over::Views)) || (self.over.is_none() && self.is_list())
        {
            self.draw_list(&lay, buf, cx);
        } else if self.over.is_some() {
            let title = fit(&self.over_title(), wide);
            if lay.head.height > 0 {
                buf.set_string(area.x, lay.head.y, title, Tone::Strong.style(cx));
            }
            let lines = self.over_lines(area.width);
            let shown = lines.iter().skip(self.line);
            for (y, (text, tone)) in (lay.rows.y..lay.rows.bottom()).zip(shown) {
                buf.set_stringn(area.x, y, text, wide, tone.style(cx));
            }
        } else if self.info.is_some() {
            self.draw_rows(&lay, buf, cx);
        }
        let (strip, tone) = self.strip(area.width);
        put(buf, lay.strip, strip.iter(), tone.style(cx));
        self.draw_foot(lay.foot, buf, cx);
    }

    fn draw_list(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        let wide = usize::from(lay.rows.width);
        let title = match (&self.over, &self.brought) {
            (None, None) => "Reading the list".to_owned(),
            (None, Some(list)) if list.tables.is_empty() => {
                "Nothing was brought back yet. b in an open table brings a result back.".to_owned()
            }
            (None, Some(list)) if !list.unreadable.is_empty() => format!(
                "{} cannot be read: {}",
                count(list.unreadable.len() as u64, "other"),
                visible(&list.unreadable.join(", "))
            ),
            (None, Some(_)) => String::new(),
            _ => self.over_title(),
        };
        if lay.head.height > 0 {
            buf.set_string(lay.head.x, lay.head.y, fit(&title, wide), cx.theme.muted);
        }
        let top = self.list_top(lay.rows.height);
        let lines = self.listed();
        let shown = lines.iter().enumerate().skip(top);
        for (y, (at, (text, usable))) in (lay.rows.y..lay.rows.bottom()).zip(shown) {
            let picked = at == self.line;
            let style = match (picked, usable) {
                (true, _) => cx.theme.selected,
                (_, true) => cx.theme.text,
                (_, false) => cx.theme.muted,
            };
            if picked {
                buf.set_style(Rect::new(lay.rows.x, y, lay.rows.width, 1), style);
            }
            let text = format!("{} {text}", if picked { ">" } else { " " });
            buf.set_string(lay.rows.x, y, fit(&text, wide), style);
        }
    }

    fn draw_rows(&self, lay: &Lay, buf: &mut Buffer, cx: &ViewCtx) {
        let all = self.columns();
        let placed = self.placed(&all, lay.rows.width);
        let cursor = self.cursor(&all);
        let left = lay.rows.x;
        if lay.head.height > 0 {
            for (at, x, wide) in &placed {
                let col = &all[*at];
                let style = if *at == cursor {
                    cx.theme.selected
                } else {
                    cx.theme.muted
                };
                let text = aligned(&self.heading(col), *wide, col.number);
                buf.set_string(left + x, lay.head.y, text, style);
            }
        }
        if self.rows.matched == 0 && self.good.is_some() {
            let words = if self.rows.total == 0 {
                "This table has no rows."
            } else {
                "No row fits the filter. a shows every row."
            };
            let wide = usize::from(lay.rows.width);
            buf.set_string(left, lay.rows.y, fit(words, wide), cx.theme.muted);
            return;
        }
        let revision = self.info.as_ref().map_or("", |info| &info.revision);
        for (y, place) in (lay.rows.y..lay.rows.bottom()).zip(self.top..self.rows.matched) {
            let Some(row) = self.rows.at(place) else {
                let style = cx.theme.muted;
                buf.set_string(left + GUTTER, y, "\u{2026}", style);
                continue;
            };
            let picked = self.pick.as_ref();
            let picked = picked.is_some_and(|pick| rows::is(pick, row, revision));
            let against = self.against.as_ref().is_some_and(|it| it.row == row.row);
            let style = if picked {
                cx.theme.selected
            } else {
                cx.theme.text
            };
            if picked {
                buf.set_style(Rect::new(left, y, lay.rows.width, 1), style);
            }
            let mark = match (picked, against) {
                (true, true) => ">*",
                (true, false) => ">",
                (false, true) => " *",
                (false, false) => "",
            };
            buf.set_string(left, y, fit(mark, usize::from(lay.rows.width)), style);
            for (at, x, wide) in &placed {
                let col = &all[*at];
                let cell = row
                    .cells
                    .get(col.cell)
                    .map_or(String::new(), |it| visible(it));
                buf.set_string(left + x, y, aligned(&cell, *wide, col.number), style);
            }
        }
    }

    /// A column's name with what is done by it.
    fn heading(&self, col: &Col) -> String {
        let sort = self.good.as_ref().unwrap_or(&self.query).sort.iter();
        let mark = match sort.clone().find(|sort| sort.column == col.name) {
            Some(sort) if sort.descending => "\u{2193}",
            Some(_) => "\u{2191}",
            None => "",
        };
        let pinned = if col.pinned { "=" } else { "" };
        format!("{pinned}{}{mark}", visible(col.name))
    }

    // ---- the line being typed ----

    /// What is asked, an example, and what Enter does.
    fn question(asking: &Asking) -> (&'static str, &'static str, &'static str) {
        match asking {
            Asking::Filter => ("Rows where ", "peri_au < 0.5", "Enter filters"),
            Asking::Pin => ("Pin ", "span = apo_au - peri_au", "Enter pins it"),
            Asking::Values(_) => ("Values ", "limit = 0.5", "Enter uses them"),
            Asking::SaveView => ("Name of the view ", "Closest passes", "Enter saves it"),
            Asking::BringFile => ("The exported file ", "result.csv", "Enter goes on"),
            Asking::BringRecipe { .. } => (
                "Its saved view, if you have the file ",
                "view.json",
                "Enter shows what it is",
            ),
            Asking::LoadView => ("View file ", "closest.view.json", "Enter reads it"),
            Asking::ExportView { .. } => ("New file ", "closest.view.json", "Enter writes it"),
        }
    }

    /// Where the line is typed, beside its question when there is room.
    fn typed_at(asking: &Asking, foot: Rect) -> Rect {
        let label = width(Self::question(asking).0) as u16;
        let label = if label + TYPED > foot.width { 0 } else { label };
        Rect::new(foot.x + label, foot.y, foot.width - label, foot.height)
    }

    fn draw_foot(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        if area.height == 0 {
            return;
        }
        let Some(entry) = &self.entry else {
            let (lines, tone) = self.foot(area.width);
            return put(buf, area, lines.iter(), tone.style(cx));
        };
        let (label, example, hint) = Self::question(&entry.asking);
        let at = Self::typed_at(&entry.asking, area);
        if at.x > area.x {
            buf.set_string(area.x, area.y, label, cx.theme.text);
        }
        let styles = FieldStyles {
            text: cx.theme.text,
            selection: cx.theme.selection,
            caret: cx.theme.caret,
            hint: cx.theme.muted,
        };
        let end = entry.field.draw(buf, at, &styles, cx.focused, example);
        let end = if entry.field.is_empty() {
            at.x + width(example) as u16
        } else {
            end
        };
        let hint = format!("{hint}  Esc cancels");
        let from = area.right().saturating_sub(width(&hint) as u16);
        if from >= end + 3 {
            buf.set_string(from, area.y, hint, cx.theme.muted);
        }
    }

    pub(super) fn caret_at(&self, area: Rect) -> Option<Caret> {
        let entry = self.entry.as_ref()?;
        let at = Self::typed_at(&entry.asking, self.lay(area).foot);
        let column = entry.field.cursor_cells() - entry.field.scroll(usize::from(at.width));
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
        let mut root = Node::new(
            "table",
            Role::Region,
            &format!("Table: {}", self.title()),
            area,
        );
        root.binding = self.resource();
        root.state.focused = cx.focused;
        root.state.busy =
            matches!(self.opening, Opening::Needed | Opening::Asked) || self.working();
        let (mut children, mut under) = (vec![], vec![]);
        let words = match &self.opening {
            Opening::Failed(why) => {
                format!("{} {}", self.status_parts().0.join(", "), visible(why))
            }
            _ => {
                let parts = self.status_parts().0;
                let parts: Vec<String> = parts.into_iter().filter(|it| !it.is_empty()).collect();
                parts.join(", ")
            }
        };
        let role = match self.opening {
            Opening::Failed(_) => Role::Alert,
            _ => Role::Status,
        };
        children.push(Node::new("state", role, "What is shown", lay.status).with_text(&words));
        let list =
            matches!(self.over, Some(Over::Views)) || (self.over.is_none() && self.is_list());
        if list {
            let name = if self.over.is_some() {
                "Saved views"
            } else {
                "Tables brought back"
            };
            let lines = self.listed();
            let all = lines.len() as u64;
            let items = lines.into_iter().enumerate().map(|(at, (text, _))| {
                let mut node = item(
                    &format!("line/{at}"),
                    &text,
                    Rect::default(),
                    (at as u64, all),
                );
                node.state.selected = at == self.line;
                node
            });
            let items: Vec<Node> = items.collect();
            children.push(listing("list", name, lay.rows, &items));
            under = items;
        } else if self.over.is_some() {
            let lines = self.over_lines(area.width);
            let text: Vec<&str> = lines.iter().map(|(line, _)| line.as_str()).collect();
            let place = Node::new("over", Role::Document, &self.over_title(), lay.rows);
            children.push(place.with_text(&text.join("\n")));
        } else if self.info.is_some() {
            let items = self.row_nodes(&lay);
            children.push(listing("rows", "Rows", lay.rows, &items));
            under = items;
        }
        children.extend(self.buttons());
        if let Some(entry) = &self.entry {
            let at = Self::typed_at(&entry.asking, lay.foot);
            let name = Self::question(&entry.asking).0.trim();
            let mut node = Node::new("typed", Role::TextBox, name, at);
            let field = &entry.field;
            caret_text(field.value(), field.anchor(), field.cursor()).put(&mut node);
            node.state.focused = cx.focused;
            children.push(node);
        }
        // Whole, however much of it is cut on screen.
        let picked = self.strip(u16::MAX).0.join(" ");
        if !picked.is_empty() {
            children.push(Node::new("picked", Role::Status, &picked, lay.strip));
        }
        if self.entry.is_none() && (self.said.is_some() || self.ending.is_some()) {
            let words = self.foot(u16::MAX).0.join(" ");
            children.push(Node::new("said", Role::Alert, &words, lay.foot));
        }
        root.children = children.iter().map(|node| node.id.clone()).collect();
        let mut out = vec![root];
        out.extend(children);
        out.extend(under);
        out
    }

    fn row_nodes(&self, lay: &Lay) -> Vec<Node> {
        let revision = self.info.as_ref().map_or("", |info| &info.revision);
        let all = self.columns();
        let shown = (lay.rows.y..lay.rows.bottom()).zip(self.top..self.rows.matched);
        shown
            .filter_map(|(y, place)| {
                let row = self.rows.at(place)?;
                let cells = all.iter().map(|col| {
                    let cell = row.cells.get(col.cell).map_or("", String::as_str);
                    format!("{} {}", visible(col.name), visible(cell))
                });
                let name = format!(
                    "{}: {}",
                    self.row_name(row),
                    cells.collect::<Vec<_>>().join(", ")
                );
                let at = Rect::new(lay.rows.x, y, lay.rows.width, 1);
                let id = format!("row/{}", row.row);
                let mut node = item(&id, &name, at, (place, self.rows.matched));
                let pick = self.pick.as_ref();
                node.state.selected = pick.is_some_and(|pick| rows::is(pick, row, revision));
                Some(node)
            })
            .collect()
    }

    /// Every action the pane has now, for the command list and for an agent.
    fn buttons(&self) -> Vec<Node> {
        let open = self.info.is_some();
        let row = self.picked_row().is_some();
        let listed = match self.over {
            Some(Over::Views) => self.listed_view().is_some(),
            None if self.is_list() => self.listed_table().is_some(),
            _ => false,
        };
        let why_not = |id: &str| -> Option<&'static str> {
            let (can, why) = match id {
                actions::FORGET if !self.is_list() => return Some("It is in the list of them."),
                actions::FORGET => (listed, "Nothing was brought back."),
                actions::FORGET_VIEW => (
                    listed && !self.is_list(),
                    "List the saved views and pick one first.",
                ),
                actions::IMPORT => (
                    matches!(self.over, Some(Over::Preview { .. })),
                    "Nothing is previewed here.",
                ),
                _ if !open => (false, "No table is open here."),
                actions::INSPECT | actions::COMPARE | actions::REFER => (row, "Pick a row first."),
                actions::REVEAL => (self.pick.is_some(), "Pick a row first."),
                actions::UNPIN => (!self.query.pins.is_empty(), "Nothing is pinned."),
                actions::ALL_ROWS => (!self.query.filter.is_empty(), "Every row is shown."),
                actions::VALUES => (
                    !self.query.parameters.is_empty(),
                    "The filter uses no named values. Write $name for one.",
                ),
                actions::SHOW_ALL => (!self.hidden.is_empty(), "No column is hidden."),
                _ => (true, ""),
            };
            (!can).then_some(why)
        };
        let known = descriptor().actions.into_iter();
        known
            .filter(|known| known.id.as_str() != actions::OPEN)
            .map(|known| {
                let reason = why_not(known.id.as_str());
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
}

/// `lines` from the top of `area`.
fn put<'a>(buf: &mut Buffer, area: Rect, lines: impl Iterator<Item = &'a String>, style: Style) {
    for (y, line) in (area.y..area.bottom()).zip(lines) {
        buf.set_stringn(area.x, y, line, usize::from(area.width), style);
    }
}

/// `text` in `wide` columns, numbers against the right.
fn aligned(text: &str, wide: u16, number: bool) -> String {
    let wide = usize::from(wide);
    let text = fit(text, wide);
    let pad = " ".repeat(wide.saturating_sub(width(&text)));
    if number { pad + &text } else { text + &pad }
}

/// A line of a list, and its place among how many.
fn item(id: &str, name: &str, area: Rect, (at, all): (u64, u64)) -> Node {
    let mut node = Node::new(id, Role::ListItem, name, area);
    // Past what these can count, neither is said rather than one that is wrong.
    if let (Ok(at), Ok(all)) = (u16::try_from(at + 1), u16::try_from(all)) {
        node.pos_in_set = Some(at);
        node.set_size = Some(all);
    }
    node
}

fn listing(id: &str, name: &str, area: Rect, items: &[Node]) -> Node {
    let mut node = Node::new(id, Role::List, name, area);
    node.children = items.iter().map(|item| item.id.clone()).collect();
    node
}
