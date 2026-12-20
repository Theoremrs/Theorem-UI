//! Host-neutral workbench controller (`HostCore`), entry-mode policy (`EntryMode`),
//! shared panel factory/registry setup, and direct-editable document open (`T02`, `A33`).

use ratatui::{buffer::Buffer, layout::Rect};
use serde_json::{Value, json};
use theorem_workbench_core::{
    ActionId, Actor, Capability, Composition, DockMsg, Effect, HostEvent, Model, Msg, OpenTarget,
    PanelFactories, PanelInstanceId, PanelKind, PlacedIcon, Pointer, PointerKind, RestoreError,
    SurfaceMode, Theme,
    agent::{AgentOutcome, action_msg, agent_outcome, agent_request},
    builtin,
    ids::{ResourceKind, ResourceRef},
    keys::{KeyIssue, KeyTable, Overrides, Platform},
    registry::{Capabilities, Presentation, Registry},
    semantics::{Publish, SemanticPublisher},
    semantics as build_semantics, update, view,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset, Role as DockRole};
use theorem_workbench_process::ProcessStyles;

use crate::keys::{ActivationFence, FocusTarget, KeyRoute, route_key};
use crate::palette::{ColorMode, Palette, SLATE, process_styles, theme_for_mode};

/// How the host entered the workbench (`SPEC-THEOREM-TUI-1.1.md` T02).
///
/// Different entry points have strictly different startup side effects:
/// - [`EntryMode::CompanionDrawer`] preserves the browser companion drawer's
///   intentional first-open `shell.open` behavior (and reuses an attached
///   session on reopen without duplicate launches).
/// - [`EntryMode::FullWorkspace`] preserves the web `/code` default workspace
///   arrangement (Theo, Threads, Changes, Files).
/// - [`EntryMode::NativeCold`], [`EntryMode::DirectOpen`],
///   [`EntryMode::PassiveRestore`], and [`EntryMode::GallerySelection`] issue
///   ZERO `shell.open` effects, ZERO shell launches, ZERO recursive vault
///   listings, and ZERO paid agent turns.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EntryMode {
    CompanionDrawer,
    NativeCold,
    DirectOpen,
    PassiveRestore,
    GallerySelection,
    FullWorkspace,
}

impl EntryMode {
    /// Whether this entry mode is allowed to run default panel startup effects.
    #[must_use]
    pub const fn is_quiet(self) -> bool {
        matches!(
            self,
            Self::NativeCold
                | Self::DirectOpen
                | Self::PassiveRestore
                | Self::GallerySelection
        )
    }
}

/// Pending explicit confirmation before discarding an unsaved working draft (`T05a`, `A34`).
///
/// Cancelling (`Esc`, `n`, or [`HostCore::cancel_discard`]) leaves the working
/// draft, caret, and original input recipient completely untouched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiscardConfirm {
    pub panel: PanelInstanceId,
    pub restore_focus: Option<PanelInstanceId>,
    pub title: String,
}

/// What one host frame step produced.
#[derive(Debug)]
pub struct HostStep {
    pub effects: Vec<Effect>,
    pub host_events: Vec<HostEvent>,
    pub semantics: Option<String>,
    pub redraw: bool,
}

/// Build the shared workbench registry with all portable panel kinds, actions,
/// and document presentation declarations (`document` default, `markdown`
/// alternate for `.md`/`.markdown`).
#[must_use]
pub fn registry() -> Registry {
    let mut registry = builtin::registry();
    theorem_workbench_process::extend_registry(&mut registry)
        .expect("the process actions extend the shell kind once");
    theorem_workbench_changes::extend_registry(&mut registry)
        .expect("the Changes actions extend the changes kind once");
    theorem_workbench_ide::extend_registry(&mut registry)
        .expect("the IDE actions extend the search, diagnostics and run-output kinds once");
    theorem_workbench_markdown_panel::extend_registry(&mut registry)
        .expect("the Markdown actions extend the markdown kind once");
    theorem_workbench_studio::extend_registry(&mut registry)
        .expect("the Studio kind registers once");
    theorem_workbench_studio::extend_registry_with_orbit(&mut registry)
        .expect("the orbit kind registers once");
    theorem_workbench_table::extend_registry(&mut registry).expect("the table kind registers once");
    theorem_workbench_lineage::extend_registry(&mut registry)
        .expect("the lineage kind registers once");
    theorem_workbench_work::extend_registry(&mut registry)
        .expect("the linked-work kind registers once");
    theorem_workbench_editor::extend_registry(&mut registry)
        .expect("the editor actions extend the document kind once");
    registry
        .declare_presentation(
            Presentation::new(theorem_workbench_editor::KIND, ResourceKind::Document)
                .default_presentation(),
        )
        .expect("the editor is declared a presentation of documents once");
    registry
        .declare_presentation(
            Presentation::new(
                theorem_workbench_markdown_panel::KIND,
                ResourceKind::Document,
            )
            .extensions(["md", "markdown"]),
        )
        .expect("the Markdown panel is declared a presentation of Markdown documents once");
    registry
}

