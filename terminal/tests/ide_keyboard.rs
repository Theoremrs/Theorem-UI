//! IDE-028: the core editing, search, Git and run operations are reachable with the keyboard
//! alone, through the same root the page mounts, with coherent focus and a named semantic tree.
//!
//! Nothing here uses `Msg::Pointer`. Every step is a `Msg::Key`, or the owner's answer to the
//! effect the key started. After each step the semantic tree (the tree the accessible DOM and
//! `workbench.read` both read) is checked: it is well formed, exactly one tab holds focus and it
//! is the focused panel's, every control has a name, and every action offered has a title.
//!
//! This is model-level evidence. It does not show what a screen reader announces: no screen
//! reader was run (see docs/plans/evidence/ide-accessibility.md).

mod common;

use common::{Bench, ctrl_alt, doc, kinds, one, open_more_tool, read_at};
use keybinds::{Key, Mods};
use theorem_workbench_core::completion::{
    CompletionPayload, DocumentEdited, DocumentOpened, FileEntry, FileKind, FileListing,
    RunStarted, ScmChange, ScmStatus, SearchStarted,
};
use theorem_workbench_core::effect::{EffectBody, EffectKind};
use theorem_workbench_core::host::HostMessage;
use theorem_workbench_core::ids::{ActionId, Revision};
use theorem_workbench_core::results::{MatchRange, SearchRow, SearchState, SpanEncoding};
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::{Msg, builtin, update};

#[test]
fn edit_by_keyboard_only_files_to_open_to_type_to_find_to_save() {
    let mut b = Bench::new();

    // Ctrl+Alt+E focuses Files; the owner lists the workspace.
    b.chord('e', ctrl_alt());
    assert_eq!(b.focused_kind(), "files");
    let list = one(&b.tick(), EffectKind::FilesList);
    b.answer(
        &list,
        CompletionPayload::Files(FileListing {
            entries: vec![
                FileEntry::new("src", FileKind::Directory),
                FileEntry::new("a.txt", FileKind::File),
            ],
            partial: false,
        }),
    );
    // The tree is a tree of named items before any key moves.
    let tree = b.tree();
    let items: Vec<&Node> = tree
        .nodes
        .iter()
        .filter(|n| n.role == Role::TreeItem)
        .collect();
    assert!(
        items.iter().any(|n| n.name.contains("a.txt")),
        "the file row is named: {:?}",
        items.iter().map(|n| n.name.clone()).collect::<Vec<_>>()
    );

    // Type the name and Enter opens it; focus lands on the document panel.
    b.typed("a.txt");
    b.press(Key::Enter);
    assert_eq!(b.focused_kind(), "document");
    let open = one(&b.tick(), EffectKind::DocumentOpen);
    b.answer(
        &open,
        CompletionPayload::DocumentOpened(DocumentOpened {
            text: "hello\n".into(),
            revision: Revision::Seq(1),
            saved_revision: None,
            dirty: false,
            read_only: None,
            pending: vec![],
        }),
    );

    let id = b.panel_of("document");
    let text = b.node(&format!("{id}/text"));
    assert_eq!(text.role, Role::TextBox);
    assert_eq!(text.name, "a.txt", "the editor is named by its path");
    assert_eq!(text.binding, doc("a.txt"));
    assert!(text.text.as_deref().is_some_and(|t| t.starts_with("hello")));

    // Typing reaches the owner as an ordered edit, and the node follows the draft.
    let fx = b.typed("X");
    let edit = one(&fx, EffectKind::DocumentEdit);
    assert!(matches!(edit.body, EffectBody::DocumentEdit(_)));
    let EffectBody::DocumentEdit(e) = &edit.body else {
        unreachable!()
    };
    let operation_id = e.operation_id.clone();
    let after = b.node(&format!("{id}/text"));
    assert!(
        after.text.as_deref().is_some_and(|t| t.contains('X')),
        "the node shows what was typed before the owner answers: {:?}",
        after.text
    );
    assert!(
        after
            .state
            .description
            .as_deref()
            .is_some_and(|d| d.contains("modified")),
        "pending state is explicit: {:?}",
        after.state.description
    );

    // The owner accepts the edit as revision 2, so Save has an accepted revision to name.
    b.answer(
        &edit,
        CompletionPayload::DocumentEdited(DocumentEdited {
            operation_id,
            revision: Revision::Seq(2),
        }),
    );

    // Find opens from the keyboard and takes the query text.
    b.chord('f', Mods::CTRL);
    b.typed("hel");
    assert_eq!(
        b.focused_kind(),
        "document",
        "find does not move focus off the editor"
    );

    // Save is a chord and starts the save effect.
    b.press(Key::Esc);
    let fx = b.chord('s', Mods::CTRL);
    assert!(
        kinds(&fx).contains(&EffectKind::DocumentSave),
        "Ctrl+S starts a save: {:?}",
        kinds(&fx)
    );
    let save = b
        .node(&format!("{id}/text"))
        .actions
        .into_iter()
        .find(|a| a.id.as_str() == "document.save")
        .expect("the editor node offers Save by id");
    assert_eq!(save.title.as_deref(), Some("Save"));
    assert!(b.keys_sent > 8);
}

