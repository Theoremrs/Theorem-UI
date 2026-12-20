//! The table pane in a real root: opened as the command list would, answered by a small
//! owner that keeps to the contract, drawn, and driven by keys, pointer and actions.

use std::cell::RefCell;
use std::rc::Rc;

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use theorem_workbench_core::agent::ActionArgs;
use theorem_workbench_core::builtin;
use theorem_workbench_core::completion::{Completion, CompletionPayload as Payload, Outcome};
use theorem_workbench_core::draft::SourceReference;
use theorem_workbench_core::effect::{Effect, EffectBody as Body};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Actor, PanelInstanceId, PanelKind, ResourceRef};
use theorem_workbench_core::keys::{KeyTable, Overrides, Platform};
use theorem_workbench_core::msg::Pointer;
use theorem_workbench_core::panel::{Button, PointerKind};
use theorem_workbench_core::registry::{ActionIntent, Capabilities, Registry};
use theorem_workbench_core::semantics::Node;
use theorem_workbench_core::table::{
    TableColumn, TableDerived, TableExport, TableInfo, TableLink, TableList, TableMemory,
    TablePage, TablePageAsk, TableParameter, TablePick, TablePickState, TablePicked, TableQuery,
    TableReceipt, TableRecipe, TableRow, TableSort, TableSource, TableValueKind, TableView,
    TableViewAnswer, TableViews,
};
use theorem_workbench_core::{
    Ctx, Model, Msg, OpenTarget, Panel, PanelFactories, PanelMsg, Theme, ViewCtx, semantics, update,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, PanelId, Preset};
use theorem_workbench_table::{KIND, actions};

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
    fn serialize(&self) -> serde_json::Value {
        serde_json::Value::Null
    }
}

// ---- a small owner ----

/// A table of numbers with a key, its filter one comparison.
#[derive(Clone)]
struct Owner {
    table: String,
    title: String,
    revision: String,
    columns: Vec<(&'static str, TableValueKind)>,
    key: Option<&'static str>,
    rows: Vec<Vec<String>>,
    derived: Option<TableDerived>,
    /// Every answer it gave to a question about a page.
    paged: Vec<TablePageAsk>,
}

fn orbits() -> Owner {
    use TableValueKind::{Number, Text};
    let rows = [
        "O-01 0.00 1.00 1.00 365.25",
        "O-02 0.18 0.82 1.18 365.25",
        "O-03 0.36 0.64 1.36 365.25",
        "O-04 0.54 0.46 1.54 365.25",
        "O-05 0.72 0.28 1.72 365.25",
    ];
    Owner {
        table: "examples/orbits.csv".into(),
        title: "orbits.csv".into(),
        revision: "sha256:aaaa1111".into(),
        columns: vec![
            ("run_id", Text),
            ("eccentricity", Number),
            ("peri_au", Number),
            ("apo_au", Number),
            ("period_days", Number),
        ],
        key: Some("run_id"),
        rows: rows
            .iter()
            .map(|row| row.split(' ').map(str::to_owned).collect())
            .collect(),
        derived: None,
        paged: vec![],
    }
}

impl Owner {
    fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|(known, _)| *known == name)
    }

    fn columns(&self) -> Vec<TableColumn> {
        let columns = self.columns.iter();
        columns
            .map(|(name, kind)| TableColumn {
                name: (*name).into(),
                kind: *kind,
            })
            .collect()
    }

    fn info(&self) -> TableInfo {
        TableInfo {
            table: self.table.clone(),
            title: self.title.clone(),
            revision: self.revision.clone(),
            columns: self.columns(),
            rows: self.rows.len() as u64,
            key: self.key.map(str::to_owned),
            key_problem: self
                .key
                .is_none()
                .then(|| "Every column has a value twice.".into()),
            derived: self.derived.clone(),
        }
    }

    /// `row` as it is answered: its own cells, then `one - other` for each pin.
    fn row(&self, at: usize, query: &TableQuery) -> TableRow {
        let cells = &self.rows[at];
        let number = |name: &str| cells[self.column(name).expect("known")].parse::<f64>();
        let pins = query.pins.iter().map(|pin| {
            let (one, other) = pin.expression.split_once(" - ").expect("a subtraction");
            let apart = number(one).expect("a number") - number(other).expect("a number");
            format!("{apart:.2}")
        });
        TableRow {
            row: at as u32,
            key: self
                .key
                .and_then(|key| Some(cells[self.column(key)?].clone())),
            cells: cells.iter().cloned().chain(pins).collect(),
        }
    }

    fn page(&mut self, ask: &TablePageAsk) -> Result<TablePage, (String, String)> {
        self.paged.push(ask.clone());
        let fault = |code: &str, reason: String| Err((code.to_owned(), reason));
        let query = &ask.query;
        let every = 0..self.rows.len();
        let mut left: Vec<usize> = every.clone().collect();
        if !query.filter.is_empty() {
            let words: Vec<&str> = query.filter.split(' ').collect();
            let [name, way, limit] = words[..] else {
                return fault(
                    "expression_fault",
                    "Something is missing at the end.".into(),
                );
            };
            let Some(column) = self.column(name) else {
                return fault("unknown_column", format!("There is no column {name}."));
            };
            let limit = match limit.strip_prefix('$') {
                Some(name) => query.parameters[name],
                None => limit.parse().expect("a number"),
            };
            left.retain(|at| {
                let value: f64 = self.rows[*at][column].parse().expect("a number");
                if way == "<" {
                    value < limit
                } else {
                    value > limit
                }
            });
        }
        if let Some(sort) = query.sort.first() {
            let column = self.column(&sort.column).expect("a column of the file");
            left.sort_by(|a, b| self.rows[*a][column].cmp(&self.rows[*b][column]));
            if sort.descending {
                left.reverse();
            }
        }
        let is = |at: usize| match ask.selected.as_ref() {
            Some(TablePick::Key { key }) => self.row(at, query).key.as_ref() == Some(key),
            Some(TablePick::Place { row, .. }) => *row as usize == at,
            None => false,
        };
        let selected = ask.selected.as_ref().map(|_| {
            let at = every.clone().find(|at| is(*at));
            let place = left.iter().position(|at| is(*at)).map(|it| it as u64);
            TablePicked {
                state: match (at, place) {
                    (None, _) => TablePickState::Gone,
                    (_, None) => TablePickState::Filtered,
                    _ => TablePickState::Shown,
                },
                place,
                row: at.map(|at| self.row(at, query)),
            }
        });
        let limit = u64::from(ask.limit);
        let place = selected.as_ref().and_then(|it| it.place);
        let offset = match place.filter(|_| ask.reveal) {
            Some(place) => place - place % limit,
            None => ask.offset,
        };
        let shown = left.iter().skip(offset as usize).take(limit as usize);
        let rows: Vec<TableRow> = shown.map(|at| self.row(*at, query)).collect();
        let receipts = query.pins.iter().map(|pin| TableReceipt {
            name: pin.name.clone(),
            evaluated: rows.len() as u64,
            reused: 0,
        });
        Ok(TablePage {
            table: self.table.clone(),
            revision: self.revision.clone(),
            total: self.rows.len() as u64,
            matched: left.len() as u64,
            offset,
            receipts: receipts.collect(),
            rows,
            selected,
            memory: TableMemory {
                bytes: 2 * 1_048_576,
                limit: 128 * 1_048_576,
            },
        })
    }
}

