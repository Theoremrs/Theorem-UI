//! CADrs's Part Studio for Theorem's parts.
//!
//! A part on Theorem's canvas can carry a CADrs document (`cadrs_core`): a Part Studio whose
//! features a person adds and edits in the part's dossier, drawn and picked in the canvas's own
//! 3D view. Nothing of the CADrs app runs: this module is its document, its commands and its
//! rebuild, and the canvas is the interface.
//!
//! A part whose body is a FeatureScript program goes into its document as the STEP file the
//! script makes, imported first (CADrs's own Import feature, inserted by its `AddImport`); its
//! features come after. When the part's parameters change, [`rebase`] swaps that import's file
//! for the new output and the features rebuild on it. A part made from a CAD file dropped on
//! the canvas imports that file instead ([`import_document`]); a new part starts empty
//! ([`blank_document`]).
//!
//! Every function takes and gives a document as its files, the way CADrs keeps one in its store
//! (`cadrs_core::store`): `document.ron`, and its blobs, `blobs/<hash>.<ext>`.

use std::sync::Arc;

use cadrs_core::document::{ElementKind, Feature, FeatureKind};
use cadrs_core::export::StepRequest;
use cadrs_core::ids::{ElementId, FeatureId};
use cadrs_core::import::AddImport;
use cadrs_core::library::DocumentMeta;
use cadrs_core::rebuild::Rebuilder;
use cadrs_core::store::SCHEMA_VERSION;
use cadrs_core::{Command, Document, DocumentFile, Store, blobs};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use wasm_bindgen::prelude::*;

mod formats;
mod mesh;

pub use formats::{Hint, addable_json, hints, template};
pub use mesh::{StudioBody, StudioRun, run_of};

/// Who owns the documents made here, as CADrs in a page knows its user.
const USER: &str = "user";

fn error(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// Now, in the store's seconds.
fn now() -> i64 {
    #[cfg(target_arch = "wasm32")]
    {
        (js_sys::Date::now() / 1000.0) as i64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or_default()
    }
}

/// A document as its files: what every function here gives back.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Files {
    /// The document's folder name in the store.
    pub id: String,
    /// Its `document.ron`.
    pub document: String,
    /// The `[file name, bytes]` of every blob it uses.
    pub blobs: Vec<(String, Vec<u8>)>,
}

/// Keeps a document's blobs where its rebuild reads them.
pub fn take_blobs(files: &[(String, Vec<u8>)]) {
    for (name, bytes) in files {
        let hash = name.split('.').next().unwrap_or_default();
        if blobs::hash_of(bytes) == hash {
            blobs::insert_known(hash, bytes.clone());
        }
    }
}

fn files_of(file: &DocumentFile) -> Result<Files, String> {
    let document = file.text().map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    for (hash, ext) in blobs::used_by(&file.document) {
        let bytes =
            blobs::get(&hash).ok_or_else(|| format!("the document's file {hash} is missing"))?;
        list.push((blobs::file_name(&hash, &ext), bytes.to_vec()));
    }
    Ok(Files {
        id: file.document.id.to_string(),
        document,
        blobs: list,
    })
}

fn new_file(doc: Document) -> DocumentFile {
    let at = now();
    let mut meta = DocumentMeta::new(USER, at);
    meta.last_opened = Some(at);
    DocumentFile {
        version: SCHEMA_VERSION,
        meta,
        document: doc,
    }
}

fn studio_id(doc: &Document) -> Result<ElementId, String> {
    doc.elements
        .iter()
        .find(|e| matches!(e.kind, ElementKind::PartStudio { .. }))
        .map(|e| e.id)
        .ok_or_else(|| "the document has no Part Studio".to_string())
}

fn part_name(name: &str) -> &str {
    match name.trim() {
        "" => "Part",
        n => n,
    }
}

/// A document named `name` whose Part Studio imports `file_name`'s `bytes`.
pub fn importing(name: &str, file_name: &str, bytes: &[u8]) -> Result<Files, String> {
    let mut doc = Document::with_part_studio(part_name(name));
    let element = studio_id(&doc)?;
    AddImport {
        element,
        feature: FeatureId::new(),
        file_name: file_name.to_string(),
        bytes: Arc::new(bytes.to_vec()),
        y_axis_up: false,
        units: None,
    }
    .apply(&mut doc)
    .map_err(|e| e.to_string())?;
    files_of(&new_file(doc))
}

/// The file name of the import that holds what a part's script makes: a rebase replaces this
/// import, and leaves any file a person dropped on the part alone.
pub const SCRIPT_FILE: &str = "Script.step";

/// A new document named `name` whose Part Studio imports `step`: what a part's script makes.
pub fn scripted(name: &str, step: &[u8]) -> Result<Files, String> {
    importing(name, SCRIPT_FILE, step)
}

