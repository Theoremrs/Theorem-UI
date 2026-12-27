//! Saved arrangements (spec 11, Gate 5): named layouts the person keeps beside
//! the built-in presets, applied without closing anything.
//!
//! The core holds the list and the current layout; the layout owner (the
//! account's workbench record) holds the truth. Every change goes out as a
//! [`LayoutSave`] against the revision last read, one at a time, and a save
//! the owner refuses is told, never assumed.
//!
//! Applying an arrangement is a change of places, not of panels: a panel that
//! is open stays open with its draft, its dirty document and its process, and
//! the arrangement only says where it sits.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use theorem_workbench_dock::{
    Dock, DockDocument, GroupId, OpenAt, PanelId, Preset, Role as DockRole, Tab,
};

use crate::completion::{Completion, CompletionPayload, LayoutSource, Outcome};
use crate::effect::{AppearanceApply, Effect, EffectBody, LayoutSave};
use crate::ids::{PanelInstanceId, PanelKind, Revision};
use crate::model::{DOCUMENT_SCHEMA, DOCUMENT_VERSION, Entry, Model, Notice};
use crate::panels::PICKER_KIND;
use crate::stale::{Binding, Verdict};

pub const ARRANGEMENTS_SCHEMA: &str = "theorem.workbench.arrangements";
pub const ARRANGEMENTS_VERSION: u32 = 1;
/// How many arrangements a person may keep. Saving past it is refused, in a
/// notice.
pub const ARRANGEMENT_LIMIT: usize = 32;
/// The longest name, in characters.
pub const ARRANGEMENT_NAME_CHARS: usize = 64;
/// The longest appearance the core keeps, in bytes. The whole list of
/// arrangements is one account document, and up to 32 of them may each carry
/// an appearance, so one is held to a size that keeps the record small.
pub const APPEARANCE_MAX_BYTES: usize = 16 * 1024;

/// The built-in presets: id, label.
pub const PRESETS: [(&str, &str, Preset); 4] = [
    ("default", "Default", Preset::Default),
    ("editor", "Editor-centred", Preset::EditorCentered),
    ("agent", "Agent-centred", Preset::AgentCentered),
    ("minimal", "Minimal", Preset::Minimal),
];

/// What the person or an adapter asks of the arrangements.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ArrangementMsg {
    /// Read the record: the named layouts, and the layout the workbench was
    /// left in. Sent by the host after it starts and after an account change.
    Load,
    /// Retry saving the current local layout against the same account revision.
    RetrySave,
    /// Keep the arrangement as it is now under `name` (replacing one of that
    /// name).
    Save {
        name: String,
    },
    /// Apply a preset (by id or label) or a saved arrangement.
    Apply {
        name: String,
    },
    Rename {
        from: String,
        to: String,
    },
    Delete {
        name: String,
    },
    /// The host's current appearance (its theme and the like) as JSON text
    /// the host owns and the core never reads. Sent at start and whenever the
    /// person changes it; the core keeps the latest to save beside an
    /// arrangement. Empty means none; one over [`APPEARANCE_MAX_BYTES`] is
    /// ignored and told.
    Appearance {
        value: String,
    },
}

/// One row of the list the picker or a menu shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArrangementInfo {
    pub name: String,
    pub builtin: bool,
    /// Applying it changes the appearance too.
    pub themed: bool,
}

/// What an operation on the arrangements did or could not do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ArrangementNotice {
    Applied {
        name: String,
    },
    /// Applied as far as this build could. `unavailable` are the panel kinds
    /// it has no panel for (kept as placeholders); `caveats` say what else.
    Partial {
        name: String,
        /// Panel kinds this build has no registration for: left out of the
        /// arrangement as shown. The saved arrangement itself is untouched.
        dropped: Vec<String>,
        unavailable: Vec<String>,
        repairs: usize,
        caveats: Vec<String>,
    },
    /// Nothing was applied: the layout could not be read at all. The
    /// arrangement on screen is untouched.
    Unreadable {
        name: String,
        reason: String,
    },
    Unknown {
        name: String,
    },
    /// The arrangement was kept (the owner has been asked to save it).
    Saved {
        name: String,
    },
    Renamed {
        from: String,
        to: String,
    },
    Deleted {
        name: String,
    },
    BadName {
        reason: String,
    },
    /// A preset's name, or one already held (renaming onto it).
    NameTaken {
        name: String,
    },
    StoreFull {
        limit: usize,
    },
    /// The owner did not take the save: the arrangement is kept here, not yet
    /// in the account.
    NotRestored {
        reason: String,
    },
    NotSaved {
        reason: String,
    },
    /// The layout shown is this browser's own copy, not the account's record.
    /// It stays so until a load from the account succeeds.
    DeviceCopy,
    /// A change was not made because the list on screen is not the account's:
    /// it would be saved over a record that was never read.
    NeedsAccountLoad {
        reason: String,
    },
    /// The appearance the host told was too large to keep; the one held before
    /// stays.
    BadAppearance {
        reason: String,
    },
    /// The layout is applied, but its saved appearance was not: the host
    /// refused it or could not.
    AppearanceNotApplied {
        name: String,
        reason: String,
    },
    /// The record could not be read as arrangements; `skipped` entries were
    /// left out of what was kept.
    LoadedWithLoss {
        skipped: usize,
        reason: String,
    },
}

/// What was last sent for the layout record, so its answer is read for what it
/// was.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum LayoutOp {
    Load,
    Save,
    /// The appearance of the saved arrangement `name`, asked for in apply
    /// number `epoch`; an answer after a later apply is stale.
    Appearance {
        name: String,
        epoch: u64,
    },
}