// ---- the bench ----

fn registry() -> Registry {
    let mut registry = builtin::registry();
    theorem_workbench_table::extend_registry(&mut registry).expect("once");
    registry
}

struct Bench {
    m: Model,
    asked: Vec<Effect>,
    owner: Owner,
    views: Vec<TableView>,
    drafted: Rc<RefCell<Vec<SourceReference>>>,
}

impl Bench {
    /// With nothing in it yet.
    fn empty(cols: u16, rows: u16, owner: Owner) -> Self {
        let registry = registry();
        let (keys, issues) = KeyTable::build(&registry, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let mut factories = PanelFactories::new();
        theorem_workbench_table::register(&mut factories);
        let drafted = Rc::new(RefCell::new(vec![]));
        let drafts = drafted.clone();
        factories.register("theo", move |_, _| Box::new(Draft(drafts.clone())));
        let granted = Capabilities::of(["tables.open"]);
        let dock = Dock::from_preset(DockConfig::default(), Preset::Default).0;
        let mut bench = Self {
            m: Model::new(registry, factories, keys, granted, dock),
            asked: vec![],
            owner,
            views: vec![],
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
        bench
    }

    fn sized(cols: u16, rows: u16, owner: Owner) -> Self {
        let mut bench = Self::empty(cols, rows, owner);
        let table = bench.owner.table.clone();
        let opened = bench.m.open_target_direct(OpenTarget::Table {
            workspace: "w".into(),
            table,
        });
        assert!(opened);
        bench.tell(Msg::Tick);
        bench
    }

    fn showing(owner: Owner) -> Self {
        let mut bench = Self::sized(160, 40, owner);
        bench.serve();
        bench
    }

    fn tell(&mut self, msg: Msg) {
        self.asked.extend(update(&mut self.m, msg));
        self.asked.extend(update(&mut self.m, Msg::Tick));
    }

    fn act(&mut self, id: &str) {
        self.tell(Msg::Action {
            id: ActionId::new(id),
            actor: Actor::Human,
        });
    }

    /// What an agent was told, if it was told no.
    fn agent(&mut self, id: &str, input: Option<&str>, option: Option<&str>) -> Option<String> {
        while self.m.take_notice().is_some() {}
        self.tell(Msg::ActionWith {
            id: ActionId::new(id),
            actor: Actor::Agent { run_id: "r".into() },
            panel: None,
            args: ActionArgs {
                input: input.map(str::to_owned),
                option: option.map(str::to_owned),
            },
        });
        self.m.take_notice().map(|notice| format!("{notice:?}"))
    }

    fn press(&mut self, keys: &str) {
        for c in keys.chars() {
            self.key(Key::Char(c));
        }
    }

    fn key(&mut self, key: Key) {
        self.tell(Msg::Key(KeyInput::new(key, Mods::NONE)));
    }

    fn enter(&mut self, line: &str) {
        self.press(line);
        self.key(Key::Enter);
    }

    fn reply(&mut self, asked: &Effect, outcome: Outcome, payload: Option<Payload>) {
        let mut done = Completion::new(asked.id, asked.resource.clone(), outcome);
        done.payload = payload;
        self.tell(Msg::Completion(done));
    }

    fn accept(&mut self, asked: &Effect, payload: Payload) {
        self.reply(asked, Outcome::Accepted, Some(payload));
    }

    fn refuse(&mut self, asked: &Effect, code: &str, reason: &str) {
        let (code, reason) = (code.to_owned(), reason.to_owned());
        self.reply(asked, Outcome::Refused { code, reason }, None);
    }

    /// Answer what is asked of a table until nothing is, and give back what is
    /// asked of it beside its rows.
    fn serve(&mut self) -> Vec<Effect> {
        let mut others = vec![];
        loop {
            let asked = std::mem::take(&mut self.asked);
            if asked.is_empty() {
                return others;
            }
            for it in asked {
                match &it.body {
                    Body::TableOpen(of) => {
                        assert_eq!(of.table, self.owner.table);
                        let info = self.owner.info();
                        self.accept(&it, Payload::Table(Box::new(info)));
                    }
                    Body::TablePage(ask) => match self.owner.page(ask) {
                        Ok(page) => self.accept(&it, Payload::TablePage(Box::new(page))),
                        Err((code, reason)) => self.refuse(&it, &code, &reason),
                    },
                    Body::TableViewList(_) => {
                        let views = self.views.clone();
                        let unreadable = vec![];
                        self.accept(&it, Payload::TableViews(TableViews { views, unreadable }));
                    }
                    _ if matches!(it.resource, ResourceRef::Table { .. }) => others.push(it),
                    _ => {}
                }
            }
        }
    }

    /// The one thing asked beside the rows.
    fn one(&mut self) -> Effect {
        let mut others = self.serve();
        assert_eq!(others.len(), 1, "{others:?}");
        others.remove(0)
    }

    /// The one page that is asked for and not answered yet.
    fn page(&mut self) -> (Effect, TablePageAsk) {
        let asked = std::mem::take(&mut self.asked);
        let mut pages = asked.into_iter().filter_map(|it| match &it.body {
            Body::TablePage(ask) => Some((it.clone(), ask.clone())),
            _ => None,
        });
        let one = pages.next().expect("a page is asked for");
        assert!(pages.next().is_none(), "and one only");
        one
    }

    fn pane(&self) -> PanelInstanceId {
        let frame = self.m.frame().expect("laid out");
        let tables = self.m.panel_ids().filter(|(_, kind)| kind.as_str() == KIND);
        let shown = |id: &PanelInstanceId| {
            let mut active = frame
                .groups
                .iter()
                .filter_map(|group| group.active.as_ref());
            active.any(|active| active.0 == id.0)
        };
        let mut shown = tables.map(|(id, _)| id).filter(|id| shown(id));
        shown.next().expect("a table is in view").clone()
    }

    fn body(&self) -> Rect {
        let id = self.pane();
        let frame = self.m.frame().expect("laid out");
        let shows = |active: &PanelId| active.0 == id.0;
        let group = (frame.groups.iter()).find(|g| g.active.as_ref().is_some_and(shows));
        group.expect("the pane is in view").body
    }

    fn rows_in(&self, area: Rect) -> Vec<String> {
        let theme = Theme::default();
        let workspace = Default::default();
        let mut buf = Buffer::empty(area);
        let cx = ViewCtx::new(&theme, &workspace);
        let id = self.pane();
        self.m
            .panel(&id)
            .expect("mounted")
            .view(area, &mut buf, &cx);
        (area.top()..area.bottom())
            .map(|y| {
                (area.left()..area.right())
                    .map(|x| buf[(x, y)].symbol())
                    .collect::<String>()
            })
            .collect()
    }

    fn rows(&self) -> Vec<String> {
        self.rows_in(self.body())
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

    /// The keys on show, in order, and the picked one.
    fn keys(&self) -> (Vec<String>, Option<String>) {
        let mut picked = None;
        let mut keys = vec![];
        for node in self.nodes() {
            if node.id.as_str().contains("row/") {
                let key = node.name.split(':').next().unwrap_or("").to_owned();
                if node.state.selected {
                    picked = Some(key.clone());
                }
                keys.push(key);
            }
        }
        (keys, picked)
    }

    fn nodes(&self) -> Vec<Node> {
        semantics(&self.m).nodes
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
    }

    fn changed(&mut self) {
        let resource = ResourceRef::Table {
            workspace: "w".into(),
            table: self.owner.table.clone(),
        };
        self.tell(Msg::Host(HostMessage::TableChanged { resource }));
    }
}

fn view(id: &str, name: &str) -> TableView {
    TableView {
        id: id.into(),
        name: name.into(),
        parameters: vec![TableParameter {
            name: "limit".into(),
            value: 0.5,
            least: Some(0.1),
            most: Some(2.0),
        }],
        filter: "peri_au < $limit".into(),
        sort: vec![TableSort {
            column: "peri_au".into(),
            descending: false,
        }],
        pins: vec![],
        hidden: vec!["period_days".into()],
        fallback: "Rows where peri_au < 0.5, sorted by peri_au".into(),
        unfit: vec![],
    }
}

fn asks_of(view: &TableView) -> TableQuery {
    TableQuery {
        filter: view.filter.clone(),
        parameters: view
            .parameters
            .iter()
            .map(|it| (it.name.clone(), it.value))
            .collect(),
        sort: view.sort.clone(),
        pins: view.pins.clone(),
    }
}

/// What bringing `file` back says: the mean of every run, so no row is one of
/// them.
fn aggregate(of: &Owner, file: &str) -> TableDerived {
    TableDerived {
        table: "derived:t-1".into(),
        title: "mean.csv".into(),
        made_at_ms: 1_797_638_400_000,
        source: TableSource {
            table: of.table.clone(),
            title: of.title.clone(),
            revision: of.revision.clone(),
            rows: 5,
            key: Some("run_id".into()),
        },
        export: TableExport {
            file: file.into(),
            revision: "sha256:bbbb2222".into(),
            rows: 1,
            columns: vec![TableColumn {
                name: "mean_peri".into(),
                kind: TableValueKind::Number,
            }],
        },
        link: TableLink::Aggregate,
        why: "It has no column run_id, so its rows stand for several runs.".into(),
        coverage: "1 row from 5.".into(),
        notes: vec![],
        recipe: Some(TableRecipe {
            file: "mean.view.json".into(),
            name: "Mean".into(),
            steps: vec!["sql: select avg(peri_au)".into()],
            incomplete: true,
            why: "Datui keeps only the last reshape.".into(),
        }),
    }
}

// ---- what it does ----

#[test]
fn a_table_takes_no_global_key_and_only_a_person_forgets_one() {
    let registry = registry();
    let table = registry.get(&PanelKind::new(KIND)).expect("registered");
    assert!(table.actions.iter().all(|a| a.default_key.is_none()));
    let destroys = table.actions.iter();
    let destroys = destroys.filter(|a| a.intent == ActionIntent::Destroy);
    let destroys: Vec<_> = destroys.map(|a| (a.id.as_str(), a.human_only)).collect();
    assert_eq!(
        destroys,
        [(actions::FORGET, true), (actions::FORGET_VIEW, true)]
    );
}

#[test]
fn it_shows_the_file_as_it_is_and_picks_the_first_row() {
    let mut bench = Bench::sized(160, 40, orbits());
    bench.says("Reading examples/orbits.csv");
    bench.serve();
    let text = bench.text();
    for row in &bench.owner.rows {
        let line = text.lines().find(|line| line.contains(&row[0]));
        let cells = line.expect("a line").split_whitespace();
        let cells: Vec<_> = cells.filter(|cell| *cell != ">").collect();
        assert_eq!(cells, *row, "{text}");
    }
    bench.says("orbits.csv  5 rows");
    assert_eq!(bench.keys().1.as_deref(), Some("O-01"));
    // Numbers end where their column ends.
    let end = |of: &str| {
        let line = text.lines().find(|line| line.contains(of)).expect(of);
        line.find(of).expect("there") + of.len()
    };
    assert_eq!(end("365.25"), end("period_days"));
}

#[test]
fn the_picked_run_stays_picked_when_the_table_is_sorted() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjj");
    assert_eq!(bench.keys().1.as_deref(), Some("O-04"));
    bench.press("ll");
    bench.key(Key::Right);
    bench.key(Key::Right);
    bench.press("s");
    let (asked, ask) = bench.page();
    assert_eq!(ask.query.sort[0].column, "peri_au");
    assert_eq!(
        ask.selected,
        Some(TablePick::Key { key: "O-04".into() }),
        "by its key, not its place"
    );
    // Until it is answered the old order stays, and says that it is.
    bench.says("Working it out");
    assert_eq!(bench.keys().0[0], "O-01");
    bench.asked.push(asked);
    bench.serve();
    let (keys, picked) = bench.keys();
    assert_eq!(keys, ["O-05", "O-04", "O-03", "O-02", "O-01"]);
    assert_eq!(picked.as_deref(), Some("O-04"));
    bench.says("whole table sorted by peri_au up");
    bench.says("peri_au\u{2191}");
    bench.press("s");
    bench.serve();
    assert_eq!(bench.keys().0[0], "O-01");
    bench.says("peri_au\u{2193}");
    bench.press("s");
    bench.serve();
    bench.hides("sorted by");
    // It goes on from the picked row.
    bench.key(Key::Down);
    assert_eq!(bench.keys().1.as_deref(), Some("O-05"));
}

#[test]
fn a_row_the_filter_hides_is_still_the_picked_one() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjj/");
    bench.enter("peri_au > 0.5");
    bench.serve();
    assert_eq!(bench.keys().0, ["O-01", "O-02", "O-03"]);
    bench.says("3 of 5 rows");
    bench.says("O-04 is picked and the filter hides it. r shows every row.");
    // The whole of it is still there to read.
    bench.key(Key::Enter);
    bench.says("peri_au: 0.46");
    bench.key(Key::Esc);
    bench.press("r");
    bench.serve();
    let (keys, picked) = bench.keys();
    assert_eq!(keys.len(), 5);
    assert_eq!(picked.as_deref(), Some("O-04"));
    bench.hides("hides it");

    // Moving on from a hidden row picks one that is there.
    bench.press("/");
    bench.enter("peri_au > 0.5");
    bench.serve();
    bench.key(Key::Down);
    let (_, picked) = bench.keys();
    assert!(picked.is_some(), "{}", bench.text());
    bench.hides("hides it");
}

#[test]
fn a_filter_that_is_not_taken_leaves_the_rows_and_what_was_typed() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("perihelion < 1");
    bench.serve();
    assert_eq!(bench.keys().0.len(), 5);
    bench.says("There is no column perihelion.");
    bench.says("Rows where perihelion < 1");
    let asked = bench.owner.paged.len();
    bench.tell(Msg::Tick);
    bench.serve();
    assert_eq!(bench.owner.paged.len(), asked, "nor is it asked again");
    for _ in "perihelion < 1".chars() {
        bench.key(Key::Backspace);
    }
    bench.enter("peri_au < 0.5");
    bench.serve();
    assert_eq!(bench.keys().0, ["O-04", "O-05"]);
    // Nothing typed is every row.
    bench.press("/");
    for _ in "peri_au < 0.5".chars() {
        bench.key(Key::Backspace);
    }
    bench.key(Key::Enter);
    bench.serve();
    assert_eq!(bench.keys().0.len(), 5);
}

