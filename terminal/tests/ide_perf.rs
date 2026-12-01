//! IDE-032: the declared performance fixtures, measured at the model level.
//!
//! What is timed is `update` (the key or the owner's answer), then `view` (the whole workbench
//! frame drawn into a ratatui `Buffer`), and for the semantic tree `semantics`. That is the work
//! the Rust core does between an input and the cells the browser backend paints. It is NOT browser
//! input-to-paint: the DOM write, layout, paint and compositing are not here, and no analysis or
//! language service runs beside it. The runner (`scripts/ide-perf-fixtures.mjs`) records that.
//!
//! `measure_declared_fixtures` is `#[ignore]`: run it in release through the runner. The smoke
//! test runs the same code at small sizes so the fixtures cannot rot.
//!
//!   cargo test --release --test ide_perf -- --ignored --nocapture
//!   (env IDE_PERF_OUT=<path> writes the measurements as JSON)

mod common;

use common::{Bench, ctrl_alt, kinds, one, open_more_tool, read_at};
use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use serde_json::{Value, json};
use std::time::Instant;
use theorem_workbench_core::completion::{
    CompletionPayload, DocumentEdited, DocumentOpened, FileEntry, FileKind, FileListing, ScmChange,
    ScmStatus, SearchStarted,
};
use theorem_workbench_core::effect::{Effect, EffectBody, EffectKind};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::Revision;
use theorem_workbench_core::results::{
    FindingAt, MatchRange, Position, Range, SearchRow, SearchState, Severity, SpanEncoding,
};
use theorem_workbench_core::{Msg, Theme, semantics, update, view};
use theorem_workbench_dock::CellMetrics;

const SCREEN: Rect = Rect::new(0, 0, 300, 50);

/// The sizes the spec declares (SPEC-THEOREM-IDE-0.1.md section 12.1), and the small ones the
/// smoke test uses.
#[derive(Clone, Copy)]
struct Sizes {
    lines: usize,
    search_rows: usize,
    search_page: usize,
    files: usize,
    diagnostics: usize,
    changes: usize,
    reps: usize,
}

const DECLARED: Sizes = Sizes {
    lines: 10_000,
    search_rows: 100_000,
    search_page: 1_000,
    files: 100_000,
    diagnostics: 1_000,
    changes: 500,
    reps: 200,
};
const SMOKE: Sizes = Sizes {
    lines: 300,
    search_rows: 2_000,
    search_page: 500,
    files: 2_000,
    diagnostics: 50,
    changes: 20,
    reps: 5,
};

fn ms(d: std::time::Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

/// Percentiles of a set of samples in milliseconds.
fn stats(mut samples: Vec<f64>) -> Value {
    samples.sort_by(|a, b| a.partial_cmp(b).expect("no NaN"));
    let at = |p: f64| {
        let i = ((samples.len() as f64 * p).ceil() as usize).clamp(1, samples.len()) - 1;
        samples[i]
    };
    let mean = samples.iter().sum::<f64>() / samples.len() as f64;
    let round = |x: f64| (x * 1000.0).round() / 1000.0;
    json!({
        "samples": samples.len(),
        "p50Ms": round(at(0.50)),
        "p95Ms": round(at(0.95)),
        "p99Ms": round(at(0.99)),
        "maxMs": round(*samples.last().expect("samples")),
        "meanMs": round(mean),
    })
}

/// A phase stops sampling after this long, so a fixture that is far over budget still finishes.
/// The sample count against the planned count says when that happened.
type Fixture = fn(Sizes) -> Value;

const PHASE_CAP: std::time::Duration = std::time::Duration::from_secs(30);

fn stats_of(samples: Vec<f64>, planned: usize) -> Value {
    let got = samples.len();
    let mut v = stats(samples);
    v["plannedSamples"] = json!(planned);
    v["stoppedAtTimeCap"] = json!(got < planned);
    v
}

fn frame(b: &Bench) -> usize {
    let mut buf = Buffer::empty(SCREEN);
    let icons = view(&b.m, SCREEN, &mut buf, &Theme::plain());
    icons.len()
}

/// One input, timed through `update` and the frame, and again with the semantic tree.
fn time_input(
    b: &mut Bench,
    reps: usize,
    mut next: impl FnMut(usize) -> Msg,
) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let started = Instant::now();
    let (mut with_frame, mut update_only, mut tree_only) = (vec![], vec![], vec![]);
    for i in 0..reps {
        let msg = next(i);
        let t = Instant::now();
        let fx = update(&mut b.m, msg);
        let u = t.elapsed();
        frame(b);
        with_frame.push(ms(t.elapsed()));
        update_only.push(ms(u));
        let t = Instant::now();
        let tree = semantics(&b.m);
        tree_only.push(ms(t.elapsed()));
        std::hint::black_box((fx, tree));
        if started.elapsed() > PHASE_CAP {
            break;
        }
    }
    (with_frame, update_only, tree_only)
}