/// A saved arrangement: its layout document and, optionally, the appearance
/// the host told when it was saved (the host's own JSON text).
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Item {
    pub(crate) name: String,
    pub(crate) document: Value,
    pub(crate) appearance: Option<String>,
}

/// What a record holds: the arrangements kept, how many entries were skipped,
/// and a caveat when it is of another version.
type Record = (Vec<Item>, usize, Option<String>);

/// The account's arrangements, as last read or written.
#[derive(Default)]
pub(crate) struct Arrangements {
    pub(crate) items: Vec<Item>,
    /// The appearance the host last told, to be saved beside an arrangement.
    /// It is the host's, not the account's, so an account switch keeps it.
    pub(crate) appearance: Option<String>,
    /// Counts the applies, so an appearance answer from before the latest one
    /// (or from before an account switch) is told apart and dropped.
    pub(crate) apply_epoch: u64,
    /// The revision of the record the next save is made against.
    pub(crate) revision: Option<Revision>,
    /// A save is out; another change waits for its answer.
    pub(crate) saving: bool,
    pub(crate) save_again: bool,
    /// What is held came from this browser, not the account.
    pub(crate) device: bool,
    /// The account changed and its record has not been read yet: a load that
    /// finds no layout resets to the default one.
    pub(crate) account_switched: bool,
    /// What to tell when the save now out is accepted.
    pub(crate) told_on_save: Option<ArrangementNotice>,
    /// The record has been read, so the layout on screen is the account's
    /// and may be kept as it changes (§9: the workspace comes back as it was
    /// left). Nothing is kept before, or the default would overwrite it.
    pub(crate) loaded: bool,
    /// Ticks since the layout was last looked at for a change.
    pub(crate) quiet_ticks: u32,
    /// A digest of the layout last sent, and of the one seen at the last look:
    /// a layout is kept once it has held still for a whole look.
    pub(crate) kept: Option<u64>,
    pub(crate) seen: Option<u64>,
}

/// How many ticks pass between looks at the layout. The host ticks with its
/// frames, so this is a couple of seconds; a layout still moving (a seam being
/// dragged, a tab being carried) is kept once it settles.
pub const LAYOUT_LOOK_TICKS: u32 = 120;

fn digest(text: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut h);
    h.finish()
}

impl Arrangements {
    fn find(&self, name: &str) -> Option<usize> {
        let key = fold(name);
        self.items.iter().position(|i| fold(&i.name) == key)
    }

    fn to_text(&self) -> String {
        let items: Vec<Value> = self
            .items
            .iter()
            .map(|i| {
                let mut item = json!({"name": i.name, "document": i.document});
                if let Some(appearance) = &i.appearance {
                    item["appearance"] = Value::String(appearance.clone());
                }
                item
            })
            .collect();
        json!({
            "schema": ARRANGEMENTS_SCHEMA,
            "version": ARRANGEMENTS_VERSION,
            "items": items,
        })
        .to_string()
    }

    /// Read what the record holds. An entry that is not a named document is
    /// skipped and counted; a newer version is read as far as it matches.
    fn from_text(text: &str) -> Result<Record, String> {
        if text.trim().is_empty() {
            return Ok((vec![], 0, None));
        }
        let value: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if value.get("schema").and_then(Value::as_str) != Some(ARRANGEMENTS_SCHEMA) {
            return Err("it is not a list of arrangements".into());
        }
        let version = value.get("version").and_then(Value::as_u64).unwrap_or(0);
        let caveat = (version != u64::from(ARRANGEMENTS_VERSION)).then(|| {
            format!(
                "the list was saved by version {version}; this build reads {ARRANGEMENTS_VERSION}"
            )
        });
        let mut items = Vec::new();
        let mut skipped = 0;
        for entry in value
            .get("items")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            let name = entry
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|n| !n.is_empty() && n.chars().count() <= ARRANGEMENT_NAME_CHARS);
            let document = entry.get("document").filter(|d| d.is_object());
            // An appearance that is not text, or is too large, is left out;
            // the arrangement itself is kept.
            let appearance = entry
                .get("appearance")
                .and_then(Value::as_str)
                .filter(|a| !a.is_empty() && a.len() <= APPEARANCE_MAX_BYTES)
                .map(str::to_owned);
            match (name, document) {
                (Some(name), Some(document))
                    if items.len() < ARRANGEMENT_LIMIT
                        && !items.iter().any(|i: &Item| fold(&i.name) == fold(name)) =>
                {
                    items.push(Item {
                        name: name.to_owned(),
                        document: document.clone(),
                        appearance,
                    });
                }
                _ => skipped += 1,
            }
        }
        Ok((items, skipped, caveat))
    }
}

fn fold(name: &str) -> String {
    name.trim().to_lowercase()
}

pub(crate) fn preset_named(name: &str) -> Option<(&'static str, Preset)> {
    let key = fold(name);
    PRESETS
        .iter()
        .find(|(id, label, _)| fold(id) == key || fold(label) == key)
        .map(|(id, _, preset)| (*id, *preset))
}

/// A live panel and where it sat.
struct Live {
    id: PanelInstanceId,
    kind: String,
    role: DockRole,
    tab: Tab,
}

/// The kinds the default preset seats by their own placement, in the order their tabs stand:
/// Changes before Files, so Changes is the tab that shows over it.
const DEFAULT_SEATED: [&str; 4] = ["theo", "threads", "changes", "files"];

