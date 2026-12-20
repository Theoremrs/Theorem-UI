//! Opening the focused document in a program of its own: Edamame for
//! Markdown, Datui for tables, or the person's editor. The workbench says
//! which file and which program; a host that has a terminal to lend
//! ([`EXTERNAL`]) starts it and reads the file back afterwards. The program
//! writes the real file, so a document with unsaved edits is never lent.

use std::path::Path;

use crate::ids::{PanelInstanceId, ResourceRef};
use crate::model::Model;
use crate::registry::{ActionDescriptor, ActionIntent};
use crate::table::DERIVED;

/// The host can lend its terminal to another program.
pub const EXTERNAL: &str = "external.programs";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExternalProgram {
    Edamame,
    Datui,
    /// The editor the person named in `VISUAL` or `EDITOR`.
    Editor,
}

impl ExternalProgram {
    const ALL: [Self; 3] = [Self::Edamame, Self::Datui, Self::Editor];

    fn action(self) -> (&'static str, &'static str) {
        match self {
            Self::Edamame => ("external.edamame", "Edit in Edamame"),
            Self::Datui => ("external.datui", "Open in Datui"),
            Self::Editor => ("external.editor", "Open in your own editor"),
        }
    }

    pub(crate) fn from_action(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|it| it.action().0 == id)
    }

    /// Why this program is not for the file at `path`.
    fn refuses(self, path: &str) -> Option<&'static str> {
        let extension = Path::new(path).extension().and_then(|it| it.to_str());
        let is = |kinds: &[&str]| {
            extension.is_some_and(|it| kinds.iter().any(|kind| it.eq_ignore_ascii_case(kind)))
        };
        match self {
            Self::Edamame if !is(&["md", "markdown"]) => Some("Edamame edits Markdown files."),
            Self::Datui if !is(&["csv", "tsv", "parquet"]) => {
                Some("Datui opens CSV, TSV and Parquet files.")
            }
            _ => None,
        }
    }
}

/// The file the person asked to open in another program, taken once by the
/// host with [`Model::take_external_request`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExternalRequest {
    pub program: ExternalProgram,
    pub workspace: String,
    /// The file in the workspace, or the name of a table that was brought back
    /// ([`DERIVED`]), of which the host lends a copy.
    pub path: String,
}

/// Only a person lends their terminal: an agent's request is refused.
pub(crate) fn actions() -> impl Iterator<Item = ActionDescriptor> {
    ExternalProgram::ALL.into_iter().map(|program| {
        let (id, title) = program.action();
        ActionDescriptor::new(id, title, ActionIntent::Focus)
            .requires(EXTERNAL)
            .human_only()
    })
}

impl Model {
    pub fn take_external_request(&mut self) -> Option<ExternalRequest> {
        self.external_request.take()
    }

    /// What lending `panel`'s file to `program` asks of the host, or why it
    /// cannot be lent now.
    pub(crate) fn external(
        &self,
        program: ExternalProgram,
        panel: Option<&PanelInstanceId>,
    ) -> Result<ExternalRequest, String> {
        let bound = panel
            .and_then(|id| self.panels.get(id))
            .and_then(|entry| entry.panel.binding());
        let (workspace, path) = match bound.map(|binding| binding.resource) {
            Some(ResourceRef::Document {
                workspace,
                resource_id,
            }) => (workspace, resource_id),
            Some(ResourceRef::Table { workspace, table }) if !table.is_empty() => {
                // One that was brought back is lent as a copy that Datui can
                // do with as it likes. No other program is for it.
                if table.starts_with(DERIVED) {
                    return if program == ExternalProgram::Datui {
                        Ok(ExternalRequest {
                            program,
                            workspace,
                            path: table,
                        })
                    } else {
                        Err("This table is kept by Theorem. Open it in Datui instead.".into())
                    };
                }
                (workspace, table)
            }
            Some(ResourceRef::Revision { .. }) => {
                return Err("This is the file as it was at a commit. Open the file itself.".into());
            }
            Some(ResourceRef::Untitled { .. }) => {
                return Err("Save this page as a file first.".into());
            }
            _ => return Err("Focus an open file first.".into()),
        };
        if let Some(reason) = program.refuses(&path) {
            return Err(reason.to_owned());
        }
        if self.is_unsaved(&workspace, &path) {
            return Err("Save or discard your edits to this file first.".to_owned());
        }
        Ok(ExternalRequest {
            program,
            workspace,
            path,
        })
    }

    /// Whether any view of the document holds edits its owner has not saved.
    fn is_unsaved(&self, workspace: &str, path: &str) -> bool {
        self.panels.values().any(|entry| {
            entry.panel.binding().is_some_and(|binding| {
                matches!(&binding.resource, ResourceRef::Document { workspace: w, resource_id }
                    if w == workspace && resource_id == path)
            }) && entry.panel.tab_label().is_some_and(|label| label.modified)
        })
    }
}
