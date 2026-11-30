//! `layout_geometry`: where the panes are, in cells, for the page layers drawn
//! over the grid. The immersive workspace's seams and splitter handles, and the
//! presence layer's anchors, read this; none of them decide layout. The dock
//! remains the one owner (`Dock::solve`), so this is a projection of the frame
//! the view last drew, never a second solve with other inputs.

use ratatui::layout::{Direction, Rect};
use serde::Serialize;

use crate::ids::{PanelInstanceId, ResourceRef};
use crate::model::Model;

/// The frame as the page layers read it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutGeometry {
    /// The dock's area in cells.
    pub area: Cells,
    /// `tiled`, `principal` or `maximized`.
    pub presentation: &'static str,
    /// Whether the immersive chrome is on (the page draws the seams).
    pub immersive: bool,
    /// The columns between side-by-side panes.
    pub gutter_cols: u16,
    /// The columns kept at either side of the dock, outside `area`.
    pub margin_cols: u16,
    /// The text caret's cell while a panel owns text input: where a person is
    /// typing, which nothing drawn over the grid may cover.
    pub caret: Option<Cells>,
    pub panes: Vec<PaneGeometry>,
    pub splitters: Vec<SplitterGeometry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Cells {
    pub x: u16,
    pub y: u16,
    pub width: u16,
    pub height: u16,
}

impl From<Rect> for Cells {
    fn from(r: Rect) -> Self {
        Self {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaneGeometry {
    /// The dock group's id, stable while the group lives.
    pub group: u32,
    pub rect: Cells,
    pub strip: Cells,
    pub body: Cells,
    pub focused: bool,
    /// A drawer drawn over the others.
    pub overlay: bool,
    /// The view the pane shows, if any.
    pub panel: Option<PaneView>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaneView {
    pub id: String,
    pub kind: String,
    pub title: String,
    /// What the view is bound to (a conversation, a terminal session, a
    /// document), so the page can relate a pane to the work and the agent it
    /// belongs to without reading its title. None for a view bound to nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resource: Option<ResourceRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitterGeometry {
    /// Root-to-node path as `0`/`1` digits, the same id the semantic tree's
    /// separator carries (`split:<path>`) and `GrabSplitter` takes.
    pub path: String,
    /// `columns` for side-by-side panes (a vertical seam), `rows` for stacked
    /// ones (a horizontal seam).
    pub axis: &'static str,
    /// The gutter; zero thick on an axis whose seam the page draws.
    pub rect: Cells,
    /// The whole split's area, so a handle can span the seam's full length.
    pub area: Cells,
}

/// The geometry of the frame the view last drew, or of a fresh solve before
/// the first frame. None until the host has measured the grid.
pub fn layout_geometry(model: &Model) -> Option<LayoutGeometry> {
    let vp = model.viewport()?;
    let solved;
    let frame = match model.frame() {
        Some(f) => f,
        None => {
            solved = model.dock().solve(model.dock_area_in(vp.area), vp.metrics);
            &solved
        }
    };
    let dock = model.dock();
    let panes = frame
        .groups
        .iter()
        .map(|g| {
            let panel = g.active.as_ref().map(|active| {
                let registered = dock
                    .group(g.id)
                    .and_then(|grp| grp.tabs().iter().find(|t| &t.panel == active))
                    .map_or("", |t| t.title.as_str());
                let id = PanelInstanceId::new(active.0.clone());
                let entry = model.panels.get(&id);
                PaneView {
                    kind: entry
                        .map(|e| e.kind.as_str().to_owned())
                        .unwrap_or_default(),
                    resource: entry
                        .map(|e| e.binding().resource)
                        .filter(|r| *r != ResourceRef::None),
                    title: model.tab_label(&id, registered).title,
                    id: active.0.clone(),
                }
            });
            PaneGeometry {
                group: g.id.raw(),
                rect: g.rect.into(),
                strip: g.tab_strip.into(),
                body: g.body.into(),
                focused: g.focused,
                overlay: g.overlay,
                panel,
            }
        })
        .collect();
    let splitters = frame
        .splitters
        .iter()
        .map(|s| SplitterGeometry {
            path: s.path.iter().map(|b| if *b { '1' } else { '0' }).collect(),
            axis: match s.direction {
                Direction::Horizontal => "columns",
                Direction::Vertical => "rows",
            },
            rect: s.rect.into(),
            area: s.area.into(),
        })
        .collect();
    Some(LayoutGeometry {
        area: frame.area.into(),
        presentation: match frame.presentation {
            theorem_workbench_dock::Presentation::Tiled => "tiled",
            theorem_workbench_dock::Presentation::Principal => "principal",
            theorem_workbench_dock::Presentation::Maximized => "maximized",
        },
        immersive: model.immersive,
        gutter_cols: model.dock.config().gutter_cols,
        margin_cols: if model.immersive && frame.area.x > vp_x(model) {
            crate::notice::IMMERSIVE_MARGIN_COLS
        } else {
            0
        },
        caret: model.caret().map(|c| Cells {
            x: c.x,
            y: c.y,
            width: 1,
            height: 1,
        }),
        panes,
        splitters,
    })
}

/// Parse a splitter path as `layout_geometry` writes it (`0`/`1` digits).
pub fn parse_path(path: &str) -> Option<Vec<bool>> {
    path.chars()
        .map(|c| match c {
            '0' => Some(false),
            '1' => Some(true),
            _ => None,
        })
        .collect()
}

/// The left edge of the viewport the frame was solved in.
fn vp_x(model: &Model) -> u16 {
    model.viewport().map_or(0, |vp| vp.area.x)
}
