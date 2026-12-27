//! The root's state: one dock, the panels it holds, and everything `update`
//! needs to route, judge and persist (ARCHITECTURE section 3, R33).

use std::collections::BTreeMap;

use ratatui::layout::{Direction, Rect};
use serde_json::{Value, json};
use theorem_workbench_dock::{
    CellMetrics, Dock, DockDocument, DockError, GroupId, PanelId, RestoreReport, Role as DockRole,
    SolvedFrame,
};
use theorem_workbench_text::visible::visible;

use crate::effect::EffectKind;
use crate::factory::PanelFactories;
use crate::host::HostMessage;
use crate::ids::{
    ActionId, EffectId, EffectIds, PanelInstanceId, PanelKind, ResourceRef, WorkspaceIdentity,
};
use crate::keys::KeyTable;
use crate::panel::{Panel, PickerView};
use crate::panels::{PICKER_KIND, Unavailable};
use crate::picker::Picker;
use crate::queue::{QueueLimits, SourceQueues};
use crate::registry::{ActionIntent, Capabilities, PickerSlot, Refusal, Registry, VersionCheck};
use crate::stale::{Binding, InFlight, Stale};

/// Effects that may be outstanding at once, across every panel.
pub const IN_FLIGHT_LIMIT: usize = 256;
/// How many notices wait to be taken.
pub const NOTICE_LIMIT: usize = 16;

pub const DOCUMENT_SCHEMA: &str = "theorem.workbench";
pub const DOCUMENT_VERSION: u32 = 1;

/// The grid the dock is solved for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Viewport {
    pub area: Rect,
    pub metrics: CellMetrics,
}

/// What `update` did with answers and events it did not hand to a panel.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counters {
    /// Completions applied to the panel that asked.
    pub applied: u64,
    /// Completions kept only for a resource the panel is no longer bound to.
    pub cached: u64,
    /// Completions and host messages dropped as stale (AC-43).
    pub dropped: u64,
    pub last_drop: Option<Stale>,
    /// Effects a panel emitted that the in-flight bound refused.
    pub refused_full: u64,
    /// Retained host messages pushed out by their bounds, oldest first.
    pub evicted: u64,
    /// Notices pushed out of a full queue (told by `Notice::Overflow`).
    pub notices_dropped: u64,
}

/// Why the last operation did nothing. Read it with [`Model::take_notice`].
#[derive(Clone, Debug, PartialEq)]
pub enum Notice {
    Refused(Refusal),
    Dock(DockError),
    /// A `Create`, `Start` or `Destroy` action named a kind with no open panel
    /// to supply its payload.
    NoPanel(ActionId),
    /// Too many effects were waiting for answers: this one was not sent. The
    /// ones already waiting are untouched.
    EffectsFull {
        limit: usize,
    },
    /// Notices were lost because none was taken in time.
    Overflow {
        dropped: u32,
    },
    /// What a saved arrangement did or could not do.
    Arrangement(crate::arrangement::ArrangementNotice),
}

/// Where keys and focus are now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Focus {
    pub group: GroupId,
    /// The active panel of the focused group.
    pub panel: Option<PanelInstanceId>,
    /// The picker is open and owns the keys (not while it only rests).
    pub modal: bool,
    /// The window has focus.
    pub window: bool,
}

pub(crate) struct Entry {
    pub(crate) panel: Box<dyn Panel>,
    pub(crate) kind: PanelKind,
    /// A real panel, not the placeholder.
    pub(crate) available: bool,
    /// The body last announced to the panel.
    pub(crate) body: Option<Rect>,
    /// The workspace generation last announced to the panel.
    pub(crate) workspace_seen: Option<u64>,
    /// The resource whose retained snapshot this panel was last handed (or
    /// found none for), so each binding is replayed once.
    pub(crate) replayed: Option<ResourceRef>,
}

/// How many conversations' latest snapshots the root keeps for panels that
/// mount later, and how many workspaces' session lists. The oldest goes first.
pub(crate) const RETAINED_SNAPSHOTS: usize = 32;
pub(crate) const RETAINED_SESSION_LISTS: usize = 4;
/// How many paths' latest diagnostics the root keeps.
pub(crate) const RETAINED_DIAGNOSTIC_PATHS: usize = 256;
/// How many documents' latest local state the root keeps.
pub(crate) const RETAINED_LOCALS: usize = 256;

/// The latest state a panel mounted later needs and would otherwise have
/// missed: one `ConversationSnapshot` per conversation resource and one
/// `TerminalSessions` per workspace, oldest first, both bounded.
#[derive(Default)]
pub(crate) struct Retained {
    pub(crate) snapshots: Vec<(ResourceRef, HostMessage)>,
    pub(crate) sessions: Vec<(String, HostMessage)>,
    /// The latest `ThreadsChanged` of the account.
    pub(crate) threads: Option<HostMessage>,
    /// The latest draft attachment list and model list of each conversation.
    pub(crate) attachments: Vec<(ResourceRef, HostMessage)>,
    pub(crate) models: Vec<(ResourceRef, HostMessage)>,
    /// The latest `DiagnosticsSet` per path, oldest first.
    pub(crate) diagnostics: Vec<(String, HostMessage)>,
    /// The latest `DocumentLocal` of each document.
    pub(crate) locals: Vec<(ResourceRef, HostMessage)>,
    /// Runs the page said finished, oldest first, at most `ENDED_RUNS`.
    pub(crate) ended: std::collections::VecDeque<String>,
    /// How many held messages their bounds have pushed out, oldest first.
    pub(crate) evicted: u64,
}

/// How many finished runs the root keeps for terminal panels opened later.
const ENDED_RUNS: usize = 256;

impl Retained {
    /// Keep `runs` as finished, oldest pushed out past the bound.
    pub(crate) fn keep_ended_runs(&mut self, runs: &[String]) {
        for run in runs {
            if self.ended.contains(run) {
                continue;
            }
            if self.ended.len() == ENDED_RUNS {
                self.ended.pop_front();
                self.evicted += 1;
            }
            self.ended.push_back(run.clone());
        }
    }

    /// The finished runs held, as one message, or none when there are none.
    pub(crate) fn ended_runs(&self) -> Option<HostMessage> {
        (!self.ended.is_empty()).then(|| HostMessage::RunsEnded {
            runs: self.ended.iter().cloned().collect(),
        })
    }

    /// Keep `message` as the latest for `resource`, unless the one held is
    /// newer (a late, older snapshot never replaces it).
    pub(crate) fn keep_snapshot(&mut self, resource: &ResourceRef, message: &HostMessage) {
        let incoming = match message {
            HostMessage::ConversationSnapshot { revision, .. } => revision,
            _ => return,
        };
        if let Some(at) = self.snapshots.iter().position(|(r, _)| r == resource) {
            let newer = matches!(
                &self.snapshots[at].1,
                HostMessage::ConversationSnapshot { revision, .. }
                    if revision.order(incoming) == Some(std::cmp::Ordering::Greater)
            );
            if newer {
                return;
            }
            self.snapshots.remove(at);
        }
        self.snapshots.push((resource.clone(), message.clone()));
        if self.snapshots.len() > RETAINED_SNAPSHOTS {
            self.evicted += 1;
            self.snapshots.remove(0);
        }
    }