/// Build the shared portable [`PanelFactories`] and let `extra` register any
/// host-specific panels (such as web Theo/Cabinet or native panels).
///
/// Openers are ranked (`OPENER_DEFAULT` vs `OPENER_SPECIFIC`), so Files tree
/// activation on Markdown files opens `MarkdownPanel` regardless of `editor_first`.
#[must_use]
pub fn factories_with(
    styles: ProcessStyles,
    load_nonce: impl Into<String>,
    editor_first: bool,
    extra: impl FnOnce(&mut PanelFactories),
) -> PanelFactories {
    let mut factories = PanelFactories::new();
    theorem_workbench_panels::register(&mut factories);
    theorem_workbench_process::register(&mut factories, styles, load_nonce);
    theorem_workbench_changes::register(&mut factories);
    theorem_workbench_ide::register(&mut factories);
    theorem_workbench_studio::register(&mut factories);
    theorem_workbench_studio::register_orbit(&mut factories);
    theorem_workbench_table::register(&mut factories);
    theorem_workbench_lineage::register(&mut factories);
    theorem_workbench_work::register(&mut factories);
    if editor_first {
        theorem_workbench_editor::register(&mut factories);
        theorem_workbench_markdown_panel::register(&mut factories);
    } else {
        theorem_workbench_markdown_panel::register(&mut factories);
        theorem_workbench_editor::register(&mut factories);
    }
    extra(&mut factories);
    factories
}

/// Host-neutral workbench application loop shared across native Ratatui and
/// browser Ratzilla hosts (`T02`, `A33`, `A34`, `A35`).
pub struct HostCore {
    model: Model,
    publisher: SemanticPublisher,
    theme: Theme,
    platform: Platform,
    palette: Palette,
    color_mode: ColorMode,
    activation_fence: ActivationFence,
    pending_discard: Option<DiscardConfirm>,
    entry_mode: EntryMode,
    cell: Option<CellMetrics>,
    touched: bool,
    repaint: bool,
    files_opened: bool,
    changes_opened: bool,
    threads_opened: bool,
    theo_opened: bool,
    shell_opened: bool,
}

impl HostCore {
    /// Construct a host-neutral [`HostCore`] with the given [`EntryMode`],
    /// [`Platform`], [`Palette`], [`ColorMode`], and [`Preset`].
    #[must_use]
    pub fn new(
        entry_mode: EntryMode,
        platform: Platform,
        palette: Palette,
        color_mode: ColorMode,
        preset: Preset,
        load_nonce: impl Into<String>,
    ) -> Self {
        Self::build(
            entry_mode,
            platform,
            palette,
            color_mode,
            preset,
            load_nonce,
            false,
            |_| {},
        )
    }

    /// Construct a [`HostCore`] allowing the host to register additional
    /// host-specific panels (e.g., web `theo` and `cabinet` panels).
    #[allow(clippy::too_many_arguments)]
    #[must_use]
    pub fn build(
        entry_mode: EntryMode,
        platform: Platform,
        palette: Palette,
        color_mode: ColorMode,
        preset: Preset,
        load_nonce: impl Into<String>,
        editor_first: bool,
        extra_factories: impl FnOnce(&mut PanelFactories),
    ) -> Self {
        let reg = registry();
        let (keys, _issues) = KeyTable::build(&reg, platform, &Overrides::default());
        let (dock, _regions) = Dock::from_preset(DockConfig::default(), preset);
        let factories = factories_with(
            process_styles(&palette),
            load_nonce,
            editor_first,
            extra_factories,
        );
        let mut model = Model::new(reg, factories, keys, Capabilities::default(), dock);
        model.set_notice_queue(false);
        if entry_mode == EntryMode::CompanionDrawer {
            let _ = update(&mut model, Msg::Companion(true));
        }
        let quiet = entry_mode.is_quiet();
        let theme = theme_for_mode(&palette, color_mode);
        Self {
            model,
            publisher: SemanticPublisher::default(),
            theme,
            platform,
            palette,
            color_mode,
            activation_fence: ActivationFence::new(),
            pending_discard: None,
            entry_mode,
            cell: None,
            touched: true,
            repaint: true,
            files_opened: quiet,
            changes_opened: quiet,
            threads_opened: quiet,
            theo_opened: quiet,
            shell_opened: quiet,
        }
    }