/// A new document named `name` with an empty Part Studio.
pub fn blank(name: &str) -> Result<Files, String> {
    files_of(&new_file(Document::with_part_studio(part_name(name))))
}

fn parse(document: &str, blobs: &[(String, Vec<u8>)]) -> Result<DocumentFile, String> {
    take_blobs(blobs);
    Store::parse_document(document).map_err(|e| e.to_string())
}

/// The document with its script's import ([`SCRIPT_FILE`]) replaced by `step`. A document
/// with none yet (a part started empty or from a dropped file, then given a script) imports
/// `step` first of all, so the features after it build on what the script makes.
pub fn rebased(document: &str, blobs: &[(String, Vec<u8>)], step: &[u8]) -> Result<Files, String> {
    let mut file = parse(document, blobs)?;
    let element = studio_id(&file.document)?;
    let studio = file.document.element_mut(element).expect("found above");
    let ElementKind::PartStudio { features, .. } = &mut studio.kind else {
        unreachable!("found as a Part Studio");
    };
    let import = features.iter_mut().find_map(|f| match &mut f.kind {
        FeatureKind::Import(x) if x.file_name == SCRIPT_FILE => Some(x),
        _ => None,
    });
    match import {
        Some(import) => import.blob = blobs::insert(step.to_vec()),
        None => {
            use cadrs_core::commands::MoveFeature;
            let feature = FeatureId::new();
            AddImport {
                element,
                feature,
                file_name: SCRIPT_FILE.to_string(),
                bytes: Arc::new(step.to_vec()),
                y_axis_up: false,
                units: None,
            }
            .apply(&mut file.document)
            .map_err(|e| e.to_string())?;
            MoveFeature { element, feature, to: 0, label: String::new() }
                .apply(&mut file.document)
                .map_err(|e| e.to_string())?;
        }
    }
    file.meta.modified = now();
    files_of(&file)
}

/// The document's Part Studio rebuilt: its parts meshed, and its features with how they built.
pub fn rebuilt(document: &str, blobs: &[(String, Vec<u8>)]) -> Result<StudioRun, String> {
    let file = parse(document, blobs)?;
    let element = studio_id(&file.document)?;
    let studio = file.document.element(element).expect("found above");
    let mut rebuilder = Rebuilder::new();
    let build = rebuilder.rebuild(&studio.active_features());
    Ok(run_of(studio, &build))
}

/// The parts of the document's Part Studio, as they are above its rollback bar, in one STEP
/// file (AP214, millimetres, +Z up), as CADrs's Export writes it.
pub fn step_of(document: &str, blobs: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let file = parse(document, blobs)?;
    let element = studio_id(&file.document)?;
    let features = file.document.element(element).expect("found above").active_features();
    let mut rebuilder = Rebuilder::new();
    let build = rebuilder.rebuild(&features);
    if build.parts.is_empty() {
        let why = build.errors.first().map(|(_, e)| format!(": {e}")).unwrap_or_default();
        return Err(format!("the Part Studio has no parts{why}"));
    }
    let request = StepRequest {
        parts: build.parts.iter().map(|p| (p.id, p.name.clone())).collect(),
        y_up: false,
        individual: false,
    };
    let written = rebuilder.export_step(&features, &request).map_err(|e| e.to_string())?;
    written
        .into_iter()
        .next()
        .map(|f| f.bytes)
        .ok_or_else(|| "nothing was written".to_string())
}

/// One step of a key path into a feature's parameters: a field or an index.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Step {
    Field(String),
    Index(usize),
}

/// An edit of a document's Part Studio, as the dossier asks for it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Edit {
    /// A new feature of `kind` (a [`FeatureKind`] variant's name) at the end of the list, with
    /// CADrs's defaults for it.
    Add { kind: String },
    /// Parameters of a feature set at once: each the value at a path in its [`FeatureKind`]'s
    /// parameters (a number and the text it is written as, `size` and `size_expr`).
    Set { id: FeatureId, sets: Vec<(Vec<Step>, Value)> },
    /// The `index`th of a feature's numbers (as [`mesh::StudioNumber`]s list them) typed as
    /// `expr` ("12 mm", "#width / 2"), evaluated as CADrs evaluates what is typed in its
    /// dialogs, with the variables above the feature.
    Number { id: FeatureId, index: usize, expr: String },
    /// A value added at the end of the list at `path` (an edge picked for a fillet).
    Push { id: FeatureId, path: Vec<Step>, value: Value },
    /// The value at `path` taken out of its list.
    Remove { id: FeatureId, path: Vec<Step> },
    Rename { id: FeatureId, name: String },
    Delete { id: FeatureId },
    /// The feature moved to `to` in the list.
    Move { id: FeatureId, to: usize },
    Suppress { id: FeatureId, suppressed: bool },
    /// The rollback bar after `index` features, or at the end.
    Rollback { index: Option<usize> },
}