    pub(crate) fn keep_sessions(&mut self, workspace: &str, message: &HostMessage) {
        self.sessions.retain(|(w, _)| w != workspace);
        self.sessions.push((workspace.to_owned(), message.clone()));
        if self.sessions.len() > RETAINED_SESSION_LISTS {
            self.evicted += 1;
            self.sessions.remove(0);
        }
    }

    /// Keep `message` (a `DiagnosticsSet`) as the latest for its path. False
    /// when the one held is newer or unordered against it: the set is stale.
    pub(crate) fn keep_diagnostics(&mut self, message: &HostMessage) -> bool {
        let HostMessage::DiagnosticsSet { path, revision, .. } = message else {
            return false;
        };
        if let Some(at) = self.diagnostics.iter().position(|(p, _)| p == path) {
            let older = matches!(
                &self.diagnostics[at].1,
                HostMessage::DiagnosticsSet { revision: held, .. }
                    if revision.order(held) == Some(std::cmp::Ordering::Less)
            );
            if older {
                return false;
            }
            self.diagnostics.remove(at);
        }
        self.diagnostics.push((path.clone(), message.clone()));
        if self.diagnostics.len() > RETAINED_DIAGNOSTIC_PATHS {
            self.evicted += 1;
            self.diagnostics.remove(0);
        }
        true
    }

    /// Keep the latest local state of a document, bounded.
    pub(crate) fn keep_local(&mut self, resource: &ResourceRef, message: &HostMessage) {
        self.locals.retain(|(r, _)| r != resource);
        self.locals.push((resource.clone(), message.clone()));
        if self.locals.len() > RETAINED_LOCALS {
            self.evicted += 1;
            self.locals.remove(0);
        }
    }

    pub(crate) fn forget_local(&mut self, resource: &ResourceRef) {
        self.locals.retain(|(r, _)| r != resource);
    }

    pub(crate) fn forget_diagnostics(&mut self, path: &str) {
        self.diagnostics.retain(|(p, _)| p != path);
    }

    /// Keep the latest draft attachment list for `resource`; each message is
    /// the whole list, so it replaces the one held.
    pub(crate) fn keep_attachments(&mut self, resource: &ResourceRef, message: &HostMessage) {
        self.evicted += u64::from(keep_latest(&mut self.attachments, resource, message));
    }

    /// Keep the latest model list for `resource`.
    pub(crate) fn keep_models(&mut self, resource: &ResourceRef, message: &HostMessage) {
        self.evicted += u64::from(keep_latest(&mut self.models, resource, message));
    }

    /// A conversation that was ended is forgotten.
    pub(crate) fn forget(&mut self, resource: &ResourceRef) {
        self.snapshots.retain(|(r, _)| r != resource);
        self.attachments.retain(|(r, _)| r != resource);
        self.models.retain(|(r, _)| r != resource);
    }
}

fn keep_latest(
    held: &mut Vec<(ResourceRef, HostMessage)>,
    resource: &ResourceRef,
    message: &HostMessage,
) -> bool {
    held.retain(|(r, _)| r != resource);
    held.push((resource.clone(), message.clone()));
    let full = held.len() > RETAINED_SNAPSHOTS;
    if full {
        held.remove(0);
    }
    full
}

impl Entry {
    pub(crate) fn binding(&self) -> Binding {
        self.panel.binding().unwrap_or(Binding {
            resource: ResourceRef::None,
            revision: None,
            generation: None,
        })
    }
}

/// A splitter being dragged. `grab` is how far inside the gutter the pointer
/// went down, so the gutter follows the pointer without jumping.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Drag {
    pub(crate) path: Vec<bool>,
    pub(crate) axis: Direction,
    pub(crate) grab: i32,
    /// The dock as it was when the drag began, for Esc to put back.
    pub(crate) start: Box<Dock>,
}

/// A tab held by the pointer: pressed, and once it has travelled, carried to
/// a pane (into its tabs, or to one of its sides as a new pane).
#[derive(Clone, Debug)]
pub(crate) struct TabDrag {
    pub(crate) panel: PanelId,
    pub(crate) x: u16,
    pub(crate) y: u16,
    /// It has travelled far enough to be a drag rather than a press.
    pub(crate) moving: bool,
    /// Where letting go would put it.
    pub(crate) drop: Option<TabDrop>,
}

/// What the person asked to restyle: one pane's terminal, or the whole
/// workspace's (`panel` is `None`).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppearanceRequest {
    pub panel: Option<PanelInstanceId>,
}

/// Where a carried tab lands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TabDrop {
    /// Among the tabs of that pane.
    Into(GroupId),
    /// A new pane on that side of that pane.
    Split(GroupId, theorem_workbench_dock::NavDirection),
}

/// Follow the agent: whether the views go where an agent run edits, and which
/// runs count. On until the person pauses it (their own navigation, or the
/// action), as the page's `useFollow` starts.
#[derive(Debug)]
pub(crate) struct FollowState {
    pub(crate) on: bool,
    pub(crate) runs: std::collections::BTreeSet<String>,
    /// The panel the last follow opened, replaced by the next one while the
    /// person has not touched it.
    pub(crate) preview: Option<PanelInstanceId>,
}

impl Default for FollowState {
    fn default() -> Self {
        Self {
            on: true,
            runs: Default::default(),
            preview: None,
        }
    }
}

/// What Follow the agent shows: whether it is on and how many runs it follows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FollowStatus {
    pub on: bool,
    pub runs: usize,
}

/// What a companion changed to leave Theo out: the group it hid, the focus
/// history before, and where hiding moved the focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CompanionHold {
    pub(crate) group: GroupId,
    pub(crate) focus: GroupId,
    pub(crate) prev: Option<GroupId>,
    pub(crate) moved_to: GroupId,
}

/// How the model presents panels: a multi-group dock (full terminal
/// workspace) or a single chromeless panel hosted inside Theorem's page
/// composition layout.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SurfaceMode {
    #[default]
    Dock,
    SinglePanel,
}

/// Cross-panel intents emitted by a panel running in [`SurfaceMode::SinglePanel`],
/// routed out to Theorem's page composition layer instead of opening internal dock tabs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostEvent {
    Open(crate::panel::OpenTarget),
    Reference(crate::draft::SourceReference),
    SwitchConversation { project: String, thread: String },
}

/// How long person keyboard input is paused after a non-person action (or its
/// completion) moves which pane or modal holds the keyboard, when the new pane
/// is not waiting for a confirmation or approval. Each fresh dropped key
/// restarts the wait.
pub const KEY_HOLD_MS: f64 = 500.0;

#[cfg(target_arch = "wasm32")]
fn default_clock() -> Option<fn() -> f64> {
    None
}

#[cfg(not(target_arch = "wasm32"))]
fn default_clock() -> Option<fn() -> f64> {
    fn system_clock() -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |since| since.as_secs_f64() * 1000.0)
    }
    Some(system_clock)
}