#[test]
fn an_answer_to_an_earlier_question_is_not_shown() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("peri_au > 0.9");
    let (first, ask) = bench.page();
    let late = bench.owner.page(&ask).expect("a page");
    bench.press("a");
    bench.press("/");
    bench.enter("peri_au < 0.5");
    bench.accept(&first, Payload::TablePage(Box::new(late)));
    assert_eq!(bench.keys().0.len(), 5, "the rows it had");
    bench.serve();
    assert_eq!(bench.keys().0, ["O-04", "O-05"]);
}

#[test]
fn a_long_table_is_read_a_few_pages_at_a_time() {
    let mut long = orbits();
    let rows = (0..200_000).map(|n| {
        let key = format!("R-{n:06}");
        let cells = [key.as_str(), "0.10", "0.90", "1.10", "365.25"];
        cells.map(str::to_owned).to_vec()
    });
    long.rows = rows.collect();
    let mut bench = Bench::showing(long);
    bench.says("200,000 rows");
    for _ in 0..60 {
        bench.key(Key::PageDown);
        bench.serve();
    }
    bench.key(Key::End);
    bench.serve();
    assert_eq!(bench.keys().1.as_deref(), Some("R-199999"));
    bench.key(Key::Home);
    bench.serve();
    assert_eq!(bench.keys().1.as_deref(), Some("R-000000"));
    let paged = &bench.owner.paged;
    assert!(
        paged
            .iter()
            .all(|ask| ask.offset % 200 == 0 && ask.limit == 200)
    );
    bench.press("d");
    let held = bench.text();
    let held = held.lines().find(|line| line.contains("held here"));
    let held = held.expect("it says what it holds").trim().to_owned();
    let count: u64 = held
        .split(' ')
        .next()
        .expect("a number")
        .parse()
        .expect(&held);
    assert!((200..=800).contains(&count), "{held}");
    assert!(held.contains("2.0 MiB of at most 128.0 MiB"), "{held}");
}