fn key(k: Key, mods: Mods) -> Msg {
    Msg::Key(KeyInput::new(k, mods))
}

/// Lines that are long, Unicode-heavy and tabbed, in a fixed rotation.
fn big_text(lines: usize) -> String {
    let mut out = String::with_capacity(lines * 120);
    for i in 0..lines {
        match i % 5 {
            0 => out.push_str(&format!("line {i} {}", "long ascii text ".repeat(25))),
            1 => out.push_str(&format!("{i} {}", "日本語のテキストと漢字".repeat(12))),
            2 => out.push_str(&format!(
                "{i} e\u{301}e\u{301} \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} \u{1F1EF}\u{1F1F5} {}",
                "caf\u{e9} ".repeat(30)
            )),
            3 => out.push_str(&format!("\tfn f{i}(a: u32) -> u32 {{\t a + {i} }}")),
            _ => out.push_str(&format!("{i}")),
        }
        out.push('\n');
    }
    out
}

fn open_editor(b: &mut Bench, name: &str, text: &str) -> f64 {
    b.chord('e', ctrl_alt());
    let list = one(&b.tick(), EffectKind::FilesList);
    b.answer(
        &list,
        CompletionPayload::Files(FileListing {
            entries: vec![FileEntry::new(name, FileKind::File)],
            partial: false,
        }),
    );
    b.typed(name);
    b.press(Key::Enter);
    let open = one(&b.tick(), EffectKind::DocumentOpen);
    let t = Instant::now();
    update(
        &mut b.m,
        Msg::Completion({
            let mut c = theorem_workbench_core::completion::Completion::new(
                open.id,
                open.resource.clone(),
                theorem_workbench_core::completion::Outcome::Accepted,
            );
            c.payload = Some(CompletionPayload::DocumentOpened(DocumentOpened {
                text: text.into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            }));
            c
        }),
    );
    frame(b);
    ms(t.elapsed())
}

/// Answers any edit in `fx` as the next revision, outside the timing.
fn settle(b: &mut Bench, fx: &[Effect], revision: &mut u64) {
    for e in fx.iter().filter(|e| e.kind() == EffectKind::DocumentEdit) {
        let EffectBody::DocumentEdit(edit) = &e.body else {
            continue;
        };
        *revision += 1;
        b.answer(
            e,
            CompletionPayload::DocumentEdited(DocumentEdited {
                operation_id: edit.operation_id.clone(),
                revision: Revision::Seq(*revision),
            }),
        );
    }
}

