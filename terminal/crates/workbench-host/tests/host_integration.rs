//! Integration tests for `theorem-workbench-host`:
//! - `EntryMode` startup side-effect isolation (T02)
//! - Direct editable open vs Files Markdown reading mode & read-only/historical swap refusal (A33)
//! - `ActivationFence` across terminal/view switches (T03.4, T04, A03, A34)
//! - `A34` invariants: focused vs selected row + disappearance reporting,
//!   two same-named dirty editors across Escape / resize / switch / cancelled discard,
//!   multiline shortcut paste & IME composition
//! - `THEOREM_SOLARIZED_DARK` 18 contrast pairs & `ColorMode` projections (A27)

use keybinds::{Key, KeyInput, Mods};
use ratatui::layout::Rect;
use theorem_workbench_core::{
    ActionId, Actor, Button, Composition, DockMsg, HostMessage, Msg, OpenTarget, Pointer,
    PointerKind,
    completion::{Completion, CompletionPayload, DocumentOpened, Outcome},
    effect::{Effect, EffectBody, EffectKind},
    ids::{ResourceRef, Revision},
    keys::Platform,
    registry::Capabilities,
};
use theorem_workbench_dock::{CellMetrics, Preset};
use theorem_workbench_host::{
    host::{ActivationError, EntryMode, FocusedSelection, HostCore},
    palette::{
        ColorMode, SLATE, THEOREM_SOLARIZED_DARK, contrast_ratio, project_color,
        project_color_on_bg, solarized_dark_contrast_pairs, theme_for_mode,
    },
};

fn all_capabilities() -> Capabilities {
    Capabilities::of([
        "files",
        "documents",
        "scm",
        "threads",
        "environment",
        "conversation",
        "terminal.herdr",
        "terminal.native",
        "language",
        "search",
    ])
}

fn connect_workspace(host: &mut HostCore, ws: &str) {
    let _ = host.update(Msg::Host(HostMessage::CapabilitiesChanged {
        capabilities: all_capabilities(),
    }));
    let _ = host.update(Msg::Host(HostMessage::WorkspaceChanged {
        workspace: ws.to_owned(),
        environment: Some("local".to_owned()),
    }));
    let _ = host.update(Msg::Focus(true));
}

fn has_effect(effects: &[Effect], kind: EffectKind) -> bool {
    effects.iter().any(|e| EffectKind::from(&e.body) == kind)
}

#[test]
fn quiet_entry_modes_issue_zero_shell_listings_or_paid_turns() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    for mode in [
        EntryMode::NativeCold,
        EntryMode::DirectOpen,
        EntryMode::PassiveRestore,
        EntryMode::GallerySelection,
    ] {
        let mut host = HostCore::new(
            mode,
            Platform::Mac,
            THEOREM_SOLARIZED_DARK,
            ColorMode::TrueColor,
            Preset::Default,
            "nonce-1",
        );
        connect_workspace(&mut host, "ws-1");

        let step = host.step(area, cell);
        assert!(
            !host.model().has_panel_kind("shell"),
            "{mode:?} must not open a shell panel"
        );
        assert!(
            !has_effect(&step.effects, EffectKind::TerminalOpen),
            "{mode:?} must not emit TerminalOpen"
        );
        assert!(
            !has_effect(&step.effects, EffectKind::FilesList),
            "{mode:?} must not issue recursive vault listings"
        );
        assert!(
            !has_effect(&step.effects, EffectKind::ConversationSend),
            "{mode:?} must not start a paid agent turn"
        );
    }
}

#[test]
fn companion_drawer_opens_one_shell_and_reuses_session_without_duplicates() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::CompanionDrawer,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-drawer",
    );
    connect_workspace(&mut host, "ws-drawer");

    // First open launches one shell panel.
    let _step1 = host.step(area, cell);
    let shell_count = host
        .model()
        .panel_ids()
        .filter(|(_, k)| k.as_str() == "shell")
        .count();
    assert_eq!(shell_count, 1, "companion drawer first open opens one shell");

    // Subsequent steps / reopens must reuse the attached shell with zero duplicate launches.
    let _step2 = host.step(area, cell);
    let shell_count_after = host
        .model()
        .panel_ids()
        .filter(|(_, k)| k.as_str() == "shell")
        .count();
    assert_eq!(
        shell_count_after, 1,
        "reopening attached companion drawer must not launch duplicate shells"
    );
}