enum Target {
    Preset(Preset),
    Saved(Value),
}

impl Model {
    /// The presets, then the saved arrangements in the order they were made.
    pub fn arrangements(&self) -> Vec<ArrangementInfo> {
        PRESETS
            .iter()
            .map(|(_, label, _)| ArrangementInfo {
                name: (*label).to_owned(),
                builtin: true,
                themed: false,
            })
            .chain(self.arrangements.items.iter().map(|i| ArrangementInfo {
                name: i.name.clone(),
                builtin: false,
                themed: i.appearance.is_some(),
            }))
            .collect()
    }

    pub(crate) fn on_arrangement(&mut self, msg: ArrangementMsg) -> Vec<Effect> {
        match msg {
            ArrangementMsg::Load => {
                if self
                    .layout_pending
                    .values()
                    .any(|operation| *operation == LayoutOp::Load)
                {
                    return vec![];
                }
                self.send_layout(EffectBody::LayoutLoad, LayoutOp::Load, None)
            }
            ArrangementMsg::RetrySave if self.arrangements.revision.is_some() => {
                self.save_arrangements()
            }
            ArrangementMsg::RetrySave => self.on_arrangement(ArrangementMsg::Load),
            ArrangementMsg::Save { .. }
            | ArrangementMsg::Rename { .. }
            | ArrangementMsg::Delete { .. }
                if self.arrangements.device =>
            {
                self.say(ArrangementNotice::NeedsAccountLoad {
                    reason: "These layouts are this browser's copy. Load from your account \
                             before changing them, so the account's record is not overwritten."
                        .into(),
                })
            }
            ArrangementMsg::Save { name } => {
                let name = match self.valid_name(&name) {
                    Ok(name) => name,
                    Err(notice) => return self.say(notice),
                };
                if preset_named(&name).is_some() {
                    return self.say(ArrangementNotice::NameTaken { name });
                }
                let item = Item {
                    name: name.clone(),
                    document: self.document(),
                    appearance: self.arrangements.appearance.clone(),
                };
                match self.arrangements.find(&name) {
                    Some(at) => self.arrangements.items[at] = item,
                    None if self.arrangements.items.len() >= ARRANGEMENT_LIMIT => {
                        return self.say(ArrangementNotice::StoreFull {
                            limit: ARRANGEMENT_LIMIT,
                        });
                    }
                    None => self.arrangements.items.push(item),
                }
                self.arrangements.told_on_save = Some(ArrangementNotice::Saved { name });
                self.save_arrangements()
            }
            ArrangementMsg::Apply { name } => {
                // Any apply makes an appearance answer still out stale.
                self.arrangements.apply_epoch += 1;
                if let Some((id, preset)) = preset_named(&name) {
                    // A preset never touches the appearance.
                    self.apply(id, Target::Preset(preset));
                } else if let Some(at) = self.arrangements.find(&name) {
                    let item = self.arrangements.items[at].clone();
                    if self.apply(&item.name, Target::Saved(item.document))
                        && let Some(appearance) = item.appearance
                    {
                        let op = LayoutOp::Appearance {
                            name: item.name,
                            epoch: self.arrangements.apply_epoch,
                        };
                        let body = EffectBody::AppearanceApply(AppearanceApply { appearance });
                        return self.send_layout(body, op, None);
                    }
                } else {
                    self.notify(Notice::Arrangement(ArrangementNotice::Unknown { name }));
                }
                vec![]
            }
            ArrangementMsg::Appearance { value } => {
                if value.len() > APPEARANCE_MAX_BYTES {
                    return self.say(ArrangementNotice::BadAppearance {
                        reason: format!(
                            "The theme is over {} KiB, more than an arrangement can keep.",
                            APPEARANCE_MAX_BYTES / 1024
                        ),
                    });
                }
                self.arrangements.appearance = (!value.is_empty()).then_some(value);
                vec![]
            }
            ArrangementMsg::Rename { from, to } => {
                let to = match self.valid_name(&to) {
                    Ok(name) => name,
                    Err(notice) => return self.say(notice),
                };
                let Some(at) = self.arrangements.find(&from) else {
                    return self.say(ArrangementNotice::Unknown { name: from });
                };
                let clash = self.arrangements.find(&to).is_some_and(|other| other != at);
                if clash || preset_named(&to).is_some() {
                    return self.say(ArrangementNotice::NameTaken { name: to });
                }
                let from = std::mem::replace(&mut self.arrangements.items[at].name, to.clone());
                self.arrangements.told_on_save = Some(ArrangementNotice::Renamed { from, to });
                self.save_arrangements()
            }
            ArrangementMsg::Delete { name } => {
                let Some(at) = self.arrangements.find(&name) else {
                    return self.say(ArrangementNotice::Unknown { name });
                };
                let name = self.arrangements.items.remove(at).name;
                self.arrangements.told_on_save = Some(ArrangementNotice::Deleted { name });
                self.save_arrangements()
            }
        }
    }

    fn say(&mut self, notice: ArrangementNotice) -> Vec<Effect> {
        self.notify(Notice::Arrangement(notice));
        vec![]
    }

    fn valid_name(&self, name: &str) -> Result<String, ArrangementNotice> {
        let name = name.trim();
        if name.is_empty() {
            return Err(ArrangementNotice::BadName {
                reason: "A name is needed.".into(),
            });
        }
        if name.chars().count() > ARRANGEMENT_NAME_CHARS {
            return Err(ArrangementNotice::BadName {
                reason: format!("A name is at most {ARRANGEMENT_NAME_CHARS} characters."),
            });
        }
        Ok(name.to_owned())
    }