/// What an edit gives back: the document, and the feature it added.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Edited {
    #[serde(flatten)]
    pub files: Files,
    pub added: Option<FeatureId>,
}

fn at_path<'a>(value: &'a mut Value, path: &[Step]) -> Result<&'a mut Value, String> {
    let mut here = value;
    for step in path {
        here = match step {
            Step::Field(key) => here
                .get_mut(key.as_str())
                .ok_or_else(|| format!("the parameters have no `{key}`"))?,
            Step::Index(i) => here
                .get_mut(*i)
                .ok_or_else(|| format!("the list has no entry {i}"))?,
        };
    }
    Ok(here)
}

/// The feature with its parameters edited as `f` says, read back as CADrs reads them.
fn edited(feature: &Feature, f: impl FnOnce(&mut Value) -> Result<(), String>) -> Result<Feature, String> {
    let mut kind = serde_json::to_value(&feature.kind).map_err(|e| e.to_string())?;
    // `{"Fillet": {...}}`: the parameters are inside the variant.
    let inner = kind
        .as_object_mut()
        .and_then(|o| o.values_mut().next())
        .ok_or_else(|| "the feature has no parameters".to_string())?;
    f(inner)?;
    let kind: FeatureKind =
        serde_json::from_value(kind).map_err(|e| format!("CADrs cannot read that: {e}"))?;
    Ok(Feature { kind, ..feature.clone() })
}

/// The document with `edit` applied, by CADrs's own commands.
pub fn apply(document: &str, blobs: &[(String, Vec<u8>)], edit: &Edit) -> Result<Edited, String> {
    use cadrs_core::commands::{
        AddFeature, DeleteFeature, MoveFeature, RenameFeature, ReplaceFeature, SetRollback,
        SetSuppressed,
    };
    let mut file = parse(document, blobs)?;
    let element = studio_id(&file.document)?;
    let feature = |doc: &Document, id: FeatureId| {
        doc.element(element)
            .and_then(|e| e.feature(id))
            .cloned()
            .ok_or_else(|| "no such feature".to_string())
    };
    let replace = |doc: &mut Document, f: Feature| {
        ReplaceFeature { element, feature: f, label: String::new() }
            .apply(doc)
            .map_err(|e| e.to_string())
    };
    let mut added = None;
    let doc = &mut file.document;
    match edit {
        Edit::Add { kind } => {
            let kind = formats::template(kind)?;
            let id = FeatureId::new();
            let base_name = cadrs_core::feature_list::type_label(&kind).to_string();
            AddFeature { element, feature: id, base_name, kind }
                .apply(doc)
                .map_err(|e| e.to_string())?;
            added = Some(id);
        }
        Edit::Set { id, sets } => {
            let f = edited(&feature(doc, *id)?, |p| {
                for (path, value) in sets {
                    *at_path(p, path)? = value.clone();
                }
                Ok(())
            })?;
            replace(doc, f)?;
        }
        Edit::Number { id, index, expr } => {
            let units = doc.units;
            let studio = doc.element(element).ok_or("no Part Studio")?;
            let at = studio
                .features()
                .iter()
                .position(|f| f.id == *id)
                .ok_or_else(|| "no such feature".to_string())?;
            let env = cadrs_core::variables::defined_with(
                &studio.variable_base(),
                &studio.features()[..at],
                &units,
            );
            let mut f = feature(doc, *id)?;
            let mut seen = 0;
            let mut result: Result<(), String> = Err(format!("the feature has no number {index}"));
            cadrs_core::variables::slots(&mut f.kind, &mut |slot| {
                if seen == *index {
                    result = units
                        .eval_vars(expr, slot.quantity, &env)
                        .map(|value| {
                            *slot.expr = expr.clone();
                            *slot.value = value;
                        })
                        .map_err(|e| format!("{e}"));
                }
                seen += 1;
            });
            result?;
            replace(doc, f)?;
        }
        Edit::Push { id, path, value } => {
            let f = edited(&feature(doc, *id)?, |p| {
                at_path(p, path)?
                    .as_array_mut()
                    .ok_or_else(|| "that is not a list".to_string())?
                    .push(value.clone());
                Ok(())
            })?;
            replace(doc, f)?;
        }
        Edit::Remove { id, path } => {
            let (last, list) = path.split_last().ok_or_else(|| "nothing to remove".to_string())?;
            let Step::Index(i) = last else {
                return Err("only an entry of a list can be removed".into());
            };
            let f = edited(&feature(doc, *id)?, |p| {
                let list = at_path(p, list)?
                    .as_array_mut()
                    .ok_or_else(|| "that is not a list".to_string())?;
                if *i >= list.len() {
                    return Err(format!("the list has no entry {i}"));
                }
                list.remove(*i);
                Ok(())
            })?;
            replace(doc, f)?;
        }
        Edit::Rename { id, name } => RenameFeature { element, feature: *id, name: name.clone() }
            .apply(doc)
            .map_err(|e| e.to_string())?,
        Edit::Delete { id } => DeleteFeature { element, feature: *id, label: String::new() }
            .apply(doc)
            .map_err(|e| e.to_string())?,
        Edit::Move { id, to } => MoveFeature { element, feature: *id, to: *to, label: String::new() }
            .apply(doc)
            .map_err(|e| e.to_string())?,
        Edit::Suppress { id, suppressed } => SetSuppressed {
            element,
            features: vec![*id],
            suppressed: *suppressed,
            label: String::new(),
        }
        .apply(doc)
        .map_err(|e| e.to_string())?,
        Edit::Rollback { index } => SetRollback { element, index: *index }
            .apply(doc)
            .map_err(|e| e.to_string())?,
    }
    file.meta.modified = now();
    Ok(Edited { files: files_of(&file)?, added })
}