pub struct Model {
    pub(crate) registry: Registry,
    pub(crate) factories: PanelFactories,
    pub(crate) keys: KeyTable,
    pub(crate) caps: Capabilities,
    pub(crate) pinned: std::collections::BTreeSet<PanelKind>,

    pub(crate) dock: Dock,
    pub(crate) panels: BTreeMap<PanelInstanceId, Entry>,
    pub(crate) picker: Picker,

    pub(crate) ids: EffectIds,
    pub(crate) in_flight: InFlight,
    /// The panel that emitted each pending effect.
    pub(crate) origins: BTreeMap<EffectId, PanelInstanceId>,
    /// The actor whose work emitted each pending effect.
    pub(crate) origin_actors: BTreeMap<EffectId, crate::ids::Actor>,
    /// The panel that started each search whose pages are still arriving.
    pub(crate) searches: BTreeMap<String, PanelInstanceId>,
    pub(crate) retained: Retained,
    pub(crate) queues: SourceQueues,
    /// The workspace and environment the host last named.
    pub(crate) workspace: WorkspaceIdentity,
    /// Names this page session in the ids its panels mint for an owner that remembers them, such as a
    /// document edit's operation id: the owner journals those for the workspace's life, past this page.
    /// Empty until the host names it.
    pub(crate) client: String,
    /// Effect kinds some `Destroy` action emits: a view closing may not.
    pub(crate) destroying: Vec<EffectKind>,

    pub(crate) viewport: Option<Viewport>,
    pub(crate) frame: Option<SolvedFrame>,
    pub(crate) window_focused: bool,
    /// Reduced motion as the host last said, and what each panel was last told.
    pub(crate) reduced_motion: bool,
    pub(crate) motion_told: BTreeMap<PanelInstanceId, bool>,
    /// The open-documents list each repository panel was last given.
    pub(crate) documents_told: BTreeMap<PanelInstanceId, Vec<crate::panel::OpenDocumentState>>,
    pub(crate) follow: FollowState,
    /// The panels that have been handed the retained diagnostics.
    pub(crate) diagnostics_told: std::collections::BTreeSet<PanelInstanceId>,
    pub(crate) announced_focus: Option<PanelInstanceId>,
    /// The last panel other than the picker that owned the keyboard: where
    /// focus goes back to when the picker closes.
    pub(crate) before_picker: Option<PanelInstanceId>,
    /// The panel the presentation chooser was opened for.
    pub(crate) presentation_target: Option<PanelInstanceId>,
    /// The panel whose tab the name entry is naming.
    pub(crate) naming_tab: Option<PanelInstanceId>,
    pub(crate) drag: Option<Drag>,
    pub(crate) tab_drag: Option<TabDrag>,
    /// How the workspace's terminals look where they differ from the
    /// application's theme: the host's own record, saved with the layout and
    /// with each saved arrangement, never read here (SPEC-THEOREM-IMMERSIVE-
    /// AGENT-WORKSPACE-1.0 §5.4, §8).
    pub(crate) workspace_appearance: Option<Value>,
    /// The theme a pane is drawn in where the host resolved one of its own
    /// (application, then workspace, then the pane's record), by panel.
    pub(crate) pane_themes: std::collections::HashMap<PanelInstanceId, crate::theme::Theme>,
    /// A pane whose appearance the person asked to edit, for the host to take.
    pub(crate) appearance_request: Option<AppearanceRequest>,
    /// The panel that had the keyboard when the drawer opened: where Esc
    /// returns it.
    pub(crate) before_drawer: Option<PanelInstanceId>,
    /// The panel that owned the keyboard when the last frame settled, so a
    /// drawer that opens because focus moved into it knows where focus was.
    pub(crate) settled_focus: Option<PanelInstanceId>,
    /// Whether the host stands the workbench beside the conversation.
    pub(crate) companion: bool,
    /// The immersive workspace's chrome is on (`Msg::Immersive`).
    pub(crate) immersive: bool,
    /// Presentation mode: full multi-group dock or single chromeless panel.
    pub(crate) surface_mode: SurfaceMode,
    /// Active panel instance when [`surface_mode`](Self::surface_mode) is
    /// [`SurfaceMode::SinglePanel`].
    pub(crate) single_panel: Option<PanelInstanceId>,
    /// Cross-panel intents queued while running in [`SurfaceMode::SinglePanel`].
    pub(crate) host_events: Vec<HostEvent>,
    /// The conversation panel's group a companion hid, and the focus history
    /// from before, so the saved layout and the whole sheet get both back.
    pub(crate) companion_hid: Option<CompanionHold>,
    /// The threads-only group hidden in companion mode so the drawer keeps one
    /// clean row of open-work tabs instead of splitting beside chat.
    pub(crate) companion_hid_threads: Option<GroupId>,
    /// The highest panel number minted, so a closed panel's id is not reused.
    pub(crate) panel_seq: u64,
    /// The account's saved arrangements, and the layout effects the root has
    /// out for them.
    pub(crate) arrangements: crate::arrangement::Arrangements,
    pub(crate) layout_pending: BTreeMap<EffectId, crate::arrangement::LayoutOp>,
    /// The panel holding the pointer between a press in its body and the release.
    pub(crate) capture: Option<PanelInstanceId>,
    /// Who the action being run is for; a person for everything else.
    pub(crate) acting: crate::ids::Actor,
    /// The arguments of the action being run; empty for everything else.
    pub(crate) acting_args: crate::agent::ActionArgs,
    /// The panel the action being captured opened or acted on first.
    pub(crate) acted_panel: Option<PanelInstanceId>,

    pub(crate) counters: Counters,
    /// Notices not yet taken, oldest first, at most [`NOTICE_LIMIT`].
    pub(crate) notices: std::collections::VecDeque<Notice>,
    /// How many were pushed out of a full queue, told by a `Notice::Overflow`.
    pub(crate) notices_overflowed: u32,
    /// The notice the row shows until the next key press, expiry, or notice.
    pub(crate) transient: Option<crate::notice::NoticeLine>,
    /// Remaining ticks before a routine Info/Success transient notice clears automatically.
    pub(crate) transient_ttl: u16,
    /// Queue notices for `take_notice` (the default).
    pub(crate) queue_notices: bool,
    /// Every notice raised while an agent entry runs, for its answer.
    pub(crate) captured: Option<Vec<Notice>>,
    /// Millisecond clock shared with the host (same clock as the approval card).
    /// When `None` (for example on wasm32 before the host wires a clock), timed
    /// holds do not run so keys can never stay paused forever.
    pub(crate) clock: Option<fn() -> f64>,
    /// When a non-person action (or its completion) last moved keyboard focus,
    /// or a fresh dropped key restarted the wait.
    pub(crate) key_hold_since: Option<f64>,
    /// Ignore IME composition updates and ends until the next `Composition::Start`,
    /// set whenever a hold starts or sees a composition event so a half-finished
    /// composition cannot commit or stick after focus moves.
    pub(crate) ignore_composition: bool,
    /// Set during one `update` call when a deferred agent `Ctx::open_as` opened
    /// or focused a panel (for example after an admitted terminal appears).
    pub(crate) agent_opened: bool,
    pub(crate) dirty: bool,
}

