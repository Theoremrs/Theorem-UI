//! The immersive workspace's chrome: seams with no rows between stacked panes,
//! and pane controls at the end of each strip.
mod common;
use common::*;
use ratatui::layout::Direction;
use theorem_workbench_dock::*;

/// Agent-centred, with the tools column split into two stacked panes.
fn immersive_dock() -> (Dock, Regions, GroupId) {
    let (mut d, r) = Dock::from_preset(DockConfig::default(), Preset::AgentCentered);
    d.set_chrome(1, 0, true);
    d.open_panel(tab("theo"), OpenAt::Group(r.main)).unwrap();
    d.open_panel(tab("shell"), OpenAt::Group(r.tools)).unwrap();
    let below = d
        .split_empty(r.tools, NavDirection::Down, Some(Role::Tools))
        .unwrap();
    d.open_panel(tab("logs"), OpenAt::Group(below)).unwrap();
    (d, r, below)
}

#[test]
fn stacked_panes_meet_with_no_row_between_them() {
    let (d, r, below) = immersive_dock();
    let f = d.solve(area(160, 40), m());
    assert_eq!(f.presentation, Presentation::Tiled);
    let upper = f.group(r.tools).unwrap().rect;
    let lower = f.group(below).unwrap().rect;
    assert_eq!(
        upper.bottom(),
        lower.y,
        "no gutter row between stacked panes"
    );
    assert_eq!(upper.height + lower.height, 40);
    // Side by side still keeps its one-column seam.
    let main = f.group(r.main).unwrap().rect;
    assert_eq!(main.right() + 1, upper.x);
    assert_exact_tiling(&f);
}

#[test]
fn a_seam_with_no_cells_has_no_cell_hit_region() {
    let (d, _, _) = immersive_dock();
    let f = d.solve(area(160, 40), m());
    let stacked = f
        .splitters
        .iter()
        .find(|s| s.direction == Direction::Vertical)
        .expect("the tools column is split");
    assert_eq!(stacked.rect.height, 0);
    assert_eq!(stacked.hit, ratatui::layout::Rect::ZERO);
    // The cells at the seam belong to the panes on either side of it.
    let y = stacked.rect.y;
    let x = stacked.rect.x + 2;
    assert!(matches!(
        f.hit_test(x, y),
        Hit::TabStrip { .. } | Hit::Tab { .. }
    ));
    assert!(matches!(f.hit_test(x, y - 1), Hit::Body { .. }));
}

#[test]
fn every_strip_ends_in_its_pane_controls() {
    let (d, r, _) = immersive_dock();
    let f = d.solve(area(160, 40), m());
    for g in &f.groups {
        let controls: Vec<PaneControl> = g.controls.iter().map(|c| c.control).collect();
        assert_eq!(controls, PaneControl::ALL, "group {:?}", g.id);
        let last = g.controls.last().unwrap().rect;
        assert_eq!(
            last.right() + 1,
            g.tab_strip.right(),
            "one cell after the last control"
        );
        // No tab reaches into the controls.
        let first = g.controls[0].rect.x;
        assert!(g.tabs.iter().all(|t| t.rect.right() < first));
        for c in &g.controls {
            assert_eq!(
                f.hit_test(c.rect.x, c.rect.y),
                Hit::Control {
                    group: g.id,
                    control: c.control
                }
            );
            // The cell before each control is the strip's, not the control's.
            assert_eq!(
                f.hit_test(c.rect.x - 1, c.rect.y),
                Hit::TabStrip { group: g.id }
            );
        }
    }
    // A maximized group keeps its controls (Maximize restores it).
    let mut d = d;
    d.maximize(r.main).unwrap();
    let f = d.solve(area(160, 40), m());
    assert_eq!(f.groups[0].controls.len(), 3);
}

#[test]
fn a_strip_too_narrow_for_controls_keeps_its_tabs() {
    let (mut d, r, _) = immersive_dock();
    d.set_chrome(1, 0, true);
    let f = d.solve(area(160, 40), m());
    let g = f.group(r.main).unwrap();
    let narrow = Dock::from_preset(*d.config(), Preset::Minimal).0;
    let f2 = narrow.solve(area(12, 10), m());
    assert!(
        f2.groups[0].controls.is_empty(),
        "12 cells: no room for controls"
    );
    assert!(!g.controls.is_empty());
}

#[test]
fn chrome_off_is_the_classic_dock() {
    let (mut d, r, below) = immersive_dock();
    d.set_chrome(1, 1, false);
    let f = d.solve(area(160, 40), m());
    assert!(f.groups.iter().all(|g| g.controls.is_empty()));
    let upper = f.group(r.tools).unwrap().rect;
    let lower = f.group(below).unwrap().rect;
    assert_eq!(upper.bottom() + GUTTER, lower.y);
    assert_exact_tiling(&f);
}
