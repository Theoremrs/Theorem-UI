//! Geometry: the dock solved in terminal cells, and hit testing on the result.
//!
//! `Dock::solve` is a pure function of the dock, the area and the cell metrics.
//! Collapsing never edits the dock, so growing the area back restores the
//! arrangement exactly.

use std::collections::BTreeSet;

use ratatui::layout::{Direction, Rect};
use unicode_width::UnicodeWidthStr;

use crate::dock::{CloseLatch, Dock};
use crate::types::{CellMetrics, GroupId, PanelId, Role};
use theorem_workbench_layout::Node;

/// Default thickness of a splitter gutter, in cells, along its split's axis.
/// `DockConfig::gutter_cols` and `gutter_rows` set the thickness a dock uses.
pub const GUTTER: u16 = 1;

/// A control at the end of a group's strip that acts on the whole group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PaneControl {
    SplitRight,
    SplitDown,
    /// Maximize, or restore when the group is already maximized.
    Maximize,
}

impl PaneControl {
    pub const ALL: [Self; 3] = [Self::SplitRight, Self::SplitDown, Self::Maximize];

    /// Stable wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SplitRight => "splitRight",
            Self::SplitDown => "splitDown",
            Self::Maximize => "maximize",
        }
    }
}

/// One pane control's cell in a strip.
#[derive(Debug, Clone, PartialEq)]
pub struct ControlFrame {
    pub control: PaneControl,
    pub rect: Rect,
}

/// Cells the pane controls take at the end of a strip: a space before each
/// one-cell control and one after the last.
const CONTROLS_CELLS: u16 = 2 * PaneControl::ALL.len() as u16 + 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Presentation {
    /// Every visible group has its own rectangle.
    Tiled,
    /// The regions do not fit: one group is shown, all tabs preserved.
    Principal,
    /// One group is maximized.
    Maximized,
}