fn editor(mut sizes: Sizes) -> Value {
    if let Some(n) = std::env::var("IDE_PERF_LINES")
        .ok()
        .and_then(|v| v.parse().ok())
    {
        sizes.lines = n;
    }
    let mut b = Bench::new();
    let text = big_text(sizes.lines);
    let bytes = text.len();
    let open_ms = open_editor(&mut b, "big.txt", &text);
    let mut out = serde_json::Map::new();
    out.insert(
        "fixture".into(),
        json!({ "lines": sizes.lines, "bytes": bytes, "kinds": "long ASCII, CJK, combining marks, ZWJ emoji, flags, tabs" }),
    );
    out.insert("openAndFirstFrameMs".into(), json!(open_ms));

    // Typing in the middle of the file, the owner answering each edit.
    let mut revision = 1u64;
    eprintln!("editor: opened in {open_ms:.1} ms; moving to the middle");
    let t = Instant::now();
    let mut reached = 0;
    for _ in 0..sizes.lines / 2 {
        update(&mut b.m, key(Key::Down, Mods::NONE));
        reached += 1;
        if t.elapsed() > PHASE_CAP * 2 {
            break;
        }
    }
    out.insert(
        "linesMovedBeforeSampling".into(),
        json!({ "planned": sizes.lines / 2, "reached": reached, "wallSeconds": t.elapsed().as_secs_f64() }),
    );
    eprintln!(
        "editor: moved {reached} lines after {:.1} s",
        t.elapsed().as_secs_f64()
    );
    let mut with_frame = vec![];
    let mut update_only = vec![];
    let mut tree_only = vec![];
    let started = Instant::now();
    for i in 0..sizes.reps {
        let c = char::from(b'a' + (i % 26) as u8);
        let t = Instant::now();
        let fx = update(&mut b.m, key(Key::Char(c), Mods::NONE));
        let u = t.elapsed();
        frame(&b);
        with_frame.push(ms(t.elapsed()));
        update_only.push(ms(u));
        let t = Instant::now();
        std::hint::black_box(semantics(&b.m));
        tree_only.push(ms(t.elapsed()));
        settle(&mut b, &fx, &mut revision);
        if started.elapsed() > PHASE_CAP {
            break;
        }
    }
    let planned = sizes.reps;
    out.insert(
        "typeCharMidFileToFrame".into(),
        stats_of(with_frame, planned),
    );
    out.insert(
        "typeCharMidFileUpdateOnly".into(),
        stats_of(update_only, planned),
    );
    out.insert("semanticTreeAfterEdit".into(), stats_of(tree_only, planned));

    let n = sizes.reps;
    let (f, _, _) = time_input(&mut b, n, |_| key(Key::Down, Mods::NONE));
    out.insert("moveDownToFrame".into(), stats_of(f, n));
    let n = sizes.reps / 2 + 1;
    let (f, _, _) = time_input(&mut b, n, |_| key(Key::PageDown, Mods::NONE));
    out.insert("pageDownToFrame".into(), stats_of(f, n));
    let n = sizes.reps / 4 + 1;
    let (f, _, _) = time_input(&mut b, n, |i| {
        key(if i % 2 == 0 { Key::End } else { Key::Home }, Mods::CTRL)
    });
    out.insert("jumpDocumentEndAndStartToFrame".into(), stats_of(f, n));
    let n = sizes.reps / 2 + 1;
    let (f, _, _) = time_input(&mut b, n, |_| key(Key::Char('z'), Mods::CTRL));
    out.insert("undoToFrame".into(), stats_of(f, n));
    Value::Object(out)
}

