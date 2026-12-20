//! The command list: everything a person can do from where the keyboard is, by
//! name. It is a page of the picker ([`Page::Commands`]), so it filters, moves,
//! draws and is read out as the picker is. What it lists is asked of what is
//! there: the focused panel's own actions with the availability that panel
//! reports, the tools, and the workbench's own actions. Nothing is listed that
//! the registry does not hold, and choosing a row runs the same action its
//! chord or a click would, on the panel that had the keyboard.

use std::collections::BTreeSet;

use ratatui::layout::Rect;

use crate::effect::Effect;
use crate::external::ExternalProgram;
use crate::ids::{ActionId, PanelInstanceId};
use crate::model::Model;
use crate::panel::ViewCtx;
use crate::panels::WORKBENCH_KIND;
use crate::picker::{COMMANDS, MORE_TOOLS, Page, PickerMsg};
use crate::registry::{ActionIntent, Availability, Chooses, PickerRow};
use crate::theme::Theme;

/// The body a panel is asked for its actions in. A narrow pane leaves buttons
/// out, and a command list is where a person then looks for them.
const ROOMY: Rect = Rect::new(0, 0, 200, 60);

impl Model {
    /// `picker.commands`: the list, for the panel that has the keyboard.
    pub(crate) fn open_commands(&mut self) -> Vec<Effect> {
        let _ = self.picker_msg(PickerMsg::Open);
        self.picker.set_commands(self.command_rows());
        self.picker_msg(PickerMsg::Commands)
    }

    /// Keep an open command list true: a panel's availability changes while it
    /// is read (a save lands, a document becomes read only).
    pub(crate) fn refresh_commands(&mut self) {
        if self.picker.is_open() && self.picker.page() == Page::Commands {
            let rows = self.command_rows();
            self.picker.set_commands(rows);
        }
    }

    /// The panel the list is about: the one the keyboard goes back to.
    pub(crate) fn command_target(&self) -> Option<PanelInstanceId> {
        self.before_picker
            .clone()
            .filter(|id| self.panels.get(id).is_some_and(|e| e.available))
    }

    /// The panel `action` acts on when it is chosen from the list: the target,
    /// when the action is its kind's.
    pub(crate) fn command_panel(&self, action: &ActionId) -> Option<PanelInstanceId> {
        let target = self.command_target()?;
        if [crate::table::VIEW_USE, crate::studio::TRANSFORMATION_USE]
            .iter()
            .any(|prefix| action.as_str().starts_with(prefix))
        {
            return Some(target);
        }
        let kind = &self.panels.get(&target)?.kind;
        let (owner, _) = self.registry.action(action)?;
        (owner.kind == *kind).then_some(target)
    }

    fn command_rows(&self) -> Vec<PickerRow> {
        let target = self.command_target();
        let mut rows = target
            .as_ref()
            .map(|id| self.panel_commands(id))
            .unwrap_or_default();
        rows.extend(self.table_view_rows(target.as_ref()));
        rows.extend(self.transformation_rows(target.as_ref()));
        rows.extend(
            self.registry
                .picker_rows(&self.caps, &self.pinned)
                .into_iter()
                .chain(self.registry.more_tools(&self.caps, &self.pinned))
                .filter(|r| r.action.as_str() != MORE_TOOLS),
        );
        // A tool the picker has no row for, as one a host opens at the start:
        // its tab can be closed, and this is the way back to it.
        rows.extend(
            self.registry
                .actions()
                .filter(|(p, a)| {
                    p.kind.as_str() != WORKBENCH_KIND
                        && a.intent == ActionIntent::Focus
                        && a.picker.is_none()
                })
                .filter_map(|(_, a)| self.registry.row_of(&a.id, &self.caps)),
        );
        rows.extend(
            self.registry
                .row_of(&ActionId::new("picker.open"), &self.caps),
        );
        let workbench = self
            .registry
            .actions()
            .filter(|(p, _)| p.kind.as_str() == WORKBENCH_KIND)
            .map(|(_, a)| a.id.clone());
        for id in workbench {
            // One of these two does nothing now; the other is the command.
            let moot = match id.as_str() {
                "follow.pause" => !self.follow.on,
                "follow.resume" => self.follow.on,
                _ => false,
            };
            let Some(mut row) = self.registry.row_of(&id, &self.caps).filter(|_| !moot) else {
                continue;
            };
            if row.availability.is_available()
                && let Some(reason) = self.workbench_refusal(id.as_str(), target.as_ref())
            {
                row.availability = Availability::Unavailable { reason };
            }
            rows.push(row);
        }
        let mut seen = BTreeSet::new();
        rows.retain(|r| r.action.as_str() != COMMANDS && seen.insert(r.action.clone()));
        for row in &mut rows {
            row.pinned = false;
            row.pinnable = false;
            // Only what the registration itself says. An intent stands for any
            // effect, so "Save" would read "starts a process".
            row.chooses = self
                .registry
                .action(&row.action)
                .and_then(|(_, a)| a.choosing.clone())
                .unwrap_or(Chooses::Opens);
        }
        // What cannot be done now is still listed, with why, after what can.
        rows.sort_by_key(|r| !r.availability.is_available());
        rows
    }

