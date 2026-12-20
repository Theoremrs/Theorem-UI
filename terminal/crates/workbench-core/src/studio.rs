//! A Studio run as its owner reports it.
//!
//! The owner keeps the initial conditions and the clock. A view computes what
//! it draws from those two with the solver the run names, so every view of one
//! run shows the same state at the same step, and a view's camera, selection or
//! place in the past is never part of the run.

use serde::{Deserialize, Serialize};

use crate::agent::ActionArgs;
use crate::effect::Effect;
use crate::ids::{ActionId, Actor, PanelInstanceId, ResourceRef};
use crate::model::Model;
use crate::registry::{ActionIntent, Availability, Chooses, PickerRow};

/// The id of the run a workspace has without anyone making it.
pub const WORKSPACE_RUN: &str = "orbits";

/// The Studio view that shows the workspace's own run. Any other run is shown
/// by `orbit/<run id>`.
pub const ORBIT_VIEW: &str = "orbit";

/// The action that uses a saved transformation, by its id after this.
pub(crate) const TRANSFORMATION_USE: &str = "studio.transformation/";

/// The action of the pane that shows a run for it: `option` is the id.
pub const TRANSFORMATION_ACTION: &str = "orbit.transformation";

/// The Studio view that shows `run`.
#[must_use]
pub fn view_of(run: &str) -> String {
    if run == WORKSPACE_RUN {
        ORBIT_VIEW.to_owned()
    } else {
        format!("{ORBIT_VIEW}/{run}")
    }
}

/// The run `view` shows, when it shows one.
#[must_use]
pub fn run_of(view: &str) -> Option<&str> {
    if view == ORBIT_VIEW {
        return Some(WORKSPACE_RUN);
    }
    view.strip_prefix(ORBIT_VIEW)?
        .strip_prefix('/')
        .filter(|run| !run.is_empty())
}

/// How long a run stays.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum StudioLifetime {
    /// Kept on the owner's device until it is ended, by its id.
    Kept,
    /// Ends with the program that owns it.
    Session,
}

/// Two bodies on a closed orbit about their common centre.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioCase {
    pub name: String,
    /// Of the relative orbit, in astronomical units.
    pub semimajor_axis_au: f64,
    /// At least 0 and below 1.
    pub eccentricity: f64,
    pub period_days: f64,
    /// Of the primary and its companion, in solar masses.
    pub masses: [f64; 2],
}

/// The run another was made from, and where that one was.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioParent {
    pub run: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub step: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioRun {
    pub id: String,
    /// What the owner calls it: what it shows, or what a branch changed.
    pub title: String,
    /// Counts what was done to the run (played, paused, stepped, reset), not
    /// the steps it takes by itself.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: u64,
    /// How the state follows from the conditions: `kepler/1`.
    pub solver: String,
    /// How far from the exact distance a view may be, as the owner declared
    /// before the run began.
    pub tolerance_au: f64,
    /// The time one step stands for. It never changes within a run.
    pub step_days: f64,
    pub steps_per_second: u32,
    /// How many steps the run has taken.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub step: u64,
    pub playing: bool,
    pub lifetime: StudioLifetime,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub parent: Option<StudioParent>,
    /// The saved transformation that made it from its parent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub by: Option<StudioReceipt>,
    pub cases: Vec<StudioCase>,
}

/// A condition of a case.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum StudioQuantity {
    SemimajorAxisAu,
    Eccentricity,
    PeriodDays,
    PrimaryMass,
    CompanionMass,
}

impl StudioQuantity {
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::SemimajorAxisAu => "semimajor axis",
            Self::Eccentricity => "eccentricity",
            Self::PeriodDays => "period",
            Self::PrimaryMass => "primary's mass",
            Self::CompanionMass => "companion's mass",
        }
    }
}

/// One thing a transformation changes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioChanged {
    pub case: String,
    pub what: StudioQuantity,
    /// What it was in the run the transformation was saved from.
    pub from: f64,
    pub to: f64,
}

/// What made a run, kept with it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioReceipt {
    pub transformation: String,
    /// What it was called then.
    pub name: String,
    pub changes: Vec<StudioChanged>,
}

/// What one run had different from another, saved under a name to be done to
/// others.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioTransformation {
    pub id: String,
    pub name: String,
    pub changes: Vec<StudioChanged>,
    /// What it does, in words.
    #[serde(default)]
    pub fallback: String,
    /// Why it cannot be done to the run that was asked about. Empty when it
    /// can, or when no run was named.
    #[serde(default)]
    pub unfit: Vec<String>,
}

/// What a run would be after a transformation. Nothing was made.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StudioPreview {
    pub transformation: StudioTransformation,
    /// It has no id a run could be opened by.
    pub run: StudioRun,
    /// What of the run was not as it was where the transformation was saved.
    #[serde(default)]
    pub unmet: Vec<String>,
}

/// What the owner says of a run a view shows, without being asked.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum StudioNews {
    /// As it is now. It stands on its own: a view that missed an earlier one
    /// has lost nothing, and an older one is ignored.
    Now { run: Box<StudioRun> },
    /// It was ended for good.
    Ended,
    /// It cannot be read for the time being, so nothing is known of it but how
    /// it was. The next `Now` is after that.
    Lost { reason: String },
}

impl StudioRun {
    /// Whether `other` is a later state of the same run.
    pub fn precedes(&self, other: &Self) -> bool {
        self.id == other.id && (self.revision, self.step) < (other.revision, other.step)
    }
}

impl Model {
    /// The saved transformations by their names, for the panel the command list
    /// is about. Those that show something a transformation cannot change say
    /// so, so nobody looks for what is missing.
    pub(crate) fn transformation_rows(&self, target: Option<&PanelInstanceId>) -> Vec<PickerRow> {
        let action = ActionId::new(TRANSFORMATION_ACTION);
        let (Some((owner, _)), Some(entry)) = (
            self.registry.action(&action),
            target.and_then(|id| self.panels.get(id)),
        ) else {
            return vec![];
        };
        let cannot = |shown: &str| Availability::Unavailable {
            reason: format!("It changes an orbit run, and this pane shows {shown}."),
        };
        let availability = match entry.binding().resource {
            _ if !entry.available => return vec![],
            _ if entry.kind == owner.kind => Availability::Available,
            ResourceRef::Studio { .. } => cannot("another Studio view"),
            ResourceRef::Table { .. } => cannot("a table"),
            _ => return vec![],
        };
        self.transformations
            .iter()
            .map(|(id, name)| PickerRow {
                action: ActionId::new(format!("{TRANSFORMATION_USE}{id}")),
                panel: owner.kind.clone(),
                title: format!("Transformation: {name}"),
                intent: ActionIntent::Local,
                availability: availability.clone(),
                pinned: false,
                chooses: Chooses::Opens,
                pinnable: false,
                shortcut: None,
                glyph: None,
            })
            .collect()
    }

    /// Preview a saved transformation on the run that is shown.
    pub(crate) fn use_transformation(
        &mut self,
        transformation: &str,
        actor: &Actor,
        on: Option<PanelInstanceId>,
    ) -> Vec<Effect> {
        let args = ActionArgs {
            input: None,
            option: Some(transformation.to_owned()),
        };
        let before = std::mem::replace(&mut self.acting_args, args);
        let effects = self.run_action(ActionId::new(TRANSFORMATION_ACTION), actor.clone(), on);
        self.acting_args = before;
        effects
    }
}
