//! The way back: from a view to the one it was opened from.
//!
//! Opening something from a document, a graph or a list puts the keyboard in
//! another view. Going back gives the keyboard to the view it came from, where
//! the caret, the selection and the scroll are still what they were. Nothing is
//! opened again and nothing is closed.

use crate::ids::PanelInstanceId;
use crate::model::{Model, SurfaceMode};

/// Goes back to where the focused view was opened from.
pub const ACTION_GO_BACK: &str = "workbench.back";

impl Model {
    /// `opened` was asked for from `from`.
    pub(crate) fn note_opened_from(
        &mut self,
        opened: &PanelInstanceId,
        from: Option<PanelInstanceId>,
    ) {
        let from = from.filter(|from| from != opened && !self.is_picker_panel(from));
        if let Some(from) = from {
            self.came_from.insert(opened.clone(), from);
        }
    }

    /// `closed` is gone: what was opened from it goes back to where it came
    /// from itself.
    pub(crate) fn forget_opened(&mut self, closed: &PanelInstanceId) {
        let before = self.came_from.remove(closed);
        self.came_from.retain(|opened, from| {
            if from == closed {
                match before.as_ref().filter(|before| *before != opened) {
                    Some(before) => *from = before.clone(),
                    None => return false,
                }
            }
            true
        });
    }

    /// Where `id` was opened from, while that is still open.
    pub(crate) fn opened_from(
        &self,
        id: Option<&PanelInstanceId>,
    ) -> Result<PanelInstanceId, String> {
        id.filter(|_| self.surface_mode == SurfaceMode::Dock)
            .and_then(|id| self.came_from.get(id))
            .filter(|from| self.panels.contains_key(*from))
            .cloned()
            .ok_or_else(|| "This was not opened from another view.".to_owned())
    }

    /// Give the keyboard to the view `id` was opened from.
    pub(crate) fn go_back_from(&mut self, id: Option<&PanelInstanceId>) -> Result<(), String> {
        let from = self.opened_from(id)?;
        if let Some(id) = id {
            // Two views that were opened from each other would otherwise never
            // lead out again.
            self.came_from.remove(id);
        }
        self.rest_picker_for_focus(&from);
        let focused = self.dock.focus_panel(&Self::dock_id(&from));
        self.dock_result(focused);
        self.dirty = true;
        Ok(())
    }
}