    /// Keep the layout as the person leaves it: at each look, a layout that
    /// differs from the one last sent and has held still since the look before
    /// is saved. Only after the record has been read, and never from a device
    /// copy, whose revision is not the account's.
    pub(crate) fn keep_layout(&mut self) -> Vec<Effect> {
        let a = &mut self.arrangements;
        if !a.loaded || a.device {
            return vec![];
        }
        a.quiet_ticks += 1;
        if a.quiet_ticks < LAYOUT_LOOK_TICKS {
            return vec![];
        }
        a.quiet_ticks = 0;
        let now = digest(&self.document().to_string());
        let a = &mut self.arrangements;
        let settled = a.seen == Some(now);
        a.seen = Some(now);
        if !settled || a.kept == Some(now) {
            return vec![];
        }
        self.save_arrangements()
    }

    /// Send the arrangements and the layout as it is. One save is out at a
    /// time; a change made meanwhile goes out when it is answered.
    fn save_arrangements(&mut self) -> Vec<Effect> {
        if self.arrangements.saving {
            self.arrangements.save_again = true;
            return vec![];
        }
        let current = self.document().to_string();
        self.arrangements.kept = Some(digest(&current));
        let body = EffectBody::LayoutSave(LayoutSave {
            current,
            named_layouts: self.arrangements.to_text(),
        });
        let revision = self.arrangements.revision.clone();
        let sent = self.send_layout(body, LayoutOp::Save, revision);
        self.arrangements.saving = !sent.is_empty();
        sent
    }

    /// Emit an effect the root owns. It is held in the same bound as a
    /// panel's, and a refusal is told.
    fn send_layout(
        &mut self,
        body: EffectBody,
        op: LayoutOp,
        revision: Option<Revision>,
    ) -> Vec<Effect> {
        let id = self.ids.mint();
        let mut effect = Effect::new(id, crate::ids::ResourceRef::None, body);
        if let Some(revision) = revision {
            effect = effect.with_revision(revision);
        }
        if let Err(full) = self.in_flight.register(&effect) {
            self.counters.refused_full += 1;
            self.notify(Notice::EffectsFull { limit: full.limit });
            return vec![];
        }
        self.layout_pending.insert(id, op);
        vec![effect]
    }

    /// The answer to a layout effect the root sent. `None` when `completion`
    /// is not one.
    pub(crate) fn on_layout_completion(&mut self, completion: &Completion) -> Option<Vec<Effect>> {
        let op = self.layout_pending.remove(&completion.effect)?;
        let nobody = Binding {
            resource: crate::ids::ResourceRef::None,
            revision: None,
            generation: None,
        };
        if let Verdict::Drop(stale) = self.in_flight.settle(&nobody, completion) {
            self.counters.dropped += 1;
            self.counters.last_drop = Some(stale);
            return Some(vec![]);
        }
        self.counters.applied += 1;
        let mut effects = vec![];
        match (op, &completion.outcome, &completion.payload) {
            (LayoutOp::Appearance { name, epoch }, outcome, _) => {
                // Another apply, or an account switch, has happened since.
                if epoch != self.arrangements.apply_epoch {
                    self.counters.dropped += 1;
                } else if let Outcome::Refused { reason, .. }
                | Outcome::Failed { reason }
                | Outcome::Uncertain { reason } = outcome
                {
                    self.notify(Notice::Arrangement(
                        ArrangementNotice::AppearanceNotApplied {
                            name,
                            reason: reason.clone(),
                        },
                    ));
                }
            }
            (LayoutOp::Load, Outcome::Accepted, Some(CompletionPayload::LayoutLoaded(loaded))) => {
                let switched = std::mem::take(&mut self.arrangements.account_switched);
                self.arrangements.device = loaded.source == LayoutSource::Device;
                // A device copy's revision is not the account record's: no
                // save is ever based on it.
                self.arrangements.revision =
                    (!self.arrangements.device).then(|| loaded.revision.clone());
                if self.arrangements.device {
                    self.notify(Notice::Arrangement(ArrangementNotice::DeviceCopy));
                }
                if switched && self.picker.holds_keys() {
                    self.picker.update(
                        crate::picker::PickerMsg::Rest,
                        &self.registry,
                        &self.caps,
                        &self.pinned,
                    );
                }
                match &loaded.document {
                    Some(document) => {
                        self.read_record(&document.named_layouts, &document.current);
                    }
                    None => self.arrangements.items.clear(),
                }
                // The new account has no layout: the old account's must not
                // stay on screen.
                let none = loaded
                    .document
                    .as_ref()
                    .is_none_or(|d| d.current.trim().is_empty());
                if switched {
                    if none {
                        self.apply("Default", Target::Preset(Preset::Default));
                    }
                    self.start_like_a_fresh_workbench();
                }
                // What is on screen now is the account's; it is kept from here.
                let shown = digest(&self.document().to_string());
                let a = &mut self.arrangements;
                a.loaded = true;
                a.kept = Some(shown);
                a.seen = Some(shown);
                a.quiet_ticks = 0;
            }
            (LayoutOp::Save, Outcome::Accepted, payload) => {
                self.arrangements.saving = false;
                if let Some(CompletionPayload::LayoutSaved(saved)) = payload {
                    self.arrangements.revision = Some(saved.revision.clone());
                }
                if let Some(told) = self.arrangements.told_on_save.take() {
                    self.notify(Notice::Arrangement(told));
                }
                if std::mem::take(&mut self.arrangements.save_again) {
                    effects = self.save_arrangements();
                }
            }
            (op, outcome, _) => {
                if op == LayoutOp::Save {
                    self.arrangements.saving = false;
                    self.arrangements.save_again = false;
                    self.arrangements.told_on_save = None;
                }
                if op == LayoutOp::Load {
                    self.arrangements.account_switched = false;
                }
                let reason = match outcome {
                    Outcome::Refused { reason, .. }
                    | Outcome::Failed { reason }
                    | Outcome::Uncertain { reason } => reason.clone(),
                    Outcome::Accepted => "The answer carried nothing to read.".into(),
                };
                let notice = if op == LayoutOp::Load {
                    ArrangementNotice::NotRestored { reason }
                } else {
                    ArrangementNotice::NotSaved { reason }
                };
                self.notify(Notice::Arrangement(notice));
            }
        }
        Some(effects)
    }