/// Why a group has no rectangle in this frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Suppressed {
    Hidden,
    /// Behind the principal group because the regions do not fit.
    Collapsed,
    /// Behind the maximized group.
    Maximized,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TabFrame {
    pub panel: PanelId,
    pub rect: Rect,
    /// The close control, a single cell inside `rect` (empty when no room).
    pub close: Rect,
    pub active: bool,
    pub unavailable: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GroupFrame {
    pub id: GroupId,
    pub role: Role,
    pub rect: Rect,
    pub tab_strip: Rect,
    pub body: Rect,
    /// Tabs that fit in the strip, in order. The active tab is always listed.
    pub tabs: Vec<TabFrame>,
    pub tabs_before: usize,
    pub tabs_after: usize,
    pub active: Option<PanelId>,
    pub focused: bool,
    /// A drawer drawn over the content; hit tests reach it first.
    pub overlay: bool,
    /// The pane controls at the end of the strip, when configured and room allows.
    pub controls: Vec<ControlFrame>,
    /// The column where the strip's room for tabs ends: before its pane
    /// controls, and before the host's own buttons in the corner.
    pub tabs_end: u16,
}

/// Where the host's own buttons are: the top right corner of the area, and
/// how many cells they reach in from it.
#[derive(Clone, Copy)]
struct Corner {
    at: (u16, u16),
    cells: u16,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SplitterFrame {
    /// Root-to-node path: false is the first child, true the second.
    pub path: Vec<bool>,
    /// Direction of the split (Horizontal puts the children side by side).
    pub direction: Direction,
    /// The gutter itself.
    pub rect: Rect,
    /// The pointer target: the gutter widened to the configured hit size.
    pub hit: Rect,
    /// Area of the whole split node.
    pub area: Rect,
    pub first_len: u16,
    /// Cells shared by the two children (area extent minus the gutter).
    pub available: u16,
    pub min_first: u16,
    pub min_second: u16,
}

/// A Files group that has collapsed. `rect` is where it draws when `open`.
#[derive(Debug, Clone, PartialEq)]
pub struct DrawerFrame {
    pub group: GroupId,
    pub rect: Rect,
    pub open: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SolvedFrame {
    pub area: Rect,
    pub presentation: Presentation,
    pub groups: Vec<GroupFrame>,
    pub splitters: Vec<SplitterFrame>,
    pub drawers: Vec<DrawerFrame>,
    pub suppressed: Vec<(GroupId, Suppressed)>,
    pub focused: Option<GroupId>,
}

/// What lies under a cell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Hit {
    TabClose {
        group: GroupId,
        panel: PanelId,
    },
    Tab {
        group: GroupId,
        panel: PanelId,
    },
    TabStrip {
        group: GroupId,
    },
    Control {
        group: GroupId,
        control: PaneControl,
    },
    Body {
        group: GroupId,
    },
    Splitter {
        path: Vec<bool>,
    },
    Outside,
}

/// A vertical tab rail solved in terminal cells (T05a, A35).
#[derive(Debug, Clone, PartialEq)]
pub struct VerticalRailFrame {
    pub group: GroupId,
    pub rail: Rect,
    pub tabs: Vec<TabFrame>,
    pub tabs_before: usize,
    pub tabs_after: usize,
    pub active: Option<PanelId>,
}

impl VerticalRailFrame {
    /// What lies under cell `(x, y)` in this vertical rail.
    pub fn hit_test(&self, x: u16, y: u16) -> Hit {
        if !has(self.rail, x, y) {
            return Hit::Outside;
        }
        for t in &self.tabs {
            if has(t.close, x, y) {
                return Hit::TabClose {
                    group: self.group,
                    panel: t.panel.clone(),
                };
            }
            if has(t.rect, x, y) {
                return Hit::Tab {
                    group: self.group,
                    panel: t.panel.clone(),
                };
            }
        }
        Hit::TabStrip { group: self.group }
    }
}

impl SolvedFrame {
    pub fn group(&self, id: GroupId) -> Option<&GroupFrame> {
        self.groups.iter().find(|g| g.id == id)
    }

    /// What is at column `x`, row `y`. An open drawer is on top, then the
    /// gutters, then group contents, then the wider splitter hit regions.
    pub fn hit_test(&self, x: u16, y: u16) -> Hit {
        if let Some(g) = self
            .groups
            .iter()
            .rev()
            .find(|g| g.overlay && has(g.rect, x, y))
        {
            return hit_group(g, x, y);
        }
        if let Some(s) = self.splitters.iter().find(|s| has(s.rect, x, y)) {
            return Hit::Splitter {
                path: s.path.clone(),
            };
        }
        if let Some(g) = self.groups.iter().rev().find(|g| has(g.rect, x, y)) {
            return hit_group(g, x, y);
        }
        if let Some(s) = self.splitters.iter().find(|s| has(s.hit, x, y)) {
            return Hit::Splitter {
                path: s.path.clone(),
            };
        }
        Hit::Outside
    }
}

fn has(r: Rect, x: u16, y: u16) -> bool {
    x >= r.x && y >= r.y && x < r.right() && y < r.bottom()
}

fn hit_group(g: &GroupFrame, x: u16, y: u16) -> Hit {
    if has(g.tab_strip, x, y) {
        if let Some(c) = g.controls.iter().find(|c| has(c.rect, x, y)) {
            return Hit::Control {
                group: g.id,
                control: c.control,
            };
        }
        for t in &g.tabs {
            if has(t.close, x, y) {
                return Hit::TabClose {
                    group: g.id,
                    panel: t.panel.clone(),
                };
            }
            if has(t.rect, x, y) {
                return Hit::Tab {
                    group: g.id,
                    panel: t.panel.clone(),
                };
            }
        }
        return Hit::TabStrip { group: g.id };
    }
    Hit::Body { group: g.id }
}

impl Dock {
    /// Solve the dock into `area` (terminal cells) using `metrics` to turn the
    /// configured pixel targets into cells.
    pub fn solve(&self, area: Rect, metrics: CellMetrics) -> SolvedFrame {
        let m = metrics.sane();
        let mut frame = SolvedFrame {
            area,
            presentation: Presentation::Tiled,
            groups: Vec::new(),
            splitters: Vec::new(),
            drawers: Vec::new(),
            suppressed: Vec::new(),
            focused: None,
        };
        let focus = self.layout.focused();
        let corner = Corner {
            at: (area.right(), area.y),
            cells: if self.cfg.corner_px > 0.0 {
                m.cols_ceil(self.cfg.corner_px)
            } else {
                0
            },
        };
        let hidden: BTreeSet<GroupId> = self
            .groups
            .iter()
            .filter(|(_, g)| g.hidden)
            .map(|(id, _)| *id)
            .collect();

        // Maximized: one group takes everything.
        if let Some(max) = self.maximized.filter(|g| !hidden.contains(g)) {
            frame.presentation = Presentation::Maximized;
            frame
                .groups
                .push(self.group_frame(max, area, focus, corner, false));
            for id in self.layout.pane_ids() {
                if id != max {
                    let why = if hidden.contains(&id) {
                        Suppressed::Hidden
                    } else {
                        Suppressed::Maximized
                    };
                    frame.suppressed.push((id, why));
                }
            }
            frame.focused = (max == focus).then_some(max);
            return frame;
        }

        // A tool group with no tabs that nobody asked for takes no room: the
        // main pane keeps the width. Only when something else is left to show.
        let unasked: Vec<GroupId> = self
            .groups
            .iter()
            .filter(|(id, g)| {
                g.role == Role::Tools && g.tabs.is_empty() && !g.keep_empty && !hidden.contains(id)
            })
            .map(|(id, _)| *id)
            .collect();
        let others_shown = self
            .groups
            .keys()
            .any(|id| !hidden.contains(id) && !unasked.contains(id));
        let mut excluded = hidden.clone();
        if others_shown {
            excluded.extend(unasked.iter().copied());
        }
        let mut ctx = Ctx {
            dock: self,
            m,
            excluded,
        };
        let mut collapsed_files: Vec<GroupId> = Vec::new();
        if !ctx.fits(area) {
            // Files collapses first, if anything else is left to show.
            let files: Vec<GroupId> = self
                .layout
                .pane_ids()
                .into_iter()
                .filter(|id| ctx.visible(*id) && self.groups[id].role == Role::Files)
                .collect();
            let others = self
                .layout
                .pane_ids()
                .into_iter()
                .any(|id| ctx.visible(id) && self.groups[&id].role != Role::Files);
            if !files.is_empty() && others {
                for id in &files {
                    ctx.excluded.insert(*id);
                }
                collapsed_files = files;
            }
        }

        if ctx.fits(area) {
            let mut placed = Vec::new();
            ctx.place(
                self.layout.root(),
                area,
                &mut Vec::new(),
                &mut placed,
                &mut frame.splitters,
            );
            for (id, rect) in placed {
                frame
                    .groups
                    .push(self.group_frame(id, rect, focus, corner, false));
            }
        } else {
            // One principal panel at a time; the others keep their tabs.
            frame.presentation = Presentation::Principal;
            let order = self.layout.pane_ids();
            let live: Vec<GroupId> = order
                .iter()
                .copied()
                .filter(|id| ctx.visible(*id))
                .collect();
            let shown = if live.contains(&focus) {
                Some(focus)
            } else {
                live.iter()
                    .copied()
                    .find(|id| self.groups[id].role == Role::Main)
                    .or_else(|| live.first().copied())
            };
            if let Some(id) = shown {
                frame
                    .groups
                    .push(self.group_frame(id, area, focus, corner, false));
            }
            for id in live {
                if Some(id) != shown {
                    frame.suppressed.push((id, Suppressed::Collapsed));
                }
            }
        }

        for id in self.layout.pane_ids() {
            if hidden.contains(&id) || (others_shown && unasked.contains(&id)) {
                frame.suppressed.push((id, Suppressed::Hidden));
            }
        }

        for id in collapsed_files {
            let width = m.cols_round(self.groups[&id].pinned_px.unwrap_or(self.cfg.files_px));
            let rect = Rect::new(area.x, area.y, width.min(area.width), area.height);
            let open = self.drawer == Some(id);
            frame.drawers.push(DrawerFrame {
                group: id,
                rect,
                open,
            });
            if open {
                frame
                    .groups
                    .push(self.group_frame(id, rect, focus, corner, true));
            }
        }

        frame.focused = frame
            .groups
            .iter()
            .rev()
            .find(|g| g.id == focus)
            .map(|g| g.id);
        frame
    }

    fn group_frame(
        &self,
        id: GroupId,
        rect: Rect,
        focus: GroupId,
        corner: Corner,
        overlay: bool,
    ) -> GroupFrame {
        let group = &self.groups[&id];
        let strip_h = rect.height.min(1);
        let tab_strip = Rect::new(rect.x, rect.y, rect.width, strip_h);
        let body = Rect::new(rect.x, rect.y + strip_h, rect.width, rect.height - strip_h);
        let room = self.cfg.pane_controls && tab_strip.width >= CONTROLS_CELLS + 8;
        let controls = if room {
            PaneControl::ALL
                .iter()
                .enumerate()
                .map(|(i, control)| ControlFrame {
                    control: *control,
                    rect: Rect::new(
                        tab_strip.right() - CONTROLS_CELLS + 1 + 2 * i as u16,
                        tab_strip.y,
                        1,
                        1,
                    ),
                })
                .collect()
        } else {
            Vec::new()
        };
        let controls_cells = if room { CONTROLS_CELLS } else { 0 };
        let kept = if corner.cells > 0 && (rect.right(), rect.y) == corner.at {
            // A strip too short for both keeps the width of a short tab: the
            // buttons cover what is past it.
            corner
                .cells
                .min(tab_strip.width.saturating_sub(8))
                .max(controls_cells)
        } else {
            controls_cells
        };
        let tabs_area = Rect {
            width: tab_strip.width - kept,
            ..tab_strip
        };
        let latch = self
            .close_latch
            .as_ref()
            .filter(|l| l.group == id && !l.vertical && l.strip == tab_strip);
        let (tabs, before, after) = layout_tabs(group, tabs_area, self.cfg.max_tab_cells, latch);
        GroupFrame {
            id,
            role: group.role,
            rect,
            tab_strip,
            body,
            tabs,
            tabs_before: before,
            tabs_after: after,
            active: group.active.map(|i| group.tabs[i].panel.clone()),
            focused: id == focus,
            overlay,
            controls,
            tabs_end: tabs_area.right(),
        }
    }

    /// Solve a vertical tab rail for `group_id` inside `rail`, bounding each tab
    /// width by `DockConfig::max_tab_cells` and honoring any active vertical
    /// stationary-pointer close latch (T05a, A35).
    pub fn solve_vertical_rail(
        &self,
        group_id: GroupId,
        rail: Rect,
    ) -> Option<VerticalRailFrame> {
        let group = self.groups.get(&group_id)?;
        let latch = self
            .close_latch
            .as_ref()
            .filter(|l| l.group == group_id && l.vertical && l.strip == rail);
        let (tabs, before, after) =
            layout_vertical_tabs(group, rail, self.cfg.max_tab_cells, latch);
        Some(VerticalRailFrame {
            group: group_id,
            rail,
            tabs,
            tabs_before: before,
            tabs_after: after,
            active: group.active.map(|i| group.tabs[i].panel.clone()),
        })
    }
}

/// Lay tabs left to right in the strip. Each tab is a space, the title, a
/// space, a close cell and a space. When they do not all fit, the window slides
/// so the active tab is shown. When a stationary-pointer [`CloseLatch`] is
/// active for this strip, the surviving next tab keeps its close cell under the
/// pointer, and an end-of-strip close leaves that cell inert.
fn layout_tabs(
    group: &crate::dock::Group,
    strip: Rect,
    max_cells: u16,
    latch: Option<&CloseLatch>,
) -> (Vec<TabFrame>, usize, usize) {
    if strip.width == 0 || strip.height == 0 || group.tabs.is_empty() {
        return (Vec::new(), 0, group.tabs.len());
    }
    let max_tab = max_cells.max(4);
    let widths: Vec<u16> = group
        .tabs
        .iter()
        .map(|t| {
            let w = UnicodeWidthStr::width(t.title.as_str()).saturating_add(4);
            u16::try_from(w).unwrap_or(u16::MAX).min(max_tab)
        })
        .collect();
    let active = group.active.unwrap_or(0);
    let start = if let Some(l) = latch {
        l.scroll_start.min(group.tabs.len().saturating_sub(1))
    } else {
        let mut s = 0;
        while s < active
            && widths[s..=active]
                .iter()
                .map(|w| u32::from(*w))
                .sum::<u32>()
                > u32::from(strip.width)
        {
            s += 1;
        }
        s
    };
    let right_limit = latch
        .and_then(|l| l.inert_from_x)
        .map_or(strip.right(), |inert| inert.min(strip.right()));
    let mut tabs = Vec::new();
    let mut x = strip.x;
    let mut end = start;
    for (i, tab) in group.tabs.iter().enumerate().skip(start) {
        if x >= right_limit {
            break;
        }
        let room = right_limit - x;
        let mut w = widths[i];
        if let Some(l) = latch
            && l.pinned_next.as_ref() == Some(&tab.panel)
        {
            let target_right = l.pointer_x.saturating_add(2);
            if target_right >= x.saturating_add(3) && target_right <= right_limit {
                w = (target_right - x).min(max_tab);
            }
        }
        let w = if i == active && w > room && latch.is_none() {
            room
        } else {
            w
        };
        if w > room || w == 0 {
            break;
        }
        let close = if w >= 3 {
            Rect::new(x + w - 2, strip.y, 1, 1)
        } else {
            Rect::ZERO
        };
        tabs.push(TabFrame {
            panel: tab.panel.clone(),
            rect: Rect::new(x, strip.y, w, 1),
            close,
            active: Some(i) == group.active,
            unavailable: tab.unavailable,
        });
        x += w;
        end = i + 1;
    }
    (tabs, start, group.tabs.len() - end)
}

/// Lay tabs top to bottom in a vertical rail, one row per tab, with each tab's
/// width bounded by `max_cells` and close cell aligned on a stable column.
fn layout_vertical_tabs(
    group: &crate::dock::Group,
    rail: Rect,
    max_cells: u16,
    latch: Option<&CloseLatch>,
) -> (Vec<TabFrame>, usize, usize) {
    if rail.width == 0 || rail.height == 0 || group.tabs.is_empty() {
        return (Vec::new(), 0, group.tabs.len());
    }
    let tab_w = rail.width.min(max_cells.max(4));
    let active = group.active.unwrap_or(0);
    let visible_rows = usize::from(rail.height);
    let start = if let Some(l) = latch {
        l.scroll_start.min(group.tabs.len().saturating_sub(1))
    } else if active >= visible_rows {
        active + 1 - visible_rows
    } else {
        0
    };
    let bottom_limit = latch
        .and_then(|l| l.inert_from_y)
        .map_or(rail.bottom(), |inert| inert.min(rail.bottom()));
    let mut tabs = Vec::new();
    let mut end = start;
    for (y, (i, tab)) in (rail.y..bottom_limit).zip(group.tabs.iter().enumerate().skip(start)) {
        let close = if tab_w >= 3 {
            Rect::new(rail.x + tab_w - 2, y, 1, 1)
        } else {
            Rect::ZERO
        };
        tabs.push(TabFrame {
            panel: tab.panel.clone(),
            rect: Rect::new(rail.x, y, tab_w, 1),
            close,
            active: Some(i) == group.active,
            unavailable: tab.unavailable,
        });
        end = i + 1;
    }
    (tabs, start, group.tabs.len() - end)
}

struct Ctx<'a> {
    dock: &'a Dock,
    m: CellMetrics,
    /// Groups that take no part in tiling (hidden, or collapsed to a drawer).
    excluded: BTreeSet<GroupId>,
}

impl Ctx<'_> {
    fn visible(&self, id: GroupId) -> bool {
        self.dock.groups.contains_key(&id) && !self.excluded.contains(&id)
    }

    fn any_visible(&self, node: &Node) -> bool {
        match node {
            Node::Pane(id) => self.visible(*id),
            Node::Split { first, second, .. } => {
                self.any_visible(first) || self.any_visible(second)
            }
        }
    }

    /// Smallest width of a group, in cells. `fit` asks what the group needs
    /// to be shown at its preferred size; otherwise it is the hard minimum
    /// enforced when resizing.
    fn min_width(&self, id: GroupId, fit: bool) -> u16 {
        let cfg = &self.dock.cfg;
        let g = &self.dock.groups[&id];
        let px = match g.role {
            Role::Files if fit => g
                .pinned_px
                .map_or(cfg.files_min_px, |p| p.max(cfg.files_min_px)),
            Role::Files => cfg.files_min_px,
            Role::Main => cfg.main_min_px,
            Role::Tools => cfg.tools_min_px,
        };
        self.m.cols_ceil(px)
    }

    fn min_extent(&self, node: &Node, horizontal: bool, fit: bool) -> u32 {
        match node {
            Node::Pane(id) if self.visible(*id) => {
                if horizontal {
                    u32::from(self.min_width(*id, fit))
                } else {
                    u32::from(self.dock.cfg.min_rows)
                }
            }
            Node::Pane(_) => 0,
            Node::Split {
                direction,
                first,
                second,
                ..
            } => {
                let (vf, vs) = (self.any_visible(first), self.any_visible(second));
                let a = self.min_extent(first, horizontal, fit);
                let b = self.min_extent(second, horizontal, fit);
                match (vf, vs) {
                    (true, true) if (*direction == Direction::Horizontal) == horizontal => {
                        a + u32::from(self.gutter(horizontal)) + b
                    }
                    (true, true) => a.max(b),
                    (true, false) => a,
                    (false, true) => b,
                    (false, false) => 0,
                }
            }
        }
    }

    fn fits(&self, area: Rect) -> bool {
        let root = self.dock.layout.root();
        self.any_visible(root)
            && self.min_extent(root, true, true) <= u32::from(area.width)
            && self.min_extent(root, false, true) <= u32::from(area.height)
    }

    /// Share `area` among the visible leaves of `node`. Children of a split
    /// get their cells and a gutter; the sum is exactly the area.
    fn place(
        &self,
        node: &Node,
        area: Rect,
        path: &mut Vec<bool>,
        groups: &mut Vec<(GroupId, Rect)>,
        splitters: &mut Vec<SplitterFrame>,
    ) {
        match node {
            Node::Pane(id) => {
                if self.visible(*id) {
                    groups.push((*id, area));
                }
            }
            Node::Split {
                direction,
                ratio,
                first,
                second,
            } => {
                let (vf, vs) = (self.any_visible(first), self.any_visible(second));
                if !(vf && vs) {
                    let only = if vf { first } else { second };
                    if vf || vs {
                        path.push(!vf);
                        self.place(only, area, path, groups, splitters);
                        path.pop();
                    }
                    return;
                }
                let horizontal = *direction == Direction::Horizontal;
                let total = if horizontal { area.width } else { area.height };
                let gap = self.gutter(horizontal);
                let avail = total.saturating_sub(gap);
                let min_first = self
                    .min_extent(first, horizontal, false)
                    .min(u32::from(u16::MAX)) as u16;
                let min_second = self
                    .min_extent(second, horizontal, false)
                    .min(u32::from(u16::MAX)) as u16;
                let ratio_len = (f32::from(avail) * ratio).round() as u16;
                let want = if horizontal {
                    match (self.pin(first), self.pin(second)) {
                        (Some(px), _) => self.m.cols_round(px),
                        (None, Some(px)) => avail.saturating_sub(self.m.cols_round(px)),
                        (None, None) => ratio_len,
                    }
                } else {
                    ratio_len
                };
                let lo = min_first.min(avail);
                let hi = avail.saturating_sub(min_second).max(lo);
                let first_len = want.clamp(lo, hi);
                let second_len = avail - first_len;
                let (a, gutter, b) = if horizontal {
                    (
                        Rect::new(area.x, area.y, first_len, area.height),
                        Rect::new(area.x + first_len, area.y, gap.min(total), area.height),
                        Rect::new(area.x + first_len + gap, area.y, second_len, area.height),
                    )
                } else {
                    (
                        Rect::new(area.x, area.y, area.width, first_len),
                        Rect::new(area.x, area.y + first_len, area.width, gap.min(total)),
                        Rect::new(area.x, area.y + first_len + gap, area.width, second_len),
                    )
                };
                splitters.push(SplitterFrame {
                    path: path.clone(),
                    direction: *direction,
                    rect: gutter,
                    hit: self.hit_rect(gutter, area, horizontal),
                    area,
                    first_len,
                    available: avail,
                    min_first,
                    min_second,
                });
                path.push(false);
                self.place(first, a, path, groups, splitters);
                path.pop();
                path.push(true);
                self.place(second, b, path, groups, splitters);
                path.pop();
            }
        }
    }

    /// Preferred width of a visible leaf that has a pixel target.
    fn pin(&self, node: &Node) -> Option<f32> {
        match node {
            Node::Pane(id) if self.visible(*id) => self.dock.groups[id].pinned_px,
            _ => None,
        }
    }

    /// Gutter thickness along the axis a split shares (`horizontal`: side by side).
    fn gutter(&self, horizontal: bool) -> u16 {
        if horizontal {
            self.dock.cfg.gutter_cols
        } else {
            self.dock.cfg.gutter_rows
        }
    }

    /// The gutter widened (about its centre) to the configured hit size. A
    /// zero-thickness gutter has no cell hit region: the page gives it a pixel
    /// handle instead.
    fn hit_rect(&self, gutter: Rect, area: Rect, horizontal: bool) -> Rect {
        let cfg = &self.dock.cfg;
        let gap = self.gutter(horizontal);
        if gap == 0 {
            return Rect::ZERO;
        }
        let want = if horizontal {
            self.m.cols_ceil(cfg.splitter_hit_px)
        } else {
            self.m.rows_ceil(cfg.splitter_hit_px)
        };
        let extra = want.saturating_sub(gap);
        let before = extra / 2;
        let wide = if horizontal {
            let x = gutter.x.saturating_sub(before);
            Rect::new(x, gutter.y, gap + extra, gutter.height)
        } else {
            let y = gutter.y.saturating_sub(before);
            Rect::new(gutter.x, y, gutter.width, gap + extra)
        };
        wide.intersection(area)
    }
}