#[test]
fn direct_open_mounts_writable_editor_while_files_keeps_markdown_reading_mode_and_readonly_refuses_swap()
{
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-a33",
    );
    connect_workspace(&mut host, "ws-notes");
    let _ = host.step(area, cell);

    // 1. Direct open of a live .md file mounts shared writable EditorPanel ("document")
    //    with zero shell/listing/agent-turn side effects.
    let open_fx = host.open_direct_editable("ws-notes", "Orbit notes.md", false);
    assert!(!has_effect(&open_fx, EffectKind::TerminalOpen));
    assert!(!has_effect(&open_fx, EffectKind::FilesList));
    assert!(!has_effect(&open_fx, EffectKind::ConversationSend));

    let editor_id = host.model().focus().panel.expect("editor focused");
    assert_eq!(
        host.model().panel_kind(&editor_id).map(|k| k.as_str()),
        Some("document"),
        "direct open must mount EditorPanel (document) for immediate editing"
    );

    // MarkdownPanel remains registered as the alternate presentation of this live file.
    let presentations = host.model().presentations_of(&editor_id);
    assert!(
        presentations.iter().any(|p| p.kind.as_str() == "document" && p.current),
        "document is the current presentation"
    );
    assert!(
        presentations.iter().any(|p| p.kind.as_str() == "markdown" && !p.current),
        "markdown remains available as the alternate presentation"
    );

    // First printable keystroke enters the editing buffer immediately (typed-ahead before open completes).
    let _ = host.press(Some(KeyInput::new(Key::Char('H'), Mods::SHIFT)), None);
    let doc_open = open_fx
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("DocumentOpen emitted");
    let edit_fx = host.update(Msg::Completion(
        Completion::new(doc_open.id, doc_open.resource.clone(), Outcome::Accepted)
            .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                text: "ello world\n".into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            })),
    ));
    let _ = host.step(area, cell);
    assert!(
        has_effect(&edit_fx, EffectKind::DocumentEdit)
            || host
                .model()
                .panel(&editor_id)
                .and_then(|p| p.tab_label())
                .is_some_and(|l| l.modified),
        "first printable keystroke entered the editing buffer immediately"
    );

    // Re-calling open_direct_editable on the same live file focuses the existing dirty editor
    // without allocating a second tab or discarding the draft.
    let panel_count_before = host.model().panel_ids().count();
    let _ = host.open_direct_editable("ws-notes", "Orbit notes.md", false);
    assert_eq!(host.model().panel_ids().count(), panel_count_before);
    assert_eq!(host.model().focus().panel, Some(editor_id.clone()));
    assert!(
        host.model()
            .panel(&editor_id)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "re-opening matching dirty editor preserves draft"
    );

    // 2. Ordinary Files tree activation (OpenTarget::File on another .md file)
    //    still opens MarkdownPanel ("markdown") in reading mode!
    assert!(host.model_mut().open_target_direct(OpenTarget::File {
        workspace: "ws-notes".into(),
        path: "README.md".into(),
    }));
    let md_id = host.model().focus().panel.expect("markdown panel focused");
    assert_eq!(
        host.model().panel_kind(&md_id).map(|k| k.as_str()),
        Some("markdown"),
        "ordinary Files activation on .md must still open MarkdownPanel reading mode"
    );
    // Flush README.md's initial tick before opening Archive.md so effects are distinct.
    let _ = host.step(area, cell);

    // 3. Read-only direct open mounts a real EditorPanel (not an Unavailable placeholder),
    //    emits DocumentOpen for Archive.md, survives serialize/restore, and REFUSES
    //    presentation swaps that would grant live write access.
    let ro_fx = host.open_direct_editable("ws-notes", "Archive.md", true);
    let ro_id = host.model().focus().panel.expect("ro editor focused");
    let ro_open = ro_fx
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("DocumentOpen emitted for read-only file");
    assert_eq!(
        ro_open.resource,
        ResourceRef::Document {
            workspace: "ws-notes".into(),
            resource_id: "Archive.md".into(),
        },
        "DocumentOpen must be for Archive.md itself"
    );
    let _ = host.update(Msg::Completion(
        Completion::new(ro_open.id, ro_open.resource.clone(), Outcome::Accepted)
            .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                text: "immutable snapshot\n".into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            })),
    ));
    let _ = host.step(area, cell);
    let mut ro_buf = ratatui::buffer::Buffer::empty(area);
    let _ = host.draw_into(area, &mut ro_buf);
    let ro_screen: String = ro_buf
        .content
        .iter()
        .map(ratatui::buffer::Cell::symbol)
        .collect();
    assert!(
        ro_screen.contains("immutable snapshot"),
        "read-only live document must mount and render EditorPanel, not an Unavailable placeholder"
    );
    assert!(
        !ro_screen.contains("cannot show"),
        "read-only live document must not render historical refusal placeholder"
    );
    assert!(
        host.model().presentations_of(&ro_id).is_empty(),
        "read-only document must not offer live presentation swaps"
    );
    let _ = host.update(Msg::Action {
        id: ActionId::new("panel.presentation.next"),
        actor: Actor::Human,
    });
    assert_eq!(
        host.model().panel_kind(&ro_id).map(|k| k.as_str()),
        Some("document"),
        "presentation swap on read-only target must be refused"
    );
    // Attempting to type into the read-only buffer must not modify it.
    let edit_attempt = host.text_input("X".into());
    assert!(!has_effect(&edit_attempt, EffectKind::DocumentEdit));
    assert!(
        !host
            .model()
            .panel(&ro_id)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "read-only document must remain unmodified"
    );

    // Re-opening Archive.md read-only reuses the read-only tab; opening Archive.md
    // writable MUST NOT reuse the read-only tab.
    let count_with_ro = host.model().panel_ids().count();
    let _ = host.open_direct_editable("ws-notes", "Archive.md", true);
    assert_eq!(host.model().panel_ids().count(), count_with_ro);
    assert_eq!(host.model().focus().panel, Some(ro_id.clone()));

    let rw_fx = host.open_direct_editable("ws-notes", "Archive.md", false);
    let rw_id = host.model().focus().panel.expect("writable editor focused");
    assert_ne!(
        rw_id, ro_id,
        "opening a live writable document must skip an existing read-only tab for the same path"
    );
    assert!(
        rw_fx
            .iter()
            .any(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen
                && e.resource
                    == ResourceRef::Document {
                        workspace: "ws-notes".into(),
                        resource_id: "Archive.md".into(),
                    }),
        "new writable tab opens Archive.md"
    );
    assert!(
        !host.model().presentations_of(&rw_id).is_empty(),
        "writable tab still offers live presentations"
    );

    // Serialize and restore a read-only editor tab via HostCore::restore:
    // EditorPanel mounts normally, emits DocumentOpen, renders content, and stays read-only.
    let mut ro_only = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-ro-save",
    );
    connect_workspace(&mut ro_only, "ws-notes");
    let _ = ro_only.step(area, cell);
    let _ = ro_only.open_direct_editable("ws-notes", "Archive.md", true);
    let saved_ro_doc = ro_only.model().document();

    let mut restored_ro = HostCore::new(
        EntryMode::PassiveRestore,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-ro-restore",
    );
    connect_workspace(&mut restored_ro, "ws-notes");
    restored_ro
        .restore(saved_ro_doc)
        .expect("read-only editor layout restore succeeds");
    let restored_step = restored_ro.step(area, cell);
    let restored_open = restored_step
        .effects
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("restored read-only EditorPanel must emit DocumentOpen");
    assert_eq!(
        restored_open.resource,
        ResourceRef::Document {
            workspace: "ws-notes".into(),
            resource_id: "Archive.md".into(),
        }
    );
    let _ = restored_ro.update(Msg::Completion(
        Completion::new(
            restored_open.id,
            restored_open.resource.clone(),
            Outcome::Accepted,
        )
        .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
            text: "restored readonly text\n".into(),
            revision: Revision::Seq(1),
            saved_revision: None,
            dirty: false,
            read_only: None,
            pending: vec![],
        })),
    ));
    let _ = restored_ro.step(area, cell);
    let mut restored_buf = ratatui::buffer::Buffer::empty(area);
    let _ = restored_ro.draw_into(area, &mut restored_buf);
    let restored_screen: String = restored_buf
        .content
        .iter()
        .map(ratatui::buffer::Cell::symbol)
        .collect();
    assert!(
        restored_screen.contains("restored readonly text"),
        "restored read-only EditorPanel must render document content"
    );
    let restored_id = restored_ro.model().focus().panel.expect("restored ro focused");
    assert!(
        restored_ro.model().presentations_of(&restored_id).is_empty(),
        "restored read-only editor must still refuse live presentation swaps"
    );
    assert!(
        !has_effect(&restored_ro.text_input("Z".into()), EffectKind::DocumentEdit),
        "restored read-only editor must remain read-only"
    );

    // Historical revision target also refuses presentation swap.
    let _ = host.open_historical_revision("ws-notes", "repo", "abc1234", "Orbit notes.md");
    let hist_id = host.model().focus().panel.expect("historical panel focused");
    assert!(
        host.model().presentations_of(&hist_id).is_empty(),
        "historical snapshot must refuse presentation swaps"
    );
}

