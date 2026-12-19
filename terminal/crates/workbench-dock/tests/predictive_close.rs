//! A35 / T05a predictive tab-close, stationary-pointer latch, vertical tab rail,
//! MRU surviving-peer activation, and safe last-tab parking tests.

mod common;
use common::*;
use ratatui::layout::Rect;
use theorem_workbench_dock::*;

fn tab_with_title(id: &str, title: &str) -> Tab {
    Tab::new(id, PanelKind::new("document", 1), title)
}

#[test]
fn stationary_pointer_middle_closes_keep_next_close_cell_under_pointer() {
    let cfg = DockConfig {
        pane_controls: true,
        ..Default::default()
    };
    let (mut d, r) = Dock::from_preset(cfg, Preset::Minimal);
    // 8 tabs with varied label widths and a dirty neighbor ("dirty.md").
    let specs = [
        ("t0", "dirty.md"),
        ("t1", "alpha-long-file.md"),
        ("t2", "b.md"),
        ("t3", "gamma-notes.md"),
        ("t4", "d.md"),
        ("t5", "epsilon.md"),
        ("t6", "zeta.md"),
        ("t7", "eta.md"),
    ];
    for (id, title) in specs {
        d.open_panel(tab_with_title(id, title), OpenAt::Group(r.main))
            .unwrap();
    }
    // Keep t0 active so middle closes happen on unfocused clean tabs.
    d.focus_panel(&pid("t0")).unwrap();

    let viewport = area(180, 40);
    let f0 = d.solve(viewport, m());
    let g0 = f0.group(r.main).unwrap();
    let controls_before = g0.controls.clone();
    let t1_close = g0.tabs[1].close;
    let (px, py) = (t1_close.x, t1_close.y);

    // First stationary click closes t1 ("alpha-long-file.md").
    assert_eq!(
        f0.hit_test(px, py),
        Hit::TabClose {
            group: r.main,
            panel: pid("t1")
        }
    );
    assert_eq!(
        d.close_tab_at_pointer(&pid("t1"), &f0, px, py),
        Ok(CloseTabOutcome::TabClosed)
    );
    // Dirty neighbor t0 remains active and untouched.
    assert_eq!(d.group(r.main).unwrap().active().unwrap().panel, pid("t0"));

    // Without moving the pointer, t2's close cell MUST sit at (px, py) and
    // PaneControls MUST NOT shift under (px, py).
    let f1 = d.solve(viewport, m());
    let g1 = f1.group(r.main).unwrap();
    assert_eq!(g1.controls, controls_before);
    assert_eq!(
        f1.hit_test(px, py),
        Hit::TabClose {
            group: r.main,
            panel: pid("t2")
        },
        "surviving next tab t2 must keep its close cell at stationary pointer x={px}"
    );
    assert!(g1.tabs.iter().all(|t| t.rect.right() <= g1.tab_strip.right()));

    // Second stationary click closes t2; t3's close cell stays at (px, py).
    assert_eq!(
        d.close_tab_at_pointer(&pid("t2"), &f1, px, py),
        Ok(CloseTabOutcome::TabClosed)
    );
    let f2 = d.solve(viewport, m());
    assert_eq!(
        f2.hit_test(px, py),
        Hit::TabClose {
            group: r.main,
            panel: pid("t3")
        },
        "surviving next tab t3 must keep its close cell at stationary pointer x={px}"
    );

    // Moving the pointer out of the tab strip clears the latch and reflows normally.
    assert!(d.on_pointer_move(px, py + 5));
    assert!(d.close_latch().is_none());
    let f_reflow = d.solve(viewport, m());
    let t3_natural_w = "gamma-notes.md".len() as u16 + 4;
    let t3_frame = f_reflow
        .group(r.main)
        .unwrap()
        .tabs
        .iter()
        .find(|t| t.panel == pid("t3"))
        .unwrap();
    assert_eq!(t3_frame.rect.width, t3_natural_w);
}