fn search(sizes: Sizes) -> Value {
    let mut b = Bench::new();
    open_more_tool(&mut b, "search");
    b.typed("needle");
    let fx = b.press(Key::Enter);
    let query = one(&fx, EffectKind::SearchQuery);
    b.answer(
        &query,
        CompletionPayload::SearchStarted(SearchStarted { id: "s1".into() }),
    );
    let pages = sizes.search_rows / sizes.search_page;
    let mut page_ms = vec![];
    let mut first_page_ms = 0.0;
    for p in 0..pages {
        let rows = (0..sizes.search_page)
            .map(|r| {
                let n = p * sizes.search_page + r;
                SearchRow {
                    path: format!("src/dir{}/file{n}.rs", n % 200),
                    line: (n % 900) as u32 + 1,
                    text: format!("    let needle_{n} = compute(needle, {n}); // 検索 \u{1F468}\u{200D}\u{1F469}"),
                    matches: vec![MatchRange { start: 8, end: 14 }],
                    text_offset: None,
                }
            })
            .collect();
        let msg = Msg::Host(HostMessage::SearchPage {
            id: "s1".into(),
            rows,
            skipped: 0,
            state: if p + 1 == pages {
                SearchState::Complete
            } else {
                SearchState::More
            },
            end: None,
            read_at: read_at(&b),
            encoding: SpanEncoding::Utf16CodeUnits,
        });
        let t = Instant::now();
        update(&mut b.m, msg);
        frame(&b);
        let d = ms(t.elapsed());
        if p == 0 {
            first_page_ms = d;
        }
        page_ms.push(d);
    }
    let id = b.panel_of("search");
    let status = b.node(&format!("{id}/status")).name;
    let nodes = semantics(&b.m).nodes.len();
    let (f, _, tree) = time_input(&mut b, sizes.reps, |_| key(Key::Down, Mods::NONE));
    let (pg, _, _) = time_input(&mut b, sizes.reps / 2 + 1, |_| {
        key(Key::PageDown, Mods::NONE)
    });
    json!({
        "fixture": {
            "rowsDelivered": pages * sizes.search_page,
            "pageRows": sizes.search_page,
            "note": "rows are streamed to the panel as host pages; the host's own index is not part of this fixture"
        },
        "firstPageIngestAndFrameMs": first_page_ms,
        "pageIngestAndFrame": stats(page_ms),
        "statusAfterAllPages": status,
        "semanticNodesAfterAllPages": nodes,
        "moveDownToFrame": stats(f),
        "pageDownToFrame": stats(pg),
        "semanticTreeWhileScrolling": stats(tree),
    })
}

fn files(sizes: Sizes) -> Value {
    let mut b = Bench::new();
    b.chord('e', ctrl_alt());
    let list = one(&b.tick(), EffectKind::FilesList);
    let entries: Vec<FileEntry> = (0..sizes.files)
        .map(|i| FileEntry::new(format!("file-{i:06}.rs"), FileKind::File))
        .collect();
    let t = Instant::now();
    b.answer(
        &list,
        CompletionPayload::Files(FileListing {
            entries,
            partial: false,
        }),
    );
    frame(&b);
    let ingest = ms(t.elapsed());
    let nodes = semantics(&b.m).nodes.len();
    let target = format!("file-{:06}", sizes.files - 1);
    let chars: Vec<char> = target.chars().collect();
    let (f, u, tree) = time_input(&mut b, chars.len(), |i| {
        key(Key::Char(chars[i]), Mods::NONE)
    });
    json!({
        "fixture": { "entriesInOneDirectory": sizes.files },
        "listingIngestAndFrameMs": ingest,
        "semanticNodesAfterListing": nodes,
        "typeToFilterKeyToFrame": stats(f),
        "typeToFilterUpdateOnly": stats(u),
        "semanticTreeWhileFiltering": stats(tree),
    })
}

fn diagnostics(sizes: Sizes) -> Value {
    let mut b = Bench::new();
    open_more_tool(&mut b, "diagnostics");
    let findings: Vec<FindingAt> = (0..sizes.diagnostics)
        .map(|i| FindingAt {
            range: Range {
                start: Position {
                    line: i as u32,
                    character: 0,
                },
                end: Position {
                    line: i as u32,
                    character: 4,
                },
            },
            severity: [Severity::Error, Severity::Warning, Severity::Info][i % 3],
            message: format!("Finding {i}: cannot find name 'x{i}' in this scope 診断"),
            source: Some("tsc".into()),
            code: Some(format!("TS{}", 2000 + i % 50)),
        })
        .collect();
    let t = Instant::now();
    update(
        &mut b.m,
        Msg::Host(HostMessage::DiagnosticsSet {
            path: "src/big.ts".into(),
            revision: Revision::Seq(1),
            encoding: SpanEncoding::Utf16CodeUnits,
            findings,
        }),
    );
    frame(&b);
    let ingest = ms(t.elapsed());
    let nodes = semantics(&b.m).nodes.len();
    let (f, _, tree) = time_input(&mut b, sizes.reps, |_| key(Key::Down, Mods::NONE));
    json!({
        "fixture": { "findings": sizes.diagnostics, "files": 1 },
        "setIngestAndFrameMs": ingest,
        "semanticNodes": nodes,
        "moveDownToFrame": stats(f),
        "semanticTreeWhileScrolling": stats(tree),
    })
}