    #[must_use]
    pub fn model(&self) -> &Model {
        &self.model
    }

    pub fn model_mut(&mut self) -> &mut Model {
        self.touched = true;
        &mut self.model
    }

    #[must_use]
    pub const fn entry_mode(&self) -> EntryMode {
        self.entry_mode
    }

    #[must_use]
    pub const fn platform(&self) -> Platform {
        self.platform
    }

    #[must_use]
    pub const fn palette(&self) -> Palette {
        self.palette
    }

    #[must_use]
    pub const fn color_mode(&self) -> ColorMode {
        self.color_mode
    }

    #[must_use]
    pub fn theme(&self) -> &Theme {
        &self.theme
    }

    #[must_use]
    pub const fn activation_fence(&self) -> &ActivationFence {
        &self.activation_fence
    }

    /// Pending explicit destructive discard confirmation, if open (`T05a`, `A34`).
    #[must_use]
    pub const fn pending_discard(&self) -> Option<&DiscardConfirm> {
        self.pending_discard.as_ref()
    }

    /// Request explicit, cancellable confirmation to discard the focused dirty
    /// panel's unsaved working draft (`T05a`, `A34`).
    ///
    /// Returns `None` if no panel is focused or the focused panel is clean.
    /// Does not alter the buffer, caret, or selection.
    pub fn request_discard_active(&mut self) -> Option<&DiscardConfirm> {
        let panel = self.model.focus().panel?;
        let label = self.model.panel(&panel)?.tab_label()?;
        if !label.modified {
            return None;
        }
        self.pending_discard = Some(DiscardConfirm {
            restore_focus: Some(panel.clone()),
            panel,
            title: label.title,
        });
        self.touched = true;
        self.repaint = true;
        self.pending_discard.as_ref()
    }

    /// Cancel a pending destructive discard confirmation, restoring the
    /// original focus recipient and leaving the working draft and caret intact (`T05a`, `A34`).
    pub fn cancel_discard(&mut self) -> bool {
        let Some(confirm) = self.pending_discard.take() else {
            return false;
        };
        if let Some(panel) = confirm.restore_focus
            && self.model.panel(&panel).is_some()
        {
            let _ = self.update(Msg::Dock(DockMsg::FocusPanel(panel)));
        }
        self.touched = true;
        self.repaint = true;
        true
    }

    /// Explicitly confirm a pending destructive discard, returning the panel ID
    /// the user chose to discard.
    pub fn confirm_discard(&mut self) -> Option<PanelInstanceId> {
        let confirm = self.pending_discard.take()?;
        self.touched = true;
        self.repaint = true;
        Some(confirm.panel)
    }

    pub fn set_palette(&mut self, palette: Palette) {
        if self.palette != palette {
            self.palette = palette;
            self.theme = theme_for_mode(&self.palette, self.color_mode);
            self.repaint = true;
        }
    }

    pub fn set_color_mode(&mut self, mode: ColorMode) {
        if self.color_mode != mode {
            self.color_mode = mode;
            self.theme = theme_for_mode(&self.palette, self.color_mode);
            self.repaint = true;
        }
    }

    /// Apply keyboard binding overrides for this host's platform.
    pub fn set_overrides(&mut self, json: &str) -> Result<Vec<KeyIssue>, serde_json::Error> {
        let overrides: Overrides = serde_json::from_str(json)?;
        let (table, issues) = KeyTable::build(self.model.registry(), self.platform, &overrides);
        self.model.set_keys(table);
        self.touched = true;
        Ok(issues)
    }