#[test]
fn activation_fence_blocks_repeat_and_stray_text_after_opening_terminal() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::NativeCold,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-fence",
    );
    connect_workspace(&mut host, "ws-fence");
    let _ = host.step(area, cell);

    // Press the built-in Mac chord (Cmd+Alt+s) for `shell.open` to open and focus shell.
    let activate = KeyInput::new(Key::Char('s'), Mods::CMD | Mods::ALT);
    let (consumed, _) = host.press(Some(activate), None);
    assert!(consumed);
    assert_eq!(
        host.model()
            .focus()
            .panel
            .as_ref()
            .and_then(|id| host.model().panel_kind(id))
            .map(|k| k.as_str()),
        Some("shell"),
        "activation chord opened and focused shell"
    );
    assert!(
        host.activation_fence().is_latched(),
        "ActivationFence must latch when key-down transitions into shell"
    );

    // Repeated activation key-down and stray text from the same activation are suppressed.
    let (repeat_consumed, repeat_fx) = host.press(Some(activate), None);
    assert!(repeat_consumed);
    assert!(!has_effect(&repeat_fx, EffectKind::TerminalInput));
    let stray_fx = host.text_input("s".into());
    assert!(stray_fx.is_empty());

    // Key-up clears the fence cleanly.
    host.key_up(Some(&activate), None);
    assert!(!host.activation_fence().is_latched());
}

#[test]
fn activation_fence_macos_positional_chords_and_pointer_move_do_not_bypass_fence() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::NativeCold,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-macos-fence",
    );
    connect_workspace(&mut host, "ws-macos");
    let _ = host.step(area, cell);

    // 1. macOS Cmd+Option+S: reported = 'ß'+CMD|ALT, positional = 's'+CMD|ALT.
    let reported_s = KeyInput::new(Key::Char('ß'), Mods::CMD | Mods::ALT);
    let positional_s = KeyInput::new(Key::Char('s'), Mods::CMD | Mods::ALT);
    let (consumed, _) = host.press_with_repeat(Some(reported_s), Some(positional_s), false);
    assert!(consumed);
    assert_eq!(
        host.model()
            .focus()
            .panel
            .as_ref()
            .and_then(|id| host.model().panel_kind(id))
            .map(|k| k.as_str()),
        Some("shell")
    );
    assert_eq!(host.activation_fence().latched_key(), Some(&positional_s));

    // Held repeat with macOS (reported='ß', positional='s') MUST stay fenced!
    let (rep_consumed, rep_fx) =
        host.press_with_repeat(Some(reported_s), Some(positional_s), true);
    assert!(rep_consumed);
    assert!(rep_fx.is_empty());
    assert!(host.activation_fence().is_latched());

    // Incidental PointerKind::Move / hover jitter MUST NOT clear ActivationFence!
    let _ = host.pointer(Pointer {
        kind: PointerKind::Move,
        x: 12,
        y: 8,
        mods: Mods::NONE,
        clicks: 1,
    });
    assert!(
        host.activation_fence().is_latched(),
        "PointerKind::Move must not clear ActivationFence"
    );
    let (after_move_consumed, after_move_fx) =
        host.press_with_repeat(Some(reported_s), Some(positional_s), true);
    assert!(after_move_consumed);
    assert!(after_move_fx.is_empty());
    assert!(host.activation_fence().is_latched());

    // Deliberate PointerKind::Down DOES clear ActivationFence.
    let _ = host.pointer(Pointer {
        kind: PointerKind::Down(Button::Left),
        x: 12,
        y: 8,
        mods: Mods::NONE,
        clicks: 1,
    });
    assert!(
        !host.activation_fence().is_latched(),
        "deliberate PointerKind::Down must clear ActivationFence"
    );

    // 2. macOS Cmd+Option+E (DOM "Dead", built-in `files.focus`):
    //    reported = None, positional = 'e'+CMD|ALT.
    let positional_e = KeyInput::new(Key::Char('e'), Mods::CMD | Mods::ALT);
    let (e_consumed, _) = host.press_with_repeat(None, Some(positional_e), false);
    assert!(e_consumed);
    assert_eq!(
        host.model()
            .focus()
            .panel
            .as_ref()
            .and_then(|id| host.model().panel_kind(id))
            .map(|k| k.as_str()),
        Some("files")
    );
    assert_eq!(host.activation_fence().latched_key(), Some(&positional_e));

    // Held repeat (None, Some('e'+CMD|ALT)) stays fenced and emits zero effects.
    let (e_rep_consumed, e_rep_fx) = host.press_with_repeat(None, Some(positional_e), true);
    assert!(e_rep_consumed);
    assert!(e_rep_fx.is_empty());
    assert!(host.activation_fence().is_latched());

    // Matching pair key-up releases the latch via positional.
    host.key_up(None, Some(&positional_e));
    assert!(!host.activation_fence().is_latched());
}

#[test]
fn a34_focused_vs_selected_row_and_disappeared_target_never_substitutes_occupant() {
    let mut list = FocusedSelection::new();
    let mut rows = vec!["O-01", "O-02", "O-03", "O-04"];

    // Persistent selection is O-03 while keyboard focus is on O-01.
    list.select("O-03");
    list.focus("O-01");

    // Re-sorting reverses the list; both focus and selection stay bound by ID.
    rows.reverse();
    assert_eq!(list.focused(), Some(&"O-01"));
    assert_eq!(list.selected(), Some(&"O-03"));

    // Keyboard Enter commits the focused ID (O-01), NOT the persistent selection (O-03).
    let committed = list.commit_focused(&rows).expect("O-01 committed");
    assert_eq!(committed, "O-01");
    assert_eq!(
        list.complete_activation(&rows, "removed"),
        Ok("O-01"),
        "activation opens the focused ID"
    );

    // Explicit "open selected" opens the persistent selection (O-03).
    assert_eq!(list.open_selected(&rows), Ok("O-03"));

    // Remove the focused row during a delayed request while another item moves into its index.
    list.focus("O-02");
    assert_eq!(list.commit_focused(&rows), Ok("O-02"));
    rows.retain(|r| *r != "O-02");
    // Now O-01 occupies O-02's old index; completion must report why O-02 disappeared
    // instead of opening O-01.
    let err = list
        .complete_activation(&rows, "deleted externally")
        .unwrap_err();
    assert_eq!(
        err,
        ActivationError::TargetDisappeared {
            id: "O-02",
            reason: "deleted externally".into(),
        }
    );
}

