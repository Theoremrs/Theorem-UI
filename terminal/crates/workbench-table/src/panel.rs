//! The table pane: what it holds of a table, what it asks the table's owner,
//! and what a person or an agent does in it.
//!
//! The rows on show always belong to one query the owner answered. A filter
//! it does not take leaves them as they were. When the table cannot be read
//! any more, or not by this person, everything known of it goes at once; when
//! only the answer is missing, what is on show stays and is said to be old.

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
use theorem_workbench_core::ids::{Actor, EffectId, ResourceRef};
use theorem_workbench_core::panel::{Caret, PointerKind, TabLabel};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::table::{
    TableDerived, TableImportAsk, TableInfo, TableList, TableMemory, TablePage, TablePageAsk,
    TablePick, TablePickState, TablePicked, TablePin, TablePreviewed, TableQuery, TableReceipt,
    TableRef, TableRow, TableSort, TableView, TableViewAnswer, TableViewExport, TableViewLoad,
    TableViewRef, TableViewSave, TableViewUse,
};
use theorem_workbench_core::{Ctx, OpenTarget, Panel, PanelMsg, PanelPointer, ViewCtx};
use theorem_workbench_text::field::Field;
use theorem_workbench_text::visible::visible;
use theorem_workbench_text::words::width;

use crate::actions;
use crate::rows::{self, PAGE, Rows, page_of};
use crate::text::{pairs, parameters};

/// The widths a column is given until somebody changes it.
const WIDTHS: (u16, u16) = (4, 32);
/// The widest and narrowest somebody may make one.
const REACH: (u16, u16) = (3, 200);

/// What a query asks that does not fit the table: the rows on show are still
/// those of the last query that did.
const FAULTS: [&str; 6] = [
    "expression_fault",
    "unknown_column",
    "query_too_large",
    "pin_unnamed",
    "pin_name_taken",
    "invalid_arguments",
];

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
    /// The column its rows were told apart by before.
    Open {
        before: Option<String>,
    },
    Page {
        generation: u64,
        query: TableQuery,
        picked: Option<TablePick>,
        reveal: bool,
    },
    List,
    Forget,
    Preview(TableImportAsk),
    Import(TableImportAsk),
    Views,
    View,
    Save(TableQuery),
    Load(TableViewLoad),
    Export(String),
    ForgetView(String),
}

/// What the line at the foot asks for.
#[derive(Clone, Debug, PartialEq)]
enum Asking {
    Filter,
    Pin,
    /// Numbers for the names a query uses, and the query that waits for them.
    Values(Option<TableQuery>),
    SaveView,
    BringFile,
    /// The view file of the program that made `file`.
    BringRecipe {
        file: String,
    },
    LoadView,
    ExportView {
        view: String,
    },
}

#[derive(Clone, Debug)]
struct Entry {
    asking: Asking,
    field: Field,
}

/// What is over the rows.
#[derive(Clone, Debug)]
enum Over {
    Row,
    Compare,
    About,
    Views,
    Preview {
        preview: Box<TableDerived>,
        ask: TableImportAsk,
    },
    /// A view file from before views had a version, and what it would become.
    Migration {
        view: Box<TableView>,
        load: TableViewLoad,
    },
}

/// What is about to be forgotten for good, by its id and its name.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Ending {
    Table(String, String),
    View(String, String),
}

/// A line the pane says until something else is done.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Said {
    text: String,
    problem: bool,
}

/// One column on show.
#[derive(Clone, Copy, Debug)]
struct Col<'a> {
    name: &'a str,
    /// Which of a row's cells is its.
    cell: usize,
    number: bool,
    pinned: bool,
}

pub struct TablePanel {
    workspace: String,
    /// The table the pane is for. Empty: the list of those brought back.
    table: String,
    /// The column somebody chose to tell the rows apart.
    key: Option<String>,
    info: Option<TableInfo>,
    opening: Opening,
    /// Why what is shown may be old.
    lost: Option<String>,
    asked: Vec<(EffectId, Ask)>,

    /// The query that is wanted, and the one the rows on show answer.
    query: TableQuery,
    good: Option<TableQuery>,
    /// Counts what was wanted: an answer to an earlier question is not shown.
    generation: u64,
    /// The rows are to be read again, though the query is the same.
    again: bool,
    /// What a person typed last, to go on from if the owner does not take it.
    typed: Option<(Asking, String)>,
    rows: Rows,
    receipts: Vec<TableReceipt>,
    memory: Option<TableMemory>,

    /// The picked row, and what the owner last said of it.
    pick: Option<TablePick>,
    picked: Option<TablePicked>,
    /// Pick whatever row is at the cursor as soon as it is there.
    follow: bool,
    at: u64,
    top: u64,
    /// The row to compare with.
    against: Option<TableRow>,

    /// The column the cursor is on, by name.
    column: String,
    left: usize,
    widths: BTreeMap<String, u16>,
    measured: BTreeMap<String, u16>,
    hidden: BTreeSet<String>,

    /// The saved view that was used last, by its id and its name.
    view: Option<(String, String)>,
    views: Option<Vec<TableView>>,
    views_due: bool,
    brought: Option<TableList>,

    over: Option<Over>,
    /// The line picked in a list, or the first line shown of a text.
    line: usize,
    entry: Option<Entry>,
    ending: Option<Ending>,
    said: Option<Said>,

    area: Rect,
    focused: bool,
}

impl TablePanel {
    #[must_use]
    pub fn restore(state: &Value) -> Self {
        let word = |key: &str| state.get(key).and_then(Value::as_str);
        let kept = |key: &str| state.get(key).cloned().unwrap_or(Value::Null);
        let widths: BTreeMap<String, u16> =
            serde_json::from_value(kept("widths")).unwrap_or_default();
        let key = |it: &str| word(it).filter(|it| !it.is_empty()).map(str::to_owned);
        let pick = key("row").map(|key| TablePick::Key { key });
        Self {
            workspace: word("workspace").unwrap_or("").to_owned(),
            table: word("table").unwrap_or("").to_owned(),
            key: key("key"),
            info: None,
            opening: Opening::Needed,
            lost: None,
            asked: vec![],
            query: serde_json::from_value(kept("query")).unwrap_or_default(),
            good: None,
            generation: 0,
            again: false,
            typed: None,
            rows: Rows::default(),
            receipts: vec![],
            memory: None,
            follow: pick.is_none(),
            pick,
            picked: None,
            at: 0,
            top: 0,
            against: None,
            column: word("column").unwrap_or("").to_owned(),
            left: 0,
            widths: widths
                .into_iter()
                .map(|(name, width)| (name, width.clamp(REACH.0, REACH.1)))
                .collect(),
            measured: BTreeMap::new(),
            hidden: serde_json::from_value(kept("hidden")).unwrap_or_default(),
            view: serde_json::from_value(kept("view")).unwrap_or_default(),
            views: None,
            views_due: true,
            brought: None,
            over: None,
            line: 0,
            entry: None,
            ending: None,
            said: None,
            area: Rect::default(),
            focused: false,
        }
    }

    /// How many rows are held, of however many there are.
    #[must_use]
    pub fn held(&self) -> usize {
        self.rows.held()
    }

