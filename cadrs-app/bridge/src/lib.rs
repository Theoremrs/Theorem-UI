//! A Theorem part in the CADrs app, and back.
//!
//! A part on Theorem's canvas is a FeatureScript program and its parameters. The CADrs app has
//! no FeatureScript in its Part Studio: its documents are feature lists (`cadrs_core`). So a
//! part goes to the app as the STEP file its script makes, imported into a Part Studio (the
//! app's own Import feature, inserted by its own `AddImport` command), and what a person then
//! models in the app are features after that import. Back on the canvas, the document is
//! rebuilt and its parts written to STEP, as the app's own Export does.
//!
//! The script's output stays the first Import of the document's first Part Studio: when the
//! part's parameters change, [`rebase`] swaps that import's file for the new output and the
//! person's features rebuild on it.
//!
//! Every function takes and gives a document as its files, the way the app keeps one in its
//! store (`cadrs_core::store`): `document.ron`, and its blobs, `blobs/<hash>.<ext>`. Nothing
//! here touches `cadrs_fs`: in a page that is the app's file tree (`globalThis.cadrsFiles`),
//! which this module must leave to the app.

use std::sync::Arc;

use cadrs_core::document::{ElementKind, FeatureKind};
use cadrs_core::export::StepRequest;
use cadrs_core::ids::FeatureId;
use cadrs_core::import::AddImport;
use cadrs_core::library::DocumentMeta;
use cadrs_core::rebuild::Rebuilder;
use cadrs_core::store::SCHEMA_VERSION;
use cadrs_core::{Command, Document, DocumentFile, Store, blobs};
use wasm_bindgen::prelude::*;

/// Who owns the documents made here: the app in a page knows its user as `user` (no `$USER`
/// there, `cadrs_app::UserProfile::system`), and opens at start the document of theirs
/// modified last (`?quick-start`).
const USER: &str = "user";

fn error(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// Now, in the store's seconds.
fn now() -> i64 {
    (js_sys::Date::now() / 1000.0) as i64
}

/// Keeps a document's blobs, given as `[file name, bytes]` pairs, where its rebuild reads them.
fn take_blobs(files: &js_sys::Array) {
    for entry in files.iter() {
        let pair = js_sys::Array::from(&entry);
        let Some(name) = pair.get(0).as_string() else {
            continue;
        };
        let hash = name.split('.').next().unwrap_or_default();
        let bytes = js_sys::Uint8Array::new(&pair.get(1)).to_vec();
        if blobs::hash_of(&bytes) == hash {
            blobs::insert_known(hash, bytes);
        }
    }
}

/// `{ id, document, blobs }`: the document's folder name in the store, its `document.ron`, and
/// the `[file name, bytes]` of every blob it uses.
fn files(file: &DocumentFile) -> Result<JsValue, JsValue> {
    let text = file.text().map_err(error)?;
    let out = js_sys::Object::new();
    let set = |key: &str, value: &JsValue| js_sys::Reflect::set(&out, &key.into(), value);
    set("id", &file.document.id.to_string().into())?;
    set("document", &text.into())?;
    let list = js_sys::Array::new();
    for (hash, ext) in blobs::used_by(&file.document) {
        let bytes = blobs::get(&hash)
            .ok_or_else(|| error(format!("the document's file {hash} is missing")))?;
        let pair = js_sys::Array::new();
        pair.push(&blobs::file_name(&hash, &ext).into());
        pair.push(&js_sys::Uint8Array::from(bytes.as_slice()).into());
        list.push(&pair);
    }
    set("blobs", &list)?;
    Ok(out.into())
}

fn part_studio(doc: &mut Document) -> Result<&mut cadrs_core::document::Element, JsValue> {
    doc.elements
        .iter_mut()
        .find(|e| matches!(e.kind, ElementKind::PartStudio { .. }))
        .ok_or_else(|| error("the document has no Part Studio"))
}

/// A new document named `name` whose Part Studio imports `step`: the part as the app opens
/// it the first time.
#[wasm_bindgen]
pub fn new_document(name: &str, step: &[u8]) -> Result<JsValue, JsValue> {
    let name = match name.trim() {
        "" => "Part",
        n => n,
    };
    let mut doc = Document::with_part_studio(name);
    let element = part_studio(&mut doc)?.id;
    AddImport {
        element,
        feature: FeatureId::new(),
        file_name: format!("{}.step", cadrs_core::export::sanitize(name)),
        bytes: Arc::new(step.to_vec()),
        y_axis_up: false,
        units: None,
    }
    .apply(&mut doc)
    .map_err(|e| error(format!("{e:?}")))?;
    let at = now();
    let mut meta = DocumentMeta::new(USER, at);
    meta.last_opened = Some(at);
    files(&DocumentFile {
        version: SCHEMA_VERSION,
        meta,
        document: doc,
    })
}

/// The document with its first import's file replaced by `step` (the part's script run again
/// with new parameters), and marked modified now, so the app opens it at start.
#[wasm_bindgen]
pub fn rebase(document: &str, blobs: js_sys::Array, step: &[u8]) -> Result<JsValue, JsValue> {
    take_blobs(&blobs);
    let mut file = Store::parse_document(document).map_err(error)?;
    let studio = part_studio(&mut file.document)?;
    let ElementKind::PartStudio { features, .. } = &mut studio.kind else {
        unreachable!("found as a Part Studio");
    };
    let import = features
        .iter_mut()
        .find_map(|f| match &mut f.kind {
            FeatureKind::Import(x) => Some(x),
            _ => None,
        })
        .ok_or_else(|| error("the Part Studio no longer imports the part"))?;
    import.blob = blobs::insert(step.to_vec());
    let at = now();
    file.meta.modified = at;
    file.meta.last_opened = Some(at);
    files(&file)
}

/// The parts of the document's first Part Studio, as they are above its rollback bar, in one
/// STEP file (AP214, millimetres, +Z up), as the app's Export writes it.
#[wasm_bindgen]
pub fn export_step(document: &str, blobs: js_sys::Array) -> Result<Vec<u8>, JsValue> {
    take_blobs(&blobs);
    let mut file = Store::parse_document(document).map_err(error)?;
    let features = part_studio(&mut file.document)?.active_features();
    let mut rebuilder = Rebuilder::new();
    let build = rebuilder.rebuild(&features);
    if build.parts.is_empty() {
        let why = build
            .errors
            .first()
            .map(|(_, e)| format!(": {e}"))
            .unwrap_or_default();
        return Err(error(format!("the Part Studio has no parts{why}")));
    }
    let request = StepRequest {
        parts: build.parts.iter().map(|p| (p.id, p.name.clone())).collect(),
        y_up: false,
        individual: false,
    };
    let written = rebuilder.export_step(&features, &request).map_err(error)?;
    written
        .into_iter()
        .next()
        .map(|f| f.bytes)
        .ok_or_else(|| error("nothing was written"))
}