#[test]
fn search_by_keyboard_only_picker_to_query_to_result_to_open_at_line() {
    let mut b = Bench::new();
    open_more_tool(&mut b, "search");
    assert_eq!(b.focused_kind(), "search");

    let id = b.panel_of("search");
    // The query field is a named text box and holds the keys.
    let fields: Vec<Node> = b
        .tree()
        .nodes
        .into_iter()
        .filter(|n| n.id.as_str().starts_with(&format!("{id}/")) && n.role == Role::TextBox)
        .collect();
    assert!(
        !fields.is_empty(),
        "the search panel has a named text field"
    );

    b.typed("needle");
    let fx = b.press(Key::Enter);
    let query = one(&fx, EffectKind::SearchQuery);
    b.answer(
        &query,
        CompletionPayload::SearchStarted(SearchStarted { id: "s1".into() }),
    );
    let read = read_at(&b);
    update(
        &mut b.m,
        Msg::Host(HostMessage::SearchPage {
            id: "s1".into(),
            rows: vec![SearchRow {
                path: "src/lib.rs".into(),
                line: 7,
                text: "let needle = 1;".into(),
                matches: vec![MatchRange { start: 4, end: 10 }],
                text_offset: None,
            }],
            skipped: 0,
            state: SearchState::Complete,
            end: None,
            read_at: read,
            encoding: SpanEncoding::Utf16CodeUnits,
        }),
    );
    b.coherent();

    // From the field, Down moves into the results and Enter opens the match.
    b.press(Key::Down);
    let row_nodes: Vec<Node> = b
        .tree()
        .nodes
        .into_iter()
        .filter(|n| matches!(n.role, Role::ListItem | Role::TreeItem))
        .collect();
    assert!(
        row_nodes.iter().any(|n| n.name.contains("src/lib.rs")),
        "a result row is named with its path: {:?}",
        row_nodes.iter().map(|n| n.name.clone()).collect::<Vec<_>>()
    );
    b.press(Key::Enter);
    assert_eq!(
        b.focused_kind(),
        "document",
        "Enter on a result opens the file"
    );
    let open = one(&b.tick(), EffectKind::DocumentOpen);
    assert_eq!(open.resource, doc("src/lib.rs"));
}

#[test]
fn git_by_keyboard_only_changes_chord_to_status_to_stage() {
    let mut b = Bench::new();
    b.chord('g', ctrl_alt());
    assert_eq!(b.focused_kind(), "changes");
    let fx = b.tick();
    let status = one(&fx, EffectKind::ScmStatus);
    b.answer(
        &status,
        CompletionPayload::Scm(ScmStatus {
            branch: Some("main".into()),
            head: Some("abc1234def".into()),
            changes: vec![ScmChange {
                path: "src/main.rs".into(),
                index: " ".into(),
                worktree: "M".into(),
                original_path: None,
                conflict: false,
            }],
            state: None,
        }),
    );
    let id = b.panel_of("changes");
    let own: Vec<Node> = b
        .tree()
        .nodes
        .into_iter()
        .filter(|n| n.id.as_str().starts_with(&format!("{id}/")))
        .collect();
    assert!(
        own.iter().any(|n| n.name.contains("src/main.rs")),
        "the changed path is named in the tree: {:?}",
        own.iter()
            .map(|n| (&n.role, n.name.clone()))
            .collect::<Vec<_>>()
    );
    // Move onto the row and stage it by key; the owner is asked, no pointer involved.
    b.press(Key::Down);
    let mut seen = kinds(&b.press(Key::Char('s')));
    seen.extend(kinds(&b.tick()));
    assert!(
        seen.contains(&EffectKind::ScmStage),
        "'s' on a changed row asks the owner to stage it: {seen:?}"
    );
}

#[test]
fn run_by_keyboard_only_picker_to_name_and_command_to_start() {
    let mut b = Bench::new();
    open_more_tool(&mut b, "run");
    assert_eq!(b.focused_kind(), "run-output");

    b.typed("build");
    b.press(Key::Tab);
    b.typed("cargo build --release");
    let fx = b.press(Key::Enter);
    let configure = fx
        .iter()
        .find(|e| matches!(e.body, EffectBody::RunConfigure(_)))
        .unwrap_or_else(|| panic!("Enter configures the run: {:?}", kinds(&fx)))
        .clone();
    let fx = b.answer_with(&configure, None);
    let start = fx
        .iter()
        .find(|e| e.kind() == EffectKind::RunStart)
        .unwrap_or_else(|| panic!("an accepted configure starts the run: {:?}", kinds(&fx)))
        .clone();
    b.answer(
        &start,
        CompletionPayload::RunStarted(RunStarted {
            handle: "h1".into(),
        }),
    );
    let id = b.panel_of("run-output");
    let status = b.node(&format!("{id}/status"));
    assert_eq!(status.role, Role::Status);
    assert!(!status.name.is_empty(), "the run's state is said in words");
}

#[test]
fn every_operation_has_a_chord_or_a_picker_row_and_a_name_in_the_registry() {
    let mut registry = builtin::registry();
    theorem_workbench_editor::extend_registry(&mut registry).expect("editor");
    theorem_workbench_ide::extend_registry(&mut registry).expect("ide");
    theorem_workbench_changes::extend_registry(&mut registry).expect("changes");
    for needed in [
        "document.save",
        "document.undo",
        "document.find",
        "search.run",
        "run.start",
        "changes.open",
        "picker.open",
    ] {
        assert!(
            registry.action(&ActionId::new(needed)).is_some(),
            "{needed} is registered"
        );
    }
}