    /// Take what the account holds: its arrangements, and the layout it was
    /// left in (applied the way an arrangement is, so what is open stays).
    fn read_record(&mut self, named: &str, current: &str) {
        match Arrangements::from_text(named) {
            Ok((items, skipped, caveat)) => {
                self.arrangements.items = items;
                if skipped > 0 || caveat.is_some() {
                    self.notify(Notice::Arrangement(ArrangementNotice::LoadedWithLoss {
                        skipped,
                        reason: caveat.unwrap_or_else(|| "Some entries could not be read.".into()),
                    }));
                }
            }
            Err(reason) => {
                self.arrangements.items.clear();
                self.notify(Notice::Arrangement(ArrangementNotice::LoadedWithLoss {
                    skipped: 0,
                    reason,
                }));
            }
        }
        if !current.trim().is_empty() {
            match serde_json::from_str::<Value>(current) {
                Ok(document) => {
                    self.apply("The saved layout", Target::Saved(document));
                }
                Err(e) => self.notify(Notice::Arrangement(ArrangementNotice::Unreadable {
                    name: "The saved layout".into(),
                    reason: e.to_string(),
                })),
            }
        }
    }

    /// Whether the layouts shown are this browser's copy (a device load) and
    /// not the account's. True until a load from the account succeeds.
    pub fn layout_is_device_copy(&self) -> bool {
        self.arrangements.device
    }

    /// Forget everything that belongs to the account before this one.
    pub(crate) fn forget_arrangements(&mut self, switched: bool) {
        // The appearance is the host's own (the browser's theme), not the old
        // account's: it stays, and is saved with the next arrangement.
        self.arrangements = Arrangements {
            account_switched: switched,
            appearance: self.arrangements.appearance.take(),
            apply_epoch: self.arrangements.apply_epoch + 1,
            ..Arrangements::default()
        };
        self.layout_pending.clear();
    }

    // --- applying ---

    fn live_panels(&self) -> Vec<Live> {
        let mut live = Vec::new();
        for group in self.dock.group_ids() {
            let Some(group) = self.dock.group(group) else {
                continue;
            };
            for tab in group.tabs() {
                let id = PanelInstanceId::new(tab.panel.0.clone());
                if self.panels.contains_key(&id) {
                    live.push(Live {
                        id,
                        kind: tab.kind.name.clone(),
                        role: group.role(),
                        tab: tab.clone(),
                    });
                }
            }
        }
        live
    }

    /// End an account switch where a fresh workbench starts: the keyboard is
    /// on a live panel of the layout (its own focused one, else the
    /// conversation panel, the `theo` kind, when the layout has one) and the
    /// picker rests in its group without taking keys, with no modal over it.
    fn start_like_a_fresh_workbench(&mut self) {
        let on_a_panel = self
            .focus_owner()
            .is_some_and(|id| !self.is_picker_panel(&id));
        let principal = (!on_a_panel)
            .then(|| {
                self.panels
                    .iter()
                    .find(|(_, e)| e.kind.as_str() == "theo")
                    .map(|(id, _)| id.clone())
            })
            .flatten();
        if let Some(id) = principal {
            let _ = self.dock.focus_panel(&Self::dock_id(&id));
        }
        if self.picker.holds_keys() {
            self.picker.update(
                crate::picker::PickerMsg::Rest,
                &self.registry,
                &self.caps,
                &self.pinned,
            );
        }
        self.note_focus_before_picker();
        self.dirty = true;
    }