impl Model {
    /// A model over `dock`, which may already hold empty groups (a preset).
    /// The picker's panel is registered here; every other kind comes from
    /// `factories`.
    pub fn new(
        registry: Registry,
        mut factories: PanelFactories,
        keys: KeyTable,
        caps: Capabilities,
        dock: Dock,
    ) -> Self {
        factories.register(PICKER_KIND, |_, _| Box::new(crate::panels::PickerPanel));
        let mut destroying: Vec<EffectKind> = registry
            .panels()
            .iter()
            .flat_map(|p| &p.actions)
            .filter(|a| a.intent == ActionIntent::Destroy)
            .flat_map(|a| a.emits.iter().copied())
            .collect();
        destroying.dedup();
        let mut model = Self {
            registry,
            factories,
            keys,
            caps,
            pinned: Default::default(),
            dock,
            panels: BTreeMap::new(),
            picker: Picker::default(),
            ids: EffectIds::default(),
            in_flight: InFlight::new(IN_FLIGHT_LIMIT),
            origins: BTreeMap::new(),
            origin_actors: BTreeMap::new(),
            searches: BTreeMap::new(),
            retained: Retained::default(),
            queues: SourceQueues::new(QueueLimits::default()),
            workspace: WorkspaceIdentity::default(),
            client: String::new(),
            destroying,
            viewport: None,
            frame: None,
            window_focused: true,
            reduced_motion: false,
            motion_told: BTreeMap::new(),
            documents_told: BTreeMap::new(),
            follow: FollowState::default(),
            diagnostics_told: std::collections::BTreeSet::new(),
            announced_focus: None,
            before_picker: None,
            presentation_target: None,
            naming_tab: None,
            workspace_appearance: None,
            pane_themes: Default::default(),
            appearance_request: None,
            drag: None,
            tab_drag: None,
            before_drawer: None,
            settled_focus: None,
            companion: false,
            immersive: false,
            surface_mode: SurfaceMode::Dock,
            single_panel: None,
            host_events: Vec::new(),
            companion_hid: None,
            companion_hid_threads: None,
            panel_seq: 0,
            arrangements: Default::default(),
            layout_pending: BTreeMap::new(),
            capture: None,
            acting: crate::ids::Actor::Human,
            acting_args: Default::default(),
            acted_panel: None,
            counters: Counters::default(),
            notices: std::collections::VecDeque::new(),
            notices_overflowed: 0,
            transient: None,
            transient_ttl: 0,
            queue_notices: true,
            captured: None,
            clock: default_clock(),
            key_hold_since: None,
            ignore_composition: false,
            agent_opened: false,
            dirty: true,
        };
        model.sync_shortcuts();
        model
    }

    /// Set the millisecond clock used for the post-move key-hold timer.
    pub fn set_clock(&mut self, clock: fn() -> f64) {
        self.clock = Some(clock);
    }

    /// Clear the millisecond clock (no timed hold without a clock).
    pub fn clear_clock(&mut self) {
        self.clock = None;
    }

    /// True when the pane or modal that currently receives keyboard input is
    /// waiting for an answer where Enter or a single key would submit something.
    pub fn focused_takes_an_answer(&self) -> bool {
        if self.picker.holds_keys() {
            return self.picker.takes_an_answer();
        }
        self.focus_owner().is_some_and(|id| {
            self.panels
                .get(&id)
                .is_some_and(|e| e.available && e.panel.takes_an_answer())
        })
    }

    /// True while person keyboard input is paused after a non-person action
    /// (or its completion) changed which pane or modal receives keys. When the
    /// focused pane or picker takes an answer, time never ends the hold.
    pub fn keys_held(&self) -> bool {
        let Some(since) = self.key_hold_since else {
            return false;
        };
        if self.focused_takes_an_answer() {
            return true;
        }
        let Some(clock) = self.clock else {
            return false;
        };
        let elapsed = clock() - since;
        elapsed >= 0.0 && elapsed < KEY_HOLD_MS
    }

    pub(crate) fn hold_keys(&mut self) {
        if self.clock.is_some() || self.focused_takes_an_answer() {
            self.key_hold_since = Some(self.clock.map_or(0.0, |c| c()));
            self.ignore_composition = true;
            self.dirty = true;
        }
    }

    pub(crate) fn clear_key_hold(&mut self) {
        if self.key_hold_since.take().is_some() {
            self.dirty = true;
        }
    }

    /// Whether `id` is refused for agents (either in the registry or before it).
    pub fn is_human_only_action(&self, id: &ActionId) -> bool {
        let name = id.as_str();
        name.starts_with(crate::builtin::ACTION_THEO_QUEUE)
            || matches!(
                name,
                crate::picker::LAYOUT_DELETE | crate::picker::LAYOUT_RENAME
            )
            || self
                .registry
                .action(id)
                .is_some_and(|(_, descriptor)| descriptor.human_only)
    }

    pub fn dock(&self) -> &Dock {
        &self.dock
    }

    /// Whether the model renders a full multi-group dock or a single chromeless panel.
    pub fn surface_mode(&self) -> SurfaceMode {
        self.surface_mode
    }

    /// The single hosted panel instance when running in [`SurfaceMode::SinglePanel`].
    pub fn single_panel_id(&self) -> Option<&PanelInstanceId> {
        (self.surface_mode == SurfaceMode::SinglePanel)
            .then_some(self.single_panel.as_ref())
            .flatten()
    }

    /// Drain cross-panel intents emitted while running in [`SurfaceMode::SinglePanel`].
    pub fn take_host_events(&mut self) -> Vec<HostEvent> {
        std::mem::take(&mut self.host_events)
    }

    /// Serialized view state of the hosted panel in [`SurfaceMode::SinglePanel`].
    pub fn single_panel_state(&self) -> Option<Value> {
        let id = self.single_panel_id()?;
        let entry = self.panels.get(id)?;
        let mut state = entry.panel.serialize();
        // A document shown another way remembers which way, so the host can
        // remount the kind it hosts and get back the presentation chosen.
        if entry.available
            && !self.presentations_of(id).is_empty()
            && let Value::Object(fields) = &mut state
        {
            fields.insert(
                crate::presentation::PRESENTATION_KEY.to_owned(),
                Value::String(entry.kind.as_str().to_owned()),
            );
        }
        Some(state)
    }

    /// Current tab label (title + dirty flag) of the hosted panel in [`SurfaceMode::SinglePanel`].
    pub fn single_panel_tab_label(&self) -> Option<crate::panel::TabLabel> {
        let id = self.single_panel_id()?;
        let entry = self.panels.get(id)?;
        let registered = self
            .registry
            .get(&entry.kind)
            .map_or(entry.kind.as_str(), |desc| desc.title.as_str());
        Some(self.tab_label(id, registered))
    }

    /// Current resource binding of the hosted panel in [`SurfaceMode::SinglePanel`].
    pub fn single_panel_binding(&self) -> Option<Binding> {
        let id = self.single_panel_id()?;
        self.panels.get(id).and_then(|entry| entry.panel.binding())
    }