fn changes(sizes: Sizes) -> Value {
    let mut b = Bench::new();
    b.chord('g', ctrl_alt());
    let status = one(&b.tick(), EffectKind::ScmStatus);
    let list: Vec<ScmChange> = (0..sizes.changes)
        .map(|i| ScmChange {
            path: format!("src/module{}/file{i}.rs", i % 40),
            index: if i % 3 == 0 { "M" } else { " " }.into(),
            worktree: if i % 3 == 0 { " " } else { "M" }.into(),
            original_path: None,
            conflict: false,
        })
        .collect();
    let t = Instant::now();
    b.answer(
        &status,
        CompletionPayload::Scm(ScmStatus {
            branch: Some("main".into()),
            head: Some("abc1234def".into()),
            changes: list,
            state: None,
        }),
    );
    frame(&b);
    let ingest = ms(t.elapsed());
    let nodes = semantics(&b.m).nodes.len();
    let (f, _, tree) = time_input(&mut b, sizes.reps, |_| key(Key::Down, Mods::NONE));
    json!({
        "fixture": { "changedPaths": sizes.changes },
        "statusIngestAndFrameMs": ingest,
        "semanticNodes": nodes,
        "moveDownToFrame": stats(f),
        "semanticTreeWhileScrolling": stats(tree),
    })
}

fn picker_and_layout(sizes: Sizes) -> Value {
    let mut b = Bench::new();
    // The picker holds the registry's rows; its size is a fact of the registry, not a fixture.
    b.chord('t', ctrl_alt());
    let rows = semantics(&b.m)
        .nodes
        .iter()
        .filter(|n| n.id.as_str().contains("/row-"))
        .count();
    let (f, _, _) = time_input(&mut b, 6, |i| {
        key(Key::Char(['s', 'e', 'a', 'r', 'c', 'h'][i]), Mods::NONE)
    });
    // Closing the only mounted overlay can leave no panel focused: not a state the check covers.
    update(&mut b.m, key(Key::Esc, Mods::NONE));

    // Layout: a resize solves the dock; time it across window sizes with six panels open.
    for kind in ["search", "diagnostics", "run"] {
        open_more_tool(&mut b, if kind == "run" { "run" } else { kind });
    }
    b.chord('g', ctrl_alt());
    b.chord('e', ctrl_alt());
    let panels = b.m.panel_ids().count();
    let sizes_px = [(300, 50), (200, 40), (120, 30), (80, 24), (300, 50)];
    let mut resize = vec![];
    let mut frames = vec![];
    for i in 0..sizes.reps {
        let (w, h) = sizes_px[i % sizes_px.len()];
        let t = Instant::now();
        update(
            &mut b.m,
            Msg::Resize {
                area: Rect::new(0, 0, w, h),
                metrics: CellMetrics::new(8.0, 16.0),
            },
        );
        resize.push(ms(t.elapsed()));
        let mut buf = Buffer::empty(Rect::new(0, 0, w, h));
        let t = Instant::now();
        view(&b.m, Rect::new(0, 0, w, h), &mut buf, &Theme::plain());
        frames.push(ms(t.elapsed()));
    }
    json!({
        "pickerRows": rows,
        "pickerFilterKeyToFrame": stats(f),
        "layout": {
            "panelsMounted": panels,
            "resizeSolveUpdate": stats(resize),
            "fullFrameDraw": stats(frames),
        }
    })
}

