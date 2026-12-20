//! Opening the focused document in a program of its own.

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::{Buffer, Cell};
use ratatui::layout::Rect;
use theorem_workbench_core::agent::AgentOutcome;
use theorem_workbench_core::completion::{Completion, CompletionPayload, DocumentOpened, Outcome};
use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::external::EXTERNAL;
use theorem_workbench_core::ids::{Actor, Revision};
use theorem_workbench_core::keys::Platform;
use theorem_workbench_core::registry::{Availability, Capabilities};
use theorem_workbench_core::{
    Effect, ExternalProgram, ExternalRequest, HostMessage, Msg, OpenTarget,
};
use theorem_workbench_dock::{CellMetrics, Preset};
use theorem_workbench_host::host::{EntryMode, HostCore};
use theorem_workbench_host::palette::{ColorMode, SLATE};

const AREA: Rect = Rect::new(0, 0, 120, 36);

fn host(lends: bool) -> HostCore {
    let mut host = HostCore::build(
        EntryMode::DirectOpen,
        Platform::Other,
        SLATE,
        ColorMode::TrueColor,
        Preset::Minimal,
        "external",
        true,
        theorem_workbench_editor::open_revisions,
    );
    let more = lends.then_some(EXTERNAL);
    host.update(Msg::Host(HostMessage::CapabilitiesChanged {
        capabilities: Capabilities::of(["files", "documents"].into_iter().chain(more)),
    }));
    host.update(Msg::Host(HostMessage::WorkspaceChanged {
        workspace: "desk".into(),
        environment: None,
    }));
    host.update(Msg::Focus(true));
    host
}

fn step(host: &mut HostCore) -> Vec<Effect> {
    host.step(AREA, CellMetrics::new(8.0, 16.0)).effects
}

/// Answer the document that `effects` asks for.
fn answer(host: &mut HostCore, effects: Vec<Effect>) {
    let opened = DocumentOpened {
        text: "one\n".into(),
        revision: Revision::Seq(1),
        saved_revision: None,
        dirty: false,
        read_only: None,
        pending: vec![],
    };
    let opened = CompletionPayload::DocumentOpened(opened);
    answers(host, effects, Outcome::Accepted, Some(opened));
}

/// Say `outcome` to the document that `effects` asks for.
fn answers(
    host: &mut HostCore,
    mut effects: Vec<Effect>,
    outcome: Outcome,
    payload: Option<CompletionPayload>,
) {
    effects.extend(step(host));
    let open = effects
        .iter()
        .find(|it| EffectKind::from(&it.body) == EffectKind::DocumentOpen)
        .expect("the document is asked for");
    let mut answer = Completion::new(open.id, open.resource.clone(), outcome);
    answer.payload = payload;
    host.update(Msg::Completion(answer));
    step(host);
}

/// Open `path`, which its owner refuses with `code`, in the pane for it.
fn is_refused(host: &mut HostCore, path: &str, code: &str) {
    let target = OpenTarget::File {
        workspace: "desk".into(),
        path: path.into(),
    };
    assert!(host.model_mut().open_target_direct(target));
    let outcome = Outcome::Refused {
        code: code.into(),
        reason: format!("{path} is a PDF document of 12 bytes."),
    };
    answers(host, vec![], outcome, None);
}

fn screen(host: &HostCore) -> String {
    let mut buf = Buffer::empty(AREA);
    host.draw_into(AREA, &mut buf);
    let cells: Vec<_> = buf.content.iter().map(Cell::symbol).collect();
    let rows = cells.chunks(usize::from(AREA.width));
    rows.map(|row| row.concat() + "\n").collect()
}

fn presses_enter(host: &mut HostCore) -> Option<ExternalRequest> {
    host.press(Some(KeyInput::new(Key::Enter, Mods::NONE)), None);
    host.model_mut().take_external_request()
}

fn opens(host: &mut HostCore, path: &str) {
    let effects = host.open_direct_editable("desk", path, false);
    answer(host, effects);
}

/// What `actor` asks for, or the words it is refused with.
fn asks(host: &mut HostCore, action: &str, actor: &Actor) -> Result<ExternalRequest, String> {
    let (outcome, effects) = match actor {
        Actor::Human => host.person_act(action, None),
        Actor::Agent { run_id } => host.agent_act(action, run_id, None, None),
    };
    assert!(effects.is_empty(), "nothing runs by an owner: {effects:?}");
    let asked = host.model_mut().take_external_request();
    match (asked, outcome) {
        (Some(asked), AgentOutcome::Accepted { .. }) => Ok(asked),
        (None, AgentOutcome::Refused { reason, .. }) => Err(reason),
        other => panic!("neither asked nor refused: {other:?}"),
    }
}

#[test]
fn the_focused_file_is_asked_for_once_with_the_program_it_suits() {
    let mut host = host(true);
    let refused = asks(&mut host, "external.editor", &Actor::Human).unwrap_err();
    assert!(refused.contains("Focus an open file"), "{refused}");

    opens(&mut host, "in/a b.MD");
    let lent = |program| {
        Ok(ExternalRequest {
            program,
            workspace: "desk".into(),
            path: "in/a b.MD".into(),
        })
    };
    assert_eq!(
        asks(&mut host, "external.edamame", &Actor::Human),
        lent(ExternalProgram::Edamame)
    );
    assert_eq!(host.model_mut().take_external_request(), None, "once");
    assert_eq!(
        asks(&mut host, "external.editor", &Actor::Human),
        lent(ExternalProgram::Editor)
    );
    let refused = asks(&mut host, "external.datui", &Actor::Human).unwrap_err();
    assert!(refused.contains("CSV"), "{refused}");

    opens(&mut host, "rows.csv");
    let asked = asks(&mut host, "external.datui", &Actor::Human).unwrap();
    assert_eq!(asked.path, "rows.csv");
    let refused = asks(&mut host, "external.edamame", &Actor::Human).unwrap_err();
    assert!(refused.contains("Markdown"), "{refused}");

    for may_run in ["run.command", "tool.sh", "x.jar", "app.desktop", "Makefile"] {
        opens(&mut host, may_run);
        let refused = asks(&mut host, "external.system", &Actor::Human).unwrap_err();
        assert!(refused.contains("Only documents"), "{may_run}: {refused}");
    }
}