    /// Whether the layout was applied (it is not when it cannot be read).
    fn apply(&mut self, name: &str, target: Target) -> bool {
        let live = self.live_panels();
        let focused = self.focus_owner();
        let cfg = *self.dock.config();
        let mut caveats = Vec::new();
        let mut repairs = 0;
        let mut unavailable: Vec<String> = Vec::new();
        let mut dropped: Vec<String> = Vec::new();
        // A saved arrangement brings its own focus; a preset keeps where the
        // keyboard is.
        let keep_focus = matches!(target, Target::Preset(_));
        let target_preset = match &target {
            Target::Preset(preset) => Some(*preset),
            Target::Saved(_) => None,
        };
        let mut claims: BTreeMap<PanelId, PanelInstanceId> = BTreeMap::new();
        let mut states: BTreeMap<PanelId, serde_json::Value> = BTreeMap::new();

        let mut dock = match target {
            Target::Preset(preset) => Dock::from_preset(cfg, preset).0,
            Target::Saved(document) => {
                let mut doc = match self.read_saved(&document, &mut caveats) {
                    Ok(doc) => doc,
                    Err(reason) => {
                        self.notify(Notice::Arrangement(ArrangementNotice::Unreadable {
                            name: name.to_owned(),
                            reason,
                        }));
                        return false;
                    }
                };
                // A saved arrangement brings the workspace's appearance with it
                // (one saved before it existed keeps the current one).
                if let Some(appearance) = document.get("appearance") {
                    self.workspace_appearance = Some(appearance.clone()).filter(|a| !a.is_null());
                }
                // A kind this build has no registration for is left out, and
                // named. (One it registers but cannot serve stays as a
                // placeholder that keeps its state, and so does one that kept
                // a document: the person can show it another way, R48.)
                let mut seen_picker = false;
                for group in doc.groups.values_mut() {
                    group.tabs.retain(|tab| {
                        if tab.kind.name == PICKER_KIND {
                            if seen_picker {
                                return false;
                            }
                            seen_picker = true;
                        }
                        let known = self
                            .registry
                            .get(&PanelKind::new(tab.kind.name.as_str()))
                            .is_some()
                            || crate::presentation::document_of_state(&tab.view_state).is_some();
                        if !known && !dropped.contains(&tab.kind.name) {
                            dropped.push(tab.kind.name.clone());
                        }
                        known
                    });
                    if group
                        .active
                        .as_ref()
                        .is_some_and(|a| !group.tabs.iter().any(|t| &t.panel == a))
                    {
                        group.active = group.tabs.first().map(|t| t.panel.clone());
                    }
                }
                self.claim(&mut doc, &live, &mut claims, &mut states);
                let serves = |kind: &theorem_workbench_dock::PanelKind| {
                    self.unserved(&PanelKind::new(kind.name.as_str()), kind.version)
                        .is_none()
                };
                match Dock::restore(doc, cfg, serves) {
                    Ok((dock, report)) => {
                        repairs = report.repairs.len();
                        for panel in &report.unavailable {
                            if claims.contains_key(panel) {
                                continue;
                            }
                            if let Some(kind) = dock
                                .find_panel(panel)
                                .and_then(|g| dock.group(g))
                                .and_then(|g| g.tabs().iter().find(|t| &t.panel == panel))
                                .map(|t| t.kind.name.clone())
                                && !unavailable.contains(&kind)
                            {
                                unavailable.push(kind);
                            }
                        }
                        dock
                    }
                    Err(e) => {
                        self.notify(Notice::Arrangement(ArrangementNotice::Unreadable {
                            name: name.to_owned(),
                            reason: e.to_string(),
                        }));
                        return false;
                    }
                }
            }
        };

        // Panels the arrangement does not name stay open, in the group of
        // their role or, when that is hidden here, the main one.
        let mut entries: BTreeMap<PanelInstanceId, Entry> = BTreeMap::new();
        let mut placed: Vec<PanelInstanceId> = Vec::new();
        for tab in group_tabs(&dock) {
            let id = PanelInstanceId::new(tab.panel.0.clone());
            let kind = PanelKind::new(tab.kind.name.as_str());
            let entry = match claims.get(&tab.panel).and_then(|l| self.panels.remove(l)) {
                Some(entry) => entry,
                None => {
                    let state = states.get(&tab.panel).cloned().unwrap_or_default();
                    let (panel, available) = self.build_panel(&kind, tab.kind.version, &state);
                    Entry {
                        panel,
                        kind,
                        available,
                        body: None,
                        workspace_seen: None,
                        replayed: None,
                    }
                }
            };
            placed.push(id.clone());
            entries.insert(id, entry);
        }
        // The default preset seats the panels it is made of where their kinds open (Threads
        // first, Changes then Files, Changes showing), and lets a resting picker go when Changes
        // or Files stand where it waited.
        let default = matches!(target_preset, Some(Preset::Default));
        let seated = |kind: &str| default && DEFAULT_SEATED.contains(&kind);
        let tools_stand = default
            && live
                .iter()
                .any(|l| matches!(l.kind.as_str(), "changes" | "files"));
        let mut order: Vec<&Live> = live.iter().collect();
        if default {
            let rank = |l: &Live| {
                DEFAULT_SEATED
                    .iter()
                    .position(|k| *k == l.kind)
                    .unwrap_or(0)
            };
            order.sort_by_key(|l| rank(l));
        }
        for l in order {
            if placed.contains(&l.id) {
                continue;
            }
            if l.kind == PICKER_KIND
                && ((tools_stand && self.picker.is_resting())
                    || entries.values().any(|e| e.kind.as_str() == PICKER_KIND))
            {
                continue;
            }
            let role = match seated(&l.kind) {
                true => self
                    .registry
                    .get(&PanelKind::new(l.kind.as_str()))
                    .map_or(l.role, |d| match d.default_placement {
                        crate::registry::Placement::Left => DockRole::Files,
                        crate::registry::Placement::Main => DockRole::Main,
                        crate::registry::Placement::Tools => DockRole::Tools,
                    }),
                false => l.role,
            };
            let at = visible_group(&dock, role);
            let mut tab = l.tab.clone();
            tab.panel = PanelId(l.id.as_str().to_owned());
            if let Some(group) = at {
                let _ = dock.open_panel(tab, OpenAt::Group(group));
            }
            if let Some(entry) = self.panels.remove(&l.id) {
                entries.insert(l.id.clone(), entry);
            }
        }
        if default && let Some(changes) = live.iter().find(|l| l.kind == "changes") {
            let _ = dock.focus_panel(&PanelId(changes.id.as_str().to_owned()));
        }
        if keep_focus
            && let Some(panel) = &focused
            && entries.contains_key(panel)
        {
            let _ = dock.focus_panel(&Self::dock_id(panel));
        }

        let picker_id = entries
            .iter()
            .find(|(_, e)| e.kind.as_str() == PICKER_KIND)
            .map(|(id, _)| id.clone());
        let has_picker = picker_id.is_some();
        if self.picker.holds_keys()
            && let Some(id) = &picker_id
        {
            let _ = dock.focus_panel(&Self::dock_id(id));
        }
        self.dock = dock;
        // A new dock holds nothing a companion hid; settle looks again.
        self.companion_hid = None;
        self.companion_hid_threads = None;
        self.panels = entries;
        self.drag = None;
        self.capture = None;
        self.announced_focus = None;
        self.sync_shortcuts();
        if !has_picker && self.picker.is_open() {
            self.picker.update(
                crate::picker::PickerMsg::Close,
                &self.registry,
                &self.caps,
                &self.pinned,
            );
        }
        if has_picker && !self.picker.holds_keys() && !self.picker.is_resting() {
            self.picker.update(
                crate::picker::PickerMsg::Rest,
                &self.registry,
                &self.caps,
                &self.pinned,
            );
        }
        let notice =
            if caveats.is_empty() && unavailable.is_empty() && dropped.is_empty() && repairs == 0 {
                ArrangementNotice::Applied {
                    name: name.to_owned(),
                }
            } else {
                ArrangementNotice::Partial {
                    name: name.to_owned(),
                    dropped,
                    unavailable,
                    repairs,
                    caveats,
                }
            };
        self.notify(Notice::Arrangement(notice));
        self.dirty = true;
        true
    }