#[test]
fn stationary_pointer_end_of_strip_close_goes_inert_even_when_scrolled() {
    let cfg = DockConfig {
        pane_controls: true,
        ..Default::default()
    };
    let (mut d, r) = Dock::from_preset(cfg, Preset::Minimal);
    for i in 0..8 {
        d.open_panel(
            tab_with_title(&format!("tab-{i}"), &format!("document-{i}.md")),
            OpenAt::Group(r.main),
        )
        .unwrap();
    }
    // Narrow enough that the strip scrolls (tabs_before > 0) with tab-7 at the end.
    let viewport = area(80, 24);
    let f0 = d.solve(viewport, m());
    let g0 = f0.group(r.main).unwrap();
    assert!(g0.tabs_before > 0, "strip must scroll at 80 cols with 8 tabs");
    let last_tab = g0.tabs.last().unwrap();
    assert_eq!(last_tab.panel, pid("tab-7"));
    let (px, py) = (last_tab.close.x, last_tab.close.y);

    // Close the rightmost tab at (px, py).
    assert_eq!(
        d.close_tab_at_pointer(&pid("tab-7"), &f0, px, py),
        Ok(CloseTabOutcome::TabClosed)
    );

    // Old pointer cell (px, py) MUST be inert empty TabStrip space: neither an
    // earlier tab's close button nor a PaneControl shifts under (px, py).
    let f1 = d.solve(viewport, m());
    assert_eq!(
        f1.hit_test(px, py),
        Hit::TabStrip { group: r.main },
        "end-of-strip close must leave pointer cell inert"
    );

    // Deliberate resize (80 -> 180 -> 80) clears the latch and reflows normally.
    let wide = area(180, 48);
    let f_wide = d.solve(wide, m());
    let g_wide = f_wide.group(r.main).unwrap();
    assert_eq!(g_wide.tabs_before, 0, "deliberate resize to 180 reflows all tabs");
    assert_eq!(g_wide.tabs.len(), 7);
    assert!(
        g_wide.tabs.iter().all(|t| t.rect.width <= cfg.max_tab_cells),
        "every tab stays bounded by max_tab_cells"
    );
}

#[test]
fn eight_tabs_to_one_and_resize_80_180_80_keeps_label_bounded_and_safe_last_close() {
    let cfg = DockConfig::default();
    let (mut d, r) = Dock::from_preset(cfg, Preset::Minimal);
    for i in 0..8 {
        d.open_panel(
            tab_with_title(
                &format!("p{i}"),
                &format!("very-long-experiment-orbit-notes-file-{i}.md"),
            ),
            OpenAt::Group(r.main),
        )
        .unwrap();
    }

    // Visit order: p0 -> p5 -> p2 -> p7 (active = p7).
    d.focus_panel(&pid("p0")).unwrap();
    d.focus_panel(&pid("p5")).unwrap();
    d.focus_panel(&pid("p2")).unwrap();
    d.focus_panel(&pid("p7")).unwrap();

    // Closing active p7 selects MRU peer p2.
    assert_eq!(d.close_tab_or_park(&pid("p7")), Ok(CloseTabOutcome::TabClosed));
    assert_eq!(d.group(r.main).unwrap().active().unwrap().panel, pid("p2"));

    // Closing unfocused p6 keeps active p2 unchanged.
    assert_eq!(d.close_tab_or_park(&pid("p6")), Ok(CloseTabOutcome::TabClosed));
    assert_eq!(d.group(r.main).unwrap().active().unwrap().panel, pid("p2"));

    // Reduce to 1 tab (p0).
    for id in ["p2", "p5", "p4", "p3", "p1"] {
        assert_eq!(d.close_tab_or_park(&pid(id)), Ok(CloseTabOutcome::TabClosed));
    }
    assert_eq!(d.group(r.main).unwrap().tabs().len(), 1);
    assert_eq!(d.group(r.main).unwrap().active().unwrap().panel, pid("p0"));

    // Resize 80 -> 180 -> 80: single remaining tab stays bounded by max_tab_cells
    // and leaves unused space free.
    for cols in [80u16, 180, 80] {
        let f = d.solve(area(cols, 24), m());
        let g = f.group(r.main).unwrap();
        assert_eq!(g.tabs.len(), 1);
        let sole = &g.tabs[0];
        assert!(
            sole.rect.width <= cfg.max_tab_cells,
            "at {cols} cols sole tab width {} exceeded budget {}",
            sole.rect.width,
            cfg.max_tab_cells
        );
        assert!(
            sole.rect.right() < g.tab_strip.right(),
            "unused strip space must remain free at {cols} cols"
        );
        assert_eq!(
            f.hit_test(sole.close.x, sole.close.y),
            Hit::TabClose {
                group: r.main,
                panel: pid("p0")
            }
        );
    }

    // Closing the very last tab parks the group empty safely instead of erroring.
    assert_eq!(
        d.close_tab_or_park(&pid("p0")),
        Ok(CloseTabOutcome::ParkedEmpty(r.main))
    );
    assert!(d.group(r.main).unwrap().tabs().is_empty());
}