    #[must_use]
    pub fn picked_row(&self) -> Option<&TableRow> {
        let info = self.info.as_ref()?;
        let held = self.rows.find(self.pick.as_ref()?, &info.revision);
        held.map(|(_, row)| row)
            .or_else(|| self.picked.as_ref()?.row.as_ref())
    }

    fn is_list(&self) -> bool {
        self.table.is_empty()
    }

    fn resource(&self) -> ResourceRef {
        ResourceRef::Table {
            workspace: self.workspace.clone(),
            table: self.table.clone(),
        }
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
        if agent(cx) {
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
            let sent = if self.is_list() {
                self.ask(EffectBody::TableList, Ask::List, cx)
            } else {
                let before = self.info.as_ref().and_then(|info| info.key.clone());
                self.ask(
                    EffectBody::TableOpen(self.named()),
                    Ask::Open { before },
                    cx,
                )
            };
            if !sent {
                self.opening = Opening::Failed("The table was not asked for.".to_owned());
            }
            return;
        }
        if self.opening != Opening::Shown || self.is_list() {
            return;
        }
        if std::mem::take(&mut self.views_due) {
            self.ask(EffectBody::TableViewList(self.named()), Ask::Views, cx);
        }
        let waiting = self.asked.iter().any(
            |(_, ask)| matches!(ask, Ask::Page { generation, .. } if *generation == self.generation),
        );
        if waiting || self.lost.is_some() {
            return;
        }
        let height = u64::from(self.lay(self.area).rows.height.max(1));
        let (offset, reveal) = if self.again || self.good.as_ref() != Some(&self.query) {
            (page_of(self.at), self.pick.is_some() && !self.follow)
        } else if let Some(offset) = self.rows.missing(self.top, self.top + height) {
            (offset, false)
        } else {
            return;
        };
        let body = TablePageAsk {
            table: self.table.clone(),
            key: self.key.clone(),
            query: self.query.clone(),
            offset,
            limit: PAGE,
            selected: self.pick.clone(),
            reveal,
        };
        let ask = Ask::Page {
            generation: self.generation,
            query: self.query.clone(),
            picked: self.pick.clone(),
            reveal,
        };
        if !self.ask(EffectBody::TablePage(body), ask, cx) {
            self.lost = Some("The rows were not asked for.".to_owned());
        }
    }