    /// The dock document inside a saved layout, read as far as it can be.
    fn read_saved(
        &self,
        document: &Value,
        caveats: &mut Vec<String>,
    ) -> Result<DockDocument, String> {
        if document.get("schema").and_then(Value::as_str) != Some(DOCUMENT_SCHEMA) {
            return Err("it is not a workbench layout".into());
        }
        let version = document.get("version").and_then(Value::as_u64).unwrap_or(0);
        if version != u64::from(DOCUMENT_VERSION) {
            let which = if version > u64::from(DOCUMENT_VERSION) {
                "a newer"
            } else {
                "an older"
            };
            caveats.push(format!(
                "Saved by {which} version ({version}); read as far as this build can."
            ));
        }
        let mut doc: DockDocument =
            serde_json::from_value(document.get("dock").cloned().unwrap_or_default())
                .map_err(|e| format!("the layout could not be read: {e}"))?;
        if doc.version != theorem_workbench_dock::VERSION {
            caveats.push(format!(
                "The arrangement of groups was saved at version {}; this build reads {}.",
                doc.version,
                theorem_workbench_dock::VERSION
            ));
            doc.version = theorem_workbench_dock::VERSION;
        }
        Ok(doc)
    }

    /// Give each saved tab a live panel of its kind when there is one, and a
    /// fresh id when there is not, so nothing collides with what is open.
    fn claim(
        &mut self,
        doc: &mut DockDocument,
        live: &[Live],
        claims: &mut BTreeMap<PanelId, PanelInstanceId>,
        states: &mut BTreeMap<PanelId, Value>,
    ) {
        let mut free: Vec<&Live> = live.iter().collect();
        let saved: Vec<(PanelId, String)> = doc
            .groups
            .values()
            .flat_map(|g| {
                g.tabs
                    .iter()
                    .map(|t| (t.panel.clone(), t.kind.name.clone()))
            })
            .collect();
        let mut by_saved: BTreeMap<PanelId, PanelInstanceId> = BTreeMap::new();
        for same_id in [true, false] {
            for (panel, kind) in &saved {
                if by_saved.contains_key(panel) {
                    continue;
                }
                let at = free
                    .iter()
                    .position(|l| l.kind == *kind && (!same_id || l.id.as_str() == panel.0));
                if let Some(at) = at {
                    by_saved.insert(panel.clone(), free.remove(at).id.clone());
                }
            }
        }
        let mut rename: BTreeMap<PanelId, PanelId> = BTreeMap::new();
        let mut minted: Vec<String> = Vec::new();
        for (panel, _) in &saved {
            let new = match by_saved.get(panel) {
                Some(live) => PanelId(live.as_str().to_owned()),
                None => {
                    // Not one open, and not one already given out here.
                    let mut n = (self.panels.len() + minted.len()) as u64;
                    loop {
                        n += 1;
                        let fresh = format!("p{n}");
                        if !self
                            .panels
                            .contains_key(&PanelInstanceId::new(fresh.clone()))
                            && !minted.contains(&fresh)
                        {
                            minted.push(fresh.clone());
                            break PanelId(fresh);
                        }
                    }
                }
            };
            rename.insert(panel.clone(), new);
        }
        for group in doc.groups.values_mut() {
            for tab in &mut group.tabs {
                let new = rename[&tab.panel].clone();
                states.insert(new.clone(), std::mem::take(&mut tab.view_state));
                if let Some(live) = by_saved.get(&tab.panel) {
                    claims.insert(new.clone(), live.clone());
                }
                tab.panel = new;
            }
            if let Some(active) = &group.active {
                group.active = rename.get(active).cloned();
            }
        }
    }
}

fn group_tabs(dock: &Dock) -> Vec<Tab> {
    dock.group_ids()
        .into_iter()
        .filter_map(|g| dock.group(g))
        .flat_map(|g| g.tabs().to_vec())
        .collect()
}