    /// Update the model with a message.
    pub fn update(&mut self, msg: Msg) -> Vec<Effect> {
        if matches!(&msg, Msg::Pointer(p) if matches!(p.kind, PointerKind::Down(_))) {
            self.activation_fence.clear();
        }
        let is_tick = matches!(msg, Msg::Tick);
        if !is_tick {
            self.touched = true;
        }
        let effects = update(&mut self.model, msg);
        if is_tick && !effects.is_empty() {
            self.touched = true;
        }
        effects
    }

    /// Restore a saved workbench layout passively (`T02`, `T03.2`):
    /// - Never opens default panels or launches shells (any saved `"autoStart"`
    ///   flag on a shell tab is stripped before restoration).
    /// - Restored shells always start UNFOCUSED with zero injected input: if
    ///   the saved layout focused a shell, focus moves to a surviving non-shell
    ///   panel or parks on the safe `picker` surface while keeping the shell
    ///   tab intact for explicit user focus.
    pub fn restore(&mut self, mut value: Value) -> Result<(), RestoreError> {
        strip_saved_shell_autostart(&mut value);
        self.pending_discard = None;
        self.touched = true;
        self.repaint = true;
        self.files_opened = true;
        self.changes_opened = true;
        self.threads_opened = true;
        self.theo_opened = true;
        self.shell_opened = true;
        self.model.restore(value)?;
        self.unfocus_restored_shell();
        Ok(())
    }

    fn is_terminal_panel(&self, id: &PanelInstanceId) -> bool {
        self.model
            .panel_kind(id)
            .is_some_and(|k| k.as_str() == "shell")
            || self
                .model
                .panel(id)
                .and_then(|p| p.binding())
                .is_some_and(|b| matches!(b.resource, ResourceRef::Terminal { .. }))
    }

    fn unfocus_restored_shell(&mut self) {
        let focused_is_shell = self
            .model
            .focus()
            .panel
            .as_ref()
            .is_some_and(|id| self.is_terminal_panel(id));
        if !focused_is_shell {
            return;
        }
        // Prefer any surviving non-shell, non-picker panel; otherwise an existing
        // picker; otherwise park focus on a fresh safe picker without closing
        // the restored shell tab.
        let non_shell = self
            .model
            .panel_ids()
            .find(|(id, kind)| !self.is_terminal_panel(id) && kind.as_str() != "picker")
            .or_else(|| {
                self.model
                    .panel_ids()
                    .find(|(_, kind)| kind.as_str() == "picker")
            })
            .map(|(id, _)| id.clone());
        if let Some(target) = non_shell {
            let _ = update(&mut self.model, Msg::Dock(DockMsg::FocusPanel(target)));
        } else {
            let _ = self.model.open_direct_panel(
                &PanelKind::new("picker"),
                &Value::Null,
                Some(DockRole::Main),
            );
        }
    }

    /// Open a direct target in the shared writable [`EditorPanel`] (`KIND = "document"`)
    /// so the first printable keystroke enters the editing buffer immediately (`A33`),
    /// while preserving `MarkdownPanel` as an alternate presentation of live Markdown files
    /// and keeping ordinary Files tree activation on `MarkdownPanel` reading mode.
    ///
    /// - If a matching live `document` panel is already open for `(workspace, path)`,
    ///   focuses and reveals it without resetting text or caret.
    /// - If `read_only` is `true`, mounts read-only and presentation swaps that would
    ///   grant live write access are refused.
    /// - Issues ZERO `shell.open`, ZERO recursive vault listings, and ZERO paid agent turns.
    pub fn open_direct_editable(
        &mut self,
        workspace: &str,
        path: &str,
        read_only: bool,
    ) -> Vec<Effect> {
        self.files_opened = true;
        self.changes_opened = true;
        self.threads_opened = true;
        self.theo_opened = true;
        self.shell_opened = true;
        self.touched = true;
        self.repaint = true;

        let target_resource = ResourceRef::Document {
            workspace: workspace.to_owned(),
            resource_id: path.to_owned(),
        };
        let doc_kind = PanelKind::new(theorem_workbench_editor::KIND);

        let existing = self.model.panel_ids().find_map(|(id, kind)| {
            let matches_kind = *kind == doc_kind;
            let matches_panel = self.model.panel(id).is_some_and(|panel| {
                let matches_res = panel
                    .binding()
                    .is_some_and(|b| b.resource == target_resource);
                if !matches_res {
                    return false;
                }
                let state = panel.serialize();
                let is_historical = state.get("commit").is_some()
                    || state.get("revision").is_some_and(|r| r.as_u64().is_none());
                let panel_is_ro = state.get("readOnly") == Some(&Value::Bool(true));
                !is_historical && panel_is_ro == read_only
            });
            (matches_kind && matches_panel).then(|| id.clone())
        });
        if let Some(id) = existing {
            return self.update(Msg::Dock(DockMsg::FocusPanel(id)));
        }

        let state = if read_only {
            json!({
                "workspace": workspace,
                "path": path,
                "readOnly": true,
                "readOnlyReason": "Opened read-only.",
            })
        } else {
            json!({
                "workspace": workspace,
                "path": path,
            })
        };
        let _ = self
            .model
            .open_direct_panel(&doc_kind, &state, Some(DockRole::Main));
        self.update(Msg::Tick)
    }

