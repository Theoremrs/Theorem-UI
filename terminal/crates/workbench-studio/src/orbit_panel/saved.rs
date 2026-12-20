//! What the pane does with saved transformations: keep what the run shown has
//! different from another, see what one would make of it, and make that.
//!
//! The owner says what a transformation changes and which runs it is for. A
//! preview is its answer and no run: it lasts until the person makes the run
//! or leaves it, and nothing of it is kept.

use theorem_workbench_core::Ctx;
use theorem_workbench_core::completion::StudioTransformations;
use theorem_workbench_core::effect::{
    EffectBody, StudioTransformationApply, StudioTransformationList, StudioTransformationPreview,
    StudioTransformationRef, StudioTransformationSave,
};
use theorem_workbench_core::ids::Actor;
use theorem_workbench_core::studio::{StudioChanged, StudioPreview, StudioTransformation};
use theorem_workbench_text::field::Field;
use theorem_workbench_text::visible::visible;

use super::{Ask, Ending, List, Listed, OrbitPanel, Typing};
use crate::orbit;

impl OrbitPanel {
    /// The run that what is saved is the difference from: the one compared
    /// with, or else the one this was made from.
    fn before(&self) -> Option<String> {
        let parent = self.run.as_ref().and_then(|run| run.parent.as_ref());
        match &self.against {
            Some(other) => Some(other.id.clone()),
            None => parent.map(|parent| parent.run.clone()),
        }
    }

    /// Save the difference as `name`, or ask for one.
    pub(super) fn save_difference(&mut self, name: Option<String>, cx: &mut Ctx) {
        self.forget_preview();
        let Some(from) = self.before() else {
            return self.refuse(
                "Nothing to save yet. Press l, pick a run and press c: what this one has \
                 different from it is what is saved.",
                cx,
            );
        };
        let Some(name) = name else {
            if matches!(cx.actor(), Actor::Agent { .. }) {
                return self.refuse("Give the name to save it under as the input.", cx);
            }
            self.entry = Some((Typing::Name, Field::new("")));
            return;
        };
        let name = name.trim().to_owned();
        if name.is_empty() {
            return self.refuse("It needs a name.", cx);
        }
        self.entry = None;
        let to = self.id().to_owned();
        self.ask(
            EffectBody::StudioTransformationSave(StudioTransformationSave {
                from,
                to,
                name: name.clone(),
            }),
            Ask::Save(name),
            cx,
        );
    }

    /// Their names, for the command list. Nobody asked for them, so a host
    /// without any says nothing.
    pub(super) fn learn_names(&mut self, cx: &mut Ctx) {
        self.ask(
            EffectBody::StudioTransformationList(StudioTransformationList::default()),
            Ask::Names,
            cx,
        );
    }

    pub(super) fn open_saved(&mut self, cx: &mut Ctx) {
        self.forget_preview();
        self.list = Some(List {
            what: Listed::Saved(None),
            at: 0,
        });
        self.ask_for_saved(cx);
    }

    fn ask_for_saved(&mut self, cx: &mut Ctx) {
        let run = Some(self.id().to_owned());
        self.ask(
            EffectBody::StudioTransformationList(StudioTransformationList { run }),
            Ask::Saved,
            cx,
        );
    }

    pub(super) fn on_saved(&mut self, known: StudioTransformations) {
        let Some(List { what, at }) = &mut self.list else {
            return;
        };
        let Listed::Saved(held) = what else { return };
        *at = (*at).min(known.transformations.len().saturating_sub(1));
        *held = Some(known.transformations);
        self.say_unreadable(&known.unreadable);
    }

    fn picked_saved(&self) -> Option<&StudioTransformation> {
        let list = self.list.as_ref()?;
        let Listed::Saved(Some(known)) = &list.what else {
            return None;
        };
        known.get(list.at)
    }

    pub(super) fn preview_picked(&mut self, cx: &mut Ctx) {
        let Some(saved) = self.picked_saved() else {
            return;
        };
        if !saved.unfit.is_empty() {
            let why = format!(
                "\"{}\" is not for this run. {}",
                visible(&saved.name),
                visible(&saved.unfit.join(" "))
            );
            return self.refuse(why, cx);
        }
        let id = saved.id.clone();
        self.ask_for_preview(id, cx);
    }

    /// Ask what `transformation` would make of the run shown.
    pub(super) fn ask_for_preview(&mut self, transformation: String, cx: &mut Ctx) {
        if self.run.is_none() {
            return self.refuse("No run is open here.", cx);
        }
        let busy = self.preview.is_some() || self.entry.is_some() || self.ending.is_some();
        if busy && matches!(cx.actor(), Actor::Agent { .. }) {
            return self.refuse(
                "Something waits for a person's decision here. Ask again when it is closed.",
                cx,
            );
        }
        self.forget_preview();
        let run = self.id().to_owned();
        self.ask(
            EffectBody::StudioTransformationPreview(StudioTransformationPreview {
                transformation,
                run,
            }),
            Ask::Preview,
            cx,
        );
    }