#[test]
fn a34_two_same_named_dirty_editors_survive_escape_narrow_switch_and_paste_composition() {
    let area_wide = Rect::new(0, 0, 180, 48);
    let area_narrow = Rect::new(0, 0, 80, 24);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-a34",
    );
    connect_workspace(&mut host, "ws-orbit");
    let _ = host.step(area_wide, cell);

    // Open two same-named files in different paths: a/Orbit notes.md and b/Orbit notes.md.
    let fx_a = host.open_direct_editable("ws-orbit", "a/Orbit notes.md", false);
    let id_a = host.model().focus().panel.expect("editor A");
    let open_a = fx_a
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("open A");
    let _ = host.update(Msg::Completion(
        Completion::new(open_a.id, open_a.resource.clone(), Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: "alpha original\n".into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            }),
        ),
    ));

    // Edit editor A with multiline paste containing shortcut strings + IME composition.
    let paste_payload = "draft-A\nCtrl+S\nCtrl+W\n:q!\n";
    let paste_fx = host.paste(paste_payload.into());
    // Must not close tab or fire DocumentSave; text enters literally.
    assert!(!has_effect(&paste_fx, EffectKind::DocumentSave));
    assert_eq!(host.model().focus().panel, Some(id_a.clone()));
    let _ = host.composition(Composition::Start);
    let _ = host.composition(Composition::Update {
        text: "漢".into(),
    });
    let _ = host.composition(Composition::End {
        text: "漢字".into(),
    });
    let _ = host.step(area_wide, cell);

    let state_a_before = host.model().panel(&id_a).unwrap().serialize();
    assert!(
        host.model()
            .panel(&id_a)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "editor A must be dirty after paste and composition"
    );

    // Open second same-named file: b/Orbit notes.md.
    let fx_b = host.open_direct_editable("ws-orbit", "b/Orbit notes.md", false);
    let id_b = host.model().focus().panel.expect("editor B");
    assert_ne!(id_a, id_b, "same-named files in distinct paths get distinct editors");
    let open_b = fx_b
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("open B");
    let _ = host.update(Msg::Completion(
        Completion::new(open_b.id, open_b.resource.clone(), Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: "beta original\n".into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            }),
        ),
    ));
    let _ = host.text_input("DRAFT-B ".into());
    let _ = host.step(area_wide, cell);
    let state_b_before = host.model().panel(&id_b).unwrap().serialize();
    assert!(
        host.model()
            .panel(&id_b)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "editor B must be dirty"
    );

    // Press Escape while editing B, narrow 180 -> 80 -> 180, switch to A, press Escape, switch back.
    let _ = host.press(Some(KeyInput::new(Key::Esc, Mods::NONE)), None);
    let _ = host.step(area_narrow, cell);
    let _ = host.update(Msg::Dock(DockMsg::FocusPanel(id_a.clone())));
    let _ = host.press(Some(KeyInput::new(Key::Esc, Mods::NONE)), None);
    let _ = host.step(area_wide, cell);
    let _ = host.update(Msg::Dock(DockMsg::FocusPanel(id_b.clone())));

    // Both drafts, carets (anchor/head), and distinct path bindings survive intact.
    assert_eq!(host.model().panel(&id_a).unwrap().serialize(), state_a_before);
    assert_eq!(host.model().panel(&id_b).unwrap().serialize(), state_b_before);
    assert!(
        host.model()
            .panel(&id_a)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified)
    );
    assert!(
        host.model()
            .panel(&id_b)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified)
    );
    assert_eq!(
        host.model().panel(&id_a).unwrap().serialize()["path"],
        "a/Orbit notes.md"
    );
    assert_eq!(
        host.model().panel(&id_b).unwrap().serialize()["path"],
        "b/Orbit notes.md"
    );
}

#[test]
fn a27_solarized_dark_18_pairs_and_color_modes_verify_end_to_end() {
    for pair in solarized_dark_contrast_pairs() {
        let ratio = contrast_ratio(pair.fg, pair.bg);
        assert!(
            ratio >= pair.min_ratio,
            "{} on {}: {:.2} < {:.1}",
            pair.fg_name,
            pair.bg_name,
            ratio,
            pair.min_ratio
        );
        let q_fg = project_color_on_bg(pair.fg, pair.bg, ColorMode::Ansi256, pair.min_ratio);
        let q_bg = project_color(pair.bg, ColorMode::Ansi256);
        let q_ratio = contrast_ratio(q_fg, q_bg);
        assert!(
            q_ratio >= pair.min_ratio,
            "Ansi256 {} ({q_fg:?}) on {} ({q_bg:?}): {:.2} < {:.1}",
            pair.fg_name,
            pair.bg_name,
            q_ratio,
            pair.min_ratio
        );
    }

    let ansi256 = theme_for_mode(&THEOREM_SOLARIZED_DARK, ColorMode::Ansi256);
    let bg = ansi256.bg.bg.expect("Ansi256 bg indexed");
    let number_fg = ansi256.syntax_number.fg.expect("Ansi256 number indexed");
    assert!(
        contrast_ratio(number_fg, bg) >= 4.5,
        "Ansi256 syntax_number ({number_fg:?}) on chrome.bg ({bg:?}) contrast {:.2} < 4.5",
        contrast_ratio(number_fg, bg)
    );

    let mono = theme_for_mode(&THEOREM_SOLARIZED_DARK, ColorMode::Monochrome);
    let ansi16 = theme_for_mode(&THEOREM_SOLARIZED_DARK, ColorMode::Ansi16);
    assert_ne!(mono.focus, mono.selected);
    assert_ne!(mono.error, mono.warning);
    assert_ne!(ansi16.focus.add_modifier, ansi16.selected.add_modifier);
}

