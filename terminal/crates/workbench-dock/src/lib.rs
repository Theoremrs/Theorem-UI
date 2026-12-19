//! The workbench dock: the one owner of the Theo Web workbench layout.
//!
//! A `Dock` holds tab groups over Herdr's split tree (`theorem-workbench-layout`).
//! It is pure data and pure geometry: no I/O, clocks or globals, so an
//! Elm-style root can keep one in its model, call the operations from `update`
//! and call `solve(area, metrics)` from `view`.
//!
//! The dock is solved in terminal cells. Pixel targets (Files 224 px, main
//! minimum 480 px, tools minimum 320 px, 8 px splitter hit regions) are
//! converted with the caller's cell metrics. Regions and gutters (one cell
//! by default; `DockConfig::gutter_cols` and `gutter_rows` set them) add up
//! to the area exactly; rounding leaves its remainder at a boundary.
//!
//! A tab keeps a person's name for it and its own appearance record, so both
//! travel with the tab when it is carried and are saved with the layout. The
//! dock stores the record; the workbench core resolves and draws it.

mod doc;
mod dock;
mod solve;
mod types;

pub use doc::{DockDocument, GroupDoc, Repair, RestoreReport, SCHEMA, VERSION};
pub use dock::{CloseLatch, CloseTabOutcome, Dock, Group, Preset, Regions};
pub use solve::{
    ControlFrame, DrawerFrame, GUTTER, GroupFrame, Hit, PaneControl, Presentation, SolvedFrame,
    SplitterFrame, Suppressed, TabFrame, VerticalRailFrame,
};
pub use types::*;