    /// Open a historical revision (`OpenTarget::Revision`) read-only (`A33`).
    pub fn open_historical_revision(
        &mut self,
        workspace: &str,
        repository: &str,
        commit: &str,
        path: &str,
    ) -> Vec<Effect> {
        self.files_opened = true;
        self.changes_opened = true;
        self.threads_opened = true;
        self.theo_opened = true;
        self.shell_opened = true;
        self.touched = true;
        self.repaint = true;
        let target = OpenTarget::Revision {
            workspace: workspace.to_owned(),
            repository: repository.to_owned(),
            commit: commit.to_owned(),
            path: path.to_owned(),
        };
        let state = target.state();
        let doc_kind = PanelKind::new(theorem_workbench_editor::KIND);
        let _ = self
            .model
            .open_direct_panel(&doc_kind, &state, Some(DockRole::Main));
        self.update(Msg::Tick)
    }

    /// Dispatch a key-down through [`route_key`] and [`ActivationFence`].
    ///
    /// Returns `(consumed, effects)`. When the key changes the focused surface
    /// or opens a terminal, [`ActivationFence`] latches it so key-repeat and
    /// trailing text events never reach the new target or child PTY.
    ///
    /// Hosts that distinguish OS key-repeat events (native Crossterm / DOM
    /// `KeyboardEvent.repeat`) should prefer [`Self::press_with_repeat`] so a
    /// deliberate fresh press on terminals without key-up events is not dropped.
    pub fn press(
        &mut self,
        reported: Option<keybinds::KeyInput>,
        positional: Option<keybinds::KeyInput>,
    ) -> (bool, Vec<Effect>) {
        if self
            .activation_fence
            .check_pair(reported.as_ref(), positional.as_ref())
        {
            return (true, vec![]);
        }
        self.dispatch_key(reported, positional)
    }

    /// Dispatch a key-down with an explicit `is_repeat` flag (`T03.4`, `T04`, `A34`).
    pub fn press_with_repeat(
        &mut self,
        reported: Option<keybinds::KeyInput>,
        positional: Option<keybinds::KeyInput>,
        is_repeat: bool,
    ) -> (bool, Vec<Effect>) {
        if self.activation_fence.check_pair_with_repeat(
            reported.as_ref(),
            positional.as_ref(),
            is_repeat,
        ) {
            return (true, vec![]);
        }
        self.dispatch_key(reported, positional)
    }

    fn dispatch_key(
        &mut self,
        reported: Option<keybinds::KeyInput>,
        positional: Option<keybinds::KeyInput>,
    ) -> (bool, Vec<Effect>) {
        if self.pending_discard.is_some() {
            if let Some(input) = reported {
                let plain_or_shift = input.mods().difference(keybinds::Mods::SHIFT).is_empty();
                let is_cancel = input.key() == keybinds::Key::Esc
                    || (matches!(input.key(), keybinds::Key::Char('n' | 'N')) && plain_or_shift);
                let is_confirm =
                    matches!(input.key(), keybinds::Key::Char('y' | 'Y')) && plain_or_shift;
                if is_cancel {
                    self.cancel_discard();
                    self.activation_fence.latch(input);
                } else if is_confirm && let Some(panel) = self.confirm_discard() {
                    self.activation_fence.latch(input);
                    return (true, self.close_panel_safe(panel));
                }
            }
            return (true, vec![]);
        }
        let route = route_key(&self.model, reported, positional);
        match route {
            KeyRoute::Consumed(input) => {
                let before = FocusTarget::capture(&self.model);
                let effects = self.update(Msg::Key(input));
                let after = FocusTarget::capture(&self.model);
                self.activation_fence
                    .observe_transition(input, &before, &after);
                (true, effects)
            }
            KeyRoute::Passed(input) => {
                let before = FocusTarget::capture(&self.model);
                let effects = self.update(Msg::Key(input));
                let after = FocusTarget::capture(&self.model);
                self.activation_fence
                    .observe_transition(input, &before, &after);
                (false, effects)
            }
            KeyRoute::Text | KeyRoute::Ignored => (false, vec![]),
        }
    }