    /// What is previewed, or still asked for, is not wanted any more: the person went on to
    /// something else, and Enter there must not make a run of it.
    pub(super) fn forget_preview(&mut self) {
        self.preview = None;
        (self.asked).retain(|(_, ask)| !matches!(ask, Ask::Preview));
    }

    pub(super) fn on_preview(&mut self, preview: StudioPreview) {
        let Some(run) = &self.run else { return };
        let first = preview.transformation.changes.first();
        if let Some(at) = first.and_then(|it| run.cases.iter().position(|c| c.name == it.case)) {
            self.case = at;
        }
        (self.list, self.entry) = (None, None);
        self.preview = Some(preview);
    }

    /// Make the run that is previewed.
    pub(super) fn apply(&mut self, cx: &mut Ctx) {
        let Some(preview) = &self.preview else {
            return self.refuse("Preview a saved transformation first.", cx);
        };
        let anyway = !preview.unmet.is_empty();
        if anyway && matches!(cx.actor(), Actor::Agent { .. }) {
            let why = format!(
                "The run is not as the transformation expects, so a person has to decide. {}",
                preview.unmet.join(" ")
            );
            return self.refuse(why, cx);
        }
        let transformation = preview.transformation.id.clone();
        // Once: a second Enter makes no second run.
        self.preview = None;
        let run = self.id().to_owned();
        self.ask(
            EffectBody::StudioTransformationApply(StudioTransformationApply {
                transformation,
                run,
                anyway,
            }),
            Ask::Branch,
            cx,
        );
    }

    /// Ask whether the picked transformation is to be forgotten.
    pub(super) fn start_forgetting(&mut self, cx: &mut Ctx) {
        self.forget_preview();
        if let Some(saved) = self.picked_saved() {
            self.ending = Some(Ending::Saved(saved.id.clone(), saved.name.clone()));
            return;
        }
        self.open_saved(cx);
        self.say("Pick one and press x to forget it.");
    }

    pub(super) fn forget(&mut self, transformation: String, cx: &mut Ctx) {
        self.ask(
            EffectBody::StudioTransformationRemove(StudioTransformationRef { transformation }),
            Ask::Forget,
            cx,
        );
    }

    /// What is left is listed for no run in particular, so ask which of it is
    /// for this one.
    pub(super) fn on_forgotten(&mut self, cx: &mut Ctx) {
        if matches!(
            &self.list,
            Some(List {
                what: Listed::Saved(_),
                ..
            })
        ) {
            self.ask_for_saved(cx);
        }
    }

    // ---- the words ----

    /// What the pane says of the preview, in as many of `rows` as there are:
    /// what changes, and what of this run is not as expected or what comes of
    /// it. Whether each is a warning.
    pub(super) fn preview_words(&self, rows: u16) -> Vec<(String, bool)> {
        let Some(preview) = &self.preview else {
            return vec![];
        };
        let name = visible(&preview.transformation.name);
        let changes = changes_words(&preview.transformation.changes);
        let mut words = vec![(format!(" \"{name}\": {changes}"), false)];
        if preview.unmet.is_empty() {
            words.extend(self.closest_words().map(|words| (words, false)));
        } else {
            words.push((format!(" {}", visible(&preview.unmet.join(" "))), true));
        }
        // With one row, a warning before what it is about.
        if rows == 1 && !preview.unmet.is_empty() {
            words.remove(0);
        }
        words.truncate(usize::from(rows));
        words
    }

    fn closest_words(&self) -> Option<String> {
        let case = self.run.as_ref()?.cases.get(self.case)?;
        let after = self.beside(case)?;
        Some(format!(
            " {} closest {:.6} AU now, {:.6} AU after it",
            visible(&case.name),
            orbit::closest_au(case),
            orbit::closest_au(after)
        ))
    }

    /// Which transformation made the run, and what it changed.
    pub(super) fn receipt_words(&self) -> Option<String> {
        let by = self.run.as_ref()?.by.as_ref()?;
        Some(format!(
            "Made by \"{}\": {}",
            visible(&by.name),
            changes_words(&by.changes)
        ))
    }
}

pub(super) fn saved_words(saved: &StudioTransformation) -> String {
    let name = visible(&saved.name);
    if saved.unfit.is_empty() {
        format!("{name}  {}", changes_words(&saved.changes))
    } else {
        format!(
            "{name}  not for this run: {}",
            visible(&saved.unfit.join(" "))
        )
    }
}

fn changes_words(changes: &[StudioChanged]) -> String {
    let words: Vec<_> = changes
        .iter()
        .map(|change| {
            format!(
                "{}'s {} {} to {}",
                visible(&change.case),
                change.what.name(),
                change.from,
                change.to
            )
        })
        .collect();
    words.join(", ")
}