#[test]
fn a_named_value_is_asked_for_and_keeps_to_its_bounds() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("peri_au < $limit");
    assert!(bench.asked.is_empty(), "nothing to ask without a value");
    bench.says("Values limit =");
    bench.enter("0.5");
    bench.serve();
    assert_eq!(bench.keys().0, ["O-04", "O-05"]);
    bench.says("limit = 0.5");
    // An agent is not asked, it is told.
    let why = bench.agent(actions::FILTER, Some("peri_au > $least"), None);
    assert!(why.expect("refused").contains("least = 0.5"));
    let why = bench.agent(
        actions::FILTER,
        Some("peri_au > $least"),
        Some("least = 0.9"),
    );
    assert_eq!(why, None);
    bench.serve();
    assert_eq!(bench.keys().0, ["O-01"]);

    // A saved view says what its values may be.
    bench.views = vec![view("v-1", "Closest passes")];
    bench.press("v");
    bench.serve();
    bench.key(Key::Enter);
    let asked = bench.one();
    let saved = bench.views[0].clone();
    let query = Some(asks_of(&saved));
    let answer = TableViewAnswer {
        view: saved,
        query,
        migrated: false,
        kept: true,
    };
    bench.accept(&asked, Payload::TableView(Box::new(answer)));
    bench.serve();
    assert_eq!(bench.keys().0, ["O-05", "O-04"]);
    bench.says("view \"Closest passes\"");
    bench.says("1 column hidden");
    let before = bench.owner.paged.len();
    let why = bench.agent(actions::VALUES, Some("limit = 3"), None);
    assert!(why.expect("refused").contains("at most 2"));
    bench.serve();
    assert_eq!(bench.owner.paged.len(), before);
    bench.press("p");
    for _ in "0.5".chars() {
        bench.key(Key::Backspace);
    }
    bench.enter("0.7");
    bench.serve();
    assert_eq!(bench.keys().0, ["O-05", "O-04", "O-03"]);
}