// The page's side: the same functions, with a document's blobs as `[file name, bytes]` pairs
// and everything else as JSON text.

fn blobs_from(list: &js_sys::Array) -> Vec<(String, Vec<u8>)> {
    list.iter()
        .filter_map(|entry| {
            let pair = js_sys::Array::from(&entry);
            let name = pair.get(0).as_string()?;
            Some((name, js_sys::Uint8Array::new(&pair.get(1)).to_vec()))
        })
        .collect()
}

fn files_js(files: &Files) -> Result<JsValue, JsValue> {
    let out = js_sys::Object::new();
    let set = |key: &str, value: &JsValue| js_sys::Reflect::set(&out, &key.into(), value);
    set("id", &files.id.clone().into())?;
    set("document", &files.document.clone().into())?;
    let list = js_sys::Array::new();
    for (name, bytes) in &files.blobs {
        let pair = js_sys::Array::new();
        pair.push(&name.clone().into());
        pair.push(&js_sys::Uint8Array::from(bytes.as_slice()).into());
        list.push(&pair);
    }
    set("blobs", &list)?;
    Ok(out.into())
}

/// A new document named `name` whose Part Studio imports `step`, what a part's script makes.
#[wasm_bindgen]
pub fn new_document(name: &str, step: &[u8]) -> Result<JsValue, JsValue> {
    files_js(&scripted(name, step).map_err(error)?)
}

/// A new document named `name` with an empty Part Studio.
#[wasm_bindgen]
pub fn blank_document(name: &str) -> Result<JsValue, JsValue> {
    files_js(&blank(name).map_err(error)?)
}

/// A new document named `name` whose Part Studio imports a CAD file (STEP, IGES, STL, BREP,
/// GLB, 3MF, Parasolid or SolidWorks, by `file_name`'s extension).
#[wasm_bindgen]
pub fn import_document(name: &str, file_name: &str, bytes: &[u8]) -> Result<JsValue, JsValue> {
    files_js(&importing(name, file_name, bytes).map_err(error)?)
}

/// The document with its first import's file replaced by `step`.
#[wasm_bindgen]
pub fn rebase(document: &str, blobs: js_sys::Array, step: &[u8]) -> Result<JsValue, JsValue> {
    files_js(&rebased(document, &blobs_from(&blobs), step).map_err(error)?)
}

/// The document's parts in one STEP file.
#[wasm_bindgen]
pub fn export_step(document: &str, blobs: js_sys::Array) -> Result<Vec<u8>, JsValue> {
    step_of(document, &blobs_from(&blobs)).map_err(error)
}

/// The document rebuilt, as JSON: a [`StudioRun`].
#[wasm_bindgen]
pub fn rebuild(document: &str, blobs: js_sys::Array) -> Result<String, JsValue> {
    let run = rebuilt(document, &blobs_from(&blobs)).map_err(error)?;
    serde_json::to_string(&run).map_err(error)
}

/// The document with an [`Edit`] (JSON) applied: its files, and `added`, the id of the feature
/// it added.
#[wasm_bindgen]
pub fn edit(document: &str, blobs: js_sys::Array, edit: &str) -> Result<JsValue, JsValue> {
    let edit: Edit = serde_json::from_str(edit).map_err(error)?;
    let edited = apply(document, &blobs_from(&blobs), &edit).map_err(error)?;
    let out = files_js(&edited.files)?;
    let added = edited.added.map(|id| JsValue::from(id.0.to_string())).unwrap_or(JsValue::NULL);
    js_sys::Reflect::set(&out, &"added".into(), &added)?;
    Ok(out)
}

/// The features the dossier can add, as JSON: `[{ kind, label }]`.
#[wasm_bindgen]
pub fn addable() -> Result<String, JsValue> {
    addable_json().map_err(error)
}