#[test]
fn transfer_exercise_passive_restore_unfocuses_shell_strips_autostart_and_allows_explicit_focus() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    // Build a layout with a document AND a focused shell tab, then serialize it.
    let mut source = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-src",
    );
    connect_workspace(&mut source, "ws-restore");
    let _ = source.step(area, cell);
    let _ = source.open_direct_editable("ws-restore", "Orbit notes.md", false);
    let _ = source.focus_action("shell.open");
    let _ = source.step(area, cell);
    let focused_before = source.model().focus().panel.expect("shell focused before save");
    assert_eq!(
        source.model().panel_kind(&focused_before).map(|k| k.as_str()),
        Some("shell")
    );

    let mut saved = source.model().document();
    // Tamper saved shell view_state with a stale `"autoStart": true` to verify
    // passive restore strips any launch instruction (`T02`, `T03.2`).
    if let Some(groups) = saved
        .get_mut("dock")
        .and_then(|d| d.get_mut("groups"))
        .and_then(serde_json::Value::as_object_mut)
    {
        for group in groups.values_mut() {
            if let Some(tabs) = group
                .get_mut("tabs")
                .and_then(serde_json::Value::as_array_mut)
            {
                for tab in tabs {
                    if tab
                        .get("kind")
                        .and_then(|k| k.get("name"))
                        .and_then(serde_json::Value::as_str)
                        == Some("shell")
                    {
                        tab["view_state"] = serde_json::json!({ "v": 1, "autoStart": true });
                    }
                }
            }
        }
    }

    // Restore passively into a fresh host.
    let mut restored = HostCore::new(
        EntryMode::PassiveRestore,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-dst",
    );
    connect_workspace(&mut restored, "ws-restore");
    restored.restore(saved).expect("passive restore succeeds");
    let step = restored.step(area, cell);

    // Zero shell launches and zero injected terminal input on passive restore.
    assert!(
        !has_effect(&step.effects, EffectKind::TerminalOpen),
        "passive restore must issue zero TerminalOpen effects"
    );
    assert!(
        !has_effect(&step.effects, EffectKind::TerminalInput),
        "passive restore must inject zero terminal input"
    );

    // Shell panel survives in the dock, but MUST NOT start focused!
    let shell_id = restored
        .model()
        .panel_ids()
        .find(|(_, k)| k.as_str() == "shell")
        .map(|(id, _)| id.clone())
        .expect("restored shell panel remains present");
    let focused_after = restored.model().focus().panel.expect("non-shell panel focused");
    assert_ne!(
        focused_after, shell_id,
        "restored shell must start unfocused"
    );
    assert_eq!(
        restored.model().panel_kind(&focused_after).map(|k| k.as_str()),
        Some("document"),
        "focus should land on the surviving non-shell document tab"
    );

    // Typing immediately after restore cannot reach the unfocused shell.
    let typed_fx = restored.text_input("ls\n".into());
    assert!(
        !has_effect(&typed_fx, EffectKind::TerminalInput),
        "typing after passive restore must never leak into unfocused shell"
    );

    // Exception boundary: deliberate user focus on the restored shell DOES focus it.
    let _ = restored.update(Msg::Dock(DockMsg::FocusPanel(shell_id.clone())));
    assert_eq!(
        restored.model().focus().panel,
        Some(shell_id),
        "explicit user focus must still allow interacting with the restored shell"
    );

    // Shell-only saved layout: passive restore parks focus on safe `picker`
    // while keeping the shell panel intact and unfocused.
    let mut shell_only = HostCore::new(
        EntryMode::CompanionDrawer,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-so",
    );
    connect_workspace(&mut shell_only, "ws-so");
    let _ = shell_only.step(area, cell);
    let shell_only_saved = shell_only.model().document();

    let mut restored_so = HostCore::new(
        EntryMode::PassiveRestore,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-so-2",
    );
    connect_workspace(&mut restored_so, "ws-so");
    restored_so
        .restore(shell_only_saved)
        .expect("shell-only passive restore succeeds");
    let so_step = restored_so.step(area, cell);
    assert!(!has_effect(&so_step.effects, EffectKind::TerminalOpen));
    let so_focus = restored_so.model().focus().panel.expect("safe surface focused");
    assert_ne!(
        restored_so.model().panel_kind(&so_focus).map(|k| k.as_str()),
        Some("shell"),
        "shell-only passive restore must not leave the shell focused"
    );
}