    fn named(&self) -> TableRef {
        TableRef {
            table: self.table.clone(),
            key: self.key.clone(),
        }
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
            Outcome::Uncertain { reason } => {
                let reason = format!("It is not known whether that was done: {reason}");
                self.on_silence(ask, reason, cx);
            }
        }
    }

    fn on_answer(&mut self, ask: Ask, payload: Option<CompletionPayload>, cx: &mut Ctx) {
        use CompletionPayload as P;
        match (ask, payload) {
            (Ask::Open { .. }, Some(P::Table(info))) => self.take(*info),
            (ask @ Ask::Page { .. }, Some(P::TablePage(page))) => self.take_page(ask, *page),
            (Ask::List | Ask::Forget, Some(P::TableList(list))) => {
                self.line = self.line.min(list.tables.len().saturating_sub(1));
                self.opening = Opening::Shown;
                self.brought = Some(list);
            }
            (Ask::Preview(ask), Some(P::TableDerived(preview))) => {
                self.show(Over::Preview { preview, ask });
            }
            (Ask::Import(_), Some(P::TableDerived(made))) => {
                self.over = None;
                let title = visible(&made.title);
                // It never takes the keyboard from someone who moved on.
                if self.focused {
                    cx.open(OpenTarget::Table {
                        workspace: self.workspace.clone(),
                        table: made.table,
                    });
                } else {
                    self.say(format!(
                        "{title} was brought back. The command \"Tables brought back\" lists it."
                    ));
                }
            }
            (Ask::Views, Some(P::TableViews(known))) => {
                self.line = match self.over {
                    Some(Over::Views) => self.line.min(known.views.len().saturating_sub(1)),
                    _ => self.line,
                };
                if matches!(self.over, Some(Over::Views)) && !known.unreadable.is_empty() {
                    self.said = Some(Said {
                        text: format!(
                            "Not listed, because their files cannot be used: {}",
                            visible(&known.unreadable.join(", "))
                        ),
                        problem: true,
                    });
                }
                self.views = Some(known.views);
            }
            (Ask::View, Some(P::TableView(answer))) => self.use_view(*answer),
            (Ask::Save(asked), Some(P::TableView(answer))) => {
                let TableViewAnswer { view, query, .. } = *answer;
                self.say(format!(
                    "Saved as \"{}\". v lists the saved views.",
                    visible(&view.name)
                ));
                self.view = Some((view.id, view.name));
                self.views_due = true;
                // Its limits have names now, and can be changed by them. The
                // rows are the same ones.
                if let Some(query) = query.filter(|_| self.query == asked) {
                    if self.good.as_ref() == Some(&asked) {
                        self.good = Some(query.clone());
                    }
                    self.query = query;
                }
            }
            (Ask::Load(load), Some(P::TableView(answer))) => {
                if answer.kept {
                    self.over = None;
                    self.say(format!(
                        "Kept as \"{}\". Nothing was applied: v lists it.",
                        visible(&answer.view.name)
                    ));
                    self.views_due = true;
                } else {
                    let view = Box::new(answer.view);
                    self.show(Over::Migration { view, load });
                }
            }
            (Ask::Export(file), _) => {
                self.say(format!("Written to {}.", visible(&file)));
            }
            (Ask::ForgetView(id), _) => {
                if self.view.as_ref().is_some_and(|(used, _)| *used == id) {
                    self.view = None;
                }
                self.views_due = true;
            }
            (Ask::Open { .. } | Ask::List, _) => {
                self.fail("The table could not be read.".to_owned());
            }
            (Ask::Page { .. }, _) => {
                self.lost = Some("The rows could not be read.".to_owned());
            }
            _ => {}
        }
    }

    /// The owner was asked and said no.
    fn on_refusal(&mut self, ask: Ask, code: &str, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open { before } if code == "key_unfit" && self.key.is_some() => {
                self.key = before.filter(|before| Some(before) != self.key.as_ref());
                self.opening = Opening::Needed;
                self.refuse(reason, cx);
            }
            Ask::Open { .. } | Ask::List => self.fail(reason),
            Ask::Page { generation, .. } if generation != self.generation => {}
            Ask::Page { .. } if code == "table_moving" => self.lost = Some(reason),
            Ask::Page { query, .. } if FAULTS.contains(&code) => {
                let fits = self
                    .good
                    .clone()
                    .filter(|good| *good != query && !self.again);
                if let Some(good) = fits {
                    self.query = good;
                    self.type_again();
                    self.refuse(reason, cx);
                } else if query == TableQuery::default() {
                    self.fail(reason);
                } else {
                    // Kept from a table that had other columns.
                    self.wants(TableQuery::default());
                    self.view = None;
                    self.refuse(
                        format!("The filter and order kept here no longer fit: {reason}"),
                        cx,
                    );
                }
            }
            Ask::Page { .. } => self.fail(reason),
            Ask::Preview(ask) => {
                if code != "recipe_unreadable"
                    && let Some((Asking::BringRecipe { .. }, _)) = &self.typed
                {
                    self.typed = Some((Asking::BringFile, ask.file));
                }
                self.type_again();
                self.refuse(reason, cx);
            }
            Ask::Import(ask) => {
                self.refuse(reason, cx);
                if code == "export_changed" {
                    self.preview(
                        TableImportAsk {
                            previewed: None,
                            ..ask
                        },
                        cx,
                    );
                }
            }
            Ask::Save(_) | Ask::Load(_) | Ask::Export(_) => {
                self.type_again();
                self.refuse(reason, cx);
            }
            _ => self.refuse(reason, cx),
        }
    }

    /// Put what was typed back to be mended, unless the person went on to
    /// something else.
    fn type_again(&mut self) {
        let typed = self.typed.take();
        if let Some((asking, typed)) = typed.filter(|_| self.focused && self.entry.is_none()) {
            self.begin(asking, &typed);
        }
    }

    /// Nobody answered: what is shown stays, and is said to be old.
    fn on_silence(&mut self, ask: Ask, reason: String, cx: &mut Ctx) {
        match ask {
            Ask::Open { .. } | Ask::List if self.info.is_none() && self.brought.is_none() => {
                self.fail(reason);
            }
            Ask::Open { .. } | Ask::List => {
                self.opening = Opening::Shown;
                self.lost = Some(reason);
            }
            Ask::Page { generation, .. } if generation != self.generation => {}
            Ask::Page { .. } => self.lost = Some(reason),
            _ => self.refuse(reason, cx),
        }
    }

    /// Nothing that was known of the table is shown any longer. What was asked
    /// of it, and which row was picked, is kept for when it is back.
    fn fail(&mut self, reason: String) {
        self.info = None;
        self.good = None;
        self.rows = Rows::default();
        self.measured.clear();
        self.receipts.clear();
        self.memory = None;
        self.picked = None;
        self.against = None;
        self.brought = None;
        self.views = None;
        self.views_due = true;
        self.over = None;
        self.entry = None;
        self.ending = None;
        self.lost = None;
        self.opening = Opening::Failed(reason);
    }

    fn take(&mut self, info: TableInfo) {
        self.opening = Opening::Shown;
        self.lost = None;
        let before = self.info.replace(info);
        let info = self.info.as_ref().expect("it was just put there");
        let same = before
            .as_ref()
            .is_some_and(|before| before.columns == info.columns && before.key == info.key);
        if !same {
            self.rows = Rows::default();
            self.measured.clear();
        }
        let changed = before
            .as_ref()
            .is_some_and(|before| before.revision != info.revision);
        if changed && self.against.take().is_some() {
            self.said = Some(Said {
                text: "The file changed. Pick the row to compare with again.".to_owned(),
                problem: false,
            });
        }
        self.again = true;
        self.generation += 1;
    }

    fn take_page(&mut self, ask: Ask, page: TablePage) {
        let Ask::Page {
            generation,
            query,
            picked,
            reveal,
        } = ask
        else {
            return;
        };
        let Some(info) = self.info.as_ref().filter(|_| generation == self.generation) else {
            return;
        };
        if page.revision != info.revision {
            // Written since it was opened: its columns may be others.
            self.opening = Opening::Needed;
            return;
        }
        if self.again || self.good.as_ref() != Some(&query) {
            self.rows = Rows::default();
            self.good = Some(query);
            self.again = false;
            self.typed = None;
        }
        self.rows.matched = page.matched;
        self.rows.total = page.total;
        self.at = self.at.min(page.matched.saturating_sub(1));
        let said = page
            .selected
            .filter(|_| picked == self.pick && !self.follow);
        if let Some(said) = said {
            if let Some(row) = &said.row {
                self.pick = Some(rows::pick(row, &page.revision));
            }
            if let Some(place) = said.place.filter(|_| reveal) {
                self.at = place;
            }
            self.picked = Some(said);
        }
        self.measure(&page.rows);
        self.rows.take(page.offset, page.rows, self.at);
        self.receipts = page.receipts;
        self.memory = Some(page.memory);
        self.settle();
        if reveal {
            self.keep_in_view();
        }
        self.top = self.top.min(self.last_top());
    }

    /// Widths grow with what is read and never shrink, so that nothing jumps
    /// about while somebody goes through the rows.
    fn measure(&mut self, rows: &[TableRow]) {
        let mut widths = vec![];
        for col in self.columns() {
            let cells = rows.iter().filter_map(|row| row.cells.get(col.cell));
            let widest = cells.map(|cell| width(&visible(cell))).max().unwrap_or(0);
            // The heading has its mark beside it.
            let widest = widest.max(width(&visible(col.name)) + 2);
            let widest = u16::try_from(widest).unwrap_or(u16::MAX);
            widths.push((col.name.to_owned(), widest.clamp(WIDTHS.0, WIDTHS.1)));
        }
        for (name, width) in widths {
            let known = self.measured.entry(name).or_default();
            *known = (*known).max(width);
        }
    }

    fn use_view(&mut self, answer: TableViewAnswer) {
        let TableViewAnswer { view, query, .. } = answer;
        let Some(query) = query else { return };
        self.over = None;
        self.hidden = view.hidden.iter().cloned().collect();
        self.view = Some((view.id, view.name));
        self.wants(query);
    }

    // ---- rows and columns ----

    /// The columns on show: the one that tells the rows apart first, then the
    /// others as the file has them, then the computations.
    fn columns(&self) -> Vec<Col<'_>> {
        use theorem_workbench_core::table::TableValueKind::{Integer, Number};
        let Some(info) = &self.info else {
            return vec![];
        };
        let mut all: Vec<Col> = info
            .columns
            .iter()
            .enumerate()
            .map(|(cell, column)| Col {
                name: &column.name,
                cell,
                number: matches!(column.kind, Integer | Number),
                pinned: false,
            })
            .collect();
        if let Some(at) = self.frozen(&all) {
            let key = all.remove(at);
            all.insert(0, key);
        }
        let pins = &self.good.as_ref().unwrap_or(&self.query).pins;
        all.extend(pins.iter().enumerate().map(|(at, pin)| Col {
            name: &pin.name,
            cell: info.columns.len() + at,
            number: true,
            pinned: true,
        }));
        all.retain(|col| !self.hidden.contains(col.name));
        all
    }

    /// Where among `all` the column that tells the rows apart is.
    fn frozen(&self, all: &[Col]) -> Option<usize> {
        let key = self.info.as_ref()?.key.as_ref()?;
        all.iter().position(|col| !col.pinned && col.name == key)
    }

    fn width_of(&self, col: &Col) -> u16 {
        let given = self.widths.get(col.name);
        let measured = given.or_else(|| self.measured.get(col.name));
        measured.copied().unwrap_or(WIDTHS.0)
    }

    /// Which column the cursor is on.
    fn cursor(&self, all: &[Col]) -> usize {
        all.iter()
            .position(|col| col.name == self.column)
            .unwrap_or(0)
    }

    fn cursor_name(&self) -> Option<String> {
        let all = self.columns();
        all.get(self.cursor(&all)).map(|col| col.name.to_owned())
    }

    /// The columns that fit in `width`: which, where and how wide. The one
    /// with the key never scrolls away, and the one the cursor is on shows
    /// whole when it can.
    fn placed(&self, all: &[Col], width: u16) -> Vec<(usize, u16, u16)> {
        let fixed = usize::from(self.frozen(all) == Some(0));
        let cursor = self.cursor(all);
        let mut from = self.left.max(fixed);
        if cursor >= fixed {
            from = from.min(cursor);
        }
        loop {
            let mut x = GUTTER;
            let mut placed = vec![];
            for at in (0..fixed).chain(from..all.len()) {
                if x >= width {
                    break;
                }
                let mut wide = self.width_of(&all[at]);
                if at < fixed && all.len() > 1 {
                    wide = wide.min(width / 2).max(1);
                }
                let room = width - x;
                // Less than this of a column says nothing.
                if wide > room && room < WIDTHS.0 && !placed.is_empty() {
                    break;
                }
                placed.push((at, x, wide.min(room)));
                x = x.saturating_add(wide).saturating_add(GAP);
            }
            let whole = placed
                .iter()
                .any(|(at, _, shown)| *at == cursor && *shown >= self.width_of(&all[*at]));
            if whole || cursor < fixed || from >= cursor {
                return placed;
            }
            from += 1;
        }
    }

    fn go_to_column(&mut self, name: &str) {
        self.column = name.to_owned();
        let all = self.columns();
        let placed = self.placed(&all, self.area.width);
        let fixed = usize::from(self.frozen(&all) == Some(0));
        let first = placed.iter().map(|(at, ..)| *at).find(|at| *at >= fixed);
        self.left = first.unwrap_or(0);
    }

    fn across(&mut self, steps: isize) {
        let all = self.columns();
        let to = self.cursor(&all).saturating_add_signed(steps);
        let to = to.min(all.len().saturating_sub(1));
        if let Some(name) = all.get(to).map(|col| col.name.to_owned()) {
            self.go_to_column(&name);
        }
    }

    fn height(&self) -> u64 {
        u64::from(self.lay(self.area).rows.height)
    }

    fn last_top(&self) -> u64 {
        self.rows.matched.saturating_sub(self.height().max(1))
    }

    /// Whether the picked row is among the rows the filter leaves.
    fn hidden_pick(&self) -> bool {
        self.picked
            .as_ref()
            .is_some_and(|picked| picked.state != TablePickState::Shown)
    }

    fn down(&mut self, steps: i64) {
        // Where the cursor was is the place to go on from.
        let to = if self.hidden_pick() {
            self.at
        } else {
            self.at.saturating_add_signed(steps)
        };
        self.go_to_row(to);
    }

    fn go_to_row(&mut self, place: u64) {
        if self.rows.matched == 0 {
            return;
        }
        self.at = place.min(self.rows.matched - 1);
        self.follow = true;
        self.settle();
        self.keep_in_view();
    }

    /// Pick the row the cursor is on, if it is there by now.
    fn settle(&mut self) {
        let Some(info) = &self.info else { return };
        if self.follow
            && let Some(row) = self.rows.at(self.at)
        {
            self.pick = Some(rows::pick(row, &info.revision));
            self.picked = None;
            self.follow = false;
        }
    }

    fn keep_in_view(&mut self) {
        let height = self.height().max(1);
        self.top = self.top.clamp(
            (self.at + 1).saturating_sub(height),
            self.at.max((self.at + 1).saturating_sub(height)),
        );
    }

    // ---- what a person or an agent does ----

    /// Ask the table this from now on. The picked row stays picked.
    fn wants(&mut self, mut query: TableQuery) {
        let used = names_in(&query);
        query.parameters.retain(|name, _| used.contains(name));
        self.query = query;
        self.generation += 1;
    }

    /// As [`Self::wants`], once every name in the query has a number.
    fn asks(&mut self, query: TableQuery, cx: &mut Ctx) {
        if self.info.is_none() {
            return self.refuse("No table is open here.", cx);
        }
        let used = names_in(&query);
        let missing: Vec<&String> = used
            .iter()
            .filter(|name| !query.parameters.contains_key(*name))
            .collect();
        if let Some(first) = missing.first() {
            if agent(cx) {
                let why = format!("${first} has no value. Give it as the option: {first} = 0.5");
                return self.refuse(why, cx);
            }
            let line = format!("{first} = ");
            return self.begin(Asking::Values(Some(query)), &line);
        }
        self.lost = None;
        self.wants(query);
    }

    fn filter(&mut self, said: &str, values: Option<&str>, cx: &mut Ctx) {
        let mut query = self.query.clone();
        said.trim().clone_into(&mut query.filter);
        match values.map(pairs).transpose() {
            Ok(values) => query.parameters.extend(values.into_iter().flatten()),
            Err(why) => return self.refuse(why, cx),
        }
        self.asks(query, cx);
    }

    fn pin(&mut self, said: &str, values: Option<&str>, cx: &mut Ctx) {
        let named = said
            .split_once('=')
            .map(|(name, it)| (name.trim(), it.trim()));
        let Some((name, expression)) = named.filter(|(name, expression)| {
            !expression.is_empty() && !name.is_empty() && !name.contains(['<', '>', '!', '$'])
        }) else {
            if !agent(cx) {
                self.begin(Asking::Pin, said);
            }
            return self.refuse(
                "Write a name and a computation, such as span = apo_au - peri_au",
                cx,
            );
        };
        let mut query = self.query.clone();
        let pin = TablePin {
            name: name.to_owned(),
            expression: expression.to_owned(),
        };
        match query.pins.iter_mut().find(|known| known.name == name) {
            Some(known) => *known = pin,
            None => query.pins.push(pin),
        }
        match values.map(pairs).transpose() {
            Ok(values) => query.parameters.extend(values.into_iter().flatten()),
            Err(why) => return self.refuse(why, cx),
        }
        self.hidden.remove(name);
        self.asks(query, cx);
    }

    fn unpin(&mut self, name: Option<String>, cx: &mut Ctx) {
        let Some(name) = name.or_else(|| self.cursor_name()) else {
            return self.refuse("No table is open here.", cx);
        };
        let mut query = self.query.clone();
        let before = query.pins.len();
        query.pins.retain(|pin| pin.name != name);
        if query.pins.len() == before {
            let why = format!("{} is no pinned computation.", visible(&name));
            return self.refuse(why, cx);
        }
        query.sort.retain(|sort| sort.column != name);
        self.asks(query, cx);
    }

    /// Order the whole table by `column`. Without a way, the next of up, down
    /// and not at all.
    fn sort(&mut self, column: Option<String>, way: Option<&str>, also: bool, cx: &mut Ctx) {
        let Some(column) = column.or_else(|| self.cursor_name()) else {
            return self.refuse("No table is open here.", cx);
        };
        let known = self.info.iter().flat_map(|info| &info.columns);
        if !known.into_iter().any(|known| known.name == column)
            && !self.query.pins.iter().any(|pin| pin.name == column)
        {
            let why = format!("There is no column {}.", visible(&column));
            return self.refuse(why, cx);
        }
        let mut query = self.query.clone();
        let now = query.sort.iter().position(|sort| sort.column == column);
        let descending = match way {
            Some("up") => Some(false),
            Some("down") => Some(true),
            Some("off") => None,
            Some(_) => return self.refuse("Sort up, down or off.", cx),
            None => match now.map(|at| query.sort[at].descending) {
                None => Some(false),
                Some(false) => Some(true),
                Some(true) => None,
            },
        };
        if !also {
            query.sort.retain(|sort| sort.column == column);
        }
        let now = query.sort.iter().position(|sort| sort.column == column);
        match (now, descending) {
            (Some(at), Some(descending)) => query.sort[at].descending = descending,
            (None, Some(descending)) => query.sort.push(TableSort { column, descending }),
            (Some(at), None) => drop(query.sort.remove(at)),
            (None, None) => {}
        }
        self.asks(query, cx);
    }

    /// Other numbers for the names a query uses.
    fn values(&mut self, said: &str, waiting: Option<TableQuery>, cx: &mut Ctx) {
        let values = match pairs(said) {
            Ok(values) => values,
            Err(why) => {
                if !agent(cx) {
                    self.begin(Asking::Values(waiting), said);
                }
                return self.refuse(why, cx);
            }
        };
        let mut query = waiting.clone().unwrap_or_else(|| self.query.clone());
        let used = names_in(&query);
        let bounds = self.bounds();
        for (name, value) in values {
            let known = bounds.iter().find(|known| known.name == name);
            let least = known.and_then(|known| known.least).unwrap_or(f64::MIN);
            let most = known.and_then(|known| known.most).unwrap_or(f64::MAX);
            let why = if !used.contains(&name) {
                Some(format!("Nothing here uses {}.", visible(&name)))
            } else if value < least {
                Some(format!(
                    "{} is {least} or more in this view.",
                    visible(&name)
                ))
            } else if value > most {
                Some(format!(
                    "{} is at most {most} in this view.",
                    visible(&name)
                ))
            } else {
                None
            };
            if let Some(why) = why {
                if !agent(cx) {
                    self.begin(Asking::Values(waiting), said);
                }
                return self.refuse(why, cx);
            }
            query.parameters.insert(name, value);
        }
        self.asks(query, cx);
    }

    /// What the saved view in use says its values may be.
    fn bounds(&self) -> Vec<theorem_workbench_core::table::TableParameter> {
        let used = self.used_view();
        used.map(|view| view.parameters.clone()).unwrap_or_default()
    }

    fn used_view(&self) -> Option<&TableView> {
        let (id, _) = self.view.as_ref()?;
        self.views.as_ref()?.iter().find(|view| view.id == *id)
    }

    /// The row with this key, wherever it is.
    fn pick_key(&mut self, key: &str, cx: &mut Ctx) {
        if self.info.as_ref().is_none_or(|info| info.key.is_none()) {
            return self.refuse("This table has no column that tells its rows apart.", cx);
        }
        self.pick = Some(TablePick::Key {
            key: key.to_owned(),
        });
        self.picked = None;
        self.follow = false;
        self.again = true;
        self.generation += 1;
    }

    /// Bring the picked row into view, without the filter when that hides it.
    fn reveal(&mut self, cx: &mut Ctx) {
        match self.picked.as_ref().map(|picked| picked.state) {
            Some(TablePickState::Gone) => {
                self.refuse("That row is not in this table any more.", cx);
            }
            Some(TablePickState::Filtered) => {
                let mut query = self.query.clone();
                query.filter.clear();
                self.asks(query, cx);
            }
            _ => self.keep_in_view(),
        }
    }

    fn compare(&mut self, cx: &mut Ctx) {
        let Some(row) = self.picked_row().cloned() else {
            return self.refuse("Pick a row first.", cx);
        };
        match &self.against {
            Some(against) if against.row == row.row => {
                self.against = None;
                self.say("Nothing is compared now.");
            }
            Some(_) => self.show(Over::Compare),
            None => {
                self.say(format!(
                    "{} is kept to compare with. Pick another row and press c.",
                    self.row_name(&row)
                ));
                self.against = Some(row);
            }
        }
    }

    /// What a row is called: by its key, else by its place in the file.
    fn row_name(&self, row: &TableRow) -> String {
        match &row.key {
            Some(key) => visible(key),
            None => format!("Row {}", u64::from(row.row) + 1),
        }
    }

    fn preview(&mut self, ask: TableImportAsk, cx: &mut Ctx) {
        self.ask(
            EffectBody::TableImportPreview(ask.clone()),
            Ask::Preview(ask),
            cx,
        );
    }

    /// Show what `file` would be as a table made from this one.
    fn bring(&mut self, file: &str, recipe: Option<&str>, cx: &mut Ctx) {
        let Some(info) = &self.info else {
            return self.refuse("No table is open here.", cx);
        };
        let ask = TableImportAsk {
            file: file.trim().to_owned(),
            from: self.table.clone(),
            from_key: self.key.clone(),
            seen: Some(info.revision.clone()),
            recipe: recipe
                .map(|recipe| recipe.trim().to_owned())
                .filter(|recipe| !recipe.is_empty()),
            title: None,
            previewed: None,
        };
        self.preview(ask, cx);
    }

    fn import(&mut self, cx: &mut Ctx) {
        let Some(Over::Preview { preview, ask }) = &self.over else {
            return self.refuse("Nothing is previewed here.", cx);
        };
        let mut ask = ask.clone();
        ask.previewed = Some(TablePreviewed {
            export: preview.export.revision.clone(),
            source: preview.source.revision.clone(),
        });
        self.ask(EffectBody::TableImport(ask.clone()), Ask::Import(ask), cx);
    }

    fn open_view(&mut self, id: &str, cx: &mut Ctx) {
        if self.info.is_none() {
            return self.refuse("No table is open here.", cx);
        }
        let known = self.views.iter().flatten().find(|view| view.id == id);
        if let Some(why) = known.filter(|view| !view.unfit.is_empty()) {
            let why = format!(
                "\"{}\" does not fit this table. {}",
                visible(&why.name),
                visible(&why.unfit.join(" "))
            );
            return self.refuse(why, cx);
        }
        let body = TableViewUse {
            view: id.to_owned(),
            table: self.table.clone(),
            key: self.key.clone(),
            parameters: BTreeMap::new(),
        };
        self.ask(EffectBody::TableViewOpen(body), Ask::View, cx);
    }

    fn save_view(&mut self, name: &str, cx: &mut Ctx) {
        let name = name.trim();
        if self.info.is_none() {
            return self.refuse("No table is open here.", cx);
        }
        let body = TableViewSave {
            name: name.to_owned(),
            table: self.table.clone(),
            key: self.key.clone(),
            // What was asked for last, though its rows may not be here yet.
            query: self.query.clone(),
            hidden: self.hidden.iter().cloned().collect(),
        };
        let ask = Ask::Save(body.query.clone());
        self.ask(EffectBody::TableViewSave(body), ask, cx);
    }

    fn load_view(&mut self, file: &str, migrate: bool, cx: &mut Ctx) {
        let load = TableViewLoad {
            file: file.trim().to_owned(),
            table: self.table.clone(),
            key: self.key.clone(),
            migrate,
        };
        self.ask(EffectBody::TableViewLoad(load.clone()), Ask::Load(load), cx);
    }

    fn export_view(&mut self, view: &str, file: &str, cx: &mut Ctx) {
        let file = file.trim().to_owned();
        let body = TableViewExport {
            view: view.to_owned(),
            file: file.clone(),
        };
        self.ask(EffectBody::TableViewExport(body), Ask::Export(file), cx);
    }

    /// Tell the rows apart by another column; by the one the owner finds when
    /// it is the one in use already.
    fn choose_key(&mut self, column: Option<String>, cx: &mut Ctx) {
        let Some(column) = column.or_else(|| self.cursor_name()) else {
            return self.refuse("No table is open here.", cx);
        };
        self.key = (self.key.as_ref() != Some(&column)).then_some(column);
        // The row itself is followed until it has its new key.
        if let (Some(info), Some(row)) = (&self.info, self.picked_row()) {
            self.pick = Some(TablePick::Place {
                row: row.row,
                revision: info.revision.clone(),
            });
        }
        self.opening = Opening::Needed;
    }

    fn hide(&mut self, column: Option<String>, cx: &mut Ctx) {
        let all = self.columns();
        let at = match &column {
            Some(name) => all.iter().position(|col| col.name == name),
            None => Some(self.cursor(&all)),
        };
        let Some(col) = at.and_then(|at| all.get(at)) else {
            return self.refuse("There is no such column on show.", cx);
        };
        if all.len() == 1 {
            return self.refuse("One column has to stay.", cx);
        }
        let name = col.name.to_owned();
        let next = all.get(at.unwrap_or(0) + 1).or_else(|| all.first());
        let next = next.map_or(String::new(), |col| col.name.to_owned());
        if name == self.column || self.column.is_empty() {
            self.column = next;
        }
        self.say(format!(
            "{} is hidden. H shows every column.",
            visible(&name)
        ));
        self.hidden.insert(name);
    }

    fn wider(&mut self, by: i16) {
        let all = self.columns();
        if let Some(col) = all.get(self.cursor(&all)) {
            let wide = self.width_of(col).saturating_add_signed(by);
            let name = col.name.to_owned();
            self.widths.insert(name, wide.clamp(REACH.0, REACH.1));
        }
    }

    /// Put the picked row, and the one it is compared with, into the message
    /// to Theo. It is the person who sends it.
    fn refer(&mut self, cx: &mut Ctx) {
        let (Some(info), Some(row)) = (&self.info, self.picked_row()) else {
            return self.refuse("Pick a row first.", cx);
        };
        let mut text = String::new();
        if let Some(derived) = &info.derived {
            text += &format!(
                "{} was made from {}. {}\n",
                derived.title, derived.source.title, derived.why
            );
        }
        let names: Vec<&str> = info
            .columns
            .iter()
            .map(|column| column.name.as_str())
            .chain(
                self.good
                    .iter()
                    .flat_map(|good| &good.pins)
                    .map(|pin| pin.name.as_str()),
            )
            .collect();
        let others = self
            .against
            .as_ref()
            .filter(|against| against.row != row.row);
        for row in others.into_iter().chain([row]) {
            if !text.is_empty() {
                text.push('\n');
            }
            for (name, cell) in names.iter().zip(&row.cells) {
                text += &format!("{name}: {cell}\n");
            }
        }
        for pin in self.good.iter().flat_map(|good| &good.pins) {
            text += &format!("\n{} is worked out as {}", pin.name, pin.expression);
        }
        let label = match others {
            Some(other) => format!(
                "{} {} and {}",
                info.title,
                self.row_name(other),
                self.row_name(row)
            ),
            None => format!("{} {}", info.title, self.row_name(row)),
        };
        let path = match &info.derived {
            Some(derived) => derived.export.file.clone(),
            None => self.table.clone(),
        };
        let excerpt: String = text.chars().take(EXCERPT_LIMIT).collect();
        let excerpt_cut = excerpt.len() < text.len();
        cx.refer(SourceReference {
            path,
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

    fn open_file(&mut self, cx: &mut Ctx) {
        let path = match self.info.as_ref().and_then(|info| info.derived.as_ref()) {
            Some(derived) => derived.export.file.clone(),
            None if self.is_list() => return self.refuse("No table is open here.", cx),
            None => self.table.clone(),
        };
        let workspace = self.workspace.clone();
        cx.open(OpenTarget::File { workspace, path });
    }

    // ---- lists, lines and what is over the rows ----

    fn show(&mut self, over: Over) {
        self.over = Some(over);
        self.line = 0;
    }

    fn begin(&mut self, asking: Asking, with: &str) {
        self.entry = Some(Entry {
            asking,
            field: Field::new(with),
        });
    }

    fn submit(&mut self, cx: &mut Ctx) {
        let Some(Entry { asking, field }) = self.entry.take() else {
            return;
        };
        let said = field.value().to_owned();
        self.typed = Some((asking.clone(), said.clone()));
        match asking {
            Asking::Filter => self.filter(&said, None, cx),
            // Nothing typed is nothing asked for.
            Asking::BringRecipe { file } => self.bring(&file, Some(&said), cx),
            _ if said.trim().is_empty() => {}
            Asking::Pin => self.pin(&said, None, cx),
            Asking::Values(waiting) => self.values(&said, waiting, cx),
            Asking::SaveView => self.save_view(&said, cx),
            Asking::BringFile => self.begin(
                Asking::BringRecipe {
                    file: said.trim().to_owned(),
                },
                "",
            ),
            Asking::LoadView => self.load_view(&said, false, cx),
            Asking::ExportView { view } => self.export_view(&view, &said, cx),
        }
    }

    /// The saved view picked in the list of them.
    fn listed_view(&self) -> Option<&TableView> {
        self.views.as_ref()?.get(self.line)
    }

    fn listed_table(&self) -> Option<&TableDerived> {
        self.brought.as_ref()?.tables.get(self.line)
    }

    fn open_listed(&mut self, cx: &mut Ctx) {
        if self.is_list() {
            if let Some(table) = self.listed_table().map(|table| table.table.clone()) {
                let workspace = self.workspace.clone();
                cx.open(OpenTarget::Table { workspace, table });
            }
        } else if let Some(id) = self.listed_view().map(|view| view.id.clone()) {
            self.open_view(&id, cx);
        }
    }

    /// How many lines what is over the rows has, or how many are in the list.
    fn lines(&self) -> usize {
        match &self.over {
            Some(Over::Views) => self.views.as_ref().map_or(0, Vec::len),
            Some(_) => self.over_lines(self.area.width).len(),
            None => self.brought.as_ref().map_or(0, |list| list.tables.len()),
        }
    }

    fn on_list_key(&mut self, key: Key, cx: &mut Ctx) {
        let page = usize::try_from(self.height().max(2) - 1).unwrap_or(1);
        // A list ends at its last line; a text when its last line is in view.
        let last = match &self.over {
            Some(Over::Views) | None => self.lines().saturating_sub(1),
            Some(_) => self.lines().saturating_sub(page + 1),
        };
        match key {
            Key::Up | Key::Char('k') => self.line = self.line.saturating_sub(1),
            Key::Down | Key::Char('j') => self.line = (self.line + 1).min(last),
            Key::PageUp => self.line = self.line.saturating_sub(page),
            Key::PageDown => self.line = (self.line + page).min(last),
            Key::Home => self.line = 0,
            Key::End => self.line = last,
            Key::Esc => self.over = None,
            Key::Enter => match &self.over {
                Some(Over::Preview { .. }) => self.import(cx),
                Some(Over::Migration { load, .. }) => {
                    let file = load.file.clone();
                    self.load_view(&file, true, cx);
                }
                Some(Over::Views) | None => self.open_listed(cx),
                Some(_) => self.over = None,
            },
            Key::Char('x') => self.start_ending(),
            Key::Char('e') if matches!(self.over, Some(Over::Views)) => {
                self.act(actions::EXPORT_VIEW, cx);
            }
            Key::Char('l') if matches!(self.over, Some(Over::Views)) => {
                self.begin(Asking::LoadView, "");
            }
            Key::Char('t') if matches!(self.over, Some(Over::Row | Over::Compare)) => {
                self.refer(cx);
            }
            _ => {}
        }
    }

    fn start_ending(&mut self) {
        let table = || {
            self.listed_table()
                .map(|of| (of.table.clone(), of.title.clone()))
        };
        let view = || {
            self.listed_view()
                .map(|of| (of.id.clone(), of.name.clone()))
        };
        self.ending = match &self.over {
            Some(Over::Views) => view().map(|(id, name)| Ending::View(id, name)),
            None if self.is_list() => table().map(|(id, name)| Ending::Table(id, name)),
            _ => None,
        };
    }

    fn end(&mut self, ending: Ending, cx: &mut Ctx) {
        match ending {
            Ending::Table(table, _) => {
                let body = EffectBody::TableForget(TableRef { table, key: None });
                self.ask(body, Ask::Forget, cx);
            }
            Ending::View(view, _) => {
                let body = EffectBody::TableViewForget(TableViewRef { view: view.clone() });
                self.ask(body, Ask::ForgetView(view), cx);
            }
        }
    }

    fn on_key(&mut self, key: &KeyInput, cx: &mut Ctx) {
        if key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT) {
            if let Some(entry) = &mut self.entry {
                entry.field.key(key);
            }
            return;
        }
        self.said = None;
        if let Some(ending) = self.ending.clone() {
            match key.key() {
                Key::Char('y') => {
                    self.ending = None;
                    self.end(ending, cx);
                }
                Key::Esc | Key::Char('n') => self.ending = None,
                _ => {}
            }
            return;
        }
        if let Some(entry) = &mut self.entry {
            match key.key() {
                Key::Esc => self.entry = None,
                Key::Enter => self.submit(cx),
                _ => {
                    entry.field.key(key);
                }
            }
            return;
        }
        if let Opening::Failed(_) = self.opening {
            if key.key() == Key::Enter {
                self.opening = Opening::Needed;
            }
            return;
        }
        if self.over.is_some() || self.is_list() {
            if self.lost.is_some() && self.is_list() && key.key() == Key::Enter {
                self.opening = Opening::Needed;
                return;
            }
            return self.on_list_key(key.key(), cx);
        }
        let page = i64::try_from(self.height().max(2) - 1).unwrap_or(1);
        let id = match key.key() {
            Key::Up => return self.down(-1),
            Key::Down => return self.down(1),
            Key::PageUp => return self.down(-page),
            Key::PageDown => return self.down(page),
            Key::Home => return self.go_to_row(0),
            Key::End => return self.go_to_row(u64::MAX),
            Key::Left => return self.across(-1),
            Key::Right => return self.across(1),
            Key::Enter if self.lost.is_some() => {
                self.lost = None;
                self.opening = Opening::Needed;
                return;
            }
            Key::Enter => actions::INSPECT,
            Key::Char(c) => match c {
                'k' => return self.down(-1),
                'j' => return self.down(1),
                'S' => return self.sort(None, None, true, cx),
                's' => actions::SORT,
                '/' => actions::FILTER,
                'a' => actions::ALL_ROWS,
                '=' => actions::PIN,
                '-' => actions::UNPIN,
                'p' => actions::VALUES,
                'r' => actions::REVEAL,
                'i' => actions::INSPECT,
                'c' => actions::COMPARE,
                'd' => actions::ABOUT,
                'b' => actions::BRING,
                'v' => actions::VIEWS,
                'w' => actions::SAVE_VIEW,
                'K' => actions::KEY,
                'h' => actions::HIDE,
                'H' => actions::SHOW_ALL,
                ']' => actions::WIDER,
                '[' => actions::NARROWER,
                't' => actions::REFER,
                'o' => actions::FILE,
                _ => return,
            },
            _ => return,
        };
        self.act(id, cx);
    }

    fn act(&mut self, id: &str, cx: &mut Ctx) {
        self.typed = None;
        let args = cx.args().clone();
        let input = args.input().map(str::to_owned);
        let option = args.option().map(str::to_owned);
        let by_agent = agent(cx);
        // What a person is asked for and an agent has to bring along.
        let mut asks = |panel: &mut Self, asking: Asking, with: &str, what: &str| {
            if by_agent {
                panel.refuse(format!("Give {what} as the input."), cx);
            } else if panel.info.is_none() {
                panel.refuse("No table is open here.", cx);
            } else {
                panel.begin(asking, with);
            }
        };
        match id {
            actions::FILTER => match input {
                Some(said) => self.filter(&said, option.as_deref(), cx),
                None => {
                    let now = self.query.filter.clone();
                    asks(self, Asking::Filter, &now, "the filter");
                }
            },
            actions::ALL_ROWS => self.filter("", None, cx),
            actions::PIN => match input {
                Some(said) => self.pin(&said, option.as_deref(), cx),
                None => {
                    let pinned = self.query.pins.iter().find(|pin| pin.name == self.column);
                    let now = pinned.map(|pin| format!("{} = {}", pin.name, pin.expression));
                    let now = now.unwrap_or_default();
                    asks(self, Asking::Pin, &now, "name = computation");
                }
            },
            actions::UNPIN => self.unpin(option, cx),
            actions::VALUES => match input {
                Some(said) => self.values(&said, None, cx),
                None if self.query.parameters.is_empty() => {
                    let why = "The filter uses no named values. Write $name for one.";
                    self.refuse(why, cx);
                }
                None => {
                    let values = self.query.parameters.iter();
                    let now: Vec<String> = values.map(|(n, v)| format!("{n} = {v}")).collect();
                    asks(self, Asking::Values(None), &now.join(", "), "name = number");
                }
            },
            actions::SORT => self.sort(option, input.as_deref(), false, cx),
            actions::PICK => match option {
                Some(key) => self.pick_key(&key, cx),
                None => self.refuse("Give the row's key as the option.", cx),
            },
            actions::REVEAL => self.reveal(cx),
            actions::INSPECT if self.picked_row().is_none() => {
                self.refuse("Pick a row first.", cx);
            }
            actions::INSPECT => self.show(Over::Row),
            actions::COMPARE => self.compare(cx),
            actions::ABOUT if self.info.is_none() => self.refuse("No table is open here.", cx),
            actions::ABOUT => self.show(Over::About),
            actions::BRING => match input {
                Some(file) => self.bring(&file, option.as_deref(), cx),
                None => asks(self, Asking::BringFile, "", "the exported file"),
            },
            actions::IMPORT => self.import(cx),
            actions::VIEWS => {
                if self.info.is_none() {
                    return self.refuse("No table is open here.", cx);
                }
                self.show(Over::Views);
                self.views_due = true;
            }
            actions::VIEW => match option {
                Some(view) => self.open_view(&view, cx),
                None => self.act(actions::VIEWS, cx),
            },
            actions::SAVE_VIEW => match input {
                Some(name) => self.save_view(&name, cx),
                None => asks(self, Asking::SaveView, "", "its name"),
            },
            actions::LOAD_VIEW => match input {
                Some(file) => self.load_view(&file, false, cx),
                None => asks(self, Asking::LoadView, "", "the view file"),
            },
            actions::EXPORT_VIEW => {
                let listed = matches!(self.over, Some(Over::Views));
                let picked = self
                    .listed_view()
                    .filter(|_| listed)
                    .map(|view| view.id.clone());
                let used = self.view.as_ref().map(|(id, _)| id.clone());
                let Some(view) = option.or(picked).or(used) else {
                    return self.refuse("Pick a saved view first.", cx);
                };
                match input {
                    Some(file) => self.export_view(&view, &file, cx),
                    None => asks(self, Asking::ExportView { view }, "", "the new file"),
                }
            }
            actions::FORGET | actions::FORGET_VIEW => {
                self.start_ending();
                if self.ending.is_none() {
                    self.refuse("Pick what to forget in its list first.", cx);
                }
            }
            actions::KEY => self.choose_key(option, cx),
            actions::HIDE => self.hide(option, cx),
            actions::SHOW_ALL => self.hidden.clear(),
            actions::WIDER => self.wider(2),
            actions::NARROWER => self.wider(-2),
            actions::REFER => self.refer(cx),
            actions::FILE => self.open_file(cx),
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
        let list =
            matches!(self.over, Some(Over::Views)) || (self.over.is_none() && self.is_list());
        match p.kind {
            PointerKind::Wheel { dy, .. } if self.over.is_some() || list => {
                let key = if dy < 0 { Key::Up } else { Key::Down };
                for _ in 0..if list { 1 } else { 3 } {
                    self.on_list_key(key, cx);
                }
            }
            PointerKind::Wheel { dy, .. } => {
                let to = self.top.saturating_add_signed(i64::from(dy.signum()) * 3);
                self.top = to.min(self.last_top());
            }
            PointerKind::Down(_) if self.entry.is_some() || self.ending.is_some() => {}
            PointerKind::Down(_) if list && inside(lay.rows) => {
                let at = self.list_top(lay.rows.height) + below(lay.rows);
                if at < self.lines() {
                    self.line = at;
                    if p.clicks >= 2 {
                        self.open_listed(cx);
                    }
                }
            }
            PointerKind::Down(_) if self.over.is_none() => {
                let all = self.columns();
                let placed = self.placed(&all, self.area.width);
                let under = placed.iter().find(|(_, x, wide)| {
                    p.x >= i32::from(*x) && p.x < i32::from(x.saturating_add(*wide))
                });
                let under = under.map(|(at, ..)| all[*at].name.to_owned());
                if inside(lay.head) {
                    // The second press on a heading is the one that sorts.
                    if under.is_some() && under == self.cursor_name() {
                        self.sort(under, None, false, cx);
                    } else if let Some(name) = under {
                        self.go_to_column(&name);
                    }
                } else if inside(lay.rows) {
                    let place = self.top + below(lay.rows) as u64;
                    if place < self.rows.matched {
                        self.go_to_row(place);
                        if let Some(name) = under {
                            self.go_to_column(&name);
                        }
                        if p.clicks >= 2 {
                            self.act(actions::INSPECT, cx);
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

/// The cells left of the rows, for the mark of the picked one.
const GUTTER: u16 = 2;
/// The cells between two columns.
const GAP: u16 = 2;

fn agent(cx: &Ctx) -> bool {
    matches!(cx.actor(), Actor::Agent { .. })
}

/// The `$names` a query uses.
fn names_in(query: &TableQuery) -> BTreeSet<String> {
    let pins = query.pins.iter().map(|pin| pin.expression.as_str());
    pins.chain([query.filter.as_str()])
        .flat_map(parameters)
        .collect()
}

impl Panel for TablePanel {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        match msg {
            PanelMsg::Key(key) => self.on_key(&key, cx),
            // The browser sends what was typed as text, never as keys.
            PanelMsg::Text(text) | PanelMsg::Paste(text) if self.entry.is_some() => {
                self.said = None;
                if let Some(entry) = &mut self.entry {
                    entry.field.insert(&text);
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
            PanelMsg::Resize { area, .. } => {
                let seen = self.at >= self.top && self.at < self.top + self.height();
                self.area = Rect::new(0, 0, area.width, area.height);
                if seen {
                    self.keep_in_view();
                }
                self.top = self.top.min(self.last_top());
            }
            PanelMsg::Focus(focused) => self.focused = focused,
            PanelMsg::Workspace(identity) => {
                if self.workspace != identity.workspace {
                    self.workspace = identity.workspace;
                    self.fail(String::new());
                    self.opening = Opening::Needed;
                    self.views = None;
                    self.views_due = true;
                    self.view = None;
                    self.asked.clear();
                }
            }
            PanelMsg::Completion(done) => self.on_completion(done, cx),
            PanelMsg::Host(HostMessage::TableChanged { .. }) => {
                // One that waits for its file is tried again without asking.
                self.lost = None;
                self.opening = Opening::Needed;
            }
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
        let row = match &self.pick {
            Some(TablePick::Key { key }) => Some(key),
            _ => None,
        };
        json!({
            "workspace": self.workspace,
            "table": self.table,
            "key": self.key,
            "query": self.good.as_ref().unwrap_or(&self.query),
            "hidden": self.hidden,
            "widths": self.widths,
            "column": self.column,
            "row": row,
            "view": self.view,
        })
    }

    fn tab_label(&self) -> Option<TabLabel> {
        Some(TabLabel {
            title: visible(&self.info.as_ref()?.title),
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
        self.entry.is_some() || self.over.is_some() || self.ending.is_some()
    }

    fn close_last_view(&mut self, cx: &mut Ctx) {
        if !self.is_list() {
            let (resource, table) = (self.resource(), self.named());
            let _ = cx.emit(|id| Effect::new(id, resource, EffectBody::TableLeave(table)));
        }
    }
}