#[test]
fn unsaved_edits_and_old_revisions_are_never_lent() {
    let mut host = host(true);
    opens(&mut host, "a.md");
    assert!(asks(&mut host, "external.edamame", &Actor::Human).is_ok());
    host.text_input("x".into());
    let refused = asks(&mut host, "external.edamame", &Actor::Human).unwrap_err();
    assert!(refused.contains("Save or discard"), "{refused}");

    let effects = host.open_historical_revision("desk", "repo", "abc123", "b.md");
    answer(&mut host, effects);
    let refused = asks(&mut host, "external.edamame", &Actor::Human).unwrap_err();
    assert!(refused.contains("as it was at a commit"), "{refused}");
}

#[test]
fn only_a_person_lends_the_terminal_and_only_a_host_that_has_one() {
    let mut able = host(true);
    opens(&mut able, "a.md");
    let agent = Actor::Agent {
        run_id: "run-1".into(),
    };
    assert!(asks(&mut able, "external.edamame", &agent).is_err());
    assert!(asks(&mut able, "external.edamame", &Actor::Human).is_ok());

    let mut browser = host(false);
    opens(&mut browser, "a.md");
    let refused = asks(&mut browser, "external.edamame", &Actor::Human).unwrap_err();
    assert!(refused.contains(EXTERNAL), "{refused}");
}

#[test]
fn the_command_list_says_which_program_the_file_is_for() {
    let mut host = host(true);
    opens(&mut host, "a.md");
    host.focus_action("picker.commands");
    let model = host.model();
    let rows = model
        .picker()
        .rows(model.registry(), model.capabilities(), &Default::default());
    let listed = |id: &str| {
        let row = rows.iter().find(|row| row.action.as_str() == id);
        row.unwrap_or_else(|| panic!("{id} is not listed"))
            .availability
            .clone()
    };
    assert_eq!(listed("external.edamame"), Availability::Available);
    assert_eq!(listed("external.editor"), Availability::Available);
    let Availability::Unavailable { reason } = listed("external.datui") else {
        panic!("a Markdown file is no table");
    };
    assert!(reason.contains("CSV"), "{reason}");
}

/// A path for the editor, and one for the Markdown pane.
const NOT_TEXT: [&str; 2] = ["out/Orbit notes.pdf", "broken.md"];

#[test]
fn a_file_that_is_not_text_is_for_its_own_app_and_starts_nothing_by_itself() {
    for path in NOT_TEXT {
        let mut host = host(true);
        is_refused(&mut host, path, "binary_file");
        let drawn = screen(&host);
        assert!(drawn.contains("This file is not text"), "{drawn}");
        for said in ["is a PDF document of", "12 bytes."] {
            assert!(drawn.contains(said), "{drawn}");
        }
        assert!(drawn.contains("[Open in its default app"), "{drawn}");
        for no_help in ["Try again", "binary_file"] {
            assert!(!drawn.contains(no_help), "{drawn}");
        }
        for _ in 0..3 {
            assert!(step(&mut host).is_empty());
        }
        assert_eq!(host.model_mut().take_external_request(), None);

        let wanted = ExternalRequest {
            program: ExternalProgram::System,
            workspace: "desk".into(),
            path: path.into(),
        };
        assert_eq!(presses_enter(&mut host).as_ref(), Some(&wanted));
        // From the command list it is the same request.
        let asked = asks(&mut host, "external.system", &Actor::Human);
        assert_eq!(asked, Ok(wanted));
        let agent = Actor::Agent {
            run_id: "run-1".into(),
        };
        assert!(asks(&mut host, "external.system", &agent).is_err());
    }
}

#[test]
fn a_host_that_starts_no_program_offers_none_and_what_could_run_is_for_no_app() {
    let in_a_browser = NOT_TEXT.map(|path| (false, path));
    for (lends, path) in in_a_browser.into_iter().chain([(true, "bin/tool")]) {
        let mut host = host(lends);
        is_refused(&mut host, path, "binary_file");
        let drawn = screen(&host);
        assert!(drawn.contains("This file is not text"), "{drawn}");
        assert!(!drawn.contains("default app"), "{drawn}");
        assert_eq!(presses_enter(&mut host), None);
    }
}

#[test]
fn no_other_program_is_a_way_round_access_that_was_taken_away() {
    for path in NOT_TEXT {
        let mut host = host(true);
        is_refused(&mut host, path, "access_revoked");
        let drawn = screen(&host);
        assert!(drawn.contains("You no longer have access"), "{drawn}");
        assert!(!drawn.contains("default app"), "{drawn}");
        assert_eq!(presses_enter(&mut host), None);
        for action in ["external.system", "external.editor"] {
            let refused = asks(&mut host, action, &Actor::Human).unwrap_err();
            assert!(refused.contains("no longer have access"), "{refused}");
        }
    }
}