    /// Release any activation fence on key-up.
    pub fn key_up(
        &mut self,
        reported: Option<&keybinds::KeyInput>,
        positional: Option<&keybinds::KeyInput>,
    ) {
        self.activation_fence.check_pair_up(reported, positional);
    }

    /// Deliver committed text, suppressing stray text from a fenced activation key
    /// or while a destructive discard confirmation is open.
    pub fn text_input(&mut self, text: String) -> Vec<Effect> {
        if self.pending_discard.is_some() {
            return vec![];
        }
        if self.activation_fence.check_text(&text) {
            return vec![];
        }
        self.update(Msg::Text(text))
    }

    /// Deliver pasted text (literal text: never fires shortcuts or submits).
    pub fn paste(&mut self, text: String) -> Vec<Effect> {
        if self.pending_discard.is_some() {
            return vec![];
        }
        self.activation_fence.clear();
        self.update(Msg::Paste(text))
    }

    /// Deliver IME composition events (never submits or fires shortcuts).
    pub fn composition(&mut self, event: Composition) -> Vec<Effect> {
        self.update(Msg::Composition(event))
    }

    /// Deliver a pointer event.
    pub fn pointer(&mut self, pointer: Pointer) -> Vec<Effect> {
        self.update(Msg::Pointer(pointer))
    }

    /// Close a panel safely, parking focus on a named safe surface (`picker`)
    /// when closing the last open tab (`A35`).
    pub fn close_panel_safe(&mut self, panel: PanelInstanceId) -> Vec<Effect> {
        self.update(Msg::Dock(DockMsg::ClosePanel(panel)))
    }

    /// Focus a panel by action ID as a human gesture.
    pub fn focus_action(&mut self, action: &str) -> Vec<Effect> {
        self.update(Msg::Action {
            id: ActionId::new(action),
            actor: Actor::Human,
        })
    }

    /// Run an action for an agent run through `update`.
    pub fn agent_act(
        &mut self,
        action: &str,
        run_id: &str,
        panel: Option<&str>,
        args: Option<&str>,
    ) -> (AgentOutcome, Vec<Effect>) {
        match agent_request(action, run_id, panel, args) {
            Ok(msg) => self.run_for(msg),
            Err(refused) => (refused, vec![]),
        }
    }

    /// Run an action for the person through `update`.
    pub fn person_act(&mut self, action: &str, panel: Option<&str>) -> (AgentOutcome, Vec<Effect>) {
        self.run_for(action_msg(action, Actor::Human, panel))
    }

    fn run_for(&mut self, msg: Msg) -> (AgentOutcome, Vec<Effect>) {
        self.model.capture_notices();
        let effects = self.update(msg);
        let notices = self.model.take_captured();
        let acted = self.model.take_acted_panel();
        (agent_outcome(&notices, effects.len(), acted.as_ref()), effects)
    }

    /// Resize the viewport if changed.
    pub fn resize(&mut self, area: Rect, metrics: CellMetrics) -> Vec<Effect> {
        self.cell = Some(metrics);
        let held = self.model.viewport();
        if held.is_some_and(|v| v.area == area && v.metrics == metrics) {
            return vec![];
        }
        self.update(Msg::Resize { area, metrics })
    }