#[test]
fn a_pinned_computation_is_kept_as_its_expression() {
    let mut bench = Bench::showing(orbits());
    bench.press("=");
    bench.enter("apo_au - peri_au");
    bench.says("Write a name and a computation");
    bench.key(Key::Esc);
    bench.press("=");
    bench.enter("span = apo_au - peri_au");
    bench.serve();
    bench.says("=span");
    bench.says("1.44");
    bench.press("d");
    bench.says("span = apo_au - peri_au");
    bench.says("5 values worked out for the last page");
    bench.key(Key::Esc);
    let id = bench.pane();
    let state = bench.m.panel(&id).expect("mounted").serialize();
    assert_eq!(state["query"]["pins"][0]["expression"], "apo_au - peri_au");
    let kept = state.to_string();
    assert!(!kept.contains("1.44") && !kept.contains("0.46"), "{kept}");

    // The same name again replaces it, and taking it out takes its order too.
    bench.press("=");
    bench.enter("span = eccentricity - peri_au");
    bench.serve();
    bench.hides("1.44");
    assert_eq!(bench.agent(actions::UNPIN, None, Some("span")), None);
    bench.serve();
    bench.hides("span");
    assert!(bench.agent(actions::UNPIN, None, Some("run_id")).is_some());
}

#[test]
fn a_file_that_changes_is_read_again_around_the_same_row() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjjc");
    bench.says("O-04 is marked to compare with");
    bench.owner.revision = "sha256:cccc3333".into();
    bench.owner.rows.remove(0);
    bench.owner.rows[2][2] = "0.47".into();
    bench.changed();
    bench.serve();
    let (keys, picked) = bench.keys();
    assert_eq!(keys, ["O-02", "O-03", "O-04", "O-05"]);
    assert_eq!(picked.as_deref(), Some("O-04"));
    bench.says("0.47");
    bench.hides("marked to compare");
    bench.says("Pick the row to compare with again.");

    bench.owner.revision = "sha256:dddd4444".into();
    bench.owner.rows.retain(|row| row[0] != "O-04");
    bench.changed();
    bench.serve();
    bench.says("O-04 was picked and is not in the table.");
}

#[test]
fn a_page_of_another_revision_reads_the_table_again() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("peri_au < 0.5");
    let (asked, _) = bench.page();
    bench.owner.revision = "sha256:cccc3333".into();
    bench.owner.columns.remove(4);
    for row in &mut bench.owner.rows {
        row.remove(4);
    }
    bench.asked.push(asked);
    bench.serve();
    assert_eq!(bench.keys().0, ["O-04", "O-05"]);
    bench.hides("period_days");
    bench.hides("365.25");
}

#[test]
fn nothing_of_a_table_stays_once_it_may_not_be_read() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjc");
    bench.press("/");
    bench.enter("peri_au < 0.9");
    let (asked, _) = bench.page();
    bench.refuse(
        &asked,
        "table_access_denied",
        "You may no longer read this file.",
    );
    bench.says("You may no longer read this file.");
    bench.says("Enter tries again");
    let nodes = format!("{:?}", bench.nodes());
    for left in ["O-03", "0.64", "eccentricity", "aaaa1111"] {
        bench.hides(left);
        assert!(!nodes.contains(left), "{left} is still described");
    }
    let held = |bench: &Bench| {
        let id = bench.pane();
        bench.m.panel(&id).expect("mounted").serialize()
    };
    assert!(!held(&bench).to_string().contains("0.64"));
    assert!(bench.asked.is_empty(), "nor is it asked again by itself");
    bench.key(Key::Enter);
    bench.serve();
    assert_eq!(bench.keys().1.as_deref(), Some("O-03"));
}

#[test]
fn an_owner_that_does_not_answer_leaves_the_rows_marked_as_old() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("peri_au < 0.5");
    let (asked, _) = bench.page();
    let reason = "The workspace host is away.".to_owned();
    bench.reply(&asked, Outcome::Failed { reason }, None);
    bench.says("Not up to date");
    bench.says("The workspace host is away.");
    assert_eq!(bench.keys().0.len(), 5);
    assert!(bench.asked.is_empty());
    bench.key(Key::Enter);
    bench.serve();
    assert_eq!(bench.keys().0, ["O-04", "O-05"]);
    bench.hides("Not up to date");
}