    pub fn registry(&self) -> &Registry {
        &self.registry
    }

    pub fn keys(&self) -> &KeyTable {
        &self.keys
    }

    /// The title and modified mark a panel's tab shows: what it names itself
    /// with, else `registered`, the title the dock holds for it. Multiple open
    /// terminals without custom names are numbered (`Terminal`, `Terminal 2`, …).
    pub fn tab_label(&self, panel: &PanelInstanceId, registered: &str) -> crate::panel::TabLabel {
        let mut label = self
            .panels
            .get(panel)
            .and_then(|e| e.panel.tab_label())
            .unwrap_or_else(|| {
                let is_shell = self
                    .panels
                    .get(panel)
                    .is_some_and(|e| e.kind.as_str() == crate::panels::SHELL_KIND);
                let default_title = if is_shell || registered == "Shell" {
                    "Terminal"
                } else {
                    registered
                };
                crate::panel::TabLabel {
                    title: default_title.to_owned(),
                    modified: false,
                }
            });
        // Give multiple independent terminals distinguishable tab names when the
        // person has not explicitly renamed the tab.
        let custom_name = self.dock.tab_name(&Self::dock_id(panel));
        if custom_name.is_none()
            && self
                .panels
                .get(panel)
                .is_some_and(|e| e.kind.as_str() == crate::panels::SHELL_KIND)
        {
            let shells: Vec<&PanelInstanceId> = self
                .panels
                .iter()
                .filter(|(_, e)| e.kind.as_str() == crate::panels::SHELL_KIND)
                .map(|(id, _)| id)
                .collect();
            if let Some(index) = shells.iter().position(|id| *id == panel)
                && index > 0
            {
                label.title = format!("{} {}", label.title, index + 1);
            }
        }
        // The person's own name for the tab comes first; the modified mark stays the panel's.
        if let Some(name) = custom_name {
            name.clone_into(&mut label.title);
        }
        // A title is a file name or a host's word: it is shown, never typed.
        label.title = visible(&label.title);
        label
    }

    /// Whether the workbench is currently presented in companion (drawer) mode.
    pub fn is_companion(&self) -> bool {
        self.companion
    }

    /// Whether any panel of `kind` is currently open in the workbench.
    pub fn has_panel_kind(&self, kind: &str) -> bool {
        self.panels.values().any(|e| e.kind.as_str() == kind)
    }

    pub fn capabilities(&self) -> &Capabilities {
        &self.caps
    }

    pub fn picker(&self) -> &Picker {
        &self.picker
    }

    /// Tools shown as their own picker rows.
    pub fn set_pinned(&mut self, pinned: std::collections::BTreeSet<PanelKind>) {
        self.pinned = pinned;
        self.picker.clamp(&self.registry, &self.caps, &self.pinned);
        self.dirty = true;
    }

    /// The pinned tools. They are part of the layout document: they survive a
    /// restore.
    pub fn pinned(&self) -> &std::collections::BTreeSet<PanelKind> {
        &self.pinned
    }

    /// Replace the key bindings (the person changed them). The picker's hints
    /// follow.
    pub fn set_keys(&mut self, keys: KeyTable) {
        self.keys = keys;
        self.sync_shortcuts();
        self.dirty = true;
    }

    /// Hand the picker the chord each of its actions has now.
    pub(crate) fn sync_shortcuts(&mut self) {
        let labels = self
            .registry
            .actions()
            .filter(|(_, a)| a.picker.is_some())
            .filter_map(|(_, a)| Some((a.id.clone(), self.keys.label(&a.id)?)))
            .collect();
        self.picker.set_shortcuts(labels);
        self.picker.set_pin_shortcut(
            self.keys
                .label(&ActionId::new(crate::panels::ACTION_TOGGLE_PIN)),
        );
    }

    /// Pin or unpin a tool. Only a More tools entry can be pinned. Returns
    /// whether the pins changed.
    pub(crate) fn set_pin(&mut self, panel: &PanelKind, pinned: bool) -> bool {
        let pinnable = self
            .registry
            .get(panel)
            .is_some_and(|p| p.actions.iter().any(|a| a.picker == Some(PickerSlot::More)));
        if !pinnable {
            return false;
        }
        let changed = if pinned {
            self.pinned.insert(panel.clone())
        } else {
            self.pinned.remove(panel)
        };
        if changed {
            self.picker.clamp(&self.registry, &self.caps, &self.pinned);
            self.dirty = true;
        }
        changed
    }

    /// The workspace and environment the host last named (empty until it does).
    pub fn workspace(&self) -> &WorkspaceIdentity {
        &self.workspace
    }

    /// Names this page session: every id a panel mints for an owner that outlives the page (a
    /// document edit's operation id) carries it, so two sessions over one workspace never mint the
    /// same one. The host sets it once, before the first panel mints anything.
    pub fn set_client(&mut self, client: impl Into<String>) {
        self.client = client.into();
    }

    /// The page session's name, as `set_client` gave it (empty until then).
    pub fn client(&self) -> &str {
        &self.client
    }

    pub fn in_flight(&self) -> &InFlight {
        &self.in_flight
    }

    pub fn queues(&self) -> &SourceQueues {
        &self.queues
    }

    pub fn counters(&self) -> Counters {
        Counters {
            evicted: self.retained.evicted,
            ..self.counters
        }
    }

    /// The dock as last solved, for hit testing and drawing.
    pub fn frame(&self) -> Option<&SolvedFrame> {
        self.frame.as_ref()
    }

    pub fn viewport(&self) -> Option<Viewport> {
        self.viewport
    }

    /// Follow the agent now.
    pub fn follow(&self) -> FollowStatus {
        FollowStatus {
            on: self.follow.on,
            runs: self.follow.runs.len(),
        }
    }

    /// Where a carried tab would land, and the cells that would take it: the
    /// pane's body, or the half of it a new pane would fill.
    /// The workspace's appearance record, as the host last set it.
    pub fn workspace_appearance(&self) -> Option<&Value> {
        self.workspace_appearance.as_ref()
    }

    /// Keep the workspace's appearance record (`None`, or JSON null, removes
    /// it). It is saved with the layout. False when nothing changes.
    pub fn set_workspace_appearance(&mut self, appearance: Option<Value>) -> bool {
        let appearance = appearance.filter(|a| !a.is_null());
        if self.workspace_appearance == appearance {
            return false;
        }
        self.workspace_appearance = appearance;
        true
    }

    /// Keep `appearance` on `panel`'s tab, which saves it with the layout and
    /// carries it wherever the tab goes. False when there is no such tab or
    /// nothing changes.
    pub fn set_pane_appearance(
        &mut self,
        panel: &PanelInstanceId,
        appearance: Option<Value>,
    ) -> bool {
        self.dock
            .set_tab_appearance(&Self::dock_id(panel), appearance)
    }

