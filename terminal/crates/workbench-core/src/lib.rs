//! The interaction core of the Theo Web terminal workbench: the types an Elm
//! root exchanges with its host, and the rules that keep a late answer from
//! overwriting newer work. Pure Rust: no browser, no `ratzilla`.
//!
//! `update` returns [`Effect`]s; the host performs them through their owners
//! and answers with a [`Completion`]; a pane asks [`stale::judge`] what to do
//! with it. Everything that crosses the wasm boundary is serde JSON, and with
//! the `ts` feature each type also derives its TypeScript declaration.

pub mod agent;
pub mod arrangement;
pub mod back;
pub mod builtin;
pub mod caret;
mod commands;
pub mod completion;
pub mod draft;
pub mod effect;
pub mod external;
pub mod factory;
pub mod geometry;
pub mod host;
pub mod icons;
pub mod ids;
pub mod keys;
pub mod lineage;
pub mod lines;
pub mod model;
pub mod msg;
pub mod notice;
pub mod panel;
pub mod panels;
pub mod picker;
pub mod picker_layout;
pub mod presentation;
pub mod queue;
mod redact;
pub mod registry;
pub mod results;
pub mod semantics;
pub mod stale;
pub mod studio;
pub mod table;
pub mod theme;
pub mod threads;
pub mod tree;
pub mod update;
pub mod view;
pub mod work;

pub use arrangement::{ArrangementInfo, ArrangementMsg, ArrangementNotice};
pub use completion::{Completion, CompletionPayload, Outcome};
pub use draft::{DraftAttachment, DraftAttachmentState, ModelChoice, SourceReference};
pub use effect::{Effect, EffectBody, EffectKind, Owner};
pub use external::{ExternalProgram, ExternalRequest};
pub use factory::{OPENER_DEFAULT, OPENER_SPECIFIC, Opener, PanelFactories};
pub use host::{
    HostMessage, LocalProblem, LocalState, LocalStatus, ProgramReport, ProgramState, ProgramStatus,
};
pub use icons::{ICON_WIDTH, Icon, PlacedIcon, file_icon, put_icon, take_icons};
pub(crate) use ids::string_id;
pub use ids::{
    ActionId, Actor, Capability, EffectId, EffectIds, Generation, PanelInstanceId, PanelKind,
    ResourceKind, ResourceRef, Revision, WorkspaceIdentity, client_scoped,
};
pub use model::{
    AppearanceRequest, Counters, Focus, FollowStatus, HostEvent, Model, Notice, RestoreError,
    SurfaceMode, TabDrop, Viewport,
};
pub use msg::{DockMsg, Inbound, Msg, Pointer};
pub use notice::{NoticeLine, NoticeSeverity};
pub use panel::{
    Button, Caret, CaretPhase, CaretShape, Composition, Ctx, EmitError, OpenDocumentState,
    OpenTarget, Panel, PanelMsg, PanelPointer, PickerView, PointerKind, TabLabel, ViewCtx,
};
pub use studio::{
    StudioCase, StudioChanged, StudioLifetime, StudioNews, StudioParent, StudioPreview,
    StudioQuantity, StudioReceipt, StudioRun, StudioTransformation,
};
pub use theme::{Roles, Theme};
pub use tree::semantics;
pub use update::update;
pub use view::view;