#[test]
fn a_result_is_shown_for_what_it_is_before_it_is_brought_back() {
    let mut bench = Bench::showing(orbits());
    bench.press("b");
    bench.enter("mean.csv");
    assert!(bench.asked.is_empty(), "its view file may come with it");
    bench.enter("mean.view.json");
    let asked = bench.one();
    let Body::TableImportPreview(ask) = &asked.body else {
        panic!("a preview first: {asked:?}")
    };
    assert_eq!(
        (
            ask.file.as_str(),
            ask.recipe.as_deref(),
            ask.seen.as_deref()
        ),
        ("mean.csv", Some("mean.view.json"), Some("sha256:aaaa1111"))
    );
    let preview = aggregate(&bench.owner, "mean.csv");
    bench.accept(&asked, Payload::TableDerived(Box::new(preview.clone())));
    for said in [
        "Bring back \"mean.csv\"?",
        "no column run_id",
        "1 row from 5.",
        "orbits.csv: 5 rows, told apart by run_id",
        "mean_peri (number)",
        "How it was made, in part",
        "sql: select avg(peri_au)",
        "Datui keeps only the last reshape.",
        "Enter brings it in",
    ] {
        bench.says(said);
    }
    assert!(bench.serve().is_empty(), "and nothing is made yet");
    bench.key(Key::Enter);
    let asked = bench.one();
    let Body::TableImport(ask) = &asked.body else {
        panic!("now it is: {asked:?}")
    };
    let seen = ask.previewed.as_ref().expect("what was previewed");
    assert_eq!(
        (seen.export.as_str(), seen.source.as_str()),
        ("sha256:bbbb2222", "sha256:aaaa1111")
    );
    // It was written again meanwhile: look again before anything is made.
    bench.refuse(&asked, "export_changed", "mean.csv changed.");
    let again = bench.one();
    assert!(matches!(&again.body, Body::TableImportPreview(ask) if ask.previewed.is_none()));
    bench.accept(&again, Payload::TableDerived(Box::new(preview.clone())));
    bench.key(Key::Enter);
    let asked = bench.one();
    let mut made = bench.owner.clone();
    bench.accept(&asked, Payload::TableDerived(Box::new(preview.clone())));

    // The result is a table of its own, with no row of the other's.
    made.table = "derived:t-1".into();
    made.title = "mean.csv".into();
    made.columns = vec![("mean_peri", TableValueKind::Number)];
    made.rows = vec![vec!["0.64".into()]];
    made.key = None;
    made.derived = Some(preview);
    bench.owner = made;
    bench.serve();
    let tables = bench
        .m
        .panel_ids()
        .filter(|(_, kind)| kind.as_str() == KIND);
    assert_eq!(tables.count(), 2, "the file is still open too");
    bench.says("mean.csv  1 row  worked out from orbits.csv");
    bench.says("0.64");
    bench.hides("O-0");
    bench.press("t");
    let drafted = bench.drafted.borrow();
    let added = drafted.last().expect("added to the draft");
    assert_eq!(added.path, "mean.csv");
    let label = added.label.as_deref().expect("a label");
    assert_eq!(label, "mean.csv Row 1");
    let text = added.excerpt.as_deref().expect("its cells");
    assert!(text.contains("made from orbits.csv"), "{text}");
}

#[test]
fn two_runs_are_compared_and_both_go_to_theo_unsent() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjjcj");
    bench.press("c");
    bench.says("O-04 and O-05");
    let rows = bench.rows();
    let line = |name: &str| {
        let line = rows.iter().find(|row| row.starts_with(name)).expect(name);
        line.split_whitespace()
            .map(str::to_owned)
            .collect::<Vec<_>>()
    };
    assert_eq!(line("peri_au"), ["peri_au", "0.46", "0.28", "-0.18"]);
    assert_eq!(line("apo_au"), ["apo_au", "1.54", "1.72", "+0.18"]);
    assert_eq!(
        line("period_days"),
        ["period_days", "365.25", "365.25", "the", "same"]
    );
    bench.press("t");
    bench.says("Nothing was sent");
    let drafted = bench.drafted.borrow().clone();
    assert_eq!(drafted.len(), 1);
    assert_eq!(drafted[0].path, "examples/orbits.csv");
    assert_eq!(
        drafted[0].label.as_deref(),
        Some("orbits.csv O-04 and O-05")
    );
    let text = drafted[0].excerpt.as_deref().expect("both rows");
    assert!(
        text.contains("peri_au: 0.46") && text.contains("peri_au: 0.28"),
        "{text}"
    );
    assert!(bench.asked.is_empty(), "nothing is sent");
    // The table keeps the keyboard.
    bench.key(Key::Esc);
    bench.key(Key::Up);
    assert_eq!(bench.keys().1.as_deref(), Some("O-04"));
}

#[test]
fn a_view_read_from_a_file_is_never_used_by_itself() {
    let mut bench = Bench::showing(orbits());
    let paged = bench.owner.paged.len();
    bench.press("v");
    bench.serve();
    bench.says("No view is saved yet.");
    bench.press("l");
    bench.enter("old.view.json");
    let asked = bench.one();
    let Body::TableViewLoad(load) = &asked.body else {
        panic!("{asked:?}")
    };
    assert!(!load.migrate);
    let mut old = view("v-9", "Old");
    old.unfit = vec!["It wants a column that is not here: mass.".into()];
    let answer = |kept: bool| TableViewAnswer {
        view: old.clone(),
        query: None,
        migrated: true,
        kept,
    };
    bench.accept(&asked, Payload::TableView(Box::new(answer(false))));
    bench.says("\"Old\" is from before views had a version. Keep it as this?");
    bench.says("Rows where peri_au < $limit");
    bench.says("limit = 0.5, at least 0.1, at most 2");
    bench.says("It wants a column that is not here: mass.");
    bench.key(Key::Enter);
    let asked = bench.one();
    assert!(matches!(&asked.body, Body::TableViewLoad(load) if load.migrate));
    bench.views = vec![old.clone()];
    bench.accept(&asked, Payload::TableView(Box::new(answer(true))));
    bench.serve();
    bench.says("Nothing was applied");
    assert_eq!(bench.owner.paged.len(), paged, "nor was a row read");
    // One that does not fit says why and is not asked for.
    bench.press("v");
    bench.serve();
    bench.says("does not fit: It wants a column");
    bench.key(Key::Enter);
    assert!(bench.serve().is_empty());
    bench.says("\"Old\" does not fit this table.");
    // A file that is no view says so where it was asked for.
    bench.press("l");
    bench.enter("evil.json");
    let asked = bench.one();
    bench.refuse(
        &asked,
        "view_unsafe",
        "evil.json asks for something a view may not.",
    );
    bench.says("evil.json asks for something a view may not.");
}

