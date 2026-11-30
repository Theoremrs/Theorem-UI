//! SIM-049, the release gate: native Nu output, a local TUI and a Nu pipeline graph do not
//! substitute for browser Ratzilla computation (SIM-002) or headless operation (SIM-003).
//!
//! Nothing here proves those gates. It checks the opposite: that nothing this workspace ships
//! (the run-inspector manifest, its Nu sources, the plugin's commands and source) claims them, and
//! that the manifest and the progress record say what M0a/M0b leave unproven.

use std::path::{Path, PathBuf};

use nu_plugin::Plugin;
use nu_plugin_theorem::TheoremPlugin;

/// Words that would claim browser or Studio computation if a claim surface used them.
const CLAIMS: [&str; 6] = [
    "ratzilla",
    "wasm",
    "webassembly",
    "in-browser",
    "browser",
    "studio",
];

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// Lines that are not whole-line comments, lower-cased: what a file says, not what it remarks on.
fn claims_of(text: &str, comment: &str) -> String {
    text.lines()
        .filter(|l| !l.trim_start().starts_with(comment))
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase()
}

fn claimed(text: &str) -> Vec<&'static str> {
    CLAIMS
        .iter()
        .copied()
        .filter(|c| text.contains(c))
        .collect()
}

fn files(dir: &Path, extension: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.expect("entry").path())
        .filter(|p| p.extension().is_some_and(|x| x == extension))
        .collect();
    out.sort();
    assert!(
        !out.is_empty(),
        "no .{extension} files in {}",
        dir.display()
    );
    out
}

/// The text from `does_not_prove:` to its closing bracket.
fn does_not_prove(manifest: &str) -> &str {
    let start = manifest
        .find("does_not_prove:")
        .expect("the manifest states what it does not prove");
    let open = start + manifest[start..].find('[').expect("a list");
    let close = open + manifest[open..].find(']').expect("a closed list");
    &manifest[start..=close]
}

#[test]
fn the_manifest_states_what_m0a_m0b_do_not_prove_and_claims_nothing_else() {
    let manifest = read(&root().join("apps/run-inspector/manifest.nuon"));
    let limits = does_not_prove(&manifest);
    for gate in ["SIM-002", "SIM-003", "canonical graph validation"] {
        assert!(limits.contains(gate), "does_not_prove names {gate}");
    }
    let spoken = claims_of(&manifest, "#");
    let outside = spoken.replace(&limits.to_lowercase(), "");
    assert_eq!(
        claimed(&outside),
        Vec::<&str>::new(),
        "outside `does_not_prove` the manifest names no browser or Studio computation"
    );
    assert!(
        manifest.contains("runtime: {nu:"),
        "the runtime is the pinned native Nu, nothing else"
    );
}

#[test]
fn the_run_inspector_sources_claim_no_browser_or_studio_computation() {
    for file in files(&root().join("apps/run-inspector"), "nu") {
        let spoken = claims_of(&read(&file), "#");
        assert_eq!(claimed(&spoken), Vec::<&str>::new(), "{}", file.display());
    }
}

#[test]
fn the_plugin_claims_no_browser_or_studio_computation() {
    let plugin = TheoremPlugin::from_environment();
    for command in plugin.commands() {
        let signature = command.signature();
        let mut surface = vec![
            command.name().to_owned(),
            command.description().to_owned(),
            signature.description.clone(),
            signature.extra_description.clone(),
        ];
        surface.extend(command.search_terms().iter().map(|t| (*t).to_owned()));
        surface.extend(signature.named.iter().map(|n| n.desc.clone()));
        surface.extend(signature.required_positional.iter().map(|p| p.desc.clone()));
        surface.extend(signature.optional_positional.iter().map(|p| p.desc.clone()));
        let surface = surface.join("\n").to_lowercase();
        assert_eq!(claimed(&surface), Vec::<&str>::new(), "{}", command.name());
    }
    for file in files(&root().join("crates/nu_plugin_theorem/src"), "rs")
        .into_iter()
        .chain(files(&root().join("crates/theorem-bridge/src"), "rs"))
    {
        let spoken = claims_of(&read(&file), "//");
        assert_eq!(claimed(&spoken), Vec::<&str>::new(), "{}", file.display());
    }
}

#[test]
fn the_progress_record_has_the_release_gate_section() {
    let record = read(&root().join("../docs/plans/theorem-workbench-0.2/PLAN-AND-PROGRESS.md"));
    let section = record
        .split("\n## ")
        .find(|s| s.starts_with("Release gate (SIM-049)"))
        .expect("a section named `Release gate (SIM-049)`");
    // The record is wrapped prose, so compare on single-spaced text.
    let section = section
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    for needed in [
        "sim-002",
        "sim-003",
        "ratzilla",
        "do not prove",
        "canonical graph",
    ] {
        assert!(section.contains(needed), "the section mentions {needed}");
    }
}