    /// Advance one host frame: apply viewport, run entry-mode startup policy,
    /// tick the model, and publish semantic tree diffs.
    pub fn step(&mut self, area: Rect, cell: CellMetrics) -> HostStep {
        let mut effects = self.resize(area, cell);
        let has = |core: &Self, name: &str| core.model.capabilities().has(&Capability::new(name));
        if self.model.surface_mode() == SurfaceMode::SinglePanel || self.entry_mode.is_quiet() {
            // Single-panel and quiet entry modes (NativeCold, DirectOpen,
            // PassiveRestore, GallerySelection) issue zero startup launches.
        } else if self.entry_mode == EntryMode::CompanionDrawer || self.model.is_companion() {
            let selected = self.model.focus().panel;
            if selected.is_some() || self.model.has_panel_kind("shell") {
                self.shell_opened = true;
            }
            if !self.shell_opened && has(self, "environment") {
                self.shell_opened = true;
                effects.extend(self.focus_action("shell.open"));
            }
            if !self.theo_opened {
                self.theo_opened = true;
                effects.extend(self.focus_action("theo.focus"));
                if let Some(panel) = selected {
                    effects.extend(self.update(Msg::Dock(DockMsg::FocusPanel(panel))));
                } else if self.model.has_panel_kind("shell") {
                    effects.extend(self.focus_action("shell.open"));
                }
            }
        } else {
            let threads = !self.threads_opened && has(self, "threads");
            let changes = !self.changes_opened && has(self, "scm");
            let files = !self.files_opened && has(self, "files");
            let opening_defaults = !self.theo_opened || threads || changes || files;
            let selected = opening_defaults.then(|| self.model.focus().panel).flatten();
            if !self.theo_opened {
                self.theo_opened = true;
                effects.extend(self.focus_action("theo.focus"));
            }
            if threads {
                self.threads_opened = true;
                effects.extend(self.focus_action("threads.focus"));
            }
            if changes {
                self.changes_opened = true;
                effects.extend(self.focus_action("changes.open"));
            }
            if files {
                self.files_opened = true;
                effects.extend(self.focus_action("files.focus"));
                if changes {
                    effects.extend(self.focus_action("changes.open"));
                }
            }
            if let Some(panel) = selected {
                effects.extend(self.update(Msg::Dock(DockMsg::FocusPanel(panel))));
            } else if threads || changes || files {
                effects.extend(self.focus_action("theo.focus"));
            }
        }

        effects.extend(self.update(Msg::Tick));
        let redraw = self.model.take_dirty() | std::mem::take(&mut self.repaint);
        let semantics = (redraw || self.touched).then(|| self.publish()).flatten();
        let host_events = self.model.take_host_events();
        self.touched = false;
        HostStep {
            effects,
            host_events,
            semantics,
            redraw,
        }
    }

    fn publish(&mut self) -> Option<String> {
        match self.publisher.publish(build_semantics(&self.model)) {
            Publish::Full(tree) => Some(json!({"type": "full", "tree": tree}).to_string()),
            Publish::Diff(diff) => Some(json!({"type": "diff", "diff": diff}).to_string()),
            Publish::Unchanged => None,
        }
    }

    /// Draw the current frame into `buf` using the active [`Theme`].
    pub fn draw_into(&self, area: Rect, buf: &mut Buffer) -> Vec<PlacedIcon> {
        view(&self.model, area, buf, &self.theme)
    }

    /// Default quiet native host constructor using [`SLATE`] and [`ColorMode::TrueColor`].
    #[must_use]
    pub fn native_cold(platform: Platform, load_nonce: impl Into<String>) -> Self {
        Self::new(
            EntryMode::NativeCold,
            platform,
            SLATE,
            ColorMode::TrueColor,
            Preset::Minimal,
            load_nonce,
        )
    }
}

/// Remove any stale `"autoStart"` flag from saved shell tabs so passive layout
/// restoration never triggers an automatic terminal launch (`T02`, `T03.2`).
pub fn strip_saved_shell_autostart(doc: &mut Value) {
    let Some(groups) = doc
        .get_mut("dock")
        .and_then(|d| d.get_mut("groups"))
        .and_then(Value::as_object_mut)
    else {
        return;
    };
    for group in groups.values_mut() {
        let Some(tabs) = group.get_mut("tabs").and_then(Value::as_array_mut) else {
            continue;
        };
        for tab in tabs {
            let is_shell = tab
                .get("kind")
                .and_then(|k| k.get("name"))
                .and_then(Value::as_str)
                == Some("shell");
            if is_shell
                && let Some(state) = tab.get_mut("view_state").and_then(Value::as_object_mut)
            {
                state.remove("autoStart");
            }
        }
    }
}