fn measure(sizes: Sizes) -> Value {
    // IDE_PERF_ONLY lists fixtures to run (comma separated); each one's wall time goes to stderr
    // so a slow fixture is visible while it runs.
    let only = std::env::var("IDE_PERF_ONLY").ok();
    let wanted = |name: &str| {
        only.as_deref()
            .is_none_or(|o| o.split(',').any(|n| n == name))
    };
    let fixtures: [(&str, Fixture); 6] = [
        ("editor", editor),
        ("search", search),
        ("files", files),
        ("diagnostics", diagnostics),
        ("changes", changes),
        ("pickerAndLayout", picker_and_layout),
    ];
    let mut out = serde_json::Map::new();
    for (name, run) in fixtures {
        if wanted(name) {
            let t = Instant::now();
            out.insert(name.into(), run(sizes));
            eprintln!("fixture {name}: {:.1} s", t.elapsed().as_secs_f64());
        }
    }
    Value::Object(out)
}

#[test]
fn the_fixtures_run_at_small_sizes_and_report_every_measurement() {
    let v = measure(SMOKE);
    for path in [
        "/editor/typeCharMidFileToFrame/p95Ms",
        "/editor/moveDownToFrame/p95Ms",
        "/search/pageIngestAndFrame/p95Ms",
        "/files/typeToFilterKeyToFrame/p95Ms",
        "/diagnostics/moveDownToFrame/p95Ms",
        "/changes/moveDownToFrame/p95Ms",
        "/pickerAndLayout/layout/resizeSolveUpdate/p95Ms",
    ] {
        assert!(
            v.pointer(path).and_then(Value::as_f64).is_some(),
            "{path} missing in {v:#}"
        );
    }
    assert!(kinds(&[]).is_empty());
}

#[test]
#[ignore = "a measurement, not a check: run in release through scripts/ide-perf-fixtures.mjs"]
fn measure_declared_fixtures() {
    let v = measure(DECLARED);
    let text = serde_json::to_string_pretty(&v).expect("json");
    println!("{text}");
    if let Ok(path) = std::env::var("IDE_PERF_OUT") {
        std::fs::write(&path, text).expect("write measurements");
    }
}