#[test]
fn a12_a34_reopen_preserves_caret_external_conflict_preserves_draft_and_discard_is_cancellable() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Minimal,
        "nonce-a12",
    );
    connect_workspace(&mut host, "ws-a12");
    let _ = host.step(area, cell);

    // Open live note and deliver initial contents.
    let open_fx = host.open_direct_editable("ws-a12", "Meeting.md", false);
    let doc_id = host.model().focus().panel.expect("editor focused");
    let open_eff = open_fx
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("DocumentOpen emitted");
    let resource = open_eff.resource.clone();
    let _ = host.update(Msg::Completion(
        Completion::new(open_eff.id, resource.clone(), Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: "Meeting at 14:00\nAgenda\n".into(),
                revision: Revision::Seq(1),
                saved_revision: Some(Revision::Seq(1)),
                dirty: false,
                read_only: None,
                pending: vec![],
            }),
        ),
    ));

    // Type an edit and position caret mid-text (Right x 4, then type).
    for _ in 0..4 {
        let _ = host.press_with_repeat(Some(KeyInput::new(Key::Right, Mods::NONE)), None, false);
    }
    let _ = host.text_input("DRAFT ".into());
    let _ = host.step(area, cell);
    let serialized_before_reopen = host.model().panel(&doc_id).unwrap().serialize();
    assert!(
        host.model()
            .panel(&doc_id)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "editor must be dirty"
    );

    // Open a second file, then re-open the matching dirty editor: must reveal
    // without resetting text or caret.
    let _ = host.open_direct_editable("ws-a12", "Other.md", false);
    let _ = host.open_direct_editable("ws-a12", "Meeting.md", false);
    assert_eq!(host.model().focus().panel, Some(doc_id.clone()));
    assert_eq!(
        host.model().panel(&doc_id).unwrap().serialize(),
        serialized_before_reopen,
        "revealing matching dirty editor must preserve exact text and caret"
    );

    // Explicit destructive discard is cancellable: request discard, confirm
    // typing/paste is blocked during confirmation, then cancel with Escape.
    let pending = host
        .request_discard_active()
        .expect("dirty editor arms discard confirmation")
        .clone();
    assert_eq!(pending.panel, doc_id);
    assert!(host.text_input("SHOULD_NOT_ENTER".into()).is_empty());
    assert!(host.paste("NO_PASTE".into()).is_empty());
    let (consumed, _) =
        host.press_with_repeat(Some(KeyInput::new(Key::Esc, Mods::NONE)), None, false);
    assert!(consumed);
    assert!(host.pending_discard().is_none());
    assert_eq!(
        host.model().focus().panel,
        Some(doc_id.clone()),
        "cancelling discard restores original recipient"
    );
    assert_eq!(
        host.model().panel(&doc_id).unwrap().serialize(),
        serialized_before_reopen,
        "cancelling discard leaves draft and caret untouched"
    );
    // Repeat Esc from cancelling discard is fenced and ignored.
    let (rep_consumed, _) =
        host.press_with_repeat(Some(KeyInput::new(Key::Esc, Mods::NONE)), None, true);
    assert!(rep_consumed);

    // External change on disk while dirty (`HostMessage::DocumentConflict`, A12)
    // preserves BOTH versions and surfaces explicit comparison/reconcile choices
    // without overwriting or silently discarding the local draft.
    let _ = host.update(Msg::Host(HostMessage::DocumentConflict {
        resource: resource.clone(),
        revision: Revision::Seq(2),
        disk_deleted: false,
        disk_text: None,
    }));
    let _ = host.step(area, cell);
    let mut buf = ratatui::buffer::Buffer::empty(area);
    let _ = host.draw_into(area, &mut buf);
    let screen: String = buf
        .content
        .iter()
        .map(ratatui::buffer::Cell::symbol)
        .collect();
    assert!(
        screen.contains("The file changed on disk")
            && screen.contains("Take the file on disk")
            && screen.contains("Keep the editor's text"),
        "external change while dirty must surface conflict comparison choices; screen tail: {}",
        &screen[screen.len().saturating_sub(600)..]
    );
    assert!(
        screen.contains("DRAFT "),
        "unsaved local draft text must remain intact during external disk conflict"
    );
    assert!(
        host.model()
            .panel(&doc_id)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified),
        "local draft remains preserved after external change while dirty"
    );

    // Explicit confirm_discard returns the confirmed panel ID when user opts in.
    assert!(host.request_discard_active().is_some());
    assert_eq!(host.confirm_discard(), Some(doc_id.clone()));
    assert!(host.pending_discard().is_none());

    // Shift+N cancels discard with Mods::SHIFT preserved; Shift+Y confirms and closes.
    assert!(host.request_discard_active().is_some());
    let (cancel_n, _) =
        host.press_with_repeat(Some(KeyInput::new(Key::Char('N'), Mods::SHIFT)), None, false);
    assert!(cancel_n);
    assert!(host.pending_discard().is_none());
    assert_eq!(host.model().focus().panel, Some(doc_id.clone()));
    assert!(host.activation_fence().is_latched());
    host.key_up(Some(&KeyInput::new(Key::Char('N'), Mods::SHIFT)), None);

    assert!(host.request_discard_active().is_some());
    let (confirm_y, confirm_fx) =
        host.press_with_repeat(Some(KeyInput::new(Key::Char('Y'), Mods::SHIFT)), None, false);
    assert!(confirm_y);
    assert!(host.pending_discard().is_none());
    assert!(host.activation_fence().is_latched());
    assert!(
        has_effect(&confirm_fx, EffectKind::DocumentClose),
        "Shift+Y confirmation closes the confirmed dirty panel"
    );
    assert!(host.model().panel(&doc_id).is_none());
}

#[test]
fn press_with_repeat_suppresses_key_repeat_but_allows_deliberate_fresh_press_without_keyup() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    let mut host = HostCore::new(
        EntryMode::NativeCold,
        Platform::Mac,
        SLATE,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-repeat",
    );
    connect_workspace(&mut host, "ws-rep");
    let _ = host.step(area, cell);

    let open_shell = KeyInput::new(Key::Char('s'), Mods::CMD | Mods::ALT);
    let (consumed, _) = host.press_with_repeat(Some(open_shell), None, false);
    assert!(consumed);
    assert!(host.activation_fence().is_latched());

    // Key-repeat on a terminal without key-up events is suppressed.
    let (rep_consumed, rep_fx) = host.press_with_repeat(Some(open_shell), None, true);
    assert!(rep_consumed);
    assert!(rep_fx.is_empty());
    assert!(host.activation_fence().is_latched());

    // A deliberate fresh non-repeat press clears the latch even without key-up.
    let (_, _) = host.press_with_repeat(Some(open_shell), None, false);
    assert!(!host.activation_fence().is_latched());
}

#[test]
fn a14_a26_responsive_80x24_120x36_180x48_preserves_hidden_draft_and_terminal_state() {
    let cell = CellMetrics::new(8.0, 16.0);
    let wide = Rect::new(0, 0, 180, 48);
    let split = Rect::new(0, 0, 120, 36);
    let narrow = Rect::new(0, 0, 80, 24);

    let mut host = HostCore::new(
        EntryMode::DirectOpen,
        Platform::Mac,
        THEOREM_SOLARIZED_DARK,
        ColorMode::TrueColor,
        Preset::Default,
        "nonce-resp",
    );
    connect_workspace(&mut host, "ws-resp");
    let _ = host.step(wide, cell);

    // Open a dirty document in Main and a shell panel in Tools.
    let open_fx = host.open_direct_editable("ws-resp", "Orbit notes.md", false);
    let doc_id = host.model().focus().panel.expect("doc focused");
    let open_eff = open_fx
        .iter()
        .find(|e| EffectKind::from(&e.body) == EffectKind::DocumentOpen)
        .expect("DocumentOpen");
    let _ = host.update(Msg::Completion(
        Completion::new(open_eff.id, open_eff.resource.clone(), Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: "periapsis = 0.28 AU\n".into(),
                revision: Revision::Seq(1),
                saved_revision: Some(Revision::Seq(1)),
                dirty: false,
                read_only: None,
                pending: vec![],
            }),
        ),
    ));
    let _ = host.text_input("NOTES: ".into());
    let _ = host.focus_action("shell.open");
    let shell_id = host.model().focus().panel.expect("shell focused");
    assert_eq!(host.model().panel_kind(&shell_id).map(|k| k.as_str()), Some("shell"));
    let _ = host.step(wide, cell);

    let doc_state_wide = host.model().panel(&doc_id).unwrap().serialize();
    let shell_state_wide = host.model().panel(&shell_id).unwrap().serialize();

    // 180x48 allows multiple panes simultaneously.
    assert!(
        host.model().frame().expect("wide frame").groups.len() >= 2,
        "180x48 must allow the multi-pane saved arrangement"
    );

    // 120x36 permits a split.
    let _ = host.step(split, cell);
    assert!(
        host.model().frame().expect("split frame").groups.len() >= 2,
        "120x36 must permit a split arrangement"
    );

    // 80x24 temporarily collapses secondary panes to one usable view without
    // destroying the hidden dirty document or shell state.
    let _ = host.step(narrow, cell);
    let narrow_frame = host.model().frame().expect("narrow frame");
    assert_eq!(
        narrow_frame.groups.len(),
        1,
        "80x24 collapses secondary panes to one usable view"
    );
    let mut narrow_buf = ratatui::buffer::Buffer::empty(narrow);
    let _ = host.draw_into(narrow, &mut narrow_buf);

    // Widening back to 180x48 restores all panes with hidden draft and shell intact.
    let _ = host.step(wide, cell);
    assert!(host.model().frame().expect("restored wide frame").groups.len() >= 2);
    assert_eq!(
        host.model().panel(&doc_id).unwrap().serialize(),
        doc_state_wide,
        "temporary 80x24 collapse must not destroy hidden dirty draft"
    );
    assert!(
        host.model()
            .panel(&doc_id)
            .and_then(|p| p.tab_label())
            .is_some_and(|l| l.modified)
    );
    assert_eq!(
        host.model().panel(&shell_id).unwrap().serialize(),
        shell_state_wide,
        "temporary 80x24 collapse must not destroy terminal state"
    );
}