    /// Draw `panel`'s pane in `theme` (strip and body), or in the workspace's
    /// again with `None`.
    pub fn set_pane_theme(&mut self, panel: PanelInstanceId, theme: Option<crate::theme::Theme>) {
        let changed = match theme {
            Some(theme) => self.pane_themes.insert(panel, theme.clone()) != Some(theme),
            None => self.pane_themes.remove(&panel).is_some(),
        };
        if changed {
            self.dirty = true;
        }
    }

    /// Whether the pane `group` shows is drawn in a theme of its own.
    pub(crate) fn pane_theme_is_set(&self, group: &theorem_workbench_dock::GroupFrame) -> bool {
        group.active.as_ref().is_some_and(|p| {
            self.pane_themes
                .contains_key(&PanelInstanceId::new(p.0.clone()))
        })
    }

    /// The theme `panel`'s pane is drawn in, where it has one of its own.
    pub fn pane_theme(&self, panel: &PanelInstanceId) -> Option<&crate::theme::Theme> {
        self.pane_themes.get(panel)
    }

    /// The pane whose appearance the person asked to edit, once: the host
    /// opens its editor for it.
    pub fn take_appearance_request(&mut self) -> Option<AppearanceRequest> {
        self.appearance_request.take()
    }

    pub fn tab_drop(&self) -> Option<(TabDrop, Rect)> {
        let drop = self.tab_drag.as_ref().filter(|d| d.moving)?.drop?;
        let group = match drop {
            TabDrop::Into(g) | TabDrop::Split(g, _) => g,
        };
        let rect = self.frame.as_ref()?.group(group)?.rect;
        let half = |n: u16| n / 2;
        let rect = match drop {
            TabDrop::Into(_) => rect,
            TabDrop::Split(_, theorem_workbench_dock::NavDirection::Left) => Rect {
                width: half(rect.width),
                ..rect
            },
            TabDrop::Split(_, theorem_workbench_dock::NavDirection::Right) => Rect {
                x: rect.x + half(rect.width),
                width: rect.width - half(rect.width),
                ..rect
            },
            TabDrop::Split(_, theorem_workbench_dock::NavDirection::Up) => Rect {
                height: half(rect.height),
                ..rect
            },
            TabDrop::Split(_, theorem_workbench_dock::NavDirection::Down) => Rect {
                y: rect.y + half(rect.height),
                height: rect.height - half(rect.height),
                ..rect
            },
        };
        Some((drop, rect))
    }

    pub fn focus(&self) -> Focus {
        Focus {
            group: self.dock.focused(),
            panel: self.focus_owner(),
            modal: self.picker.holds_keys(),
            window: self.window_focused,
        }
    }

    /// The text caret of the panel that owns text input, as of the last
    /// solved frame. `None` while the window is unfocused, while an open
    /// picker owns input (a resting one does not), when the focused panel
    /// reports none, and when its cell lies outside the panel's visible body.
    /// A blinking caret is steady while the person asked for reduced motion.
    pub fn caret(&self) -> Option<crate::panel::Caret> {
        use crate::panel::CaretPhase;
        if !self.window_focused || self.picker.holds_keys() {
            return None;
        }
        let owner = self.focus_owner()?;
        let entry = self.panels.get(&owner)?;
        if !entry.available {
            return None;
        }
        let (body, caret) = if self.surface_mode == SurfaceMode::SinglePanel {
            let vp = self.viewport?;
            (vp.area, entry.panel.caret(vp.area)?)
        } else {
            let frame = self.frame.as_ref()?;
            let focused = self.dock.focused();
            let group = frame.groups.iter().find(|g| g.id == focused)?;
            let body = group.body.intersection(frame.area);
            (body, entry.panel.caret(group.body)?)
        };
        let mut caret = caret;
        let inside = caret.x >= body.x
            && caret.x < body.x.saturating_add(body.width)
            && caret.y >= body.y
            && caret.y < body.y.saturating_add(body.height);
        if !inside {
            return None;
        }
        if caret.phase == CaretPhase::Blinking && self.reduced_motion {
            caret.phase = CaretPhase::Steady;
        }
        Some(caret)
    }

    pub fn panel(&self, id: &PanelInstanceId) -> Option<&dyn Panel> {
        self.panels.get(id).map(|e| e.panel.as_ref())
    }

    /// Open panels in id order, with their kind.
    pub fn panel_ids(&self) -> impl Iterator<Item = (&PanelInstanceId, &PanelKind)> {
        self.panels.iter().map(|(id, e)| (id, &e.kind))
    }

    /// Whether the panel is the placeholder for a kind this build cannot serve.
    pub fn is_unavailable(&self, id: &PanelInstanceId) -> bool {
        self.panels.get(id).is_some_and(|e| !e.available)
    }

    /// The oldest notice not yet taken. When the queue overflowed, a
    /// `Notice::Overflow` comes first and says how many were lost.
    pub fn take_notice(&mut self) -> Option<Notice> {
        if self.notices_overflowed > 0 {
            let dropped = std::mem::take(&mut self.notices_overflowed);
            return Some(Notice::Overflow { dropped });
        }
        self.notices.pop_front()
    }

    /// Start keeping a copy of every notice raised, until `take_captured`.
    pub fn capture_notices(&mut self) {
        self.captured = Some(vec![]);
        self.acted_panel = None;
    }

    /// The panel the action run since `capture_notices` opened or acted on
    /// first, if it reached one.
    pub fn take_acted_panel(&mut self) -> Option<PanelInstanceId> {
        self.acted_panel.take()
    }

    /// Note `panel` as the one the action being captured reached, unless an
    /// earlier one was.
    pub(crate) fn note_acted(&mut self, panel: &PanelInstanceId) {
        if self.captured.is_some() && self.acted_panel.is_none() {
            self.acted_panel = Some(panel.clone());
        }
    }

    /// The notices kept since `capture_notices`, ending the capture.
    pub fn take_captured(&mut self) -> Vec<Notice> {
        self.captured.take().unwrap_or_default()
    }

    /// Queue a notice. A full queue pushes its oldest out and counts it, so
    /// the loss is told and never silent.
    pub(crate) fn notify(&mut self, notice: Notice) {
        self.show_notice(&notice);
        if let Some(captured) = &mut self.captured {
            captured.push(notice.clone());
        }
        if !self.queue_notices {
            self.dirty = true;
            return;
        }
        if self.notices.len() >= NOTICE_LIMIT {
            self.notices.pop_front();
            self.notices_overflowed = self.notices_overflowed.saturating_add(1);
            self.counters.notices_dropped += 1;
        }
        self.notices.push_back(notice);
        self.dirty = true;
    }

    /// Whether a redraw is owed, clearing the flag. The host calls this once
    /// per animation frame, so any number of messages cost one redraw.
    pub fn take_dirty(&mut self) -> bool {
        std::mem::take(&mut self.dirty)
    }

    /// Whether `group` is currently hidden by companion mode (not by the user).
    pub fn is_companion_hidden(&self, group: GroupId) -> bool {
        self.companion_hid.as_ref().is_some_and(|h| h.group == group)
            || self.companion_hid_threads == Some(group)
    }

    /// The group a companion hid, if it holds one.
    pub fn companion_hidden(&self) -> Option<GroupId> {
        self.companion_hid.as_ref().map(|h| h.group)
    }