/// A shown group of `role`, else the main one, else any shown.
fn visible_group(dock: &Dock, role: DockRole) -> Option<GroupId> {
    let shown = |want: Option<DockRole>| {
        dock.group_ids().into_iter().find(|id| {
            dock.group(*id)
                .is_some_and(|g| !g.is_hidden() && want.is_none_or(|r| g.role() == r))
        })
    };
    shown(Some(role))
        .or_else(|| shown(Some(DockRole::Main)))
        .or_else(|| shown(None))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_message_is_plain_tagged_json_for_the_wasm_boundary() {
        let msg: ArrangementMsg =
            serde_json::from_value(json!({"type": "save", "name": "Writing"})).unwrap();
        assert_eq!(
            msg,
            ArrangementMsg::Save {
                name: "Writing".into()
            }
        );
        let rename = serde_json::to_value(ArrangementMsg::Rename {
            from: "a".into(),
            to: "b".into(),
        })
        .unwrap();
        assert_eq!(rename, json!({"type": "rename", "from": "a", "to": "b"}));
    }

    #[test]
    fn a_record_with_unreadable_entries_keeps_the_rest_and_counts_the_loss() {
        let text = json!({
            "schema": ARRANGEMENTS_SCHEMA, "version": 2,
            "items": [
                {"name": "ok", "document": {"a": 1}},
                {"name": "", "document": {"a": 1}},
                {"name": "no document"},
                {"name": "OK", "document": {"a": 2}},
            ]
        })
        .to_string();
        let (items, skipped, caveat) = Arrangements::from_text(&text).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(skipped, 3);
        assert!(caveat.unwrap().contains("version 2"));
        assert!(Arrangements::from_text("{\"schema\": \"x\"}").is_err());
        assert!(Arrangements::from_text("").unwrap().0.is_empty());
    }

    #[test]
    fn closing_picker_clears_stale_before_picker_when_that_pane_was_closed() {
        use crate::PanelFactories;
        use crate::ids::{ActionId, Actor, PanelKind, ResourceKind};
        use crate::keys::{KeyTable, Overrides, Platform};
        use crate::msg::Msg;
        use crate::registry::{
            ActionDescriptor, ActionIntent, BodyKind, Capabilities, CellSize, PanelDescriptor,
            Placement,
        };
        use crate::semantics::Role;
        use keybinds::{Key, KeyInput, Mods};
        use theorem_workbench_dock::{Dock, DockConfig, Preset};

        let mut reg = crate::builtin::registry();
        for (kind, title, placement) in [
            ("alpha", "Alpha", Placement::Main),
            ("beta", "Beta", Placement::Left),
        ] {
            reg.register(PanelDescriptor {
                kind: PanelKind::new(kind),
                version: 1,
                title: title.into(),
                icon: "x".into(),
                body: BodyKind::Drawn,
                binding: ResourceKind::None,
                actions: vec![ActionDescriptor::new(
                    &format!("{kind}.open"),
                    title,
                    ActionIntent::Open,
                )],
                requires: vec![],
                min_size: CellSize { cols: 10, rows: 4 },
                default_placement: placement,
                theme_roles: vec![],
                semantic_role: Role::Region,
            })
            .unwrap();
        }
        let (keys, issues) = KeyTable::build(&reg, Platform::Other, &Overrides::default());
        assert!(issues.is_empty(), "{issues:?}");
        let dock = Dock::from_preset(DockConfig::default(), Preset::Default).0;
        let mut model = Model::new(
            reg,
            PanelFactories::new(),
            keys,
            Capabilities::default(),
            dock,
        );
        let _ = crate::update::update(
            &mut model,
            Msg::Action {
                id: ActionId::new("alpha.open"),
                actor: Actor::Human,
            },
        );
        let _ = crate::update::update(
            &mut model,
            Msg::Action {
                id: ActionId::new("beta.open"),
                actor: Actor::Human,
            },
        );
        let beta_id = model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "beta")
            .map(|(id, _)| id.clone())
            .expect("beta panel");
        let _ = crate::update::update(
            &mut model,
            Msg::Action {
                id: ActionId::new("picker.open"),
                actor: Actor::Human,
            },
        );
        assert_eq!(model.before_picker.as_ref(), Some(&beta_id));

        // Close the pane `before_picker` points at while the Picker is open.
        let _ = crate::update::update(
            &mut model,
            Msg::Action {
                id: ActionId::new(format!("tab.close.{}", beta_id.as_str())),
                actor: Actor::Human,
            },
        );
        assert!(
            model.panel_ids().all(|(id, _)| id != &beta_id),
            "before_picker target must really be gone"
        );

        // Resting the picker while `before_picker` is gone invokes `refocus_before_picker`
        // and clears the stale `before_picker` reference instead of keeping a dead id.
        let _ = crate::update::update(&mut model, Msg::Picker(crate::picker::PickerMsg::Rest));
        assert!(
            model.before_picker.is_none(),
            "stale before_picker must be cleared when its pane is gone"
        );

        // Take the picker back and press Esc to close it: focus lands on live `alpha`.
        let _ = crate::update::update(&mut model, Msg::Picker(crate::picker::PickerMsg::Take));
        let _ = crate::update::update(&mut model, Msg::Key(KeyInput::new(Key::Esc, Mods::empty())));
        assert!(!model.picker().is_open());
        let landed = model
            .focus()
            .panel
            .expect("focus must land on a live panel after closing picker");
        assert!(
            model
                .panel_ids()
                .any(|(id, k)| id == &landed && k.as_str() == "alpha"),
            "landed panel {landed:?} must be live panel alpha"
        );
        assert_eq!(model.before_picker.as_ref(), Some(&landed));
    }
}