#[test]
fn a27_child_terminal_ansi_rgb_and_256_pass_through_without_arbitrary_rewriting() {
    use ratatui::style::Color;
    use ratatui::widgets::Widget;
    use theorem_workbench_host::palette::process_palette;
    use theorem_workbench_vt::{Screen, TerminalView};

    let mut screen = Screen::new(4, 40);
    // Child emits explicit truecolor RGB (250, 120, 40) and explicit 256-color index 208.
    screen.feed(b"\x1b[38;2;250;120;40mR\x1b[38;5;208mI\x1b[0m");

    let vt_palette = process_palette(&THEOREM_SOLARIZED_DARK);
    let area = Rect::new(0, 0, 40, 4);
    let mut buf = ratatui::buffer::Buffer::empty(area);
    TerminalView::new(&screen, &vt_palette).render(area, &mut buf);

    assert_eq!(buf[(0, 0)].symbol(), "R");
    assert_eq!(
        buf[(0, 0)].fg,
        Color::Rgb(250, 120, 40),
        "child terminal truecolor RGB must pass through without arbitrary rewriting"
    );
    assert_eq!(buf[(1, 0)].symbol(), "I");
    assert_eq!(
        buf[(1, 0)].fg,
        Color::Indexed(208),
        "child terminal 256-color index must pass through without arbitrary rewriting"
    );
}

/// What the panel drawn at `area` says, as one string.
fn screen(host: &HostCore, area: Rect) -> String {
    let mut buf = ratatui::buffer::Buffer::empty(area);
    let _ = host.draw_into(area, &mut buf);
    buf.content
        .iter()
        .map(ratatui::buffer::Cell::symbol)
        .collect()
}

const COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

fn at_commit() -> ResourceRef {
    ResourceRef::Revision {
        workspace: "ws-notes".into(),
        repository: "repo".into(),
        commit: COMMIT.into(),
        path: "Orbit notes.md".into(),
    }
}

fn history_host(nonce: &str, opens_revisions: bool) -> HostCore {
    let mut host = HostCore::build(
        EntryMode::DirectOpen,
        Platform::Other,
        SLATE,
        ColorMode::TrueColor,
        Preset::Minimal,
        nonce,
        true,
        |factories| {
            if opens_revisions {
                theorem_workbench_editor::open_revisions(factories);
            }
        },
    );
    connect_workspace(&mut host, "ws-notes");
    let _ = host.step(Rect::new(0, 0, 120, 36), CellMetrics::new(8.0, 16.0));
    host
}

#[test]
fn how_a_line_got_here_is_asked_from_the_open_file() {
    let area = Rect::new(0, 0, 160, 44);
    let cell = CellMetrics::new(8.0, 16.0);
    let mut host = history_host("nonce-lineage", true);
    let act = |host: &mut HostCore, id: &str| {
        let mut fx = host.update(Msg::Action {
            id: ActionId::new(id),
            actor: Actor::Human,
        });
        fx.extend(host.step(area, cell).effects);
        fx
    };
    let mut fx = host.open_direct_editable("ws-notes", "Orbit notes.md", false);
    fx.extend(host.step(area, cell).effects);
    let open = fx.iter().find(|e| e.kind() == EffectKind::DocumentOpen);
    let open = open.expect("the file is asked for");
    let answer = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
        .with_revision(Revision::Seq(0))
        .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
            text: "# Orbit notes\n\nFive runs.\n".into(),
            revision: Revision::Seq(0),
            saved_revision: Some(Revision::Seq(0)),
            dirty: false,
            read_only: None,
            pending: vec![],
        }));
    let _ = host.update(Msg::Completion(answer));
    let _ = host.step(area, cell);
    let _ = host.press(Some(KeyInput::new(Key::Down, Mods::NONE)), None);
    let _ = host.press(Some(KeyInput::new(Key::Down, Mods::NONE)), None);

    // Nobody here knows histories, and nothing is asked.
    let fx = act(&mut host, "workbench.lineage");
    assert!(!has_effect(&fx, EffectKind::LineageOpen), "{fx:?}");

    let _ = host.update(Msg::Host(HostMessage::CapabilitiesChanged {
        capabilities: Capabilities::of(["files", "documents", "changes.of"]),
    }));
    let fx = act(&mut host, "workbench.lineage");
    let asked = fx.iter().filter_map(|e| match &e.body {
        EffectBody::LineageOpen(target) => Some((target.what.as_str(), target.lines)),
        _ => None,
    });
    let asked: Vec<_> = asked.collect();
    assert_eq!(asked, [("file:Orbit notes.md", Some((3, 3)))], "{fx:?}");
    assert!(screen(&host, area).contains("How Orbit notes.md got here"));
    // What is new is another history, whatever is open.
    let fx = act(&mut host, "lineage.open");
    assert!(has_effect(&fx, EffectKind::LineageSince), "{fx:?}");
}