    /// A companion stands beside the conversation, so it leaves out the
    /// conversation panel (Theo) the sheet beside it already shows: Theo's
    /// group is hidden on screen only. `document` writes it as shown, and
    /// the whole sheet shows it again with the focus it had. Theo sharing its
    /// group with other tabs is left as it is. Runs on every settle, so a
    /// layout applied or restored meanwhile is treated the same way.
    pub(crate) fn keep_companion(&mut self) {
        let theo = self.theo_alone();
        if let Some(hold) = self.companion_hid.take() {
            let hidden = self.dock.group(hold.group).is_some_and(|g| g.is_hidden());
            if self.companion && theo == Some(hold.group) && hidden {
                self.companion_hid = Some(hold);
            } else if hidden {
                let _ = self.dock.show_group(hold.group);
                if !self.companion && self.dock.focused() == hold.moved_to {
                    self.dock.restore_focus_history(hold.focus, hold.prev);
                }
            }
        }
        if self.companion_hid.is_none()
            && let Some(group) = theo.filter(|_| self.companion)
            && !self.dock.group(group).is_some_and(|g| g.is_hidden())
        {
            let (focus, prev) = self.dock.focus_history();
            if self.dock.hide_group(group).is_ok() {
                self.companion_hid = Some(CompanionHold {
                    group,
                    focus,
                    prev,
                    moved_to: self.dock.focused(),
                });
            }
        }
        // In companion drawer mode, also hide a Threads-only left column so the drawer
        // presents one clean row of open-work tabs instead of a duplicate chat thread list.
        let threads = self.threads_alone();
        if let Some(group) = self.companion_hid_threads.take() {
            let hidden = self.dock.group(group).is_some_and(|g| g.is_hidden());
            if self.companion && threads == Some(group) && hidden {
                self.companion_hid_threads = Some(group);
            } else if hidden {
                let _ = self.dock.show_group(group);
            }
        }
        if self.companion_hid_threads.is_none()
            && let Some(group) = threads.filter(|_| self.companion)
            && !self.dock.group(group).is_some_and(|g| g.is_hidden())
            && self.dock.hide_group(group).is_ok()
        {
            self.companion_hid_threads = Some(group);
            if let Some(hold) = &mut self.companion_hid {
                hold.moved_to = self.dock.focused();
            }
        }
    }

    /// A group holding only chat chrome (Threads, Theo, or both) or no panels at all while
    /// another group already has open work (so companion mode never shows a duplicate chat
    /// column or empty "No panels" gutter beside the active working view).
    fn threads_alone(&self) -> Option<GroupId> {
        let is_chat_only = |tabs: &[theorem_workbench_dock::Tab]| {
            !tabs.is_empty()
                && tabs.iter().all(|tab| {
                    tab.kind.name == crate::panels::THEO_KIND
                        || tab.kind.name == crate::panels::THREADS_KIND
                })
        };
        let has_other_work = self.dock.group_ids().into_iter().any(|id| {
            self.dock.group(id).is_some_and(|g| {
                !g.is_hidden() && !g.tabs().is_empty() && !is_chat_only(g.tabs())
            })
        });
        self.dock.group_ids().into_iter().find(|id| {
            self.dock.group(*id).is_some_and(|g| {
                matches!(g.tabs(), [tab] if tab.kind.name == crate::panels::THREADS_KIND)
                    || (has_other_work && (g.tabs().is_empty() || is_chat_only(g.tabs())))
            })
        })
    }

    /// The group holding Theo as its only tab.
    fn theo_alone(&self) -> Option<GroupId> {
        self.dock.group_ids().into_iter().find(|id| {
            self.dock.group(*id).is_some_and(
                |g| matches!(g.tabs(), [tab] if tab.kind.name == crate::panels::THEO_KIND),
            )
        })
    }

    pub(crate) fn focus_owner(&self) -> Option<PanelInstanceId> {
        if self.surface_mode == SurfaceMode::SinglePanel {
            return self.single_panel.clone();
        }
        let group = self.dock.group(self.dock.focused())?;
        let tab = group.active()?;
        Some(PanelInstanceId::new(tab.panel.0.clone()))
    }

    /// Show the picker in the tool destination without taking the keyboard:
    /// the default composition's starting state. Opening it has no effect.
    pub fn rest_picker(&mut self) {
        let _ = self.picker_msg(crate::picker::PickerMsg::Rest);
        self.settle();
        self.dirty = true;
    }

    /// Take a picker that only rests (nobody has used it) out of the dock: the
    /// default arrangement has real tools to show where it waited. A picker the
    /// person opened keeps the keys and stays.
    pub fn dismiss_resting_picker(&mut self) {
        if self.picker.is_resting() {
            let _ = self.picker_msg(crate::picker::PickerMsg::Close);
            self.settle();
            self.dirty = true;
        }
    }

    /// As [`rest_picker`](Self::rest_picker), saying whether the picker is
    /// now resting.
    pub fn rest_picker_now(&mut self) -> bool {
        self.rest_picker();
        self.picker.is_resting()
    }

    pub(crate) fn picker_view(&self) -> Option<PickerView> {
        self.picker
            .is_open()
            .then(|| self.picker.view(&self.registry, &self.caps, &self.pinned))
    }

    pub(crate) fn mint_panel(&mut self) -> PanelInstanceId {
        // Never an id a closed panel had: an answer still on its way to that
        // panel must not reach the one opened after it.
        let mut n = self.panel_seq.max(self.panels.len() as u64);
        loop {
            n += 1;
            let id = PanelInstanceId::new(format!("p{n}"));
            if !self.panels.contains_key(&id) {
                self.panel_seq = n;
                return id;
            }
        }
    }

    /// The panel for `kind` saved at `version` with `state`, or the placeholder
    /// that says why this build cannot serve it.
    pub(crate) fn build_panel(
        &self,
        kind: &PanelKind,
        version: u32,
        state: &Value,
    ) -> (Box<dyn Panel>, bool) {
        // A document's history is never built as a way to show the live
        // document: it stays the placeholder that keeps it, read only.
        if let Some(reason) = self.history_refused(kind, state) {
            return (
                Box::new(Unavailable::new(kind.as_str(), reason, state.clone())),
                false,
            );
        }
        match self.unserved(kind, version) {
            None => match self.factories.create(kind, state, version) {
                Some(panel) => (panel, true),
                None => unreachable!("unserved() checks for a constructor"),
            },
            Some(mut reason) => {
                // A document the placeholder kept can still be shown: say so.
                if crate::presentation::document_of_state(state).is_some() {
                    reason.push_str(
                        " The document is kept. Choose \"panel.presentation\" to show it another way.",
                    );
                }
                (
                    Box::new(Unavailable::new(kind.as_str(), reason, state.clone())),
                    false,
                )
            }
        }
    }