#[test]
fn vertical_tab_rail_supports_stationary_close_inert_end_and_bounded_width() {
    let cfg = DockConfig::default();
    let (mut d, r) = Dock::from_preset(cfg, Preset::Minimal);
    for i in 0..8 {
        d.open_panel(
            tab_with_title(&format!("v{i}"), &format!("vertical-tab-with-long-name-{i}.md")),
            OpenAt::Group(r.main),
        )
        .unwrap();
    }
    d.focus_panel(&pid("v0")).unwrap();

    // Wide rail (width 60 > max_tab_cells 24): each tab row stays bounded to 24 cells.
    let rail = Rect::new(0, 0, 60, 8);
    let vf0 = d.solve_vertical_rail(r.main, rail).unwrap();
    assert_eq!(vf0.tabs.len(), 8);
    assert!(vf0.tabs.iter().all(|t| t.rect.width <= cfg.max_tab_cells));

    // Stationary pointer close on middle row v1 -> v2 slides up into exact (px, py).
    let (px, py) = (vf0.tabs[1].close.x, vf0.tabs[1].close.y);
    assert_eq!(
        d.close_tab_at_vertical_pointer(r.main, rail, px, py),
        Some(Ok(CloseTabOutcome::TabClosed))
    );
    let vf1 = d.solve_vertical_rail(r.main, rail).unwrap();
    assert_eq!(
        vf1.hit_test(px, py),
        Hit::TabClose {
            group: r.main,
            panel: pid("v2")
        }
    );

    // Close again without moving pointer -> v3 slides into (px, py).
    assert_eq!(
        d.close_tab_at_vertical_pointer(r.main, rail, px, py),
        Some(Ok(CloseTabOutcome::TabClosed))
    );
    let vf2 = d.solve_vertical_rail(r.main, rail).unwrap();
    assert_eq!(
        vf2.hit_test(px, py),
        Hit::TabClose {
            group: r.main,
            panel: pid("v3")
        }
    );

    // Pointer leaves rail -> latch clears.
    assert!(d.on_pointer_move(rail.right() + 5, py));

    // Close the bottom (last) tab v7 in a scrolled 4-row vertical rail -> bottom row goes inert.
    d.focus_panel(&pid("v7")).unwrap();
    let short_rail = Rect::new(0, 0, 24, 4);
    let sv0 = d.solve_vertical_rail(r.main, short_rail).unwrap();
    assert!(sv0.tabs_before > 0);
    let last = sv0.tabs.last().unwrap();
    assert_eq!(last.panel, pid("v7"));
    let (ex, ey) = (last.close.x, last.close.y);
    assert_eq!(
        d.close_tab_at_vertical_pointer(r.main, short_rail, ex, ey),
        Some(Ok(CloseTabOutcome::TabClosed))
    );
    let sv1 = d.solve_vertical_rail(r.main, short_rail).unwrap();
    assert_eq!(
        sv1.hit_test(ex, ey),
        Hit::TabStrip { group: r.main },
        "closing bottom tab of scrolled vertical rail must leave cell inert"
    );
}