#[test]
fn a_linked_task_is_followed_and_the_way_back_ends_at_the_caret() {
    let area = Rect::new(0, 0, 160, 44);
    let cell = CellMetrics::new(8.0, 16.0);
    let mut host = history_host("nonce-work", true);
    // As Files opens it, to be read and written as Markdown.
    assert!(host.model_mut().open_target_direct(OpenTarget::File {
        workspace: "ws-notes".into(),
        path: "Orbit notes.md".into(),
    }));
    let fx = host.step(area, cell).effects;
    let open = fx.iter().find(|e| e.kind() == EffectKind::DocumentOpen);
    let open = open.expect("the file is asked for");
    let text = "# Orbit notes\n\nFive runs.\n\n\
        See [the solver](theorem://local/task/task:1?plan=plan:9).\n";
    let answer = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
        .with_revision(Revision::Seq(0))
        .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
            text: text.into(),
            revision: Revision::Seq(0),
            saved_revision: Some(Revision::Seq(0)),
            dirty: false,
            read_only: None,
            pending: vec![],
        }));
    let _ = host.update(Msg::Completion(answer));
    let _ = host.step(area, cell);

    let click = |host: &mut HostCore, words: &str| {
        let shown = screen(host, area);
        let at = shown.find(words).expect("it is on the screen");
        let at = u16::try_from(shown[..at].chars().count()).expect("a small screen");
        let mut fx = vec![];
        for kind in [
            PointerKind::Down(Button::Left),
            PointerKind::Up(Button::Left),
        ] {
            fx.extend(host.pointer(Pointer {
                kind,
                x: at % area.width,
                y: at / area.width,
                mods: Mods::NONE,
                clicks: 1,
            }));
            fx.extend(host.step(area, cell).effects);
        }
        fx
    };
    let ids = |fx: &[Effect]| -> Vec<String> {
        fx.iter()
            .filter_map(|e| match &e.body {
                EffectBody::WorkOpen(target) => Some(target.what.clone()),
                _ => None,
            })
            .collect()
    };

    let _ = host.update(Msg::Host(HostMessage::CapabilitiesChanged {
        capabilities: Capabilities::of(["files", "documents", "work.open"]),
    }));
    let _ = host.step(area, cell);
    // The caret is before the second word.
    assert!(click(&mut host, "runs.").is_empty());
    let fx = click(&mut host, "the solver");
    assert_eq!(ids(&fx), ["plan:9"], "{fx:?}");
    let front = |host: &HostCore| {
        let panel = host.model().focus().panel.expect("a panel has the keys");
        let kind = host.model().panel_kind(&panel);
        kind.expect("it has a kind").as_str().to_owned()
    };
    assert_eq!(front(&host), "work");

    let back = host.update(Msg::Action {
        id: ActionId::new("workbench.back"),
        actor: Actor::Human,
    });
    assert!(back.is_empty(), "{back:?}");
    let _ = host.step(area, cell);
    assert_eq!(front(&host), "markdown");
    let _ = host.text_input("X".into());
    let _ = host.step(area, cell);
    assert!(
        screen(&host, area).contains("Five Xruns."),
        "{}",
        screen(&host, area)
    );
}

#[test]
fn a_file_at_a_commit_is_read_from_that_commit_and_never_from_the_live_file() {
    let area = Rect::new(0, 0, 120, 36);
    let cell = CellMetrics::new(8.0, 16.0);

    // A host whose documents owner cannot answer for a commit says so.
    let mut without = history_host("nonce-rev-off", false);
    let fx = without.open_historical_revision("ws-notes", "repo", COMMIT, "Orbit notes.md");
    assert!(!has_effect(&fx, EffectKind::DocumentOpen), "{fx:?}");
    let _ = without.step(area, cell);
    assert!(screen(&without, area).contains("no panel that can open"));

    // One that can opens it bound to the commit.
    let mut host = history_host("nonce-rev-on", true);
    let fx = host.open_historical_revision("ws-notes", "repo", COMMIT, "Orbit notes.md");
    let opens: Vec<_> = fx
        .iter()
        .filter(|e| e.kind() == EffectKind::DocumentOpen)
        .collect();
    assert_eq!(opens.len(), 1, "{fx:?}");
    assert_eq!(opens[0].resource, at_commit());
    let answer = Completion::new(opens[0].id, at_commit(), Outcome::Accepted)
        .with_revision(Revision::Seq(0))
        .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
            text: "Meeting at 3 PM.\n".into(),
            revision: Revision::Seq(0),
            saved_revision: None,
            dirty: false,
            read_only: None,
            pending: vec![],
        }));
    let mut after = host.update(Msg::Completion(answer));
    after.extend(host.step(area, cell).effects);
    let shown = screen(&host, area);
    assert!(shown.contains("Meeting at 3 PM."), "{shown}");
    assert!(shown.contains("read-only: As it was at 0123456"), "{shown}");
    let focused = host.model().focus().panel.expect("the panel is focused");
    let tab = host.model().panel(&focused).and_then(|p| p.tab_label());
    assert_eq!(tab.map(|t| t.title).as_deref(), Some("Orbit notes.md @ 0123456"));

    // Nothing typed, saved or asked for reaches the live file.
    after.extend(host.text_input("9".into()));
    after.extend(host.press(Some(KeyInput::new(Key::Backspace, Mods::NONE)), None).1);
    after.extend(host.press(Some(KeyInput::new(Key::Char('s'), Mods::CTRL)), None).1);
    for action in ["document.history", "document.save"] {
        after.extend(host.update(Msg::Action {
            id: ActionId::new(action),
            actor: Actor::Human,
        }));
    }
    after.extend(host.update(Msg::Tick));
    let live = ResourceRef::Document {
        workspace: "ws-notes".into(),
        resource_id: "Orbit notes.md".into(),
    };
    assert!(after.iter().all(|e| e.resource != live), "{after:?}");
    for kind in [
        EffectKind::DocumentEdit,
        EffectKind::DocumentSave,
        EffectKind::DocumentHistoryList,
    ] {
        assert!(!has_effect(&after, kind), "{kind:?} in {after:?}");
    }
    let _ = host.step(area, cell);
    assert!(screen(&host, area).contains("Meeting at 3 PM."));

    // What is kept of it comes back as the same commit.
    let layout = host.model().document();
    let mut again = history_host("nonce-rev-again", true);
    again.restore(layout).expect("the layout restores");
    let fx = again.step(area, cell).effects;
    let opens: Vec<_> = fx
        .iter()
        .filter(|e| e.kind() == EffectKind::DocumentOpen)
        .collect();
    assert_eq!(opens.len(), 1, "{fx:?}");
    assert_eq!(opens[0].resource, at_commit());
}