/// Why an item activation could not complete (`T05a`, `A34`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActivationError<Id> {
    /// No row held keyboard focus when Enter was pressed.
    NoFocusedTarget,
    /// No row held persistent selection when Open Selected was invoked.
    NoSelectedTarget,
    /// The committed target disappeared before activation completed; never
    /// substitute the new occupant at the old index.
    TargetDisappeared { id: Id, reason: String },
}

impl<Id: std::fmt::Display> std::fmt::Display for ActivationError<Id> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoFocusedTarget => f.write_str("no focused target to activate"),
            Self::NoSelectedTarget => f.write_str("no selected target to open"),
            Self::TargetDisappeared { id, reason } => {
                write!(f, "target {id} disappeared before activation: {reason}")
            }
        }
    }
}

impl<Id: std::fmt::Debug + std::fmt::Display> std::error::Error for ActivationError<Id> {}

/// Separates keyboard focus, persistent selection, and atomic activation commit
/// by stable item identity (`T05a`, `A34`).
///
/// - Keyboard `Enter` acts on `focused` even when `selected` names a different item.
/// - Explicit `open_selected` acts on `selected`.
/// - Sorting/reordering keeps both `focused` and `selected` bound by ID.
/// - If a committed target disappears while an async request is in flight,
///   completion reports [`ActivationError::TargetDisappeared`] rather than
///   opening whatever item moved into the old row index.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FocusedSelection<Id> {
    focused: Option<Id>,
    selected: Option<Id>,
    pending: Option<Id>,
}

impl<Id: Clone + PartialEq> FocusedSelection<Id> {
    #[must_use]
    pub const fn new() -> Self {
        Self {
            focused: None,
            selected: None,
            pending: None,
        }
    }

    pub fn focus(&mut self, id: Id) {
        self.focused = Some(id);
    }

    pub fn select(&mut self, id: Id) {
        self.selected = Some(id);
    }

    #[must_use]
    pub const fn focused(&self) -> Option<&Id> {
        self.focused.as_ref()
    }

    #[must_use]
    pub const fn selected(&self) -> Option<&Id> {
        self.selected.as_ref()
    }

    /// Move keyboard focus along `items` by `delta` rows without changing persistent `selected`.
    pub fn move_focus(&mut self, items: &[Id], delta: isize) -> Option<&Id> {
        if items.is_empty() {
            return None;
        }
        let current = self
            .focused
            .as_ref()
            .and_then(|id| items.iter().position(|x| x == id))
            .unwrap_or(0);
        let next = (current as isize + delta).clamp(0, (items.len() - 1) as isize) as usize;
        self.focused = Some(items[next].clone());
        self.focused.as_ref()
    }

    /// Commit the currently focused item ID atomically for keyboard `Enter`,
    /// independent of any distinct persistent `selected` ID.
    pub fn commit_focused(&mut self, items: &[Id]) -> Result<Id, ActivationError<Id>> {
        let Some(id) = self.focused.clone() else {
            return Err(ActivationError::NoFocusedTarget);
        };
        if !items.contains(&id) {
            return Err(ActivationError::TargetDisappeared {
                id,
                reason: "item was removed from the list before activation".into(),
            });
        }
        self.pending = Some(id.clone());
        Ok(id)
    }

    /// Resolve a delayed activation against the current `items`, failing with
    /// [`ActivationError::TargetDisappeared`] if the committed target vanished
    /// instead of opening a new occupant at the same index.
    pub fn complete_activation(
        &mut self,
        items: &[Id],
        removal_reason: impl Into<String>,
    ) -> Result<Id, ActivationError<Id>> {
        let Some(id) = self.pending.take() else {
            return Err(ActivationError::NoFocusedTarget);
        };
        if items.contains(&id) {
            Ok(id)
        } else {
            Err(ActivationError::TargetDisappeared {
                id,
                reason: removal_reason.into(),
            })
        }
    }

    /// Activate the explicit persistent selection (`Open selected`).
    pub fn open_selected(&self, items: &[Id]) -> Result<Id, ActivationError<Id>> {
        let Some(id) = self.selected.clone() else {
            return Err(ActivationError::NoSelectedTarget);
        };
        if items.contains(&id) {
            Ok(id)
        } else {
            Err(ActivationError::TargetDisappeared {
                id,
                reason: "selected item is no longer present".into(),
            })
        }
    }
}