#[test]
fn programmatic_close_clears_active_pointer_close_latch() {
    let (mut d, r) = Dock::from_preset(DockConfig::default(), Preset::Minimal);
    for i in 0..4 {
        d.open_panel(
            tab_with_title(&format!("p{i}"), &format!("note-{i}.md")),
            OpenAt::Group(r.main),
        )
        .unwrap();
    }
    d.focus_panel(&pid("p0")).unwrap();
    let f0 = d.solve(area(120, 36), m());
    let close1 = f0.group(r.main).unwrap().tabs[1].close;
    assert_eq!(
        d.close_tab_at_pointer(&pid("p1"), &f0, close1.x, close1.y),
        Ok(CloseTabOutcome::TabClosed)
    );
    assert!(d.close_latch().is_some());

    // A programmatic/background close in the same group must clear the pointer
    // latch rather than leaving pinned_next pointing at the deleted tab.
    assert_eq!(
        d.close_tab_or_park(&pid("p2")),
        Ok(CloseTabOutcome::TabClosed)
    );
    assert!(
        d.close_latch().is_none(),
        "programmatic close must clear any stale pointer close latch"
    );
}

#[test]
fn layout_and_tab_mutations_clear_active_close_latch() {
    let (mut d, r) = Dock::from_preset(DockConfig::default(), Preset::Default);
    for i in 0..5 {
        d.open_panel(
            tab_with_title(&format!("m{i}"), &format!("main-{i}.md")),
            OpenAt::Group(r.main),
        )
        .unwrap();
    }
    d.open_panel(tab_with_title("t0", "tool.md"), OpenAt::Group(r.tools))
        .unwrap();
    d.focus_panel(&pid("m0")).unwrap();
    let vp = area(160, 40);

    let arm = |dock: &mut Dock| {
        let f = dock.solve(vp, m());
        let g = f.group(r.main).unwrap();
        let tab = g.tabs.last().unwrap();
        dock.latch_close_for_pointer(r.main, &tab.panel, &f, tab.close.x, tab.close.y);
        assert!(dock.close_latch().is_some());
    };

    arm(&mut d);
    d.reorder_tab(&pid("m1"), 0).unwrap();
    assert!(d.close_latch().is_none(), "reorder_tab clears close_latch");

    arm(&mut d);
    d.maximize(r.main).unwrap();
    assert!(d.close_latch().is_none(), "maximize clears close_latch");

    arm(&mut d);
    assert!(d.unmaximize());
    assert!(d.close_latch().is_none(), "unmaximize clears close_latch");

    arm(&mut d);
    let _ = d.focus_direction(NavDirection::Right, vp, m()).unwrap();
    assert!(d.close_latch().is_none(), "focus_direction clears close_latch");

    d.focus_panel(&pid("m0")).unwrap();
    arm(&mut d);
    let f = d.solve(vp, m());
    let split_path = f.splitters[0].path.clone();
    d.resize_split(&split_path, 2, vp, m()).unwrap();
    assert!(d.close_latch().is_none(), "resize_split clears close_latch");

    arm(&mut d);
    d.move_tab(&pid("m2"), r.tools, None).unwrap();
    assert!(d.close_latch().is_none(), "move_tab clears close_latch");

    // What moves the strips without touching a tab.
    arm(&mut d);
    d.hide_group(r.tools).unwrap();
    assert!(d.close_latch().is_none(), "hide_group clears close_latch");
    arm(&mut d);
    d.hide_group(r.tools).unwrap();
    assert!(d.close_latch().is_some(), "it is hidden already");
    d.show_group(r.tools).unwrap();
    assert!(d.close_latch().is_none(), "show_group clears close_latch");
    arm(&mut d);
    d.open_drawer(r.tools).unwrap();
    assert!(d.close_latch().is_none(), "open_drawer clears close_latch");
    arm(&mut d);
    d.close_drawer();
    assert!(d.close_latch().is_none(), "close_drawer clears close_latch");
    arm(&mut d);
    let cfg = DockConfig::default();
    d.set_chrome(cfg.gutter_cols, cfg.gutter_rows, cfg.pane_controls);
    assert!(d.close_latch().is_some(), "the same chrome moves nothing");
    d.set_chrome(cfg.gutter_cols + 1, cfg.gutter_rows, cfg.pane_controls);
    assert!(d.close_latch().is_none(), "set_chrome clears close_latch");
    arm(&mut d);
    d.split_empty(r.main, NavDirection::Down, None).unwrap();
    assert!(d.close_latch().is_none(), "split_empty clears close_latch");
}