    /// The actions `id` offers now, as its own semantic tree names them.
    fn panel_commands(&self, id: &PanelInstanceId) -> Vec<PickerRow> {
        let Some(entry) = self.panels.get(id) else {
            return vec![];
        };
        let theme = Theme::plain();
        let cx = ViewCtx {
            theme: &theme,
            workspace: self.workspace(),
            focused: false,
            panel: Some(id),
            picker: None,
            capabilities: self.capabilities(),
        };
        let mut rows: Vec<PickerRow> = vec![];
        for node in entry.panel.semantics(ROOMY, &cx) {
            for action in node.actions {
                let Some((owner, _)) = self.registry.action(&action.id) else {
                    // A row's or a block's own action: it needs its row.
                    continue;
                };
                if owner.kind != entry.kind {
                    continue;
                }
                let Some(mut row) = self.registry.row_of(&action.id, &self.caps) else {
                    continue;
                };
                if row.availability.is_available() && !action.enabled {
                    row.availability = Availability::Unavailable {
                        reason: action
                            .reason
                            .unwrap_or_else(|| "It cannot be done right now.".to_owned()),
                    };
                }
                // Two nodes may offer one action (a button and its field): it
                // can be done when either says so.
                match rows.iter_mut().find(|r| r.action == row.action) {
                    Some(known) if !known.availability.is_available() => *known = row,
                    Some(_) => {}
                    None => rows.push(row),
                }
            }
        }
        rows
    }

    /// Why a workbench action would do nothing now, where the model can tell.
    fn workbench_refusal(&self, id: &str, target: Option<&PanelInstanceId>) -> Option<String> {
        match id {
            crate::presentation::ACTION_PRESENTATION
            | crate::presentation::ACTION_PRESENTATION_NEXT => {
                let other = target.is_some_and(|t| {
                    self.presentations_of(t)
                        .iter()
                        .any(|e| !e.current && e.availability.is_available())
                });
                (!other).then(|| "No other way to show what this panel holds.".to_owned())
            }
            "workbench.drawer.close" => self
                .dock
                .drawer()
                .is_none()
                .then(|| "No drawer is open.".to_owned()),
            "workbench.table" => self.table_file(target).err(),
            "workbench.lineage" => self.lineage_of(target).err(),
            "workbench.ledger" => self.ledger_file(target).err(),
            "workbench.work" => self.work_file(target).err(),
            crate::back::ACTION_GO_BACK => self.opened_from(target).err(),
            "panel.rename" => target
                .is_none()
                .then(|| "Focus a tab to name it first.".to_owned()),
            "panel.close" => self.view_to_close(target).err(),
            "panel.next" => self.tab_beside(target, 1).err(),
            "panel.previous" => self.tab_beside(target, -1).err(),
            _ => self
                .external(ExternalProgram::from_action(id)?, target)
                .err(),
        }
    }
}