#[test]
fn what_the_table_shows_is_saved_under_a_name() {
    let mut bench = Bench::showing(orbits());
    bench.press("/");
    bench.enter("peri_au < 0.5");
    bench.serve();
    bench.press("w");
    bench.enter("Closest passes");
    let asked = bench.one();
    let Body::TableViewSave(save) = &asked.body else {
        panic!("{asked:?}")
    };
    assert_eq!(
        (save.name.as_str(), save.query.filter.as_str()),
        ("Closest passes", "peri_au < 0.5")
    );
    bench.refuse(&asked, "view_name_taken", "There is a view of that name.");
    bench.says("There is a view of that name.");
    bench.says("Name of the view Closest passes");
    bench.enter(" 2");
    let asked = bench.one();
    let mut saved = view("v-1", "Closest passes 2");
    saved.hidden.clear();
    saved.sort.clear();
    bench.views = vec![saved.clone()];
    let answer = TableViewAnswer {
        query: Some(asks_of(&saved)),
        view: saved,
        migrated: false,
        kept: true,
    };
    let before = bench.owner.paged.len();
    bench.accept(&asked, Payload::TableView(Box::new(answer)));
    bench.serve();
    bench.says("Saved as \"Closest passes 2\"");
    assert_eq!(bench.owner.paged.len(), before, "the same rows");
    // Its limit has a name from here on.
    let why = bench.agent(actions::VALUES, Some("limit = 0.7"), None);
    assert_eq!(why, None);
    bench.serve();
    assert_eq!(bench.keys().0, ["O-03", "O-04", "O-05"]);
    // Forgetting one asks first.
    bench.press("vx");
    bench.serve();
    bench.press("x");
    bench.says("Forget \"Closest passes 2\"?");
    bench.press("n");
    assert!(bench.serve().is_empty());
    bench.press("xy");
    let asked = bench.one();
    assert!(matches!(&asked.body, Body::TableViewForget(of) if of.view == "v-1"));
}

#[test]
fn what_is_saved_is_what_was_asked_for_last_though_its_rows_are_not_here_yet() {
    let mut bench = Bench::showing(orbits());
    let why = bench.agent(actions::FILTER, Some("peri_au < 0.5"), None);
    assert_eq!(why, None);
    let why = bench.agent(actions::SAVE_VIEW, Some("Closest pass"), None);
    assert_eq!(why, None);
    let asked: Vec<_> = bench.asked.iter().map(|asked| &asked.body).collect();
    let [Body::TablePage(_), Body::TableViewSave(save)] = asked[..] else {
        panic!("{asked:?}")
    };
    assert_eq!(save.query.filter, "peri_au < 0.5");
}

#[test]
fn a_saved_view_is_in_the_command_list_by_its_name() {
    let mut bench = Bench::sized(160, 40, orbits());
    bench.views = vec![view("v-1", "Closest passes")];
    bench.serve();
    // Chosen the way a person does: typed for, then Enter.
    bench.act("picker.commands");
    bench.enter("closest passes");
    let asked = bench.one();
    let Body::TableViewOpen(used) = &asked.body else {
        panic!("{asked:?}")
    };
    assert_eq!(
        (used.view.as_str(), used.table.as_str()),
        ("v-1", "examples/orbits.csv")
    );
}

#[test]
fn what_a_file_says_is_never_a_command_to_the_terminal() {
    let mut owner = orbits();
    owner.title = "orb\u{1b}]0;owned\u{7}its.csv".into();
    owner.rows[0][0] = "O\u{1b}[2J-01".into();
    owner.rows[1][0] = "\u{202e}20-O".into();
    let mut bench = Bench::showing(owner);
    bench.press("c");
    let mut seen = bench.text();
    bench.key(Key::Enter);
    seen += &bench.text();
    bench.key(Key::Esc);
    bench.press("jc");
    seen += &bench.text();
    bench.press("d");
    seen += &bench.text();
    for node in bench.nodes() {
        seen += &node.name;
        seen += node.text.as_deref().unwrap_or("");
    }
    let bad = |c: char| (c.is_control() && c != '\n') || c == '\u{202e}';
    assert!(!seen.contains(bad), "{seen:?}");
}

#[test]
fn a_pane_put_away_comes_back_as_it_was() {
    let mut bench = Bench::showing(orbits());
    bench.press("jjj");
    bench.press("/");
    bench.enter("peri_au < 0.9");
    bench.serve();
    bench.key(Key::Right);
    bench.press("s]h");
    bench.serve();
    let id = bench.pane();
    let state = bench.m.panel(&id).expect("mounted").serialize();
    let again = theorem_workbench_table::TablePanel::restore(&state);
    assert_eq!(again.serialize(), state);
    assert_eq!(state["row"], "O-04");
    assert_eq!(state["query"]["filter"], "peri_au < 0.9");
    assert_eq!(state["hidden"][0], "eccentricity");
    // A layout that makes no sense opens the table as it is.
    let odd = serde_json::json!({"table": "a.csv", "query": 4, "hidden": "x", "widths": [1]});
    let odd = theorem_workbench_table::TablePanel::restore(&odd).serialize();
    assert_eq!(odd["query"]["filter"], "");
}

#[test]
fn a_kept_filter_that_no_longer_fits_is_let_go_with_a_word() {
    let mut owner = orbits();
    owner.columns[2].0 = "closest_au";
    let mut bench = Bench::showing(owner);
    bench.press("/");
    bench.enter("closest_au < 0.9");
    bench.serve();
    bench.owner.columns[2].0 = "near_au";
    bench.owner.revision = "sha256:eeee5555".into();
    bench.changed();
    bench.serve();
    assert_eq!(bench.keys().0.len(), 5);
    bench.says("The filter and order kept here no longer fit: There is no column closest_au.");
}