/// Cost attribution for the editor fixture (IDE-032), measured in the crate
/// that owns the coordinates rather than through the workbench.
///
/// The 2.15 MB / 10 000-line fixture first failed at 161 ms p95 typing and
/// 3 380 ms jump-to-ends. Neither cost was in the editing widget's painter. Two
/// walks in `workbench-text` grew with the whole document rather than with the
/// range a caller actually asked about:
///
/// * `Coords::grapheme_index` walks clusters from offset 0 to the requested
///   scalar. `position_at` needed a *column*: the clusters between a line start
///   and the caret. Counting that as a difference of two absolute indices
///   walks the text before the line and discards it, and the editor panel calls
///   `position()` twice a frame (the status bar and the semantic tree), so one
///   keystroke paid four document-length walks.
/// * `layout::line_rows` re-wraps a whole line by slicing it to a `String` and
///   segmenting every cluster. `rows_between`, `advance` and `top` call it once
///   per line between the viewport top and the caret.
///
/// The column now uses the bounded `Coords::clusters_between`, which measures
/// only the range asked about. This probe keeps both forms side by side so the
/// regression cannot come back quietly: the unbounded walk must still be shown
/// to scale with document distance (that is the cost center, and it is why the
/// bounded form exists), and the bounded one must stay near-flat.
#[test]
#[ignore = "a measurement, not a check: cargo test --release --test ide_perf -- --ignored --nocapture"]
fn editor_column_cost_is_bounded_while_the_absolute_index_is_not() {
    use std::time::Instant;
    use theorem_workbench_text::layout::line_rows;
    use theorem_workbench_text::{EditSession, SessionConfig, Snap};

    let text = big_text(DECLARED.lines);
    let mut s = EditSession::new(&text, 1, SessionConfig::new("bench"));
    let (width, height) = (290usize, 50usize);
    s.set_viewport(width, height);
    let tab = s.config().tab_width;
    let coords = s.coords();
    let rope = s.rope();
    let lines = coords.line_count();

    let mut out = serde_json::Map::new();
    // (depth, unbounded walk for one column, bounded count, re-wrap to the caret)
    let mut samples: Vec<(f64, f64, f64, f64)> = Vec::new();
    for depth in [0.1f64, 0.25, 0.5, 0.75, 1.0] {
        // The fixture's trailing line is empty; stay on a content line so every
        // sample measures a real span, never the empty-range shortcut.
        let line = ((lines as f64 * depth) as usize).min(lines - 2);
        // A real column: the line start to the line end, so both forms count the
        // same non-empty span. A caret at the line start would make the range empty
        // and measure only the early return, not a column count.
        let (start, line_end) = coords.line_range(line).unwrap_or((0, 0));
        let end = coords.snap_grapheme(line_end, Snap::Backward);
        // The old column: a difference of two absolute indices, each walking
        // from offset 0. The new one: the range asked about, timed as a batch
        // of 1 000 so it reads above the clock's resolution instead of as a
        // rounded zero.
        const BATCH: usize = 1_000;
        let t = Instant::now();
        std::hint::black_box(coords.grapheme_index(end) - coords.grapheme_index(start));
        let unbounded = ms(t.elapsed());
        let t = Instant::now();
        for _ in 0..BATCH {
            std::hint::black_box(coords.clusters_between(start, end));
        }
        let bounded = ms(t.elapsed()) / BATCH as f64;
        // `reveal_at`'s worst span: re-wrap every line from the top of the
        // document to the caret. `rows_between` bounds this by the viewport
        // height and returns early, so it is the ceiling rather than the cost.
        let t = Instant::now();
        let mut rows = 0usize;
        for l in 0..=line {
            rows += line_rows(rope, l, width, tab).len();
        }
        let rewind = ms(t.elapsed());
        samples.push((depth, unbounded, bounded, rewind));
        out.insert(
            format!("line{line}"),
            json!({
                "depthFraction": depth,
                "columnByAbsoluteIndexMs": unbounded,
                "columnByBoundedCountUs": bounded * 1_000.0,
                "rewrapUpToCaretMs": rewind,
                "rowsRewrapped": rows,
            }),
        );
        eprintln!(
            "depth {depth:>4}: column by absolute index = {:>8.2} ms; bounded = {:>6.2} µs; re-wrap 0..{line} ({rows} rows) = {:>7.2} ms",
            unbounded,
            bounded * 1_000.0,
            rewind
        );
    }
    let v = Value::Object(out);
    println!("{}", serde_json::to_string_pretty(&v).expect("json"));

    let (Some(shallow), Some(deep)) = (samples.first(), samples.last()) else {
        panic!("no samples");
    };
    // The absolute-index form scales with distance from the top of the file.
    // That is the document-size problem the bounded count removed.
    assert!(
        deep.1 > shallow.1 * 4.0,
        "the absolute-index column should scale with document distance: \
         depth {:.0} cost {:.2} ms, depth {:.0} cost {:.2} ms",
        shallow.0,
        shallow.1,
        deep.0,
        deep.1
    );
    // The bounded form measures the same column and must not: at the deepest
    // sample it costs a fraction of the walk it replaced. Ten times is a
    // conservative floor against the orders of magnitude measured here, and still
    // catches the regression if a caller goes back to counting from offset 0.
    assert!(
        deep.2 * 10.0 < deep.1,
        "the bounded column should be materially cheaper than the absolute \
         index at the same depth: bounded {:.3} ms vs unbounded {:.2} ms at depth {:.0}",
        deep.2,
        deep.1,
        deep.0
    );
    assert!(
        deep.2 < 1.0,
        "one bounded column count at the end of a 10 000-line document should \
         cost under a millisecond, not {:.3} ms",
        deep.2
    );
}
