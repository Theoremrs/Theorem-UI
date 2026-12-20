//! Opening the focused document in a program of its own: Edamame for
//! Markdown, Datui for tables, the person's editor, or the app their system
//! opens such a file with. The workbench says which file and which program; a
//! host that can start one ([`EXTERNAL`]) does, and reads the file back
//! afterwards. The program writes the real file, so a document with unsaved
//! edits is never lent.

use std::path::Path;

use crate::ids::{PanelInstanceId, ResourceRef};
use crate::model::Model;
use crate::panel::Panel;
use crate::registry::{ActionDescriptor, ActionIntent};
use crate::table::DERIVED;

/// What the system may be asked to open: documents, pictures, sound and film,
/// which their apps show. Asked for anything else it might run it, such as a
/// script, and opening a file never runs it.
const SHOWN: [&str; 50] = [
    "pdf", "doc", "docx", "odt", "rtf", "pages", "epub", "md", "markdown", "txt", "html", "htm",
    "xls", "xlsx", "ods", "numbers", "csv", "tsv", "parquet", "ppt", "pptx", "odp", "key", "png",
    "jpg", "jpeg", "gif", "webp", "avif", "heic", "bmp", "tif", "tiff", "ico", "svg", "mp3", "m4a",
    "aac", "wav", "aiff", "flac", "ogg", "opus", "mp4", "m4v", "mov", "webm", "mkv", "avi", "mpeg",
];

/// The host can start another program, and lend it its terminal.
pub const EXTERNAL: &str = "external.programs";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExternalProgram {
    Edamame,
    Datui,
    /// The editor the person named in `VISUAL` or `EDITOR`.
    Editor,
    /// Whatever their system opens such a file with, in a window of its own:
    /// for what cells cannot show.
    System,
}

impl ExternalProgram {
    const ALL: [Self; 4] = [Self::Edamame, Self::Datui, Self::Editor, Self::System];

    /// The id of the action that opens the focused file in it, and its title.
    pub const fn action(self) -> (&'static str, &'static str) {
        match self {
            Self::Edamame => ("external.edamame", "Edit in Edamame"),
            Self::Datui => ("external.datui", "Open in Datui"),
            Self::Editor => ("external.editor", "Open in your own editor"),
            Self::System => ("external.system", "Open in its default app"),
        }
    }

    pub(crate) fn from_action(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|it| it.action().0 == id)
    }

    /// Why this program is not for the file at `path`.
    #[must_use]
    pub fn refuses(self, path: &str) -> Option<&'static str> {
        let extension = Path::new(path).extension().and_then(|it| it.to_str());
        let is = |kinds: &[&str]| {
            extension.is_some_and(|it| kinds.iter().any(|kind| it.eq_ignore_ascii_case(kind)))
        };
        match self {
            Self::Edamame if !is(&["md", "markdown"]) => Some("Edamame edits Markdown files."),
            Self::Datui if !is(&["csv", "tsv", "parquet"]) => {
                Some("Datui opens CSV, TSV and Parquet files.")
            }
            Self::System if !is(&SHOWN) => {
                Some("Only documents, pictures, sound and film open in another app.")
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

/// Only a person starts another program: an agent's request is refused.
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

    /// Ask the host to open `panel`'s file in `program`.
    pub(crate) fn lend(
        &mut self,
        program: ExternalProgram,
        panel: Option<&PanelInstanceId>,
    ) -> Result<(), String> {
        self.external_request = Some(self.external(program, panel)?);
        Ok(())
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
        // No other program is a way round what the owner took away.
        if self.views_of(&workspace, &path).any(|it| it.access_gone()) {
            return Err("You no longer have access to this file.".to_owned());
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
        self.views_of(workspace, path)
            .any(|panel| panel.tab_label().is_some_and(|label| label.modified))
    }

    fn views_of<'a>(
        &'a self,
        workspace: &'a str,
        path: &'a str,
    ) -> impl Iterator<Item = &'a dyn Panel> {
        self.panels
            .values()
            .map(|entry| entry.panel.as_ref())
            .filter(move |panel| {
                panel.binding().is_some_and(|binding| {
                    matches!(&binding.resource, ResourceRef::Document { workspace: w, resource_id }
                        if w == workspace && resource_id == path)
                })
            })
    }
}