#[test]
fn the_key_can_be_chosen_and_a_column_that_is_none_is_refused() {
    let mut bench = Bench::showing(orbits());
    bench.press("jj");
    bench.key(Key::Right);
    bench.press("K");
    let asked = std::mem::take(&mut bench.asked);
    let open = asked
        .into_iter()
        .find(|it| matches!(it.body, Body::TableOpen(_)));
    let open = open.expect("opened by another key");
    let Body::TableOpen(of) = &open.body else {
        unreachable!()
    };
    assert_eq!(of.key.as_deref(), Some("eccentricity"));
    bench.refuse(&open, "key_unfit", "eccentricity has a value twice.");
    bench.serve();
    bench.says("eccentricity has a value twice.");
    assert_eq!(bench.keys().1.as_deref(), Some("O-03"));
    bench.press("K");
    bench.owner.key = Some("eccentricity");
    bench.serve();
    assert_eq!(bench.keys().1.as_deref(), Some("0.36"), "the same row");
}

#[test]
fn a_pointer_picks_a_column_sorts_by_it_and_picks_a_row() {
    let mut bench = Bench::showing(orbits());
    bench.click("peri_au", 1);
    assert!(bench.asked.is_empty(), "the first press only goes there");
    bench.click("peri_au", 1);
    bench.serve();
    assert_eq!(bench.keys().0[0], "O-05");
    bench.click("O-03", 1);
    assert_eq!(bench.keys().1.as_deref(), Some("O-03"));
    bench.click("O-02", 2);
    bench.says("Row 2 of the file");
}

#[test]
fn an_agent_reads_and_asks_but_forgets_nothing() {
    let mut bench = Bench::showing(orbits());
    let buttons = bench.nodes();
    let offers: Vec<_> = buttons.iter().flat_map(|node| &node.actions).collect();
    for id in [
        actions::FILTER,
        actions::SORT,
        actions::PICK,
        actions::BRING,
    ] {
        let offer = offers.iter().find(|it| it.id.as_str() == id).expect(id);
        assert!(offer.enabled, "{id}");
    }
    let import = offers.iter().find(|it| it.id.as_str() == actions::IMPORT);
    let import = import.expect("named");
    assert!(!import.enabled && import.reason.is_some());
    assert!(
        bench
            .agent(actions::FILTER, None, None)
            .expect("told")
            .contains("input")
    );
    assert_eq!(bench.agent(actions::PICK, None, Some("O-05")), None);
    bench.serve();
    assert_eq!(bench.keys().1.as_deref(), Some("O-05"));
    assert!(bench.agent(actions::PICK, None, Some("O-99")).is_none());
    bench.serve();
    bench.says("O-99 was picked and is not in the table.");
    assert_eq!(
        bench.agent(actions::SORT, Some("down"), Some("peri_au")),
        None
    );
    bench.serve();
    assert_eq!(bench.keys().0[0], "O-01");
    assert!(bench.agent(actions::FORGET, None, None).is_some());
    assert!(bench.agent(actions::FORGET_VIEW, None, None).is_some());
    // What it typed is not put before the person.
    assert!(
        bench
            .agent(actions::FILTER, Some("nope < 1"), None)
            .is_none()
    );
    bench.serve();
    bench.hides("Rows where");
}

#[test]
fn tables_that_were_brought_back_are_listed_and_opened() {
    let mut bench = Bench::empty(120, 30, orbits());
    bench.act(actions::OPEN);
    let asked = bench.one();
    assert!(matches!(asked.body, Body::TableList));
    let tables = vec![aggregate(&bench.owner, "mean.csv")];
    let unreadable = vec!["derived:t-2".to_owned()];
    bench.accept(&asked, Payload::TableList(TableList { tables, unreadable }));
    bench.says("mean.csv  1 row  worked out from orbits.csv");
    bench.says("1 other cannot be read: derived:t-2");
    bench.press("x");
    bench.says("Forget \"mean.csv\"?");
    bench.press("y");
    let asked = bench.one();
    assert!(matches!(&asked.body, Body::TableForget(of) if of.table == "derived:t-1"));
    let (tables, unreadable) = (vec![], vec![]);
    bench.accept(&asked, Payload::TableList(TableList { tables, unreadable }));
    bench.says("Nothing was brought back yet.");
}

#[test]
fn the_list_of_them_is_a_pane_of_its_own_beside_an_open_table() {
    let mut bench = Bench::showing(orbits());
    let table = bench.pane();
    bench.act(actions::OPEN);
    let asked = bench.one();
    assert!(matches!(asked.body, Body::TableList));
    let tables = vec![aggregate(&bench.owner, "mean.csv")];
    let unreadable = vec![];
    bench.accept(&asked, Payload::TableList(TableList { tables, unreadable }));
    assert_ne!(bench.pane().0, table.0);
    bench.says("mean.csv  1 row  worked out from orbits.csv");
    bench.hides("O-01");
    // The table that was open is still open.
    assert!(bench.m.panel(&table).is_some());
}

#[test]
fn every_size_draws_inside_itself_and_keeps_the_key_in_view() {
    let mut bench = Bench::showing(orbits());
    for over in ["", "d", "v"] {
        bench.press(over);
        bench.serve();
        for (cols, rows) in [(1, 1), (5, 3), (24, 6), (40, 12), (80, 21), (180, 45)] {
            let drawn = bench.rows_in(Rect::new(0, 0, cols, rows));
            assert_eq!(drawn.len(), usize::from(rows));
            if cols >= 24 && over.is_empty() {
                let text = drawn.join("\n");
                assert!(text.contains("O-01") && text.contains("run_id"), "{text}");
            }
        }
        bench.key(Key::Esc);
    }
    // In a narrow pane the columns slide under the key.
    let mut bench = Bench::sized(50, 14, orbits());
    bench.serve();
    for _ in 0..4 {
        bench.key(Key::Right);
    }
    bench.says("period_days");
    bench.says("run_id");
    bench.says("365.25");
    bench.says("O-05");
    // And a long reason is not cut off.
    bench.press("/");
    bench.enter("perihelion_distance_in_astronomical_units < 1");
    bench.serve();
    let text = bench.text().replace('\n', " ");
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(text.contains("There is no column"), "{text}");
    assert!(text.contains("astronomical_units."), "{text}");
}