    /// Why this build cannot serve `kind` at `version`, or `None` when it can.
    pub(crate) fn unserved(&self, kind: &PanelKind, version: u32) -> Option<String> {
        match self.registry.check_version(kind, version) {
            VersionCheck::UnknownKind => Some(format!(
                "This build has no panel \"{}\" (saved at version {version}).",
                kind.as_str()
            )),
            VersionCheck::Newer => Some(format!(
                "Saved by a newer version ({version}) of \"{}\".",
                kind.as_str()
            )),
            VersionCheck::Current | VersionCheck::Older if !self.factories.has(kind) => Some(
                format!("No constructor is registered for \"{}\".", kind.as_str()),
            ),
            VersionCheck::Current | VersionCheck::Older => None,
        }
    }

    // --- persistence ---

    /// The layout document: the dock's, with each panel's view state in its tab
    /// and each available panel's kind at the version this build serves.
    pub fn document(&self) -> Value {
        let mut dock = self.dock.document();
        // What a companion hid on screen is saved as the whole sheet had it.
        if let Some(hold) = &self.companion_hid
            && let Some(group) = dock.groups.get_mut(&hold.group)
        {
            group.hidden = false;
            if self.dock.focused() == hold.moved_to {
                dock.layout.focus = hold.focus;
                dock.layout.prev_focus = hold.prev;
            }
        }
        if let Some(group_id) = self.companion_hid_threads
            && let Some(group) = dock.groups.get_mut(&group_id)
        {
            group.hidden = false;
        }
        for group in dock.groups.values_mut() {
            for tab in &mut group.tabs {
                let Some(entry) = self.panels.get(&PanelInstanceId::new(tab.panel.0.clone()))
                else {
                    continue;
                };
                tab.view_state = entry.panel.serialize();
                if entry.available
                    && let Some(d) = self.registry.get(&entry.kind)
                {
                    tab.kind.version = d.version;
                }
            }
        }
        json!({
            "schema": DOCUMENT_SCHEMA,
            "version": DOCUMENT_VERSION,
            "dock": serde_json::to_value(dock).expect("a dock document is plain data"),
            "pinned": self.pinned.iter().map(PanelKind::as_str).collect::<Vec<_>>(),
            "appearance": self.workspace_appearance.clone().unwrap_or(Value::Null),
        })
    }

    /// Replace the dock and every panel with those in `value`. It emits no
    /// effect and sends no panel an effect-capable message: panels are built
    /// from their saved view state only. A kind this build cannot serve stays
    /// in its tab as a placeholder holding its saved state (R48, AC-45).
    pub fn restore(&mut self, value: Value) -> Result<RestoreReport, RestoreError> {
        let schema = value.get("schema").and_then(Value::as_str).unwrap_or("");
        if schema != DOCUMENT_SCHEMA {
            return Err(RestoreError::UnknownSchema(schema.to_owned()));
        }
        let version = value.get("version").and_then(Value::as_u64).unwrap_or(0);
        if version != u64::from(DOCUMENT_VERSION) {
            return Err(RestoreError::UnsupportedVersion {
                found: version,
                supported: DOCUMENT_VERSION,
            });
        }
        let mut doc: DockDocument =
            serde_json::from_value(value.get("dock").cloned().unwrap_or_default())
                .map_err(RestoreError::Malformed)?;
        // A panel owns its view state; the live dock holds layout only.
        let mut states: BTreeMap<PanelId, Value> = BTreeMap::new();
        for tab in doc.groups.values_mut().flat_map(|g| &mut g.tabs) {
            states.insert(tab.panel.clone(), std::mem::take(&mut tab.view_state));
        }
        let serves = |kind: &theorem_workbench_dock::PanelKind| {
            let k = PanelKind::new(kind.name.as_str());
            self.unserved(&k, kind.version).is_none()
        };
        let (dock, report) = Dock::restore(doc, *self.dock.config(), serves)?;

        let mut panels = BTreeMap::new();
        for group in dock.group_ids() {
            let Some(group) = dock.group(group) else {
                continue;
            };
            for tab in group.tabs() {
                let kind = PanelKind::new(tab.kind.name.as_str());
                let state = states.get(&tab.panel).unwrap_or(&Value::Null);
                let (panel, available) = self.build_panel(&kind, tab.kind.version, state);
                panels.insert(
                    PanelInstanceId::new(tab.panel.0.clone()),
                    Entry {
                        panel,
                        kind,
                        available,
                        body: None,
                        workspace_seen: None,
                        replayed: None,
                    },
                );
            }
        }
        let has_picker = panels.values().any(|e| e.kind.as_str() == PICKER_KIND);

        // The workspace's appearance rides in the document too; one saved
        // before it existed has none and leaves the current one.
        if let Some(saved) = value.get("appearance") {
            self.workspace_appearance = Some(saved.clone()).filter(|a| !a.is_null());
        }

        // Pins ride in the document. One saved before pins existed has none
        // and leaves the pins as they are.
        if let Some(saved) = value.get("pinned").and_then(Value::as_array) {
            self.pinned = saved
                .iter()
                .filter_map(Value::as_str)
                .map(PanelKind::new)
                .filter(|k| {
                    self.registry.get(k).is_some_and(|p| {
                        p.actions.iter().any(|a| a.picker == Some(PickerSlot::More))
                    })
                })
                .collect();
        }

        self.dock = dock;
        // A new dock holds nothing a companion hid; settle looks again.
        self.companion_hid = None;
        self.companion_hid_threads = None;
        self.panels = panels;
        self.in_flight = InFlight::new(IN_FLIGHT_LIMIT);
        self.origins.clear();
        self.origin_actors.clear();
        self.key_hold_since = None;
        self.ignore_composition = false;
        self.searches.clear();
        self.drag = None;
        self.capture = None;
        self.announced_focus = None;
        self.picker = Picker::default();
        self.sync_shortcuts();
        if has_picker {
            // A saved picker tab is the picker, open and empty. No effect:
            // opening the picker has none (R07).
            self.picker.update(
                crate::picker::PickerMsg::Rest,
                &self.registry,
                &self.caps,
                &self.pinned,
            );
        }
        self.settle();
        self.dirty = true;
        Ok(report)
    }

    pub(crate) fn dock_id(id: &PanelInstanceId) -> PanelId {
        PanelId(id.as_str().to_owned())
    }

    /// The group of `role` to open into: a visible one first, else any, else
    /// none (its last tab was closed and the group went with it).
    pub(crate) fn group_of_role(&self, role: DockRole) -> Option<GroupId> {
        let of_role = |hidden: bool| {
            self.dock.group_ids().into_iter().find(|id| {
                self.dock
                    .group(*id)
                    .is_some_and(|g| g.role() == role && g.is_hidden() == hidden)
            })
        };
        of_role(false).or_else(|| of_role(true))
    }
}

#[derive(Debug, thiserror::Error)]
pub enum RestoreError {
    #[error("unknown schema {0:?}")]
    UnknownSchema(String),
    #[error("workbench document version {found} is not supported (this build reads {supported})")]
    UnsupportedVersion { found: u64, supported: u32 },
    #[error("the dock document is malformed: {0}")]
    Malformed(serde_json::Error),
    #[error(transparent)]
    Dock(#[from] theorem_workbench_dock::RestoreError),
}
