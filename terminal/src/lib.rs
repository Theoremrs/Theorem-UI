//! The agent terminal drawer's TUI. React owns the agent (an assistant-ui
//! runtime on its own Theorem thread) and pushes the transcript in as JSON.
//! This crate draws it with Ratatui on Ratzilla's DOM backend, edits the
//! prompt line, and hands what the person asked for back as actions.
//!
//! Keys, paste and wheel arrive through `TerminalHandle` from a container
//! React keeps, not through Ratzilla's own key listener: the DOM backend
//! rebuilds its grid element when the size changes, which would drop a
//! listener attached to the old one.
//!
//! The crate runs its own frame loop instead of `draw_web`. Ratzilla 0.3.1's
//! DOM backend reports the window's size to Ratatui, not its grid's, so a
//! terminal smaller than the window draws past the grid. Here the viewport is
//! fixed to the grid the backend actually built.
//!
//! One crate serves both drawers and the IDE: the bottom drawer mounts a
//! single session, the right drawer and the terminal docked beside the IDE
//! mount with tabs, each tab its own agent thread.

use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
};

use keybinds::{Key, KeyInput, Mods};
use ratatui::{
    Frame, Terminal, TerminalOptions, Viewport,
    backend::Backend,
    buffer::Buffer,
    layout::{Constraint, Layout, Position, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span, Text},
    widgets::{Block, BorderType, Borders, Paragraph, Tabs, Widget, Wrap},
};
use ratzilla::{
    DomBackend,
    backend::cell_sized::CellSized,
    event::{KeyCode, KeyEvent},
    web_sys::{self, Event, KeyboardEvent},
};
use serde::Deserialize;
use serde_json::json;
use theorem_workbench_core::caret::escaped;
use theorem_workbench_core::icons::{Icon, put_icon, take_icons};
use theorem_workbench_panels::clip::finish_cut;
use theorem_workbench_text::field::{Field as TextField, FieldStyles, Keyed};
use theorem_workbench_text::visible::visible;
use tui_markdown::{Options, StyleSheet};
use wasm_bindgen::prelude::*;

mod activity;
mod approval;
mod bar;
mod blocks;
mod cabinet;
mod cabinet_panel;
mod cells;
mod command;
pub mod preview;
mod row_backend;
mod theo;
mod workbench;

pub use activity::{ActivityHandle, mount_activity};
pub use bar::{BarHandle, mount_bar};
pub use cabinet::{CabinetHandle, mount_cabinet};
pub use workbench::{WorkbenchHandle, mount_workbench};

/// The terminal's colours. The page works them out from the workspace around
/// the terminal (src/components/terminal/terminal-theme.ts) and sets them with
/// `set_palette`; until then the terminal draws pi's slate.
///
/// The page sends the complete role contract (terminal-roles.ts): the legacy
/// keys through its one compatibility map, and the semantic roles beside
/// them. A role it leaves out keeps the slate's, so an older page still draws.
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Palette {
    #[serde(deserialize_with = "colour")]
    bg: Color,
    /// Tool rows: green belongs to a diff's added lines.
    #[serde(deserialize_with = "colour")]
    raised: Color,
    #[serde(deserialize_with = "colour")]
    line: Color,
    #[serde(deserialize_with = "colour")]
    ink: Color,
    #[serde(deserialize_with = "colour")]
    bright: Color,
    #[serde(deserialize_with = "colour")]
    muted: Color,
    /// The prompt's cursor while the terminal is not focused.
    #[serde(deserialize_with = "colour")]
    idle: Color,
    #[serde(deserialize_with = "colour")]
    sage: Color,
    /// The transcript's Markdown headings, as pi's are gold (owner, 2026-11-22).
    #[serde(deserialize_with = "colour")]
    gold: Color,
    #[serde(deserialize_with = "colour")]
    error: Color,
    #[serde(deserialize_with = "colour")]
    removed_line: Color,
    #[serde(deserialize_with = "colour")]
    added_line: Color,
    #[serde(deserialize_with = "colour")]
    removed_words: Color,
    #[serde(deserialize_with = "colour")]
    added_words: Color,
    /// A comment's changed words: the code grey, lifted to read on either tint.
    #[serde(deserialize_with = "colour")]
    comment_on_words: Color,
    // Semantic roles (SPEC-THEOREM-ARTIFACT-CABINET-1.0 §7). Headings are the
    // bright text in bold; the prompt, caret and progress take the accent;
    // amber is the warning family only.
    #[serde(deserialize_with = "colour")]
    heading: Color,
    #[serde(deserialize_with = "colour")]
    accent: Color,
    #[serde(deserialize_with = "colour")]
    focus: Color,
    /// The letters of the thing that is chosen or matched.
    #[serde(deserialize_with = "colour")]
    mark: Color,
    #[serde(deserialize_with = "colour")]
    selection: Color,
    #[serde(deserialize_with = "colour")]
    disabled: Color,
    #[serde(deserialize_with = "colour")]
    deep: Color,
    #[serde(deserialize_with = "colour")]
    warning: Color,
    #[serde(deserialize_with = "colour")]
    success: Color,
    #[serde(deserialize_with = "colour")]
    link: Color,
    #[serde(deserialize_with = "colour")]
    approval: Color,
    #[serde(deserialize_with = "colour")]
    syntax_keyword: Color,
    #[serde(deserialize_with = "colour")]
    syntax_string: Color,
    #[serde(deserialize_with = "colour")]
    syntax_number: Color,
    #[serde(deserialize_with = "colour")]
    syntax_function: Color,
    #[serde(deserialize_with = "colour")]
    syntax_variable: Color,
    #[serde(deserialize_with = "colour")]
    syntax_type: Color,
    #[serde(deserialize_with = "colour")]
    syntax_tag: Color,
    #[serde(deserialize_with = "colour")]
    syntax_comment: Color,
    // The roles the surface ladder adds (src/components/terminal/terminal-ladder.ts,
    // which the page sends by default). Each is optional and, left out, resolves
    // (through the accessor under `impl Palette`) to exactly what the thing drew
    // before the ladder, so a host that sends none of them still draws.
    /// The conversation's ground, a step below the panels'.
    #[serde(deserialize_with = "optional_colour")]
    canvas: Option<Color>,
    /// The band behind a selected row; none draws no band.
    #[serde(deserialize_with = "optional_colour")]
    selected_row: Option<Color>,
    /// The name of a completed tool call.
    #[serde(deserialize_with = "optional_colour")]
    completed_ink: Option<Color>,
    /// Informational marks (the unread dot).
    #[serde(deserialize_with = "optional_colour")]
    info: Option<Color>,
    /// Low-value metadata: a time, a line number.
    #[serde(deserialize_with = "optional_colour")]
    text_disabled: Option<Color>,
    /// The mark in front of an added and a removed diff line.
    #[serde(deserialize_with = "optional_colour")]
    diff_added_mark: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    diff_removed_mark: Option<Color>,
    /// The caret's colour; the accent when the page sends none.
    #[serde(deserialize_with = "optional_colour")]
    cursor: Option<Color>,
    /// The sixteen ANSI colours, normal then bright, where the person set them;
    /// each one left out (null, or no list) is derived from the roles
    /// (`workbench::ansi_of`).
    #[serde(deserialize_with = "optional_ansi")]
    ansi: [Option<Color>; 16],
    /// A tool call's target (its file or command).
    #[serde(deserialize_with = "optional_colour")]
    call_ink: Option<Color>,
}

impl Palette {
    /// Where Theo's transcript and composer sit: the panels' own ground unless the page sends a canvas.
    fn canvas(&self) -> Color {
        self.canvas.unwrap_or(self.bg)
    }
    fn completed_ink(&self) -> Color {
        self.completed_ink.unwrap_or(self.bright)
    }
    fn text_disabled(&self) -> Color {
        self.text_disabled.unwrap_or(self.muted)
    }
    fn diff_added_mark(&self) -> Color {
        self.diff_added_mark.unwrap_or(self.syntax_tag)
    }
    fn diff_removed_mark(&self) -> Color {
        self.diff_removed_mark.unwrap_or(self.syntax_keyword)
    }
    fn cursor(&self) -> Color {
        self.cursor.unwrap_or(self.sage)
    }
    fn call_ink(&self) -> Color {
        self.call_ink.unwrap_or(self.accent)
    }
}

// pi's slate as it is drawn in GitHub Sharp, where every other palette's
// terminal is derived from (terminal-theme.ts keeps the same values, and
// terminal-palette.test.ts holds the two equal). On the slate:
// - pi's muted grey (#6c747c, the idle cursor) is lifted in OKLCH lightness
//   only, 0.555 to 0.675, to read at 4.5:1 on the slate and the raised slate;
// - a diff's rows are set in OKLCH rather than laid over it: GitHub Dark's
//   translucent diff colours, mixed over a blue slate, drift to plum and
//   teal. Each pair keeps the hue of GitHub Dark's diff red (#da3633, 26.8)
//   or green (#238636, 146.3) and shares one lightness and chroma, so neither
//   side reads stronger. Text contrast caps how light changed words can be,
//   so they stand apart from their row by chroma, with a quiet row: a row
//   has chroma 0.02, below GitHub's 0.03, because red and green sit across
//   the hue circle from the slate's blue; changed words have chroma 0.09, a
//   little above GitHub's 0.08; each is at the highest lightness where its
//   text keeps 4.5:1: every code colour on a row, every one but a comment's
//   on changed words;
// - a comment's changed words take its grey lifted in lightness, 0.662 to
//   0.714, to read at 4.5:1 on either word tint.
const SLATE: Palette = Palette {
    bg: Color::Rgb(0x20, 0x27, 0x33),
    raised: Color::Rgb(0x27, 0x30, 0x42),
    line: Color::Rgb(0x3a, 0x44, 0x58),
    ink: Color::Rgb(0xc8, 0xd0, 0xd8),
    bright: Color::Rgb(0xe4, 0xea, 0xee),
    muted: Color::Rgb(0x8f, 0x98, 0xa0),
    idle: Color::Rgb(0x6c, 0x74, 0x7c),
    sage: Color::Rgb(0x8a, 0xa8, 0xa0),
    gold: Color::Rgb(0xd6, 0xbc, 0x8a),
    error: Color::Rgb(0xe0, 0x8a, 0x8f),
    removed_line: Color::Rgb(0x36, 0x29, 0x27), // oklch(0.295 0.020 28.4)
    added_line: Color::Rgb(0x26, 0x2f, 0x26),   // oklch(0.293 0.020 145.0)
    removed_words: Color::Rgb(0x5e, 0x21, 0x1d), // oklch(0.339 0.090 26.7)
    added_words: Color::Rgb(0x0e, 0x43, 0x18),  // oklch(0.338 0.090 146.3)
    comment_on_words: Color::Rgb(0x9a, 0xa4, 0xae),
    // The roles terminal-roles.ts resolves on the slate itself.
    heading: Color::Rgb(0xe4, 0xea, 0xee),
    accent: Color::Rgb(0x8a, 0xa8, 0xa0),
    focus: Color::Rgb(0x8a, 0xa8, 0xa0),
    mark: Color::Rgb(0xe2, 0x81, 0x3f),
    selection: Color::Rgb(0x27, 0x30, 0x42),
    disabled: Color::Rgb(0x6c, 0x74, 0x7c),
    deep: Color::Rgb(0x12, 0x19, 0x24),
    warning: Color::Rgb(0xd6, 0xbc, 0x8a),
    success: Color::Rgb(0x7e, 0xe7, 0x87),
    link: Color::Rgb(0x58, 0xa6, 0xff),
    approval: Color::Rgb(0xd6, 0xbc, 0x8a),
    syntax_keyword: Color::Rgb(0xff, 0x7b, 0x72),
    syntax_string: Color::Rgb(0xa5, 0xd6, 0xff),
    syntax_number: Color::Rgb(0x79, 0xc0, 0xff),
    syntax_function: Color::Rgb(0xd2, 0xa8, 0xff),
    syntax_variable: Color::Rgb(0xff, 0xa6, 0x57),
    syntax_type: Color::Rgb(0xff, 0xa6, 0x57),
    syntax_tag: Color::Rgb(0x7e, 0xe7, 0x87),
    syntax_comment: Color::Rgb(0x8e, 0x98, 0xa2), // #8b949e, lifted to read on the raised slate
    canvas: None,
    selected_row: None,
    completed_ink: None,
    info: None,
    text_disabled: None,
    diff_added_mark: None,
    diff_removed_mark: None,
    cursor: None,
    ansi: [None; 16],
    call_ink: None,
};

impl Default for Palette {
    fn default() -> Self {
        SLATE
    }
}

thread_local! {
    /// One palette for the page: every terminal on it sits in the same workspace.
    static PALETTE: Cell<Palette> = const { Cell::new(SLATE) };
}

/// A palette colour from its `#rrggbb` string, by Ratatui's own parser.
fn colour<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Color, D::Error> {
    String::deserialize(deserializer)?
        .parse()
        .map_err(serde::de::Error::custom)
}

/// An optional palette colour: a `#rrggbb` string or nothing.
fn optional_colour<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Color>, D::Error> {
    Option::<String>::deserialize(deserializer)?
        .map(|text| text.parse().map_err(serde::de::Error::custom))
        .transpose()
}

/// Sixteen entries, each a `#rrggbb` string or null, or no list at all.
fn optional_ansi<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<[Option<Color>; 16], D::Error> {
    let Some(texts) = Option::<Vec<Option<String>>>::deserialize(deserializer)? else {
        return Ok([None; 16]);
    };
    if texts.len() != 16 {
        return Err(serde::de::Error::custom(format!(
            "sixteen ANSI colours, not {}",
            texts.len()
        )));
    }
    let mut out = [None; 16];
    for (slot, text) in out.iter_mut().zip(texts) {
        *slot = text
            .map(|t| t.parse().map_err(serde::de::Error::custom))
            .transpose()?;
    }
    Ok(out)
}

/// The colours to draw in.
fn palette() -> Palette {
    PALETTE.get()
}

/// Draws with `p` as the palette for the length of `draw`, then puts back the
/// one before: a workspace or a pane whose appearance differs from the page's
/// is drawn in its own, transcript and all, while every other terminal keeps
/// the page's.
pub(crate) fn with_palette<R>(p: Palette, draw: impl FnOnce() -> R) -> R {
    struct Restore(Palette);
    impl Drop for Restore {
        fn drop(&mut self) {
            PALETTE.set(self.0);
        }
    }
    let _restore = Restore(PALETTE.replace(p));
    draw()
}

/// Sets every terminal's colours: JSON with terminal-theme.ts's
/// `TerminalTheme` keys, each a `#rrggbb` colour. Each terminal redraws in
/// them at its next frame.
#[wasm_bindgen]
pub fn set_palette(json: &str) -> Result<(), JsValue> {
    let palette =
        serde_json::from_str(json).map_err(|error| JsValue::from_str(&error.to_string()))?;
    PALETTE.set(palette);
    Ok(())
}

// Code colours are the palette's syntax roles: GitHub Dark's token colours
// (TanStack Highlight's github-dark), lifted where the terminal's surfaces
// need them to read (terminal-roles.ts).

/// Edit diffs show this many lines under their row until ctrl+o.
const DIFF_FOLD: usize = 12;

const SPINNER: [&str; 10] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/// The prompt's glyph. The page draws the owner's Streamline arrow over it (`Icon::ArrowRight`), in
/// its colour; the glyph is what the grid holds without a page, and what its cells read as text.
const PROMPT: &str = "❯ ";
/// Transcript text sits under the prompt's text, not under its glyph.
const INDENT: &str = "  ";
const NOTICE_MS: f64 = 4000.0;
/// Columns at the right of the header bar left clear for the page's close button.
const CLOSE_COLUMNS: u16 = 4;
/// Marks where the agent is writing while its run works.
const CARET: &str = "▍";
/// The hollow cursor's blink half-period; it holds solid this long after a key.
const BLINK_MS: f64 = 530.0;

/// Markdown in the terminal's palette instead of tui-markdown's ANSI defaults.
#[derive(Clone, Copy)]
struct Markdown;

impl StyleSheet for Markdown {
    // Every level in gold, bold, its # marks kept, as pi's are (owner, 2026-11-22).
    fn heading(&self, _level: u8) -> Style {
        Style::new().fg(palette().gold).bold()
    }
    // Inline code is told by its colour alone, on no band (owner, 2026-11-22).
    fn code(&self) -> Style {
        Style::new().fg(palette().sage)
    }
    fn link(&self) -> Style {
        Style::new().fg(palette().link).underlined()
    }
    fn blockquote(&self) -> Style {
        Style::new().fg(palette().muted)
    }
    fn heading_meta(&self) -> Style {
        Style::new().fg(palette().muted)
    }
    fn html(&self) -> Style {
        Style::new().fg(palette().muted)
    }
    fn table_header(&self) -> Style {
        Style::new().fg(palette().bright).bold()
    }
    fn table_border(&self) -> Style {
        Style::new().fg(palette().line)
    }
    fn list_marker(&self) -> Style {
        Style::new().fg(palette().muted)
    }
}

/// What React pushes in: the terminal thread's messages and run state.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Snapshot {
    running: bool,
    project: String,
    error: Option<String>,
    /// The run's pending approval, answered with y or n.
    approval: Option<Approval>,
    /// What the run says it is doing, from its latest progress part.
    activity: Option<String>,
    messages: Vec<Message>,
    /// What the person sent while a run worked that the transcript does not
    /// show yet: still sending, queued, refused, or going as the next turn.
    outgoing: Vec<Sent>,
    /// What the next turn carries, added from the IDE, shown over the prompt.
    references: Vec<String>,
    /// Where this reply's thread stands among its branches, when it has more than one.
    branches: Option<Branches>,
    /// The owner's clock when it made the snapshot, in milliseconds since the
    /// epoch: what a running call's time is counted to. The drawer has no clock of its own for it.
    #[serde(default, rename = "nowMs")]
    now_ms: Option<f64>,
}

impl Snapshot {
    /// Every word of the snapshot is the run's or the person's files', never
    /// typed here: a control or hidden character in a message, a tool's name
    /// or arguments, an approval or a reason is spelled out where it would
    /// reorder or hide what is shown, so a tool argument cannot dress up an
    /// approval prompt. Newline and tab keep their shape. What the run
    /// identifies things by (ids, the path a tool row opens) is left as it is.
    fn spell_out(&mut self) {
        fn spell(text: &mut String) {
            *text = escaped(&text.replace("\r\n", "\n"));
        }
        fn spell_tokens(lines: &mut [Vec<Token>]) {
            lines.iter_mut().flatten().for_each(|t| spell(&mut t.t));
        }
        fn spell_diff(diff: &mut [DiffLine]) {
            diff.iter_mut()
                .for_each(|d| d.t.iter_mut().for_each(|t| spell(&mut t.t)));
        }
        fn spell_sent(sent: &mut Sent) {
            spell(&mut sent.text);
            sent.reason.iter_mut().for_each(spell);
        }
        self.error.iter_mut().for_each(spell);
        self.activity.iter_mut().for_each(spell);
        spell(&mut self.project);
        self.references.iter_mut().for_each(spell);
        if let Some(approval) = &mut self.approval {
            approval.tool = approval::label(&approval.tool);
            approval.summary = approval::plain(&approval::without_wrap_points(&approval.summary));
        }
        self.outgoing.iter_mut().for_each(spell_sent);
        for message in &mut self.messages {
            message.attachments.iter_mut().for_each(spell);
            for part in &mut message.parts {
                match part {
                    Part::Text { text } | Part::Reasoning { text, .. } => spell(text),
                    Part::Tool {
                        name,
                        summary,
                        status,
                        output,
                        awaiting,
                        ..
                    } => {
                        let waits = *awaiting || status == "approval";
                        *awaiting = waits;
                        if waits {
                            *name = approval::label(name);
                            *summary = approval::one_line(summary);
                            if let Some(output) = output {
                                output
                                    .lines
                                    .iter_mut()
                                    .flatten()
                                    .for_each(|t| t.t = approval::label(&t.t));
                                output.diff.iter_mut().for_each(|d| {
                                    d.t.iter_mut().for_each(|t| t.t = approval::label(&t.t))
                                });
                            }
                        } else {
                            spell(name);
                            spell(summary);
                            if let Some(output) = output {
                                spell_tokens(&mut output.lines);
                                spell_diff(&mut output.diff);
                            }
                        }
                    }
                    Part::Program { lines, .. } => spell_tokens(lines),
                    Part::Input(sent) => spell_sent(sent),
                    Part::Receipt { text, .. } => *text = approval::summary_line(text),
                    Part::Code { lang, lines, diff } => {
                        spell(lang);
                        spell_tokens(lines);
                        spell_diff(diff);
                    }
                    Part::Other => {}
                }
            }
        }
    }
}

/// The selected branch's place among the thread's branches, the root first, both counted from 1.
#[derive(Deserialize, Clone, Copy)]
struct Branches {
    position: usize,
    total: usize,
}

/// Words the person sent to a working run, and how far they got.
#[derive(Deserialize)]
struct Sent {
    text: String,
    /// sending, queued, delivered, not_delivered, next, resent or failed.
    #[serde(default)]
    status: String,
    #[serde(default)]
    reason: Option<String>,
}

/// The drawer keeps one card: another approval, or a change of what one asks, starts it over.
const DRAWER_CARD: &str = "";

#[derive(Deserialize)]
struct Approval {
    /// The run's id for it, so a second one that asks the same starts its card over.
    #[serde(default)]
    id: Option<String>,
    tool: String,
    summary: String,
    /// The call's arguments as they came; the card reads them through `approval::asked`,
    /// which spells out what a terminal would hide.
    #[serde(default)]
    args: Option<String>,
    /// The request offers no way to allow it once, so `y` is not offered.
    #[serde(default, rename = "denyOnly")]
    deny_only: bool,
}

#[derive(Deserialize)]
struct Message {
    /// The message's own id, which keeps what the person opened in it; the drawer's pages send none.
    #[serde(default)]
    id: Option<String>,
    role: String,
    parts: Vec<Part>,
    /// The files a user turn carried, by name. The workbench's conversation
    /// panel fills it; the drawer's pages do not send it.
    #[serde(default)]
    attachments: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Part {
    Text {
        text: String,
    },
    Reasoning {
        text: String,
        /// When the thinking began and ended, by the owner's clock, when it says.
        #[serde(default, rename = "startedAtMs")]
        started_at_ms: Option<f64>,
        #[serde(default, rename = "endedAtMs")]
        ended_at_ms: Option<f64>,
    },
    Tool {
        name: String,
        #[serde(default)]
        summary: String,
        /// running, complete, error or approval.
        #[serde(default)]
        status: String,
        /// What it returned, shown under the row with ctrl+o.
        #[serde(default)]
        output: Option<Output>,
        /// The file it worked on, which a click on the row opens.
        #[serde(default)]
        open: Option<Open>,
        /// The tool call's own id, which lets the person show or hide this
        /// one result. The drawer's pages send none and keep ctrl+o only.
        #[serde(default)]
        id: Option<String>,
        /// When the call began and ended, by the owner's clock, when it says.
        #[serde(default, rename = "startedAtMs")]
        started_at_ms: Option<f64>,
        #[serde(default, rename = "endedAtMs")]
        ended_at_ms: Option<f64>,
        /// Whether this call currently waits for approval (set by the workbench or from
        /// `status == "approval"` in the drawer) so its displayed path, diff and lines use
        /// the stricter approval escaping rule.
        #[serde(skip)]
        awaiting: bool,
    },
    /// The program the native agent writes and runs, streaming as it types.
    Program {
        lines: Vec<Vec<Token>>,
        #[serde(default)]
        streaming: bool,
    },
    /// Sent while the run worked, drawn where the run took it in.
    Input(Sent),
    /// How an approval the run asked for was answered, drawn where it was asked: what was
    /// asked and the answer (`approved`, `declined`, `failed` or `unanswered`).
    Receipt {
        text: String,
        #[serde(default)]
        outcome: String,
        /// The approval it answers, so the overlay can name the row it is drawn on.
        #[serde(default)]
        approval: String,
    },
    /// A fenced block from an answer, highlighted by the page.
    Code {
        #[serde(default)]
        lang: String,
        #[serde(default)]
        lines: Vec<Vec<Token>>,
        /// A fenced diff, drawn in place of `lines`.
        #[serde(default)]
        diff: Vec<DiffLine>,
    },
    #[serde(other)]
    Other,
}

/// A tool's result, highlighted, its first lines and a count of the rest.
/// An edit's result is a diff, drawn in place of `lines`.
#[derive(Deserialize)]
struct Output {
    #[serde(default)]
    lines: Vec<Vec<Token>>,
    #[serde(default)]
    diff: Vec<DiffLine>,
    #[serde(default)]
    more: usize,
}

/// A diff's line: `file`, `hunk`, or a code line kept (`ctx`), removed
/// (`del`) or added (`add`), its code without the marker.
#[derive(Deserialize)]
struct DiffLine {
    k: String,
    t: Vec<Token>,
}

/// A file and the lines a tool touched in it, one-based, both ends included.
#[derive(Deserialize, Clone, Debug)]
struct Open {
    path: String,
    #[serde(default)]
    start: Option<u32>,
    #[serde(default)]
    end: Option<u32>,
}

/// A run of code text and its highlight class (TanStack Highlight's names).
/// In a diff, `e` marks words the line changed.
#[derive(Deserialize)]
struct Token {
    t: String,
    #[serde(default)]
    c: Option<String>,
    #[serde(default)]
    e: bool,
}

/// What the person asked for, handed back to React as JSON. Each names the
/// tab it came from; a single-session terminal has one tab.
enum Action {
    Submit(String),
    /// Words for the run that is working; they never stop it.
    Input(String),
    Cancel,
    Close,
    New,
    Approve(bool),
    NewTab,
    CloseTab,
    SelectTab,
    /// Open a file a tool worked on, in the IDE.
    Open(Open),
    /// Drop the last reference the next turn carries.
    Unreference,
    /// Put the prompt's selection on the clipboard; a cut then removes it. The handle answers
    /// this itself and React never hears it: the root prompt has no effect system, so the
    /// browser's clipboard is the route.
    Clipboard {
        text: String,
        cut: bool,
    },
}

impl Action {
    fn to_json(&self, tab: &str) -> String {
        match self {
            Action::Submit(text) => json!({ "type": "submit", "tab": tab, "text": text }),
            Action::Input(text) => json!({ "type": "input", "tab": tab, "text": text }),
            Action::Cancel => json!({ "type": "cancel", "tab": tab }),
            Action::Close => json!({ "type": "close", "tab": tab }),
            Action::New => json!({ "type": "new", "tab": tab }),
            Action::Approve(allow) => json!({ "type": "approve", "tab": tab, "allow": allow }),
            Action::NewTab => json!({ "type": "newTab", "tab": tab }),
            Action::CloseTab => json!({ "type": "closeTab", "tab": tab }),
            Action::SelectTab => json!({ "type": "selectTab", "tab": tab }),
            Action::Open(Open { path, start, end }) => {
                json!({ "type": "open", "tab": tab, "path": path, "start": start, "end": end })
            }
            Action::Unreference => json!({ "type": "unreference", "tab": tab }),
            Action::Clipboard { text, cut } => {
                json!({ "type": "clipboard", "tab": tab, "text": text, "cut": cut })
            }
        }
        .to_string()
    }
}

/// The tab list React keeps: ids in order, titles, and the one showing.
#[derive(Deserialize)]
struct TabList {
    tabs: Vec<TabEntry>,
    active: String,
}

#[derive(Deserialize)]
struct TabEntry {
    id: String,
    title: String,
}

/// What a click on the tab bar lands on.
#[derive(Clone, Copy)]
enum Hit {
    Select(usize),
    Close(usize),
    New,
}

/// tui-markdown's lines, owned, set the terminal's way: no italic (Paper Mono has no
/// italic face, and the owner wants none, 2026-11-22), and a heading sits on what
/// follows it, with no blank row between: the space above a heading parts it from
/// what came before, so none below it is needed to tie it to its section. A heading
/// straight under another keeps its blank row.
fn own(text: Text<'_>) -> Vec<Line<'static>> {
    let upright = |mut style: Style| {
        style.add_modifier.remove(Modifier::ITALIC);
        style
    };
    let lines: Vec<Line<'static>> = text
        .lines
        .into_iter()
        .map(|line| {
            Line::from(
                line.spans
                    .into_iter()
                    .map(|span| Span::styled(span.content.into_owned(), upright(span.style)))
                    .collect::<Vec<_>>(),
            )
            .style(upright(line.style))
        })
        .collect();
    let heading = Markdown.heading(1);
    // tui-markdown styles a heading's line, its # marks a raw span on it.
    let is_heading = |line: &Line| {
        line.spans.first().is_some_and(|span| {
            line.style.patch(span.style) == heading && span.content.starts_with('#')
        })
    };
    // A heading straight under another keeps its blank row: that is the space above it.
    let dropped: Vec<bool> = (0..lines.len())
        .map(|at| {
            blank(&lines[at])
                && at > 0
                && is_heading(&lines[at - 1])
                && lines.get(at + 1).is_some_and(|next| !is_heading(next))
        })
        .collect();
    lines
        .into_iter()
        .zip(dropped)
        .filter_map(|(line, dropped)| (!dropped).then_some(line))
        .collect()
}

fn indented(mut line: Line<'static>) -> Line<'static> {
    line.spans.insert(0, Span::raw(INDENT));
    line
}

/// How many of a prose line's first spans are its lead: the spacing, list
/// marker and quote bar tui-markdown sets before the words, each a span of its
/// own. Kept outside the wrapping width, they hang a list item's wrapped rows
/// under its words, unless the lead would take more than half the row.
fn lead(line: &Line, width: u16) -> usize {
    let marks = |span: &&Span| {
        let mark = span.content.trim();
        let mark = mark
            .strip_suffix(" [ ]")
            .or_else(|| mark.strip_suffix(" [x]"))
            .unwrap_or(mark);
        mark.is_empty()
            || matches!(mark, "-" | "*" | "+" | ">")
            || mark
                .strip_suffix('.')
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    };
    let count = line.spans.iter().take_while(marks).count();
    let columns: usize = line.spans[..count].iter().map(Span::width).sum();
    if columns * 2 <= usize::from(width).saturating_sub(INDENT.len()) {
        count
    } else {
        0
    }
}

/// A logical transcript line laid out with a fixed reading inset. Its leading
/// spans (the prompt or indentation) occupy the first visual row only; every
/// wrapped row of the remaining text starts at the same column. Ratatui does
/// the wrapping and keeps graphemes and span styles intact.
fn transcript_line(
    line: &Line<'static>,
    prefix_spans: usize,
    width: u16,
) -> (Line<'static>, Paragraph<'static>, u16) {
    let mut content = line.clone();
    let count = prefix_spans.min(content.spans.len());
    let prefix = Line::from(content.spans.drain(..count).collect::<Vec<_>>()).style(line.style);
    // Retain a content column even in an exceptionally narrow drawer.
    let inset = prefix.width().min(usize::from(width.saturating_sub(1))) as u16;
    (
        prefix,
        Paragraph::new(content).wrap(Wrap { trim: false }),
        inset,
    )
}

/// Draw the visible rows of one logical line using the same width recipe as
/// its row count. Scrolling past the first row does not repeat the prompt.
fn draw_transcript_line(
    line: &Line<'static>,
    prefix_spans: usize,
    skip: usize,
    area: Rect,
    buf: &mut Buffer,
) {
    if area.is_empty() {
        return;
    }
    let (prefix, paragraph, inset) = transcript_line(line, prefix_spans, area.width);
    if skip == 0 && inset > 0 {
        prefix.render(Rect::new(area.x, area.y, inset, 1), buf);
    }
    paragraph
        .scroll((u16::try_from(skip).unwrap_or(u16::MAX), 0))
        .render(
            Rect::new(area.x + inset, area.y, area.width - inset, area.height),
            buf,
        );
}

/// Transcript lines carry their indent, so blank means nothing but spaces.
fn blank(line: &Line) -> bool {
    line.spans.iter().all(|span| span.content.trim().is_empty())
}

/// Ends the transcript so far with one blank line, unless it already does.
fn separate(lines: &mut Vec<Line<'static>>) {
    if lines.last().is_some_and(|line| !blank(line)) {
        lines.push(Line::default());
    }
}

/// A highlight class in GitHub Dark, as TanStack's github-dark theme colours it.
fn token_style(class: Option<&str>) -> Style {
    let style = Style::new();
    match class {
        Some("keyword" | "deleted") => style.fg(palette().syntax_keyword),
        Some("function" | "command" | "operator") => style.fg(palette().syntax_function),
        Some("number" | "literal" | "attr" | "property") => style.fg(palette().syntax_number),
        Some("heading") => style.fg(palette().syntax_number).bold(),
        Some("string") => style.fg(palette().syntax_string),
        Some("type" | "variable" | "code-inline") => style.fg(palette().syntax_variable),
        Some("tag" | "selector" | "inserted") => style.fg(palette().syntax_tag),
        Some("comment" | "meta") => style.fg(palette().syntax_comment),
        Some("link") => style.fg(palette().link),
        _ => style.fg(palette().ink),
    }
}

/// Code tokens as one line in the terminal's colours.
fn token_line(tokens: &[Token]) -> Vec<Span<'static>> {
    tokens
        .iter()
        .map(|token| {
            // A tab would leave the cell grid; it takes four columns.
            Span::styled(
                token.t.replace('\t', "    "),
                token_style(token.c.as_deref()),
            )
        })
        .collect()
}

/// A tool's output under its row, aligned with the tool's name: its first
/// `shown` lines, then a count of the rest. A line carries the background
/// its row is painted across.
fn output_lines(output: &Output, shown: usize) -> Vec<(Line<'static>, Option<Color>)> {
    let lead = format!("{INDENT}  ");
    let (mut lines, cut) = if output.diff.is_empty() {
        let lines = output.lines.iter().take(shown).map(|tokens| {
            let mut spans = vec![Span::raw(lead.clone())];
            spans.extend(token_line(tokens));
            (Line::from(spans), None)
        });
        (
            lines.collect::<Vec<_>>(),
            output.lines.len().saturating_sub(shown),
        )
    } else {
        let cut = output.diff.len().saturating_sub(shown);
        (
            diff_lines(&output.diff[..output.diff.len() - cut], &lead),
            cut,
        )
    };
    let more = output.more + cut;
    if more > 0 {
        lines.push((
            Line::styled(
                format!(
                    "{lead}… {more} more line{}",
                    if more == 1 { "" } else { "s" }
                ),
                Style::new().fg(palette().muted),
            ),
            None,
        ));
    }
    lines
}

/// Columns a line's indent spans, a tab counting four.
fn indent_of(text: &str) -> usize {
    text.chars().take_while(|c| *c == ' ').count()
}

/// A diff the way Delta draws one: each code line in its language's
/// colours behind a `-`, `+` or blank marker, with an indent guide at each
/// level, its row tinted removed or added and the words it changed
/// brighter. Hunk headers and file names stay quiet.
fn diff_lines(diff: &[DiffLine], lead: &str) -> Vec<(Line<'static>, Option<Color>)> {
    let code = |line: &DiffLine| {
        line.t
            .iter()
            .map(|token| token.t.replace('\t', "    "))
            .collect::<String>()
    };
    // Indent guides step by the diff's own smallest indent.
    let unit = diff
        .iter()
        .filter(|line| matches!(line.k.as_str(), "ctx" | "del" | "add"))
        .map(&code)
        .filter(|text| !text.trim().is_empty())
        .map(|text| indent_of(&text))
        .filter(|indent| *indent > 0)
        .min()
        .unwrap_or(4)
        .clamp(2, 8);
    diff.iter()
        .map(|line| {
            let (marker, mark, fill, words) = match line.k.as_str() {
                "del" => (
                    "-",
                    palette().diff_removed_mark(),
                    Some(palette().removed_line),
                    palette().removed_words,
                ),
                "add" => (
                    "+",
                    palette().diff_added_mark(),
                    Some(palette().added_line),
                    palette().added_words,
                ),
                "ctx" => (" ", palette().muted, None, palette().canvas()),
                // A file it changes, then each hunk's header.
                quiet => {
                    let style = if quiet == "file" {
                        Style::new().fg(palette().ink).bold()
                    } else {
                        Style::new().fg(palette().syntax_comment)
                    };
                    return (Line::styled(format!("{lead}{}", code(line)), style), None);
                }
            };
            let text = code(line);
            let indent = if text.trim().is_empty() {
                0
            } else {
                indent_of(&text)
            };
            let mut spans = vec![
                Span::raw(lead.to_owned()),
                Span::styled(format!("{marker} "), Style::new().fg(mark)),
            ];
            let mut guides = String::new();
            for column in 0..indent {
                guides.push(if column % unit == 0 { '│' } else { ' ' });
            }
            spans.push(Span::styled(guides, Style::new().fg(palette().line)));
            // The indent is drawn as guides; the code follows from there.
            let mut skip = indent;
            for token in &line.t {
                let piece = token.t.replace('\t', "    ");
                let dropped = piece.chars().take(skip).count();
                skip -= dropped;
                let rest: String = piece.chars().skip(dropped).collect();
                if rest.is_empty() {
                    continue;
                }
                let style = token_style(token.c.as_deref());
                let comment = Some(palette().syntax_comment);
                spans.push(Span::styled(
                    rest,
                    match (token.e, style.fg) {
                        (true, fg) if fg == comment => {
                            style.fg(palette().comment_on_words).bg(words)
                        }
                        (true, _) => style.bg(words),
                        (false, _) => style,
                    },
                ));
            }
            let row = Line::from(spans);
            (
                match fill {
                    Some(fill) => row.style(Style::new().bg(fill)),
                    None => row,
                },
                fill,
            )
        })
        .collect()
}

/// What a transcript build makes: its lines, the rows painted across, and what a click finds.
#[derive(Default)]
struct Built {
    lines: Vec<Line<'static>>,
    /// Leading spans kept outside the wrapping width, by logical line.
    prefixes: BTreeMap<usize, usize>,
    fills: Vec<(usize, Color)>,
    toggles: Vec<(usize, String)>,
    links: Vec<(usize, Open)>,
    blocks: Vec<blocks::BlockRow>,
    receipts: Vec<(usize, String)>,
    /// Glyphs drawn as icons: the line, the glyph's column and the icon.
    marks: Vec<(usize, u16, Icon)>,
}

impl Built {
    /// Prose keeps its reading inset after wrapping. Keep the original lines
    /// and their indices intact for blocks, the semantic tree and scroll anchors.
    fn prefixed(&mut self, lines: impl IntoIterator<Item = Line<'static>>, spans: usize) {
        for line in lines {
            self.prefixes.insert(self.lines.len(), spans);
            self.lines.push(line);
        }
    }

    /// Pushes a header whose fold mark the page draws as an arrow over the glyph.
    fn fold_header(&mut self, line: Line<'static>, open: bool) {
        if let Some(col) = blocks::fold_col(&line) {
            self.marks.push((self.lines.len(), col, blocks::fold_icon(open)));
        }
        self.prefixed([line], 1);
    }

    /// Words sent to a working run, their prompt glyph drawn as the pointer.
    fn sent(&mut self, sent: &Sent) {
        self.marks.push((self.lines.len(), 0, Icon::ArrowRight));
        self.prefixed(sent_lines(sent), 1);
        self.lines.push(Line::default());
    }

    /// Lines whose rows carry a background, noting which.
    fn filled(&mut self, rows: Vec<(Line<'static>, Option<Color>)>) {
        for (line, fill) in rows {
            if let Some(fill) = fill {
                self.fills.push((self.lines.len(), fill));
            }
            self.lines.push(line);
        }
    }

    /// A code block with no fences: its syntax colours on the canvas, indented, on no
    /// band; only a diff's rows and a tool call's block are drawn on a ground.
    fn code(&mut self, code: &[Vec<Token>]) {
        self.lines.extend(blocks::code_block(code));
    }

    /// Ends what is built so far with one blank row unless it already does. A call
    /// block's padding is its ground, not a gap, so a block is always set apart.
    fn gap(&mut self) {
        let Some(last) = self.lines.len().checked_sub(1) else {
            return;
        };
        if !blank(&self.lines[last]) || self.fills.iter().any(|&(line, _)| line == last) {
            self.lines.push(Line::default());
        }
    }

    /// Opens a tool call's block: set apart by one blank row, on the canvas like
    /// everything else (owner, 2026-12-16: no ground under a call; a diff keeps its
    /// own rows).
    fn open_call(&mut self) {
        self.gap();
    }

    /// Closes the block `open_call` opened: whatever follows is set apart by one blank row.
    fn close_call(&mut self) {
        self.gap();
    }
}

/// Thinking, or a tool call that has ended: what a finished turn folds into its summary.
/// The order a turn's parts are drawn in: its calls first, with the receipts that
/// answer them, then its thinking, then everything it says, each kept in the order it
/// came. What the agent did leads, then why, then the answer (owner, 2026-11-22, as
/// pi's transcript reads).
fn turn_order(parts: &[Part]) -> Vec<usize> {
    let rank = |part: &Part| match part {
        Part::Tool { .. } | Part::Program { .. } | Part::Receipt { .. } => 0,
        Part::Reasoning { .. } => 1,
        _ => 2,
    };
    let mut order: Vec<usize> = (0..parts.len()).collect();
    order.sort_by_key(|&at| rank(&parts[at]));
    order
}

fn is_activity(part: &Part) -> bool {
    match part {
        Part::Reasoning { .. } => true,
        Part::Tool { status, .. } => {
            matches!(status.as_str(), "complete" | "error" | "interrupted") && !is_diff(part)
        }
        _ => false,
    }
}

/// A tool call that wrote code: one whose output is a diff.
fn is_diff(part: &Part) -> bool {
    matches!(part, Part::Tool { output: Some(output), .. } if !output.diff.is_empty())
}

/// A name for one mounted page session, never another's: the clock in milliseconds and 52 random bits.
/// It goes into the ids a session's panels mint for owners that remember them past the page.
#[cfg(target_arch = "wasm32")]
pub(crate) fn page_session() -> String {
    format!(
        "s{:x}{:013x}",
        js_sys::Date::now() as u64,
        (js_sys::Math::random() * 4_503_599_627_370_496.0) as u64
    )
}

/// As on the web: the clock (in nanoseconds here) and a count of sessions this process named.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn page_session() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NAMED: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_nanos());
    format!("s{nanos:x}{:x}", NAMED.fetch_add(1, Ordering::Relaxed))
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn now() -> f64 {
    js_sys::Date::now()
}

/// The host's clock, so the transcript's spinner and notices run in tests.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |since| since.as_secs_f64() * 1000.0)
}

/// The spinner's frame for now. The index is taken in f64: the clock over
/// 80 ms is past `u32::MAX`, so a `usize` cast on wasm32 saturates and the
/// spinner would stop on one frame.
pub(crate) fn spinner() -> &'static str {
    SPINNER[(now() / 80.0 % SPINNER.len() as f64) as usize]
}

/// One tab: an agent thread's transcript and its own prompt line.
struct Session {
    id: String,
    title: String,
    /// Whether the terminal shows tabs, for the help list.
    tabbed: bool,
    snapshot: Snapshot,
    input: TextField,
    /// Submitted prompts, oldest first, walked with Up and Down.
    history: Vec<String>,
    history_at: Option<usize>,
    /// Lines scrolled up from the bottom; zero follows new output.
    scroll_back: usize,
    /// Body height at the last draw, for paging.
    page: usize,
    help: bool,
    /// Whether tool output and finished programs show (ctrl+o).
    expanded: bool,
    /// Whether the transcript has output for ctrl+o to show.
    has_output: bool,
    notice: Option<(String, f64)>,
    /// Whether the panel's own composer says what Enter and Esc do, so the
    /// status row leaves that hint out. The drawer's prompt is the session's
    /// own and keeps it.
    hint_in_footer: bool,
    /// Whether the panel draws the waiting approval in a region of its own, so the status
    /// row leaves it out.
    approval_elsewhere: bool,
    /// The card the last frame drew with its answers: only then can it be allowed.
    approval_shown: approval::Shown,
    /// Whether `y` was pressed on a deny-only approval, so the card says why it did nothing.
    approval_refused: bool,
    /// The first row on show in the drawer's approval card, how far it can go, and a page.
    approval_scroll: usize,
    approval_max: usize,
    approval_page: usize,
    /// Transcript lines, rebuilt when the snapshot, the width or the palette changes.
    lines: Vec<Line<'static>>,
    /// Leading spans outside the wrapping width, by logical line.
    prefixes: BTreeMap<usize, usize>,
    /// Each line's first row once wrapped, then the total, for clicks.
    rows: Vec<usize>,
    /// The tool rows a click opens, by line.
    links: Vec<(usize, Open)>,
    /// Tool results the person showed one at a time, by tool id.
    disclosed: BTreeSet<String>,
    /// The tool rows a click shows or hides, by line.
    toggles: Vec<(usize, String)>,
    /// Each message's first line, for the semantic tree.
    starts: Vec<usize>,
    /// A message to scroll to at the next draw, by its index: a saved view.
    pin: Option<usize>,
    /// Lines whose background spans the whole row, as a diff's rows do.
    fills: Vec<(usize, Color)>,
    /// Glyphs the page draws as icons, by line and column (`Built::marks`).
    marks: Vec<(usize, u16, Icon)>,
    /// Whether the page lays the owner's arrows over the prompt and fold glyphs. The side
    /// terminal's page does; the workbench's Theo, whose icon layer paints a mark in one colour
    /// and whose composer is its own, keeps the glyphs.
    arrows: bool,
    /// The body's area and its first shown row at the last draw.
    body: Rect,
    top: usize,
    built_for: Option<(u16, Palette)>,
    /// How much of the agent's activity shows.
    level: blocks::Activity,
    /// The transcript's blocks by line, at the last build.
    blocks: Vec<blocks::BlockRow>,
    /// The approval receipts by line and the approval each answers, at the last build.
    receipts: Vec<(usize, String)>,
    /// The block the keys are on, by key, while they walk the transcript.
    cursor: Option<String>,
    /// Scroll the cursor's block into view at the next draw.
    reveal: bool,
    /// A block just opened or closed, by key, and the body row its header was on: the next
    /// draw keeps it there, so what it opened grows below it and not under the pointer.
    anchor: Option<(String, usize)>,
    /// Whether the status row names the activity level, for a click to change it.
    activity_control: bool,
    /// Where the status row named the level at the last draw.
    level_area: Rect,
}

impl Session {
    fn new(id: String, title: String, tabbed: bool) -> Self {
        Self {
            id,
            title,
            tabbed,
            snapshot: Snapshot::default(),
            input: TextField::default(),
            history: Vec::new(),
            history_at: None,
            scroll_back: 0,
            page: 10,
            help: false,
            expanded: false,
            has_output: false,
            notice: None,
            hint_in_footer: false,
            approval_elsewhere: false,
            approval_shown: approval::Shown::default(),
            approval_refused: false,
            approval_scroll: 0,
            approval_max: 0,
            approval_page: 0,
            lines: Vec::new(),
            prefixes: BTreeMap::new(),
            rows: Vec::new(),
            links: Vec::new(),
            disclosed: BTreeSet::new(),
            toggles: Vec::new(),
            starts: Vec::new(),
            pin: None,
            fills: Vec::new(),
            marks: Vec::new(),
            arrows: false,
            body: Rect::default(),
            top: 0,
            built_for: None,
            level: blocks::Activity::default(),
            blocks: Vec::new(),
            receipts: Vec::new(),
            cursor: None,
            reveal: false,
            anchor: None,
            activity_control: false,
            level_area: Rect::default(),
        }
    }

    fn set_state(&mut self, json: &str) -> Result<(), serde_json::Error> {
        self.set_snapshot(serde_json::from_str(json)?);
        Ok(())
    }

    /// Take a snapshot already read, as the workbench's conversation panel does.
    fn set_snapshot(&mut self, mut snapshot: Snapshot) {
        snapshot.spell_out();
        let words = |s: &Snapshot| {
            s.approval.as_ref().map(|a| {
                (
                    a.id.clone(),
                    a.tool.clone(),
                    a.summary.clone(),
                    a.args.clone(),
                    a.deny_only,
                )
            })
        };
        if words(&snapshot) != words(&self.snapshot) {
            self.approval_scroll = 0;
            self.approval_shown = approval::Shown::default();
            self.approval_refused = false;
        }
        self.snapshot = snapshot;
        self.built_for = None;
    }

    fn notify(&mut self, text: impl Into<String>) {
        self.notice = Some((escaped(&text.into()), now() + NOTICE_MS));
    }

    /// Whether a block the person can open is open: the level's default, unless they flipped it.
    fn is_open(&self, key: &str, default: bool) -> bool {
        default != self.disclosed.contains(key)
    }

    /// Set how much of the agent's activity shows; what the person opened or closed under the
    /// old level is let go, so the new one is what is seen.
    fn set_level(&mut self, level: blocks::Activity) {
        if self.level != level {
            self.level = level;
            self.disclosed.clear();
            self.built_for = None;
        }
    }

    /// One piece of activity: thinking, inline as it reads, or a finished tool call's block,
    /// its output inside when opened.
    fn activity(&self, part: &Part, at: (usize, &str, usize), width: u16, out: &mut Built) {
        let (message, key_of_message, place) = at;
        let all = self.level == blocks::Activity::All;
        match part {
            Part::Reasoning {
                text,
                started_at_ms,
                ended_at_ms,
            } => {
                // Thinking always reads in full, so it neither opens nor closes.
                let key = format!("think:{key_of_message}:{place}");
                let time = blocks::took(*started_at_ms, *ended_at_ms);
                out.blocks.push(blocks::BlockRow {
                    line: out.lines.len(),
                    key,
                    kind: blocks::BlockKind::Thinking,
                    name: match &time {
                        Some(time) => format!("Thinking, {time}"),
                        None => "Thinking".to_owned(),
                    },
                    expanded: None,
                    open: None,
                    path_cols: None,
                    message,
                    counts: None,
                    holds: None,
                });
                out.prefixed(
                    blocks::thought_inline(text, Span::raw(INDENT), width as usize),
                    1,
                );
            }
            Part::Tool {
                name,
                summary,
                status,
                output,
                open,
                id,
                started_at_ms,
                ended_at_ms,
                ..
            } => {
                out.open_call();
                if let Some(open) = open {
                    out.links.push((out.lines.len(), open.clone()));
                }
                let toggled = id.as_ref().filter(|_| output.is_some());
                let shown = match toggled {
                    Some(id) => self.is_open(id, all || self.expanded),
                    None => all || self.expanded,
                };
                if let Some(id) = toggled {
                    out.toggles.push((out.lines.len(), id.clone()));
                }
                let time = blocks::took(*started_at_ms, *ended_at_ms);
                out.blocks.push(blocks::BlockRow {
                    line: out.lines.len(),
                    key: id
                        .clone()
                        .unwrap_or_else(|| format!("{key_of_message}:{place}")),
                    kind: blocks::BlockKind::Tool,
                    name: format!(
                        "{name} {}{}",
                        match status.as_str() {
                            "complete" => "finished",
                            "error" => "failed",
                            "interrupted" => "was interrupted",
                            "approval" => "waits on your approval",
                            _ => "is running",
                        },
                        time.as_ref()
                            .map(|t| format!(" in {t}"))
                            .unwrap_or_default()
                    ),
                    expanded: toggled.map(|_| shown),
                    open: open.clone(),
                    path_cols: None,
                    message,
                    counts: None,
                    holds: None,
                });
                let quiet = Style::new().fg(palette().text_disabled());
                // A block holds what the call returned, as pi's does: folded, it says how to open it.
                let hint = (output.is_some() && !shown)
                    .then(|| Span::styled("  (ctrl+o to expand)", quiet));
                let extra = hint
                    .into_iter()
                    .chain(time.map(|t| Span::styled(format!("  {t}"), quiet)))
                    .collect();
                let row = tool_row_extra(name, summary, status, open.is_some(), width, extra).0;
                out.lines.push(row);
                if let Some(output) = output.as_ref().filter(|_| shown) {
                    out.filled(output_lines(output, usize::MAX));
                }
                out.close_call();
            }
            _ => {}
        }
    }

    /// Code the agent writes, in a call's block.
    fn diff_block(&self, part: &Part, at: (usize, &str, usize), width: u16, out: &mut Built) {
        out.open_call();
        self.diff_rows(part, at, width, out);
        out.close_call();
    }

    /// Code the agent writes: its header (what wrote it, the file, the lines added and
    /// removed) and, open, the diff. A write still streaming shows its newest lines.
    fn diff_rows(&self, part: &Part, at: (usize, &str, usize), width: u16, out: &mut Built) {
        let Part::Tool {
            name,
            summary,
            status,
            output: Some(output),
            open,
            id,
            awaiting,
            ..
        } = part
        else {
            return;
        };
        let (message, key_of_message, place) = at;
        let key = format!(
            "diff:{}",
            id.clone()
                .unwrap_or_else(|| format!("{key_of_message}:{place}"))
        );
        let shown = self.is_open(&key, self.level != blocks::Activity::Summary);
        let (added, removed) = blocks::counts(&output.diff);
        let path: std::borrow::Cow<'_, str> = match open {
            Some(o) if *awaiting => std::borrow::Cow::Owned(approval::label(&o.path)),
            Some(o) => std::borrow::Cow::Owned(escaped(&o.path)),
            None => std::borrow::Cow::Borrowed(summary.as_str()),
        };
        let (header, cols) = tool_row_extra(
            name,
            &path,
            status,
            open.is_some(),
            width,
            blocks::diff_extra(added, removed, shown),
        );
        out.toggles.push((out.lines.len(), key.clone()));
        out.blocks.push(blocks::BlockRow {
            line: out.lines.len(),
            key,
            kind: blocks::BlockKind::Diff,
            name: format!("{name} {path}"),
            expanded: Some(shown),
            open: open.clone(),
            path_cols: open.as_ref().map(|_| cols),
            message,
            counts: Some((added, removed)),
            holds: None,
        });
        out.fold_header(header, shown);
        if !shown {
            return;
        }
        let lead = format!("{INDENT}  ");
        let every = self.level == blocks::Activity::All || self.expanded;
        let total = output.diff.len();
        let note = |count: usize, what: &str| {
            (
                Line::styled(
                    format!(
                        "{lead}… {count} {what} line{}",
                        if count == 1 { "" } else { "s" }
                    ),
                    Style::new().fg(palette().muted),
                ),
                None,
            )
        };
        if every || total <= DIFF_FOLD {
            out.filled(diff_lines(&output.diff, &lead));
            if output.more > 0 {
                out.filled(vec![note(output.more, "more")]);
            }
        } else if status == "running" {
            // A write still streaming: its newest lines, under how many came before.
            let cut = total - DIFF_FOLD;
            out.filled(vec![note(cut, "earlier")]);
            out.filled(diff_lines(&output.diff[cut..], &lead));
        } else {
            out.filled(diff_lines(&output.diff[..DIFF_FOLD], &lead));
            out.filled(vec![note(total - DIFF_FOLD + output.more, "more")]);
        }
    }

    fn build(&mut self, width: u16) {
        let mut out = Built::default();
        let options = Options::new(Markdown)
            .table_width(width.saturating_sub(INDENT.len() as u16))
            .table_row_dividers(true);

        let last_message = self.snapshot.messages.len().saturating_sub(1);
        let mut caret = None;
        let mut starts = Vec::new();
        self.has_output = self
            .snapshot
            .messages
            .iter()
            .flat_map(|m| &m.parts)
            .any(|part| {
                matches!(
                    part,
                    Part::Tool {
                        output: Some(_),
                        ..
                    } | Part::Program {
                        streaming: false,
                        ..
                    }
                )
            });
        let p = palette();
        // The person's own words are told by the accent prompt and their bright ink, on the
        // canvas with no band of their own (owner, 2026-11-22).
        for (index, message) in self.snapshot.messages.iter().enumerate() {
            starts.push(out.lines.len());
            if message.role == "user" {
                let text: String = message
                    .parts
                    .iter()
                    .filter_map(|part| match part {
                        Part::Text { text } => Some(text.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                let mut rows = Vec::new();
                for (index, row) in text.lines().enumerate() {
                    let lead = if index == 0 {
                        out.marks.push((out.lines.len() + rows.len(), 0, Icon::ArrowRight));
                        Span::styled(PROMPT, Style::new().fg(p.accent).bold())
                    } else {
                        Span::raw(INDENT)
                    };
                    rows.push(Line::from(vec![
                        lead,
                        Span::styled(row.to_owned(), Style::new().fg(p.bright)),
                    ]));
                }
                for name in &message.attachments {
                    rows.push(Line::from(vec![
                        Span::raw(INDENT),
                        Span::styled(format!("@{name}"), Style::new().fg(p.link)),
                    ]));
                }
                out.prefixed(rows, 1);
                out.lines.push(Line::default());
                continue;
            }
            let key_of_message = message.id.clone().unwrap_or_else(|| index.to_string());
            let parts = &message.parts;
            let writing = self.snapshot.running && index == last_message;
            // At the summary level a turn's activity (its thinking and finished calls) folds
            // to one summary, drawn where the first of it would be; at the others it shows.
            let order = turn_order(parts);
            let folded: Vec<usize> = if self.level == blocks::Activity::Summary {
                order.iter().copied().filter(|&at| is_activity(&parts[at])).collect()
            } else {
                Vec::new()
            };
            // One blank row where activity meets the answer.
            let mut after_activity = false;
            // Every call's block is set apart from what follows it.
            let mut after_call = false;
            // A code block keeps a blank line from what comes before and after it.
            let mut after_code = false;
            // Text the agent wrote between calls meets the next text once the calls draw
            // first, so each keeps a blank row as the paragraph it was.
            let mut after_text = false;
            let mut pos = 0;
            while pos < order.len() {
                // A part keeps its place in the message as its key, so what the person
                // opened stays open as the turn grows.
                let at = order[pos];
                if folded.contains(&at) {
                    if folded[0] != at {
                        pos += 1;
                        continue;
                    }
                    let places = folded.as_slice();
                    let group: Vec<&Part> = places.iter().map(|&at| &parts[at]).collect();
                    if after_code {
                        separate(&mut out.lines);
                        after_code = false;
                    }
                    let key = format!("sum:{key_of_message}:{at}");
                    let shown = self.disclosed.contains(&key);
                    let words = blocks::activity_words(&group);
                    let holds = group
                        .iter()
                        .filter_map(|part| match part {
                            Part::Reasoning { .. } => Some("Thinking".to_owned()),
                            Part::Tool {
                                name,
                                summary,
                                status,
                                ..
                            } => Some(format!("{name} {summary}: {status}")),
                            _ => None,
                        })
                        .collect::<Vec<_>>()
                        .join("\n");
                    out.toggles.push((out.lines.len(), key.clone()));
                    out.blocks.push(blocks::BlockRow {
                        line: out.lines.len(),
                        key,
                        kind: blocks::BlockKind::Summary,
                        name: words.clone(),
                        expanded: Some(shown),
                        open: None,
                        path_cols: None,
                        message: index,
                        counts: None,
                        holds: Some(holds),
                    });
                    out.fold_header(blocks::quiet_header(&words, None, shown), shown);
                    after_activity = true;
                    if shown {
                        for (&place, part) in places.iter().zip(group) {
                            self.activity(part, (index, &key_of_message, place), width, &mut out);
                        }
                    }
                    pos += 1;
                    continue;
                }
                let part = &parts[at];
                // The part the run wrote last, wherever the turn's order draws it.
                let last_part = at + 1 == parts.len();
                // A finished program folds to a row unless shown; the one being written shows.
                let open_program = matches!(part, Part::Program { streaming, .. }
                    if *streaming || self.expanded || (writing && last_part));
                let running = matches!(part, Part::Tool { status, .. } if status == "running")
                    && !is_diff(part);
                let is_code = matches!(part, Part::Code { .. })
                    || open_program
                    || is_diff(part)
                    || running
                    || matches!(part, Part::Text { text } if text.contains("```") || text.contains("~~~"));
                if is_code || after_code {
                    out.gap();
                }
                let activity_part = is_activity(part);
                if after_activity != activity_part && pos > 0 {
                    out.gap();
                }
                after_activity = activity_part;
                if after_call {
                    out.gap();
                }
                after_call = match part {
                    Part::Tool { .. } => !running,
                    Part::Program { .. } => !open_program,
                    _ => false,
                };
                after_code = is_code;
                let text = matches!(part, Part::Text { .. });
                if text && after_text {
                    out.gap();
                }
                after_text = text;
                let start = out.lines.len();
                let place = (index, key_of_message.as_str(), at);
                match part {
                    Part::Text { text } => {
                        for piece in blocks::pieces(text) {
                            match piece {
                                blocks::Piece::Prose(prose) => {
                                    let rendered =
                                        tui_markdown::from_str_with_options(&prose, &options);
                                    for line in own(rendered) {
                                        let lead = lead(&line, width);
                                        out.prefixed([indented(line)], 1 + lead);
                                    }
                                }
                                blocks::Piece::Code(code) => {
                                    separate(&mut out.lines);
                                    out.code(&blocks::plain_tokens(&code));
                                    out.lines.push(Line::default());
                                }
                            }
                        }
                        while out.lines.len() > start && blank(&out.lines[out.lines.len() - 1]) {
                            out.lines.pop();
                            out.prefixes.remove(&out.lines.len());
                        }
                    }
                    Part::Reasoning { .. } => self.activity(part, place, width, &mut out),
                    Part::Tool { .. } if is_diff(part) => {
                        self.diff_block(part, place, width, &mut out)
                    }
                    Part::Tool {
                        name,
                        summary,
                        output,
                        id,
                        started_at_ms,
                        ..
                    } if running => {
                        let elapsed = started_at_ms
                            .zip(self.snapshot.now_ms)
                            .map(|(from, to)| blocks::duration(to - from));
                        let key = format!(
                            "run:{}",
                            id.clone()
                                .unwrap_or_else(|| format!("{key_of_message}:{at}"))
                        );
                        out.blocks.push(blocks::BlockRow {
                            line: out.lines.len(),
                            key,
                            kind: blocks::BlockKind::Running,
                            name: format!(
                                "{name} is running: {summary}{}",
                                elapsed
                                    .as_ref()
                                    .map(|t| format!(", {t}"))
                                    .unwrap_or_default()
                            ),
                            expanded: None,
                            open: None,
                            path_cols: None,
                            message: index,
                            counts: None,
                            holds: None,
                        });
                        let tail = output.as_ref().map_or(&[][..], |o| o.lines.as_slice());
                        out.lines.extend(blocks::running_block(
                            name,
                            summary,
                            tail,
                            elapsed.as_deref(),
                            width,
                        ));
                    }
                    // A call that waits on the person is never folded away.
                    Part::Tool { .. } => self.activity(part, place, width, &mut out),
                    Part::Program { lines: code, .. } => {
                        if open_program {
                            out.code(code);
                        } else {
                            let count = code.len();
                            let summary =
                                format!("{count} line{}", if count == 1 { "" } else { "s" });
                            out.open_call();
                            out.lines
                                .push(tool_row("program", &summary, "complete", false, width));
                            out.close_call();
                        }
                    }
                    Part::Input(sent) => out.sent(sent),
                    Part::Receipt {
                        text,
                        outcome,
                        approval,
                    } => {
                        out.receipts.push((out.lines.len(), approval.clone()));
                        out.lines.push(receipt_line(text, outcome));
                    }
                    Part::Code { diff, .. } if !diff.is_empty() => {
                        out.filled(diff_lines(diff, INDENT));
                    }
                    Part::Code { lines: code, .. } => out.code(code),
                    Part::Other => {}
                }
                if writing && last_part {
                    caret = match part {
                        Part::Text { .. } => (start..out.lines.len())
                            .rev()
                            .find(|&row| !blank(&out.lines[row])),
                        Part::Code { .. } => out.lines.len().checked_sub(1),
                        Part::Program { .. } if open_program => out.lines.len().checked_sub(1),
                        _ => None,
                    };
                }
                pos += 1;
            }
            out.lines.push(Line::default());
        }

        if let Some(row) = caret {
            out.lines[row]
                .spans
                .push(Span::styled(CARET, Style::new().fg(palette().accent)));
        }
        for sent in &self.snapshot.outgoing {
            out.sent(sent);
        }
        let Built {
            mut lines,
            prefixes,
            fills,
            toggles,
            links,
            blocks,
            receipts,
            marks,
        } = out;

        if let Some(error) = &self.snapshot.error {
            lines.push(indented(Line::styled(
                format!("✗ {error}"),
                Style::new().fg(palette().error),
            )));
            lines.push(Line::default());
        }

        if self.help {
            let mut commands = vec![
                ("enter", "run it; while it works, send it along"),
                ("/new", "start a fresh thread here"),
                ("/help", "show or hide this list"),
                ("ctrl+c", "stop the run, or clear the prompt"),
                ("esc", "close the drawer"),
                ("↑ ↓", "walk earlier prompts"),
                ("pgup pgdn", "scroll the transcript"),
                ("alt+⌫", "delete a word"),
                ("y / n", "allow or deny a pending approval"),
                ("ctrl+o", "show or hide tool output and programs"),
                ("click", "open the file a tool row names in the IDE"),
                ("⌫", "on an empty prompt, drop the last reference"),
            ];
            if self.tabbed {
                commands.extend([
                    ("ctrl+t", "open a tab"),
                    ("ctrl+w", "close this tab"),
                    ("ctrl+1-9", "go to a tab"),
                    ("ctrl+[ ]", "previous or next tab"),
                ]);
            }
            for (command, what) in commands {
                lines.push(indented(Line::from(vec![
                    Span::styled(format!("{command:<11}"), Style::new().fg(palette().accent)),
                    Span::styled(what, Style::new().fg(palette().muted)),
                ])));
            }
            lines.push(Line::default());
        }

        // Count exactly the width drawn below: prose has a persistent inset;
        // code, diffs and tool headers retain their existing full-width layout.
        let mut rows = Vec::with_capacity(lines.len() + 1);
        let mut row = 0;
        for (index, line) in lines.iter().enumerate() {
            rows.push(row);
            let (_, paragraph, inset) =
                transcript_line(line, prefixes.get(&index).copied().unwrap_or(0), width);
            row += paragraph.line_count(width - inset);
        }
        rows.push(row);
        self.rows = rows;
        self.prefixes = prefixes;
        self.links = links;
        self.toggles = toggles;
        self.starts = starts;
        self.fills = fills;
        self.marks = marks;
        self.blocks = blocks;
        self.receipts = receipts;
        self.lines = lines;
        self.built_for = Some((width, palette()));
    }

    /// The block whose header a cell lands on, and the file it opens when the cell is on its path.
    fn block_at(&self, cell: Position) -> Option<(&blocks::BlockRow, bool)> {
        if !self.body.contains(cell) {
            return None;
        }
        let row = self.top + usize::from(cell.y - self.body.y);
        let column = cell.x - self.body.x;
        self.blocks
            .iter()
            .find(|b| self.rows.get(b.line) == Some(&row))
            .map(|b| {
                let on_path = b
                    .path_cols
                    .is_some_and(|(from, to)| (from..to).contains(&column));
                (b, on_path)
            })
    }

    /// The blocks the keys can stop on: the ones that open or close, or open a file.
    fn stops(&self) -> Vec<&blocks::BlockRow> {
        self.blocks
            .iter()
            .filter(|b| b.expanded.is_some() || b.open.is_some())
            .collect()
    }

    /// Move the transcript's cursor by `step` stops, from the last one when it has none.
    fn step_cursor(&mut self, step: isize) {
        let stops = self.stops();
        if stops.is_empty() {
            self.cursor = None;
            return;
        }
        let at = self
            .cursor
            .as_ref()
            .and_then(|key| stops.iter().position(|b| &b.key == key));
        let next = match at {
            None => stops.len() - 1,
            Some(at) => at.saturating_add_signed(step).min(stops.len() - 1),
        };
        self.cursor = Some(stops[next].key.clone());
        self.reveal = true;
    }

    /// The tool row a cell lands on, if a click opens it.
    fn link_at(&self, cell: Position) -> Option<&Open> {
        if !self.body.contains(cell) {
            return None;
        }
        let row = self.top + usize::from(cell.y - self.body.y);
        self.links
            .iter()
            .find(|(line, _)| self.rows.get(*line) == Some(&row))
            .map(|(_, open)| open)
    }

    /// The tool row a cell lands on, if a click shows or hides its result.
    fn toggle_at(&self, cell: Position) -> Option<&str> {
        if !self.body.contains(cell) {
            return None;
        }
        let row = self.top + usize::from(cell.y - self.body.y);
        self.toggles
            .iter()
            .find(|(line, _)| self.rows.get(*line) == Some(&row))
            .map(|(_, id)| id.as_str())
    }

    /// Show or hide one tool's result.
    fn toggle(&mut self, id: &str) {
        if !self.disclosed.remove(id) {
            self.disclosed.insert(id.to_owned());
        }
        let shown = self.top..self.top + usize::from(self.body.height);
        self.anchor = self
            .blocks
            .iter()
            .find(|b| b.key == id)
            .and_then(|b| self.rows.get(b.line).copied())
            .filter(|row| shown.contains(row))
            .map(|row| (id.to_owned(), row - self.top));
        self.built_for = None;
    }

    /// The single-session bar: what this is and where.
    fn header(&self) -> Line<'static> {
        let mut spans = vec![Span::styled(
            " ◆ agent",
            Style::new().fg(palette().sage).bold(),
        )];
        if !self.snapshot.project.is_empty() {
            spans.push(Span::styled(
                format!(" · {}", self.snapshot.project),
                Style::new().fg(palette().muted),
            ));
        }
        Line::from(spans)
    }

    fn draw_body(&mut self, buf: &mut Buffer, area: Rect) {
        let inner = area.inner(ratatui::layout::Margin::new(1, 0));
        if self.built_for != Some((inner.width, palette())) {
            self.build(inner.width);
        }
        let total = self.rows.last().copied().unwrap_or(0);
        let height = inner.height as usize;
        self.page = height.saturating_sub(2).max(1);
        let max_back = total.saturating_sub(height);
        if let Some(index) = self.pin.take() {
            let row = self.starts.get(index).and_then(|line| self.rows.get(*line));
            if let Some(&row) = row {
                self.scroll_back = max_back.saturating_sub(row);
            }
        }
        if let Some((key, offset)) = self.anchor.take() {
            let row = self
                .blocks
                .iter()
                .find(|b| b.key == key)
                .and_then(|b| self.rows.get(b.line).copied());
            if let Some(row) = row {
                self.scroll_back = max_back.saturating_sub(row.saturating_sub(offset));
            }
        }
        if std::mem::take(&mut self.reveal) {
            let row = self
                .cursor
                .as_ref()
                .and_then(|key| self.blocks.iter().find(|b| &b.key == key))
                .and_then(|b| self.rows.get(b.line).copied());
            if let Some(row) = row {
                let top = max_back.saturating_sub(self.scroll_back.min(max_back));
                if row < top {
                    self.scroll_back = max_back.saturating_sub(row);
                } else if row >= top + height {
                    self.scroll_back = max_back.saturating_sub(row + 1 - height.max(1));
                }
            }
        }
        self.scroll_back = self.scroll_back.min(max_back);
        let top = (max_back - self.scroll_back).min(u16::MAX as usize) as u16;
        self.body = inner;
        self.top = usize::from(top);
        // A filled line's background runs the width of each row it wraps
        // to; painted first, so the words it changed keep their own.
        let shown = self.top..self.top + height;
        for &(line, fill) in &self.fills {
            let (Some(&first), Some(&end)) = (self.rows.get(line), self.rows.get(line + 1)) else {
                continue;
            };
            for row in first.max(shown.start)..end.min(shown.end) {
                let y = inner.y + (row - shown.start) as u16;
                let row = Rect::new(inner.x, y, inner.width, 1);
                buf.set_style(row, Style::new().bg(fill));
            }
        }
        // Render only the visible logical lines. Each uses the same inset and
        // wrapped-row count as scrolling, pointer targets and the semantic tree.
        let first_line = self
            .rows
            .partition_point(|row| *row <= self.top)
            .saturating_sub(1);
        for line in first_line..self.lines.len() {
            let first = self.rows[line];
            let end = self.rows[line + 1];
            if first >= shown.end {
                break;
            }
            let from = first.max(shown.start);
            let to = end.min(shown.end);
            if from >= to {
                continue;
            }
            draw_transcript_line(
                &self.lines[line],
                self.prefixes.get(&line).copied().unwrap_or(0),
                from - first,
                Rect::new(
                    inner.x,
                    inner.y + (from - shown.start) as u16,
                    inner.width,
                    (to - from) as u16,
                ),
                buf,
            );
        }
        // A glyph the page draws as an icon: the icon takes its cell and the next, in the
        // glyph's own colour (the cell keeps the style the line gave it).
        for &(line, col, icon) in self.marks.iter().filter(|_| self.arrows) {
            let Some(&row) = self.rows.get(line).filter(|row| shown.contains(row)) else {
                continue;
            };
            let y = inner.y + (row - shown.start) as u16;
            put_icon(buf, inner.x.saturating_add(col), y, inner.right(), icon, Style::new());
        }
        // The block the keys are on sits on the selected band, across its header row.
        let row = self
            .cursor
            .as_ref()
            .and_then(|key| self.blocks.iter().find(|b| &b.key == key))
            .and_then(|b| self.rows.get(b.line).copied());
        if let Some(row) = row.filter(|row| shown.contains(row)) {
            let p = palette();
            let y = inner.y + (row - shown.start) as u16;
            buf.set_style(
                Rect::new(inner.x, y, inner.width, 1),
                Style::new().bg(p.selected_row.unwrap_or(p.selection)),
            );
        }
    }

    /// The waiting approval as the drawer's card, wrapped for a pane `width` wide.
    fn approval_card(&self, width: u16) -> Option<approval::Card> {
        let waiting = self.snapshot.approval.as_ref()?;
        let asked = waiting.args.as_deref().and_then(approval::asked);
        Some(approval::Card::new(
            &waiting.tool,
            "",
            &waiting.summary,
            asked.as_deref(),
            width,
        ))
    }

    /// The card over the prompt, with the keys that answer it.
    fn draw_approval(&mut self, buf: &mut Buffer, area: Rect, card: &approval::Card) {
        let drawn = card.draw(buf, area, self.approval_scroll);
        (self.approval_scroll, self.approval_max, self.approval_page) =
            (drawn.scroll, drawn.max_scroll, drawn.page);
        let deny_only = self.snapshot.approval.as_ref().is_some_and(|a| a.deny_only);
        let keys = if deny_only && self.approval_refused {
            "n deny \u{b7} cannot be allowed"
        } else if deny_only {
            "n deny \u{b7} deny only"
        } else {
            "y allow \u{b7} n deny"
        };
        let wide = usize::from(drawn.answers.width);
        buf.set_stringn(
            drawn.answers.x,
            drawn.answers.y,
            keys,
            wide,
            Style::new().fg(palette().approval),
        );
        drawn.more(buf, drawn.answers.x + keys.chars().count().min(wide) as u16);
    }

    fn draw_status(&mut self, buf: &mut Buffer, area: Rect) {
        if self
            .notice
            .as_ref()
            .is_some_and(|(_, until)| *until < now())
        {
            self.notice = None;
        }
        let approval = self
            .snapshot
            .approval
            .as_ref()
            .filter(|_| !self.approval_elsewhere);
        let left = if let Some(approval) = approval {
            Line::from(vec![
                Span::styled(
                    " ? ",
                    Style::new()
                        .fg(palette().approval)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    format!("{} needs approval ", approval.tool),
                    Style::new().fg(palette().bright),
                ),
                // This row would cut what is asked, so it names no way to allow it: the
                // card does, in a pane large enough to hold one.
                if approval.deny_only && self.approval_refused {
                    Span::styled(
                        "\u{b7} cannot be allowed",
                        Style::new().fg(palette().approval),
                    )
                } else {
                    Span::styled(
                        "\u{b7} enlarge to read it",
                        Style::new().fg(palette().muted),
                    )
                },
            ])
        } else if self.snapshot.running {
            Line::from(vec![
                Span::styled(
                    format!(" {} ", spinner()),
                    Style::new().fg(palette().accent),
                ),
                Span::styled(
                    self.snapshot
                        .activity
                        .clone()
                        .unwrap_or_else(|| "working".to_owned()),
                    Style::new().fg(palette().muted),
                ),
            ])
        } else if let Some((text, _)) = &self.notice {
            Line::styled(format!(" {text}"), Style::new().fg(palette().accent))
        } else {
            Line::default()
        };
        left.render(area, buf);
        let right = if approval.is_some() {
            "n deny ".to_owned()
        } else if self.scroll_back > 0 {
            format!("↓ {} more · pgdn ", self.scroll_back)
        } else if self.snapshot.running && !self.hint_in_footer {
            "enter sends · ctrl+c stop ".to_owned()
        } else if let Some(branches) = self.snapshot.branches {
            format!(
                "branch {} of {} · alt+[ ] ",
                branches.position, branches.total
            )
        } else if self.has_output {
            let what = if self.expanded { "hide" } else { "show" };
            format!("ctrl+o {what} output ")
        } else {
            String::new()
        };
        // The panel names how much activity shows, after the hint, for a click to change it.
        let label = if self.activity_control {
            format!("{} ", self.level.label())
        } else {
            String::new()
        };
        let joint = if label.is_empty() || right.is_empty() {
            ""
        } else {
            "· "
        };
        let cols = |text: &str| {
            u16::try_from(unicode_width::UnicodeWidthStr::width(text)).unwrap_or(u16::MAX)
        };
        let label_cols = cols(&label);
        self.level_area = if label.is_empty() {
            Rect::default()
        } else {
            Rect::new(
                area.right().saturating_sub(label_cols),
                area.y,
                label_cols.min(area.width),
                1.min(area.height),
            )
        };
        // Span-styled: a styled Line would repaint the status drawn under it.
        Line::from(vec![
            Span::styled(right, Style::new().fg(palette().muted)),
            Span::styled(joint, Style::new().fg(palette().muted)),
            Span::styled(label, Style::new().fg(palette().muted)),
        ])
        .right_aligned()
        .render(area, buf);
    }

    /// What the next turn carries, over the prompt.
    fn draw_references(&self, buf: &mut Buffer, area: Rect) {
        let mut spans = vec![Span::styled(" with ", Style::new().fg(palette().muted))];
        for (index, label) in self.snapshot.references.iter().enumerate() {
            if index > 0 {
                spans.push(Span::styled(" · ", Style::new().fg(palette().muted)));
            }
            spans.push(Span::styled(
                format!("@{label}"),
                Style::new().fg(palette().link),
            ));
        }
        Line::from(spans).render(area, buf);
        if self.input.value().is_empty() {
            // Span-styled: a styled Line would repaint the labels drawn under it.
            Line::from(Span::styled(
                "⌫ drops the last ",
                Style::new().fg(palette().muted),
            ))
            .right_aligned()
            .render(area, buf);
        }
    }

    /// Draws the prompt line and returns the cell its cursor sits on.
    fn draw_prompt(&self, buf: &mut Buffer, area: Rect, focused: bool) -> Position {
        let block = Block::new()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::new().fg(if focused {
                palette().sage
            } else {
                palette().line
            }));
        let inner = block.inner(area);
        block.render(area, buf);

        let lead = PROMPT.chars().count() as u16 + 1;
        let width = inner.width.saturating_sub(lead) as usize;
        Line::from(vec![
            Span::raw(" "),
            Span::styled(PROMPT, Style::new().fg(palette().accent).bold()),
        ])
        .render(inner, buf);
        if self.arrows {
            put_icon(buf, inner.x + 1, inner.y, inner.right(), Icon::ArrowRight, Style::new());
        }
        // The terminal's own cursor is the caret, so the field draws none.
        let styles = FieldStyles {
            text: Style::new().fg(palette().bright),
            selection: Style::new().add_modifier(Modifier::REVERSED),
            caret: Style::new(),
            hint: Style::new().fg(palette().muted),
        };
        let rect = Rect::new(inner.x + lead, inner.y, width as u16, 1);
        self.input.draw(buf, rect, &styles, false, "");
        let scroll = self.input.scroll(width);
        let column = self.input.cursor_cells().saturating_sub(scroll) as u16;
        Position::new(inner.x + lead + column, inner.y)
    }

    fn submit(&mut self) -> Option<Action> {
        let text = self.input.value().trim().to_owned();
        if text.is_empty() {
            return None;
        }
        if self.history.last() != Some(&text) {
            self.history.push(text.clone());
        }
        self.history_at = None;
        self.input = TextField::default();
        self.scroll_back = 0;
        match text.as_str() {
            "/new" => Some(Action::New),
            "/help" => {
                self.help = !self.help;
                self.built_for = None;
                None
            }
            command if command.starts_with('/') && !command.contains(' ') => {
                self.notify(format!("{command} is not a command; /help lists them"));
                None
            }
            // Sending is not stopping: the run takes it at its next step.
            _ if self.snapshot.running => Some(Action::Input(text)),
            _ => Some(Action::Submit(text)),
        }
    }

    fn recall(&mut self, older: bool) {
        if self.history.is_empty() {
            return;
        }
        let next = match (self.history_at, older) {
            (None, true) => Some(self.history.len() - 1),
            (None, false) => return,
            (Some(0), true) => Some(0),
            (Some(at), true) => Some(at - 1),
            (Some(at), false) if at + 1 < self.history.len() => Some(at + 1),
            (Some(_), false) => None,
        };
        self.history_at = next;
        self.input = TextField::new(next.map_or("", |at| self.history[at].as_str()));
    }

    /// The keys that act on the transcript alone: paging, back to the tail and
    /// showing output. A panel that edits its own draft calls this for the keys
    /// its editor did not take; the plain terminal's `key` is unchanged.
    fn transcript_key(&mut self, event: KeyEvent) -> bool {
        match (event.code, event.ctrl) {
            (KeyCode::PageUp, _) => self.scroll_back += self.page,
            (KeyCode::PageDown, _) => self.scroll_back = self.scroll_back.saturating_sub(self.page),
            (KeyCode::Char('l'), true) => self.scroll_back = 0,
            (KeyCode::Char('o'), true) => {
                self.expanded = !self.expanded;
                self.built_for = None;
            }
            _ => return false,
        }
        true
    }

    /// A key that edits the prompt: the shared field's keys, with the modifiers this terminal has
    /// always given them. Alt or Ctrl with Backspace and Alt with an arrow make a word's motion
    /// or deletion; Ctrl with an arrow is a character's; Alt does not stop a character typing.
    fn edit(&mut self, event: &KeyEvent) {
        let (key, mut mods) = match event.code {
            KeyCode::Char(c) => (Key::Char(c), Mods::empty()),
            KeyCode::Backspace => (Key::Backspace, Mods::empty()),
            KeyCode::Delete => (Key::Delete, Mods::empty()),
            KeyCode::Left => (Key::Left, Mods::empty()),
            KeyCode::Right => (Key::Right, Mods::empty()),
            KeyCode::Home => (Key::Home, Mods::empty()),
            KeyCode::End => (Key::End, Mods::empty()),
            _ => return,
        };
        match key {
            Key::Char(_) if event.ctrl => mods |= Mods::CTRL,
            Key::Backspace if event.ctrl || event.alt => mods |= Mods::ALT,
            Key::Left | Key::Right if event.alt => mods |= Mods::ALT,
            _ => {}
        }
        if event.shift {
            mods |= Mods::SHIFT;
        }
        self.input.key(&KeyInput::new(key, mods));
    }

    /// Returns whether the key was the terminal's, so React can keep it from the page.
    fn key(&mut self, event: KeyEvent) -> (bool, Option<Action>) {
        let (code, ctrl) = (event.code.clone(), event.ctrl);
        let action = match code {
            KeyCode::Enter => self.submit(),
            KeyCode::Esc => Some(Action::Close),
            // A selection makes ctrl+c a copy and ctrl+x a cut; without one ctrl+c keeps its
            // old meaning and ctrl+x is not the terminal's.
            KeyCode::Char(c @ ('c' | 'x')) if ctrl && self.input.selection().is_some() => {
                self.input.selected_text().map(|text| Action::Clipboard {
                    text,
                    cut: c == 'x',
                })
            }
            KeyCode::Char('c') if ctrl => {
                if self.snapshot.running {
                    Some(Action::Cancel)
                } else {
                    self.input = TextField::default();
                    None
                }
            }
            KeyCode::Char('l') if ctrl => {
                self.scroll_back = 0;
                None
            }
            KeyCode::Char('o') if ctrl => {
                self.expanded = !self.expanded;
                self.built_for = None;
                None
            }
            KeyCode::Char('a' | 'e' | 'u' | 'k') if ctrl => {
                self.edit(&event);
                None
            }
            KeyCode::Char(_) if ctrl => return (false, None),
            KeyCode::Char(c @ ('y' | 'n'))
                if self.snapshot.approval.is_some() && self.input.value().is_empty() =>
            {
                let deny_only = self.snapshot.approval.as_ref().is_some_and(|a| a.deny_only);
                if c == 'y' && deny_only {
                    self.approval_refused = true;
                    self.notify("this request cannot be allowed");
                    None
                } else {
                    (c == 'n' || self.approval_shown.allows(DRAWER_CARD))
                        .then_some(Action::Approve(c == 'y'))
                }
            }
            KeyCode::Up | KeyCode::Down | KeyCode::PageUp | KeyCode::PageDown
                if event.alt && self.approval_max > 0 =>
            {
                let by = match code {
                    KeyCode::Up | KeyCode::Down => 1,
                    _ => self.approval_page.max(1),
                };
                self.approval_scroll = if matches!(code, KeyCode::Up | KeyCode::PageUp) {
                    self.approval_scroll.saturating_sub(by)
                } else {
                    (self.approval_scroll + by).min(self.approval_max)
                };
                None
            }
            KeyCode::Char(_) => {
                self.edit(&event);
                self.history_at = None;
                None
            }
            KeyCode::Backspace
                if self.input.value().is_empty() && !self.snapshot.references.is_empty() =>
            {
                Some(Action::Unreference)
            }
            KeyCode::Backspace
            | KeyCode::Delete
            | KeyCode::Left
            | KeyCode::Right
            | KeyCode::Home
            | KeyCode::End => {
                self.edit(&event);
                None
            }
            KeyCode::Up => {
                self.recall(true);
                None
            }
            KeyCode::Down => {
                self.recall(false);
                None
            }
            KeyCode::PageUp => {
                self.scroll_back += self.page;
                None
            }
            KeyCode::PageDown => {
                self.scroll_back = self.scroll_back.saturating_sub(self.page);
                None
            }
            // Focus stays in the terminal, as in a real one.
            KeyCode::Tab => None,
            _ => return (false, None),
        };
        (true, action)
    }

    /// A Command chord on the prompt, which a Mac's keyboard uses where others use Ctrl: select
    /// all, copy, cut, and a line's motion or deletion. Every other one stays the browser's, a
    /// copy or cut with nothing selected in the prompt included.
    fn command(&mut self, code: KeyCode, shift: bool) -> (bool, Option<Action>) {
        let key = match code {
            KeyCode::Char(c @ ('a' | 'c' | 'x')) => Key::Char(c),
            KeyCode::Left => Key::Left,
            KeyCode::Right => Key::Right,
            KeyCode::Backspace => Key::Backspace,
            KeyCode::Delete => Key::Delete,
            _ => return (false, None),
        };
        let mods = if shift {
            Mods::CMD | Mods::SHIFT
        } else {
            Mods::CMD
        };
        let cut = match self.input.key(&KeyInput::new(key, mods)) {
            Keyed::Handled => return (true, None),
            Keyed::Copy => false,
            Keyed::Cut => true,
            Keyed::Ignored | Keyed::Paste => return (false, None),
        };
        let action = self
            .input
            .selected_text()
            .map(|text| Action::Clipboard { text, cut });
        (true, action)
    }

    /// The clipboard's answer to a copy or cut of `text`. A cut takes the selection out only
    /// when the clipboard has the text and the prompt still holds that same selection; a
    /// refusal leaves the prompt as it was and says so.
    fn clipboard_done(&mut self, text: &str, cut: bool, refusal: Option<&str>) {
        match refusal {
            None => {
                if cut && finish_cut(&mut self.input, text) {
                    self.history_at = None;
                }
            }
            Some(reason) => {
                let what = if cut { "Not cut" } else { "Not copied" };
                self.notify(format!("{what}: {reason}"));
            }
        }
    }

    fn paste(&mut self, text: &str) {
        let text: String = text
            .chars()
            .map(|c| {
                if matches!(c, '\n' | '\r' | '\t') {
                    ' '
                } else {
                    c
                }
            })
            .collect();
        self.input.insert(&text);
        self.history_at = None;
    }
}

/// Why a run did not take input, in the person's words.
fn refusal(reason: Option<&str>) -> Option<&'static str> {
    match reason? {
        "run_ended" => Some("the run ended first"),
        "run_cancelled" => Some("the run was stopped"),
        "run_input_unsupported" => Some("this run takes no input"),
        "answer_final" | "report_captured" => Some("its answer was already final"),
        _ => None,
    }
}

/// Words sent to a working run: a prompt line like the person's own, dim
/// until the run takes them, with what happened to them after.
fn sent_lines(sent: &Sent) -> Vec<Line<'static>> {
    let taken = sent.status == "delivered";
    let (glyph, ink) = if taken {
        (
            Style::new().fg(palette().accent).bold(),
            Style::new().fg(palette().bright),
        )
    } else {
        (
            Style::new().fg(palette().muted),
            Style::new().fg(palette().ink),
        )
    };
    let (tag, tag_style) = sent_tag(sent);
    let rows: Vec<&str> = sent.text.lines().collect();
    let last = rows.len().saturating_sub(1);
    rows.iter()
        .enumerate()
        .map(|(index, row)| {
            let mut spans = vec![
                if index == 0 {
                    Span::styled(PROMPT, glyph)
                } else {
                    Span::raw(INDENT)
                },
                Span::styled((*row).to_owned(), ink),
            ];
            if index == last
                && let Some(tag) = &tag
            {
                spans.push(Span::styled(format!("  · {tag}"), tag_style));
            }
            Line::from(spans)
        })
        .collect()
}

/// What became of words sent to a working run, in plain words, and the colour they are said in.
fn sent_tag(sent: &Sent) -> (Option<String>, Style) {
    match sent.status.as_str() {
        "delivered" => (None, Style::new().fg(palette().muted)),
        "sending" => (Some("sending".to_owned()), Style::new().fg(palette().muted)),
        "next" => (
            Some("goes as the next turn".to_owned()),
            Style::new().fg(palette().warning),
        ),
        "resent" => (
            Some("sent as the next turn".to_owned()),
            Style::new().fg(palette().muted),
        ),
        "not_delivered" => (
            Some(match refusal(sent.reason.as_deref()) {
                Some(why) => format!("not delivered: {why}"),
                None => "not delivered".to_owned(),
            }),
            Style::new().fg(palette().error),
        ),
        "uncertain" => (
            Some("not known whether it was received; it is not sent again".to_owned()),
            Style::new().fg(palette().warning),
        ),
        "failed" => (
            Some(match &sent.reason {
                Some(why) => format!("not sent: {why}"),
                None => "not sent".to_owned(),
            }),
            Style::new().fg(palette().error),
        ),
        _ => (
            Some("queued for its next step".to_owned()),
            Style::new().fg(palette().muted),
        ),
    }
}

/// An answered approval, one line where it was asked: the answer, then what was asked.
fn receipt_line(text: &str, outcome: &str) -> Line<'static> {
    let p = palette();
    let (glyph, word, style) = match outcome {
        "approved" => ("✓", "Allowed", Style::new().fg(p.success)),
        "declined" => ("✗", "Denied", Style::new().fg(p.error)),
        "failed" => ("✗", "Failed", Style::new().fg(p.error)),
        _ => ("·", "Not answered", Style::new().fg(p.muted)),
    };
    indented(Line::from(vec![
        Span::styled(format!("{glyph} {word}: "), style),
        Span::styled(text.to_owned(), Style::new().fg(p.muted)),
    ]))
}

/// One tool's row. A row that opens a file underlines its summary, as a
/// terminal draws a hyperlink.
fn tool_row(name: &str, summary: &str, status: &str, link: bool, width: u16) -> Line<'static> {
    tool_row_extra(name, summary, status, link, width, Vec::new()).0
}

/// A tool row with spans after its summary (a time, a diff's counts), and the columns its
/// summary spans, for a click on a path.
fn tool_row_extra(
    name: &str,
    summary: &str,
    status: &str,
    link: bool,
    width: u16,
    extra: Vec<Span<'static>>,
) -> (Line<'static>, (u16, u16)) {
    // A row's state is its text's colour: the glyph is the register, and a call that
    // failed, waits on a decision or was interrupted takes its register in its name as
    // well. The row sits on its call's block, its name the bold primary text and its
    // target in the call's ink, as pi draws a call.
    let p = palette();
    let (glyph, color, name_ink) = match status {
        "complete" => ("✓", p.success, p.completed_ink()),
        "error" => ("✗", p.error, p.error),
        "approval" => ("?", p.approval, p.approval),
        "interrupted" => ("⊘", p.warning, p.warning),
        _ => ("◌", p.accent, p.bright),
    };
    let lead = format!("{INDENT}{glyph} ");
    let width_of = |t: &str| unicode_width::UnicodeWidthStr::width(t);
    let extra_cols: usize = extra
        .iter()
        .map(|span| width_of(span.content.as_ref()))
        .sum();
    let used = width_of(&lead) + width_of(name) + 2;
    let room = (width as usize).saturating_sub(used + extra_cols);
    let summary = blocks::fit(&summary.replace('\n', " "), room);
    let from = used;
    let to = used + width_of(&summary);
    let fill = (width as usize).saturating_sub(to + extra_cols);
    let mut spans = vec![
        Span::styled(lead, Style::new().fg(color)),
        Span::styled(name.to_owned(), Style::new().fg(name_ink).bold()),
        Span::raw("  "),
        Span::styled(
            summary,
            Style::new()
                .fg(p.call_ink())
                .add_modifier(if link {
                    Modifier::UNDERLINED
                } else {
                    Modifier::empty()
                }),
        ),
    ];
    spans.extend(extra);
    spans.push(Span::raw(" ".repeat(fill)));
    let cols = (
        u16::try_from(from).unwrap_or(u16::MAX),
        u16::try_from(to).unwrap_or(u16::MAX),
    );
    (Line::from(spans), cols)
}

/// The terminal's tabs, one session each, and what spans them: focus, the
/// tab bar's click targets and the prompt cursor. A single-session terminal
/// has one tab and draws its header in place of the bar.
struct App {
    tabbed: bool,
    read_only: bool,
    /// No header bar: a host that names the work itself (the activity drawer) shows only the
    /// transcript.
    bare: bool,
    sessions: Vec<Session>,
    active: usize,
    focused: bool,
    /// The last key or focus, so the cursor holds solid while typing.
    typed_at: f64,
    /// The prompt cursor's cell at the last draw.
    cursor: Option<Position>,
    /// The backend's cell size in CSS pixels, for clicks and the cursor. The handle shares it:
    /// the page asks for it from `on_icons`, which runs while a frame holds the App.
    cell: Rc<Cell<(f32, f32)>>,
    /// Tab bar targets at the last draw: start and end columns on `tab_row`.
    hits: Vec<(u16, u16, Hit)>,
    tab_row: u16,
    /// The prompt's area at the last draw, the one place that takes typing.
    prompt: Rect,
    /// The last frame's icons as the page's icon layer reads them (`icons_json`), the last ones
    /// sent, and where they go.
    icons: String,
    sent_icons: Option<String>,
    on_icons: Option<js_sys::Function>,
}

impl App {
    fn new(tabbed: bool) -> Self {
        Self {
            tabbed,
            read_only: false,
            bare: false,
            sessions: Vec::new(),
            active: 0,
            focused: false,
            typed_at: 0.0,
            cursor: None,
            cell: Rc::default(),
            hits: Vec::new(),
            tab_row: 0,
            prompt: Rect::default(),
            icons: String::from("[]"),
            sent_icons: None,
            on_icons: None,
        }
    }

    /// Takes React's tab list, keeping each surviving tab's prompt and scroll.
    fn set_tabs(&mut self, json: &str) -> Result<(), serde_json::Error> {
        let list: TabList = serde_json::from_str(json)?;
        let tabbed = self.tabbed;
        let mut old = std::mem::take(&mut self.sessions);
        self.sessions = list
            .tabs
            .into_iter()
            .map(|entry| match old.iter().position(|s| s.id == entry.id) {
                Some(at) => {
                    let mut session = old.swap_remove(at);
                    session.title = visible(&entry.title);
                    session
                }
                None => Session {
                    arrows: true,
                    ..Session::new(entry.id, visible(&entry.title), tabbed)
                },
            })
            .collect();
        self.active = self
            .sessions
            .iter()
            .position(|s| s.id == list.active)
            .unwrap_or(0);
        Ok(())
    }

    fn set_state(&mut self, tab: &str, json: &str) -> Result<(), serde_json::Error> {
        match self.sessions.iter_mut().find(|s| s.id == tab) {
            Some(session) => session.set_state(json),
            None => Ok(()),
        }
    }

    fn tab(&self, index: usize, action: Action) -> Option<(Action, String)> {
        self.sessions.get(index).map(|s| (action, s.id.clone()))
    }

    fn draw(&mut self, frame: &mut Frame) {
        let area = frame.area();
        // The conversation sits on the canvas, as Theo does in the workbench.
        frame.render_widget(
            Block::new().style(Style::new().bg(palette().canvas()).fg(palette().ink)),
            area,
        );
        let referenced = !self.read_only && self
            .sessions
            .get(self.active)
            .is_some_and(|session| !session.snapshot.references.is_empty());
        let header_rows = if self.bare { 0 } else { 2 };
        let prompt_rows = if self.read_only { 0 } else { 3 };
        let card = self
            .sessions
            .get(self.active)
            .and_then(|session| session.approval_card(area.width));
        let card_rows = card.as_ref().map_or(0, |card| {
            let spare = area
                .height
                .saturating_sub(header_rows + 1 + u16::from(referenced) + prompt_rows);
            approval::rows(card.height(), spare, area.height, area.width)
        });
        let [header, body, status, references, asking, prompt] = Layout::vertical([
            Constraint::Length(header_rows),
            Constraint::Fill(1),
            Constraint::Length(1),
            Constraint::Length(u16::from(referenced)),
            Constraint::Length(card_rows),
            Constraint::Length(prompt_rows),
        ])
        .areas(area);

        if !self.bare {
            let block = Block::new()
                .borders(Borders::BOTTOM)
                .border_style(Style::new().fg(palette().line));
            let bar = block.inner(header);
            frame.render_widget(block, header);
            // The bar's last columns stay clear for the page's close button.
            if self.tabbed {
                self.draw_tabs(
                    frame,
                    Rect {
                        width: bar.width.saturating_sub(CLOSE_COLUMNS),
                        ..bar
                    },
                );
            } else if let Some(session) = self.sessions.get(self.active) {
                frame.render_widget(session.header(), bar);
            }
        }

        self.cursor = None;
        self.prompt = prompt;
        // A tab that is not on screen has no card to allow from.
        for (at, session) in self.sessions.iter_mut().enumerate() {
            if at != self.active {
                session.approval_shown = approval::Shown::default();
            }
        }
        let Some(session) = self.sessions.get_mut(self.active) else {
            return;
        };
        session.approval_elsewhere = card_rows > 0;
        if card_rows == 0 {
            session.approval_shown = approval::Shown::default();
        } else {
            session.approval_shown.draw(DRAWER_CARD);
        }
        if card_rows == 0 {
            (session.approval_scroll, session.approval_max) = (0, 0);
        }
        session.draw_body(frame.buffer_mut(), body);
        session.draw_status(frame.buffer_mut(), status);
        if let Some(card) = card.as_ref().filter(|_| card_rows > 0) {
            session.draw_approval(frame.buffer_mut(), asking, card);
        }
        if referenced {
            session.draw_references(frame.buffer_mut(), references);
        }
        if !self.read_only {
            self.cursor = Some(session.draw_prompt(frame.buffer_mut(), prompt, self.focused));
        }
    }

    /// The tab bar: Ratatui's Tabs, with a spinner on running tabs, a close
    /// mark on the active one and a trailing tab that opens another.
    fn draw_tabs(&mut self, frame: &mut Frame, area: Rect) {
        let spin = spinner();
        let mut titles: Vec<Line<'static>> = self
            .sessions
            .iter()
            .enumerate()
            .map(|(index, session)| {
                let mut spans = Vec::new();
                if session.snapshot.approval.is_some() {
                    spans.push(Span::styled("? ", Style::new().fg(palette().approval)));
                } else if session.snapshot.running {
                    spans.push(Span::styled(
                        format!("{spin} "),
                        Style::new().fg(palette().accent),
                    ));
                }
                let mut title: String = session.title.chars().take(18).collect();
                if session.title.chars().count() > 18 {
                    title.pop();
                    title.push('…');
                }
                spans.push(Span::raw(title));
                if index == self.active {
                    spans.push(Span::styled(" ×", Style::new().fg(palette().muted)));
                }
                Line::from(spans)
            })
            .collect();
        titles.push(Line::raw("+"));

        // The same walk Tabs makes: padding, title, padding, then a divider
        // between titles.
        self.hits.clear();
        self.tab_row = area.y;
        let last = titles.len() - 1;
        let mut x = area.x;
        for (index, title) in titles.iter().enumerate() {
            let start = x;
            x += title.width() as u16 + 2;
            if index == last {
                self.hits.push((start, x, Hit::New));
            } else if index == self.active {
                self.hits.push((start, x - 2, Hit::Select(index)));
                self.hits.push((x - 2, x, Hit::Close(index)));
            } else {
                self.hits.push((start, x, Hit::Select(index)));
            }
            x += 1;
        }

        frame.render_widget(
            Tabs::new(titles)
                .select(self.active)
                .style(Style::new().fg(palette().muted))
                .highlight_style(
                    Style::new()
                        .fg(palette().bright)
                        .add_modifier(Modifier::BOLD),
                )
                .divider(Span::styled("│", Style::new().fg(palette().line)))
                .padding(" ", " "),
            area,
        );
    }

    /// Tab keys first, then the active session's.
    fn key(&mut self, event: KeyEvent) -> (bool, Option<(Action, String)>) {
        self.typed_at = now();
        let count = self.sessions.len();
        if count == 0 {
            return (false, None);
        }
        if self.tabbed && event.ctrl {
            let action = match event.code {
                KeyCode::Char('t') => self.tab(self.active, Action::NewTab),
                KeyCode::Char('w') => self.tab(self.active, Action::CloseTab),
                KeyCode::Char(c @ '1'..='9') => {
                    self.tab(c as usize - '1' as usize, Action::SelectTab)
                }
                KeyCode::Char('[') => {
                    self.tab((self.active + count - 1) % count, Action::SelectTab)
                }
                KeyCode::Char(']') => self.tab((self.active + 1) % count, Action::SelectTab),
                _ => None,
            };
            if action.is_some() {
                return (true, action);
            }
        }
        let session = &mut self.sessions[self.active];
        let (handled, action) = session.key(event);
        (handled, action.map(|action| (action, session.id.clone())))
    }

    /// A Command chord, which is only ever the active session's prompt's.
    fn command(&mut self, event: KeyEvent) -> (bool, Option<(Action, String)>) {
        let active = self.active;
        let Some(session) = self.sessions.get_mut(active) else {
            return (false, None);
        };
        let (handled, action) = session.command(event.code, event.shift);
        if handled {
            self.typed_at = now();
        }
        let id = self.sessions[active].id.clone();
        (handled, action.map(|action| (action, id)))
    }

    /// A press at CSS pixels from the terminal's top left.
    /// The cell under a point in CSS pixels from the terminal's top left.
    fn cell_at(&self, x: f64, y: f64) -> Option<Position> {
        let (width, height) = self.cell.get();
        if width <= 0.0 || height <= 0.0 || x < 0.0 || y < 0.0 {
            return None;
        }
        Some(Position::new(
            (x / f64::from(width)) as u16,
            (y / f64::from(height)) as u16,
        ))
    }

    /// The tab bar target under a point, if any.
    fn hit_at(&self, x: f64, y: f64) -> Option<Hit> {
        let cell = self.cell_at(x, y)?;
        if !self.tabbed || cell.y != self.tab_row {
            return None;
        }
        self.hits
            .iter()
            .find(|(start, end, _)| (*start..*end).contains(&cell.x))
            .map(|(_, _, hit)| *hit)
    }

    /// The active session's tool row under a point that a click opens.
    fn link_at(&self, x: f64, y: f64) -> Option<&Open> {
        let cell = self.cell_at(x, y)?;
        self.sessions.get(self.active)?.link_at(cell)
    }

    /// The CSS cursor for a point: a pointer over the tab bar's targets and
    /// the rows that open a file, a text cursor over the prompt, and the
    /// arrow everywhere else.
    fn cursor_at(&self, x: f64, y: f64) -> &'static str {
        if self.hit_at(x, y).is_some() || self.link_at(x, y).is_some() {
            "pointer"
        } else if self
            .cell_at(x, y)
            .is_some_and(|cell| self.prompt.contains(cell))
        {
            "text"
        } else {
            "default"
        }
    }

    fn click(&self, x: f64, y: f64) -> Option<(Action, String)> {
        if let Some(open) = self.link_at(x, y) {
            return self.tab(self.active, Action::Open(open.clone()));
        }
        match self.hit_at(x, y)? {
            Hit::Select(index) => self.tab(index, Action::SelectTab),
            Hit::Close(index) => self.tab(index, Action::CloseTab),
            Hit::New => self.tab(self.active, Action::NewTab),
        }
    }
}

/// How a view's own text caret is drawn: the overlay element's inline style, and where the
/// hidden input field goes so an IME's candidate window opens at the caret.
struct CaretStyle {
    overlay: String,
    field: String,
}

/// What a `Screen` draws each frame: the agent terminal or the cabinet.
trait Drawn {
    /// The backend's cell size in CSS pixels, measured each frame.
    fn set_cell(&mut self, cell: (f32, f32));
    fn draw(&mut self, frame: &mut Frame);
    /// The hollow cursor: its cell, whether the view is focused, and when it
    /// last took a key. None hides it.
    fn caret(&self) -> Option<(Position, bool, f64)> {
        None
    }
    /// A view that times its own text caret (the workbench) answers here with how to draw it;
    /// the screen then paints that instead of the hollow prompt cursor.
    fn text_caret(&self, _now: f64) -> Option<CaretStyle> {
        None
    }
    /// Called after each draw, so a view can report what moved.
    fn drawn(&mut self) {}
    /// Called each frame with the grid's area before drawing. A view that
    /// returns false keeps what it last drew: the frame is neither drawn nor
    /// diffed.
    fn wants_frame(&mut self, _area: Rect) -> bool {
        true
    }
    /// The grid was rebuilt blank, so the next frame must draw everything.
    fn repaint(&mut self) {}
}

impl Drawn for App {
    fn set_cell(&mut self, cell: (f32, f32)) {
        self.cell.set(cell);
    }
    fn draw(&mut self, frame: &mut Frame) {
        App::draw(self, frame);
        self.icons = icons_json(frame.buffer_mut());
    }
    fn caret(&self) -> Option<(Position, bool, f64)> {
        self.cursor.map(|at| (at, self.focused, self.typed_at))
    }
    fn drawn(&mut self) {
        if self.sent_icons.as_ref() == Some(&self.icons) {
            return;
        }
        if let Some(on_icons) = &self.on_icons {
            let _ = on_icons.call1(&JsValue::NULL, &JsValue::from_str(&self.icons));
        }
        self.sent_icons = Some(self.icons.clone());
    }
}

/// The pass after a frame: every icon it placed as the page's icon layer reads it, where it is,
/// what it is and the colour of the glyph it stands for, with its cells blanked.
fn icons_json(buf: &mut Buffer) -> String {
    let icons: Vec<serde_json::Value> = take_icons(buf)
        .into_iter()
        .map(|placed| {
            let ink = match buf[(placed.x, placed.y)].fg {
                Color::Rgb(r, g, b) => Some(format!("#{r:02x}{g:02x}{b:02x}")),
                _ => None,
            };
            json!({ "x": placed.x, "y": placed.y, "icon": placed.icon, "ink": ink })
        })
        .collect();
    serde_json::Value::from(icons).to_string()
}

/// Starts `navigator.clipboard.writeText`; an error is why it could not start.
fn clipboard_write(text: &str) -> Result<js_sys::Promise, String> {
    let none = || "this browser has no clipboard here".to_owned();
    let window = web_sys::window().ok_or_else(none)?;
    let clipboard = js_sys::Reflect::get(&window.navigator(), &"clipboard".into())
        .ok()
        .filter(|c| !c.is_undefined() && !c.is_null())
        .ok_or_else(none)?;
    let write: js_sys::Function = js_sys::Reflect::get(&clipboard, &"writeText".into())
        .ok()
        .and_then(|f| f.dyn_into().ok())
        .ok_or_else(none)?;
    write
        .call1(&clipboard, &JsValue::from_str(text))
        .map_err(|error| clipboard_reason(&error))?
        .dyn_into::<js_sys::Promise>()
        .map_err(|_| none())
}

/// The words for a clipboard failure: the error's message, or a plain refusal.
fn clipboard_reason(error: &JsValue) -> String {
    let message = error.as_string().or_else(|| {
        js_sys::Reflect::get(error, &"message".into())
            .ok()
            .and_then(|m| m.as_string())
    });
    match message.filter(|m| !m.is_empty()) {
        Some(message) => escaped(&message),
        None => "the browser refused the clipboard".to_owned(),
    }
}

/// The mounted terminal. React calls these from its own event handlers.
#[wasm_bindgen]
pub struct TerminalHandle {
    frames: Rc<FrameLoop>,
    app: Rc<RefCell<App>>,
    cell: Rc<Cell<(f32, f32)>>,
    on_action: js_sys::Function,
}

#[wasm_bindgen]
impl TerminalHandle {
    /// Pauses animation frames while hidden so off-screen terminals do not poll layout.
    pub fn set_visible(&self, visible: bool) {
        self.frames.set_visible(visible);
    }

    /// The measured cell in CSS pixels as JSON `{width, height}`, once a frame has measured it.
    pub fn cell_size(&self) -> Option<String> {
        let (width, height) = self.cell.get();
        (width > 0.0 && height > 0.0).then(|| json!({ "width": width, "height": height }).to_string())
    }

    fn emit(&self, action: Option<(Action, String)>) {
        if let Some((action, tab)) = action {
            if let Action::Clipboard { text, cut } = action {
                self.write_clipboard(tab, text, cut);
                return;
            }
            let _ = self
                .on_action
                .call1(&JsValue::NULL, &JsValue::from_str(&action.to_json(&tab)));
        }
    }

    /// Writes to the browser's clipboard and tells the session how it went.
    fn write_clipboard(&self, tab: String, text: String, cut: bool) {
        let settle = |app: &Rc<RefCell<App>>, tab: &str, text: &str, refusal: Option<&str>| {
            let mut app = app.borrow_mut();
            if let Some(session) = app.sessions.iter_mut().find(|s| s.id == tab) {
                session.clipboard_done(text, cut, refusal);
            }
        };
        match clipboard_write(&text) {
            Err(reason) => settle(&self.app, &tab, &text, Some(&reason)),
            Ok(promise) => {
                let (app, tab_ok, text_ok) = (self.app.clone(), tab.clone(), text.clone());
                let taken = Closure::once(move |_: JsValue| {
                    let mut app = app.borrow_mut();
                    if let Some(session) = app.sessions.iter_mut().find(|s| s.id == tab_ok) {
                        session.clipboard_done(&text_ok, cut, None);
                    }
                });
                let app = self.app.clone();
                let refused = Closure::once(move |error: JsValue| {
                    let reason = clipboard_reason(&error);
                    let mut app = app.borrow_mut();
                    if let Some(session) = app.sessions.iter_mut().find(|s| s.id == tab) {
                        session.clipboard_done(&text, cut, Some(&reason));
                    }
                });
                let _ = promise.then2(&taken, &refused);
                taken.forget();
                refused.forget();
            }
        }
    }

    /// Replaces the tabs with React's list (JSON `{tabs: [{id, title}], active}`).
    pub fn set_tabs(&self, json: &str) -> Result<(), JsValue> {
        self.app
            .borrow_mut()
            .set_tabs(json)
            .map_err(|error| JsValue::from_str(&error.to_string()))
    }

    /// Replaces a tab's transcript with React's latest snapshot (JSON).
    pub fn set_state(&self, tab: &str, json: &str) -> Result<(), JsValue> {
        self.app
            .borrow_mut()
            .set_state(tab, json)
            .map_err(|error| JsValue::from_str(&error.to_string()))
    }

    /// Draw the transcript without a prompt or input cursor.
    pub fn set_read_only(&self, read_only: bool) {
        self.app.borrow_mut().read_only = read_only;
    }

    /// Draw no header bar, for a host whose own header already names the work.
    pub fn set_bare(&self, bare: bool) {
        self.app.borrow_mut().bare = bare;
    }

    /// Handles a keydown; true when the terminal used it.
    pub fn key(&self, event: KeyboardEvent) -> bool {
        // The borrow ends before React hears the action, which may set state.
        // A Command chord never types: the prompt takes the few it knows, the browser the rest.
        let command = event.meta_key();
        let (handled, action) = if command {
            self.app.borrow_mut().command(event.into())
        } else {
            self.app.borrow_mut().key(event.into())
        };
        self.emit(action);
        handled
    }

    /// Handles a press at CSS pixels from the terminal's top left.
    pub fn click(&self, x: f64, y: f64) {
        let action = self.app.borrow().click(x, y);
        self.emit(action);
    }

    /// The CSS cursor for a point in CSS pixels from the terminal's top left.
    pub fn cursor(&self, x: f64, y: f64) -> String {
        self.app.borrow().cursor_at(x, y).to_owned()
    }

    pub fn paste(&self, text: &str) {
        let mut app = self.app.borrow_mut();
        app.typed_at = now();
        let active = app.active;
        if let Some(session) = app.sessions.get_mut(active) {
            session.paste(text);
        }
    }

    /// Scrolls the transcript; positive is towards newer output.
    pub fn scroll(&self, lines: i32) {
        let mut app = self.app.borrow_mut();
        let active = app.active;
        if let Some(session) = app.sessions.get_mut(active) {
            session.scroll_back = if lines < 0 {
                session.scroll_back + lines.unsigned_abs() as usize
            } else {
                session.scroll_back.saturating_sub(lines as usize)
            };
        }
    }

    pub fn set_focused(&self, focused: bool) {
        let mut app = self.app.borrow_mut();
        app.focused = focused;
        app.typed_at = now();
    }
}

/// The Ratatui terminal on the backend's grid, kept the grid's size.
struct Screen<B: Backend + CellSized = DomBackend> {
    terminal: Terminal<B>,
    parent: web_sys::Element,
    window: web_sys::Window,
    /// The parent's size in cells at the last frame.
    measured: (u16, u16),
    /// Set whenever the parent box, window, or visibility changes so layout is measured only when needed.
    size_dirty: Rc<Cell<bool>>,
    resize_observer: Option<web_sys::ResizeObserver>,
    _on_parent_resize: Option<Closure<dyn FnMut()>>,
    /// Set by the window's resize event, on which the backend rebuilds its grid blank.
    rebuilt: Rc<Cell<bool>>,
    _on_resize: Closure<dyn FnMut()>,
    /// A hollow block over the prompt's cursor cell. Ratzilla's cursors are
    /// a filled block or an underline, neither blinking, so the screen draws
    /// its own on top of the grid.
    cursor: web_sys::Element,
    cursor_style: String,
    /// The hidden input field beside the grid, found once by its label; it follows the caret.
    field: Option<web_sys::HtmlElement>,
    field_label: String,
    field_style: String,
}

impl Screen<DomBackend> {
    fn new(parent_id: &str) -> Result<Self, JsValue> {
        let error = |e: &dyn std::fmt::Display| JsValue::from_str(&e.to_string());
        let backend = DomBackend::new_by_id(parent_id).map_err(|e| error(&e))?;
        Self::with_backend(parent_id, backend)
    }

    /// A screen whose hidden input field, beside the grid, is the textarea labelled `label`.
    fn with_field(parent_id: &str, label: &str) -> Result<Self, JsValue> {
        let mut screen = Self::new(parent_id)?;
        screen.field_label = label.to_owned();
        Ok(screen)
    }
}

impl Screen<row_backend::RowDomBackend> {
    /// Run-length-encoded DOM backend for large interactive workspaces: keeps
    /// the exact `<pre><span>` grid contract with ~30x fewer DOM nodes and zero
    /// HTML re-parsing on updates.
    fn new_fast(parent_id: &str) -> Result<Self, JsValue> {
        let backend = row_backend::RowDomBackend::new_by_id(parent_id)?;
        Self::with_backend(parent_id, backend)
    }
}

impl<B: Backend + CellSized> Screen<B> {
    fn with_backend(parent_id: &str, backend: B) -> Result<Self, JsValue> {
        let error = |e: &dyn std::fmt::Display| JsValue::from_str(&e.to_string());
        let window = web_sys::window().ok_or("no window")?;
        let document = window.document().ok_or("no document")?;
        let parent = document
            .get_element_by_id(parent_id)
            .ok_or("no terminal element")?;
        let cursor = document.create_element("div")?;
        cursor.set_attribute("aria-hidden", "true")?;
        let terminal = Terminal::with_options(
            backend,
            TerminalOptions {
                viewport: Viewport::Fixed(Rect::default()),
            },
        )
        .map_err(|e| error(&e))?;
        let rebuilt = Rc::new(Cell::new(true));
        let size_dirty = Rc::new(Cell::new(true));
        let flag = rebuilt.clone();
        let window_size_flag = size_dirty.clone();
        let on_resize = Closure::<dyn FnMut()>::new(move || {
            flag.set(true);
            window_size_flag.set(true);
        });
        window.add_event_listener_with_callback("resize", on_resize.as_ref().unchecked_ref())?;
        let parent_size_flag = size_dirty.clone();
        let on_parent_resize = Closure::<dyn FnMut()>::new(move || parent_size_flag.set(true));
        let resize_observer =
            web_sys::ResizeObserver::new(on_parent_resize.as_ref().unchecked_ref()).ok();
        if let Some(observer) = &resize_observer {
            observer.observe(&parent);
        }
        Ok(Self {
            terminal,
            parent,
            window,
            measured: (0, 0),
            size_dirty,
            resize_observer,
            _on_parent_resize: Some(on_parent_resize),
            rebuilt,
            _on_resize: on_resize,
            cursor,
            cursor_style: String::new(),
            field: None,
            field_label: format!(
                "{} input",
                theorem_workbench_core::panels::WORKBENCH_LABEL
            ),
            field_style: String::new(),
        })
    }

    fn send_resize(&self) {
        if let Ok(event) = Event::new("resize") {
            let _ = self.window.dispatch_event(&event);
        }
    }

    fn frame<D: Drawn>(&mut self, app: &mut D) -> Result<(), B::Error> {
        let (cell_w, cell_h) = self.terminal.backend().cell_size_css_px();
        // Only force a DOM layout measurement when the parent box or window actually resized
        // (or before the first non-zero measurement). Polling getBoundingClientRect every 16ms
        // forces synchronous full-document style/layout recalculation on every animation frame.
        if self.size_dirty.replace(false) || self.measured.0 == 0 || self.measured.1 == 0 {
            let rect = self.parent.get_bounding_client_rect();
            let measured = (
                (rect.width() / f64::from(cell_w)) as u16,
                (rect.height() / f64::from(cell_h)) as u16,
            );
            // A closed drawer is display: none; nothing to draw until it opens.
            if measured.0 == 0 || measured.1 == 0 {
                self.measured = measured;
                return Ok(());
            }
            if measured != self.measured {
                self.measured = measured;
                // The drawer resized without the window; the backend only
                // rebuilds its grid on the window's resize event.
                self.send_resize();
            }
        }
        if self.rebuilt.replace(false) {
            // An empty draw lets the backend rebuild and measure its grid;
            // the viewport then takes that size and the next draw is whole.
            self.terminal.resize(Rect::default())?;
            // It re-measures only a grid already on the page, and the first
            // was measured while the closed drawer had no size, so a first
            // build is drawn twice.
            if !self.parent.has_child_nodes() {
                self.terminal.draw(|_| {})?;
                self.send_resize();
                self.rebuilt.set(false);
            }
            self.terminal.draw(|_| {})?;
            let size = self.terminal.backend_mut().window_size()?.columns_rows;
            self.terminal
                .resize(Rect::new(0, 0, size.width, size.height))?;
            app.repaint();
        }
        // A rebuild can remeasure the loaded font. The view, hit testing and
        // overlay caret must use those new metrics in this same frame.
        let cell = self.terminal.backend().cell_size_css_px();
        app.set_cell(cell);
        let area = self.terminal.get_frame().area();
        if area.width > 0 && area.height > 0 && app.wants_frame(area) {
            self.terminal.draw(|frame| app.draw(frame))?;
            app.drawn();
        }
        self.place_cursor(app, cell);
        Ok(())
    }

    /// Moves the hollow cursor to the prompt: blinking while focused, solid
    /// for a beat after each key, steady and dim while unfocused.
    fn place_cursor<D: Drawn>(&mut self, app: &D, cell: (f32, f32)) {
        // A rebuild empties the parent, cursor included.
        if !self.cursor.is_connected() {
            let _ = self.parent.append_child(&self.cursor);
        }
        if let Some(caret) = app.text_caret(now()) {
            if caret.overlay != self.cursor_style {
                let _ = self.cursor.set_attribute("style", &caret.overlay);
                self.cursor_style = caret.overlay;
            }
            self.place_field(&caret.field);
            return;
        }
        let style = match app.caret() {
            Some((at, focused, typed_at)) => {
                let lit = !focused || (((now() - typed_at) / BLINK_MS) as u64).is_multiple_of(2);
                let color = match (lit, focused) {
                    (false, _) => "transparent".to_owned(),
                    (true, true) => palette().sage.to_string(),
                    (true, false) => palette().idle.to_string(),
                };
                let (width, height) = cell;
                format!(
                    "position:absolute;pointer-events:none;box-sizing:border-box;\
                     border:1px solid {color};left:{}px;top:{}px;width:{width}px;height:{height}px",
                    f32::from(at.x) * width,
                    f32::from(at.y) * height,
                )
            }
            None => "display:none".to_owned(),
        };
        if style != self.cursor_style {
            let _ = self.cursor.set_attribute("style", &style);
            self.cursor_style = style;
        }
    }
}

impl<B: Backend + CellSized> Screen<B> {
    /// Moves the hidden input field to the caret's cell.
    fn place_field(&mut self, style: &str) {
        if style == self.field_style {
            return;
        }
        if self.field.is_none() {
            self.field = self
                .parent
                .parent_element()
                .and_then(|wrapper| {
                    wrapper
                        .query_selector(&format!(
                            "textarea[aria-label='{}']",
                            self.field_label.replace('\'', "\\'")
                        ))
                        .ok()
                        .flatten()
                })
                .and_then(|element| element.dyn_into::<web_sys::HtmlElement>().ok());
        }
        if let Some(field) = &self.field {
            let _ = field.set_attribute("style", style);
            self.field_style = style.to_owned();
        }
    }
}

impl<B: Backend + CellSized> Drop for Screen<B> {
    /// The window outlives the screen; its listener must not call a freed closure.
    fn drop(&mut self) {
        if let Some(observer) = &self.resize_observer {
            observer.disconnect();
        }
        let _ = self.window.remove_event_listener_with_callback(
            "resize",
            self._on_resize.as_ref().unchecked_ref(),
        );
    }
}

/// One outstanding animation callback while the mounted surface is visible.
struct FrameLoop {
    window: web_sys::Window,
    callback: Closure<dyn FnMut()>,
    pending: Cell<Option<i32>>,
    visible: Cell<bool>,
    size_dirty: Rc<Cell<bool>>,
}

impl FrameLoop {
    fn schedule(&self) {
        if !self.visible.get() || self.pending.get().is_some() {
            return;
        }
        self.pending.set(
            self.window
                .request_animation_frame(self.callback.as_ref().unchecked_ref())
                .ok(),
        );
    }

    fn set_visible(&self, visible: bool) {
        self.visible.set(visible);
        if visible {
            self.size_dirty.set(true);
            self.schedule();
        } else if let Some(id) = self.pending.take() {
            let _ = self.window.cancel_animation_frame(id);
        }
    }
}

impl Drop for FrameLoop {
    fn drop(&mut self) {
        self.set_visible(false);
    }
}

fn run_frames<B: Backend + CellSized + 'static, D: Drawn + 'static>(
    mut screen: Screen<B>,
    app: Rc<RefCell<D>>,
) -> Rc<FrameLoop> {
    let window = screen.window.clone();
    let size_dirty = screen.size_dirty.clone();
    let frames = Rc::new_cyclic(|frames: &std::rc::Weak<FrameLoop>| {
        let weak = frames.clone();
        let callback = Closure::new(move || {
            let Some(frames) = weak.upgrade() else { return };
            frames.pending.set(None);
            if !frames.visible.get() || !screen.parent.is_connected() {
                return;
            }
            if let Err(error) = screen.frame(&mut *app.borrow_mut()) {
                web_sys::console::error_1(&JsValue::from_str(&format!("terminal: {error}")));
            }
            frames.schedule();
        });
        FrameLoop {
            window,
            callback,
            pending: Cell::new(None),
            visible: Cell::new(true),
            size_dirty,
        }
    });
    frames.schedule();
    frames
}

/// Mounts the terminal into the element with `parent_id`, which it fills and
/// which must be positioned (the cursor sits on it absolutely). `tabbed` draws
/// a tab bar; without it the terminal shows its one tab's header. Tabs come
/// from `set_tabs`. `on_action` receives each action as a JSON string, and
/// `on_icons` the icons of each frame that changed them (`icons_json`). Frames
/// run until the element leaves the page; mount once per element.
#[wasm_bindgen]
pub fn mount(
    parent_id: &str,
    tabbed: bool,
    on_action: js_sys::Function,
    on_icons: js_sys::Function,
) -> Result<TerminalHandle, JsValue> {
    let screen = Screen::new(parent_id)?;
    let mut app = App::new(tabbed);
    app.on_icons = Some(on_icons);
    let cell = app.cell.clone();
    let app = Rc::new(RefCell::new(app));
    let frames = run_frames(screen, app.clone());
    Ok(TerminalHandle {
        frames,
        app,
        cell,
        on_action,
    })
}

/// Renders one artifact preview (the worker calls this). `source_json` is a
/// `preview::Source`; `rgba` is the decoded image when there is one, empty
/// otherwise. Returns `{meta, indices}` where `indices` is the 128×84 indexed
/// raster as a byte array, so presentation is a palette lookup.
#[wasm_bindgen]
pub fn render_preview(
    source_json: &str,
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Result<JsValue, JsValue> {
    let source: preview::Source = serde_json::from_str(source_json)
        .map_err(|e| JsValue::from_str(&format!("malformed preview source: {e}")))?;
    let pixels = (!rgba.is_empty()).then_some(preview::Pixels {
        rgba,
        width,
        height,
    });
    let result = preview::render(&source, pixels.as_ref());
    let out = js_sys::Object::new();
    let meta =
        serde_json::to_string(&result.meta()).map_err(|e| JsValue::from_str(&e.to_string()))?;
    js_sys::Reflect::set(&out, &"meta".into(), &JsValue::from_str(&meta))?;
    js_sys::Reflect::set(
        &out,
        &"indices".into(),
        &js_sys::Uint8Array::from(result.raster.indices.as_slice()),
    )?;
    Ok(out.into())
}

/// The preview palette as `{id, version, colours: ["#rrggbb", …]}` in index
/// order, so the page paints a raster's indices with the colours it was
/// converted against.
#[wasm_bindgen]
pub fn preview_palette() -> String {
    let colours: Vec<String> = preview::palette::REFERENCE
        .iter()
        .map(|(_, [r, g, b])| format!("#{r:02x}{g:02x}{b:02x}"))
        .collect();
    serde_json::json!({
        "id": preview::palette::PALETTE_ID,
        "version": preview::palette::PALETTE_VERSION,
        "colours": colours,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The row's text and, for each run of one style, where it starts.
    fn fingerprint(buf: &Buffer, area: Rect) -> String {
        let mut text = String::new();
        let mut runs = Vec::new();
        let mut last = None;
        for x in area.x..area.right() {
            let cell = &buf[(x, area.y)];
            // The spinner turns with the clock; its cell is not the row's wording.
            let symbol = if x == area.x + 1 && SPINNER.contains(&cell.symbol()) {
                "*"
            } else {
                cell.symbol()
            };
            text.push_str(symbol);
            let style = (cell.fg, cell.bg, cell.modifier);
            if last != Some(style) {
                runs.push(format!(
                    "{}:{:?}/{:?}/{:?}",
                    x - area.x,
                    style.0,
                    style.1,
                    style.2
                ));
                last = Some(style);
            }
        }
        format!("{text}|{}", runs.join(" "))
    }

    fn row(session: &mut Session) -> String {
        let area = Rect::new(0, 0, 60, 1);
        let mut buf = Buffer::empty(area);
        session.draw_status(&mut buf, area);
        fingerprint(&buf, area)
    }

    fn session(json: &str) -> Session {
        let mut session = Session::new("t".into(), "T".into(), false);
        session.snapshot = serde_json::from_str(json).unwrap();
        session
    }

    #[test]
    fn wrapped_prose_keeps_its_inset_styles_and_wide_glyphs_when_scrolled() {
        let line = Line::from(vec![
            Span::styled(PROMPT, Style::new().fg(Color::Green)),
            Span::styled("alpha ", Style::new().fg(Color::White)),
            Span::styled("界界", Style::new().fg(Color::Cyan).bold()),
            Span::styled(" beta", Style::new().fg(Color::White)),
        ]);
        let area = Rect::new(0, 0, 10, 3);
        let (_, paragraph, inset) = transcript_line(&line, 1, area.width);
        assert_eq!(inset, 2);
        assert_eq!(paragraph.line_count(area.width - inset), 3);
        let mut full = Buffer::empty(area);
        draw_transcript_line(&line, 1, 0, area, &mut full);
        assert_eq!(full[(0, 0)].symbol(), "❯");
        assert_eq!(full[(2, 0)].symbol(), "a");
        assert_eq!(full[(2, 1)].symbol(), "界");
        assert_eq!(full[(4, 1)].symbol(), "界");
        assert_eq!(full[(2, 1)].fg, Color::Cyan);
        assert!(full[(2, 1)].modifier.contains(Modifier::BOLD));
        assert_eq!(full[(2, 2)].symbol(), "b");
        for y in 1..3 {
            assert_eq!(full[(0, y)].symbol(), " ");
            assert_eq!(full[(1, y)].symbol(), " ");
        }

        let shown = Rect::new(0, 0, 10, 2);
        let mut scrolled = Buffer::empty(shown);
        draw_transcript_line(&line, 1, 1, shown, &mut scrolled);
        for y in 0..2 {
            for x in 0..10 {
                assert_eq!(scrolled[(x, y)], full[(x, y + 1)]);
            }
        }
    }

    #[test]
    fn unprefixed_code_retains_ratatuis_existing_wrapping_and_styles() {
        let line = Line::from(vec![
            Span::raw("    "),
            Span::styled("let value = 123;", Style::new().fg(Color::Yellow)),
        ]);
        let area = Rect::new(0, 0, 12, 4);
        let mut expected = Buffer::empty(area);
        Paragraph::new(line.clone())
            .wrap(Wrap { trim: false })
            .render(area, &mut expected);
        let mut actual = Buffer::empty(area);
        draw_transcript_line(&line, 0, 0, area, &mut actual);
        assert_eq!(actual, expected);
    }

    #[test]
    fn a_wrapped_line_above_the_calls_keeps_their_hit_rows_in_sync() {
        let mut s = session(
            r#"{"messages":[
                {"role":"user","parts":[{"type":"text","text":"Several words that must wrap before the tool calls."}]},
                {"role":"assistant","parts":[
                {"type":"text","text":"The answer follows."},
                {"type":"unknown"},
                {"type":"text","text":""},
                {"type":"tool","name":"read","summary":"one.rs","status":"complete","id":"one","open":{"path":"one.rs"}},
                {"type":"tool","name":"read","summary":"two.rs","status":"complete","id":"two","open":{"path":"two.rs"}}
            ]}]}"#,
        );
        s.set_level(blocks::Activity::All);
        let area = Rect::new(0, 0, 26, 30);
        let mut buf = Buffer::empty(area);
        s.draw_body(&mut buf, area);
        let first = &s.blocks[0];
        let second = &s.blocks[1];
        assert!(second.line > first.line, "the calls keep their order");
        assert!(s.rows[first.line] > first.line, "the line above wrapped");
        let y = s.body.y + (s.rows[first.line] - s.top) as u16;
        let glyph = s.body.x + INDENT.len() as u16;
        assert_eq!(buf[(glyph, y)].symbol(), "✓");
        assert_eq!(
            s.link_at(Position::new(glyph, y))
                .map(|open| open.path.as_str()),
            Some("one.rs")
        );
        assert!(s.link_at(Position::new(glyph, y - 1)).is_none());
    }

    /// The ground colour of an empty classic terminal's last cell.
    fn ground() -> Color {
        let mut terminal =
            ratatui::Terminal::new(ratatui::backend::TestBackend::new(40, 12)).unwrap();
        let mut app = App::new(false);
        terminal.draw(|frame| app.draw(frame)).unwrap();
        terminal.backend().buffer()[(39, 0)].bg
    }

    /// The side terminal with one tab holding `state`.
    fn side_terminal(state: &str) -> App {
        let mut app = App::new(false);
        app.set_tabs(r#"{"tabs":[{"id":"t","title":"T"}],"active":"t"}"#)
            .unwrap();
        app.set_state("t", state).unwrap();
        app
    }

    /// One whole frame through the screen's pass, and the icons the pass handed the page.
    fn framed(app: &mut App) -> (Buffer, Vec<serde_json::Value>) {
        let mut terminal =
            ratatui::Terminal::new(ratatui::backend::TestBackend::new(64, 20)).unwrap();
        terminal.draw(|frame| Drawn::draw(app, frame)).unwrap();
        let icons = serde_json::from_str(&app.icons).unwrap();
        (terminal.backend().buffer().clone(), icons)
    }

    fn hex(color: Color) -> String {
        match color {
            Color::Rgb(r, g, b) => format!("#{r:02x}{g:02x}{b:02x}"),
            other => panic!("{other:?}"),
        }
    }

    fn cell_of(icon: &serde_json::Value) -> (u16, u16) {
        let at = |key: &str| u16::try_from(icon[key].as_u64().unwrap()).unwrap();
        (at("x"), at("y"))
    }

    const DIFF_TURN: &str = r#"{"messages":[
        {"role":"user","parts":[{"type":"text","text":"tour this"}]},
        {"role":"assistant","parts":[{"type":"tool","name":"edit_file","summary":"src/parser.rs",
         "status":"complete","id":"e1","output":{"diff":[{"k":"add","t":[{"t":"fn fields()"}]}]}}]}
    ]}"#;

    #[test]
    fn the_side_terminal_lays_the_pointer_arrow_over_each_prompt_glyph_in_the_glyphs_colour() {
        let mut app = side_terminal(DIFF_TURN);
        let (buf, icons) = framed(&mut app);
        let pointers: Vec<_> = icons.iter().filter(|i| i["icon"] == "arrowRight" && i["ink"] == hex(palette().accent).as_str()).collect();
        // The person's prompt in the transcript, at the body's first column, and the prompt line's.
        assert_eq!(pointers.len(), 2, "{icons:?}");
        let columns: Vec<u16> = pointers.iter().map(|i| cell_of(i).0).collect();
        assert_eq!(columns, vec![1, 2]);
        for icon in &pointers {
            let (x, y) = cell_of(icon);
            assert_eq!([buf[(x, y)].symbol(), buf[(x + 1, y)].symbol()], [" ", " "]);
        }
        let (x, y) = cell_of(pointers[0]);
        assert_eq!(buf[(x + 2, y)].symbol(), "t", "the words start after the icon");
        let text: String = buf.content().iter().map(|c| c.symbol()).collect();
        assert!(!text.contains('❯'), "{text}");
    }

    #[test]
    fn a_folds_mark_is_the_right_arrow_while_closed_and_the_down_arrow_once_open_in_the_quiet_ink() {
        let mut app = side_terminal(DIFF_TURN);
        let (_, icons) = framed(&mut app);
        let muted = hex(palette().muted);
        let fold = |icons: &[serde_json::Value]| -> Vec<String> {
            icons
                .iter()
                .filter(|i| i["ink"] == muted.as_str())
                .map(|i| i["icon"].as_str().unwrap().to_owned())
                .collect()
        };
        let shown = fold(&icons);
        assert_eq!(shown.len(), 1, "{icons:?}");
        // A click on the diff's header opens or closes it; its mark turns with it.
        let flipped = if shown[0] == "arrowDown" { "arrowRight" } else { "arrowDown" };
        app.sessions[0].toggle("diff:e1");
        let (_, icons) = framed(&mut app);
        assert_eq!(fold(&icons), vec![flipped.to_owned()], "{icons:?}");
    }

    #[test]
    fn a_folds_glyph_has_a_blank_cell_after_it_so_the_arrow_covers_no_text() {
        for open in [false, true] {
            let header = blocks::quiet_header("Thinking", Some("4s"), open);
            let mut extra = Line::from(blocks::diff_extra(3, 1, open));
            extra.spans.push(Span::raw("   "));
            for line in [header, extra] {
                let cells: Vec<char> = line.spans.iter().flat_map(|s| s.content.chars()).collect();
                let col = usize::from(blocks::fold_col(&line).unwrap());
                assert_eq!(cells[col], if open { '▾' } else { '▸' });
                assert_eq!(cells[col + 1], ' ');
            }
            assert_eq!(blocks::fold_icon(open), if open { Icon::ArrowDown } else { Icon::ArrowRight });
        }
    }

    #[test]
    fn the_workbenchs_theo_keeps_the_glyphs_its_page_paints_in_one_colour() {
        let mut s = session(DIFF_TURN);
        let area = Rect::new(0, 0, 64, 12);
        let mut buf = Buffer::empty(area);
        s.draw_body(&mut buf, area);
        assert!(take_icons(&mut buf).is_empty());
        let text: String = buf.content().iter().map(|c| c.symbol()).collect();
        assert!(text.contains('❯'), "{text}");
    }

    #[test]
    fn a_call_block_sits_on_the_canvas_and_keeps_only_a_diffs_own_rows() {
        let diff = Color::Rgb(0x26, 0x2f, 0x26);
        let mut out = Built::default();
        out.lines.push(Line::raw("a thought"));
        out.open_call();
        out.lines.push(Line::raw("✓ edit_file  src/parser.rs"));
        out.filled(vec![(Line::raw("+ fn fields()"), Some(diff))]);
        out.close_call();
        // A blank row sets the block apart on each side: thought, gap, row, diff row, gap.
        assert!(blank(&out.lines[1]));
        assert!(blank(&out.lines[4]));
        assert_eq!(out.lines.len(), 5);
        // No ground under the call: the diff's row is the only one painted.
        assert_eq!(out.fills, vec![(3, diff)]);
    }

    /// The built transcript's rows as text, trimmed, and the session for its styles.
    fn built(json: &str) -> (Session, Vec<String>) {
        let mut s = session(json);
        s.build(80);
        let rows = s
            .lines
            .iter()
            .map(|line| line.spans.iter().map(|span| span.content.as_ref()).collect::<String>())
            .map(|row| row.trim().to_owned())
            .collect();
        (s, rows)
    }

    #[test]
    fn a_turn_draws_its_calls_then_its_thinking_then_its_answer_each_in_the_order_it_came() {
        let (_, rows) = built(
            r#"{"messages":[{"role":"assistant","parts":[
            {"type":"reasoning","text":"first a thought"},
            {"type":"text","text":"Checking one thing."},
            {"type":"tool","name":"read_file","summary":"a.rs","status":"complete"},
            {"type":"reasoning","text":"then another"},
            {"type":"tool","name":"grep","summary":"needle","status":"complete"},
            {"type":"text","text":"Done."}
        ]}]}"#,
        );
        let at = |needle: &str| {
            rows.iter()
                .position(|row| row.contains(needle))
                .unwrap_or_else(|| panic!("{needle}: {rows:#?}"))
        };
        let order = [
            at("read_file"),
            at("grep"),
            at("first a thought"),
            at("then another"),
            at("Checking one thing."),
            at("Done."),
        ];
        assert!(order.windows(2).all(|pair| pair[0] < pair[1]), "{rows:#?}");
    }

    #[test]
    fn text_written_before_a_call_keeps_a_blank_row_from_the_answer_it_now_meets() {
        let (_, rows) = built(
            r###"{"messages":[{"role":"assistant","parts":[
            {"type":"text","text":"I'll look first."},
            {"type":"tool","name":"read_file","summary":"a.rs","status":"complete"},
            {"type":"text","text":"## Findings\n\nAll good."}
        ]}]}"###,
        );
        let said = rows.iter().position(|row| row == "I'll look first.").expect("preamble");
        assert_eq!(rows[said + 1], "", "{rows:#?}");
        assert_eq!(rows[said + 2], "## Findings", "{rows:#?}");
    }

    #[test]
    fn nothing_in_a_turn_is_italic() {
        let (s, rows) = built(
            r#"{"messages":[{"role":"assistant","parts":[
            {"type":"reasoning","text":"a quiet thought"},
            {"type":"text","text":"Some *emphasis*, and\n\n> a quote"}
        ]}]}"#,
        );
        assert!(rows.iter().any(|row| row.contains("emphasis")), "{rows:#?}");
        let italic = s
            .lines
            .iter()
            .flat_map(|line| line.spans.iter().map(move |span| line.style.patch(span.style)))
            .any(|style| style.add_modifier.contains(Modifier::ITALIC));
        assert!(!italic, "{:#?}", s.lines);
    }

    #[test]
    fn a_heading_is_gold_and_sits_on_its_section_unless_a_heading_follows() {
        let mut gold = palette();
        gold.gold = Color::Rgb(0xd6, 0xbc, 0x8a);
        PALETTE.set(gold);
        let (s, rows) = built(
            r###"{"messages":[{"role":"assistant","parts":[
            {"type":"text","text":"## A tour\n\n### 1. What it does\n\nIt draws.\n\n### 2. Next\n\n- a point"}
        ]}]}"###,
        );
        let at = |needle: &str| rows.iter().position(|row| row == needle).unwrap_or_else(|| panic!("{needle}: {rows:#?}"));
        // Stacked headings keep the blank row between them: the space above the lower one.
        assert_eq!(at("### 1. What it does"), at("## A tour") + 2, "{rows:#?}");
        // A heading sits on what follows it.
        assert_eq!(at("It draws."), at("### 1. What it does") + 1, "{rows:#?}");
        assert_eq!(at("- a point"), at("### 2. Next") + 1, "{rows:#?}");
        // and keeps the blank row above it.
        assert!(rows[at("### 2. Next") - 1].is_empty(), "{rows:#?}");
        let heading = &s.lines[at("### 2. Next")];
        let style = heading.style.patch(heading.spans[1].style);
        assert_eq!(style.fg, Some(Color::Rgb(0xd6, 0xbc, 0x8a)));
        assert!(style.add_modifier.contains(Modifier::BOLD));
        PALETTE.set(SLATE);
    }

    #[test]
    fn a_block_is_set_apart_by_one_blank_row_never_two() {
        let mut out = Built::default();
        out.open_call();
        out.lines.push(Line::raw("✓ read_file  src/parser.rs"));
        out.close_call();
        assert_eq!(out.lines.len(), 2);
        assert!(blank(&out.lines[1]));
        // The next block, or a gap, never doubles that blank row.
        out.open_call();
        out.gap();
        assert_eq!(out.lines.len(), 2);
    }

    #[test]
    fn the_call_ink_resolves_to_the_accent_when_the_page_sends_none() {
        let p: Palette = serde_json::from_str("{}").unwrap();
        assert_eq!(p.call_ink(), p.accent);
        // A page still sending a call ground is read and the ground ignored.
        let p: Palette =
            serde_json::from_str(r##"{"call":"#09201b","callInk":"#82a098"}"##).unwrap();
        assert_eq!(p.call_ink(), Color::Rgb(0x82, 0xa0, 0x98));
    }

    #[test]
    fn the_classic_terminal_sits_on_the_canvas_and_on_the_panel_ground_without_one() {
        assert_eq!(ground(), palette().bg);
        let mut laddered = palette();
        laddered.canvas = Some(Color::Rgb(0x10, 0x18, 0x20));
        PALETTE.set(laddered);
        assert_eq!(ground(), Color::Rgb(0x10, 0x18, 0x20));
    }

    #[test]
    fn a_hostile_tool_name_and_summary_are_spelled_out_in_the_approval_row_and_never_reorder_it() {
        let hostile = "\u{202e}\u{1b}[31m\u{200b}\u{7}";
        let json = serde_json::json!({
            "approval": {"tool": format!("rm{hostile}"), "summary": format!("tmp{hostile}")},
            "error": format!("bad{hostile}"),
        })
        .to_string();
        let mut s = Session::new("t".into(), "T".into(), false);
        s.set_state(&json).unwrap();
        let spelled = "\\u{202e}\\u{1b}[31m\\u{200b}\\u{7}";
        assert_eq!(
            s.snapshot.approval.as_ref().unwrap().tool,
            format!("rm{spelled}")
        );
        assert_eq!(
            s.snapshot.approval.as_ref().unwrap().summary,
            format!("tmp{spelled}")
        );
        let area = Rect::new(0, 0, 120, 1);
        let mut buf = Buffer::empty(area);
        s.draw_status(&mut buf, area);
        let shown: String = (0..120).map(|x| buf[(x, 0)].symbol()).collect();
        assert!(shown.contains(&format!("rm{spelled}")), "{shown:?}");
        assert!(
            !shown
                .chars()
                .any(|c| c.is_control() || theorem_workbench_text::visible::hidden(c)),
            "{shown:?}"
        );
    }

    fn press(s: &mut Session, code: KeyCode, ctrl: bool, shift: bool) {
        s.key(KeyEvent {
            code,
            ctrl,
            alt: false,
            shift,
        });
    }

    /// A prompt holding "hello world" with "lo wo" selected.
    fn selected_prompt() -> Session {
        let mut s = Session::new("t".into(), "T".into(), false);
        s.input.insert("hello world");
        for _ in 0..3 {
            press(&mut s, KeyCode::Left, false, false);
        }
        for _ in 0..5 {
            press(&mut s, KeyCode::Left, false, true);
        }
        assert_eq!(s.input.selected_text().as_deref(), Some("lo wo"));
        s
    }

    fn chord(s: &mut Session, c: char) -> Option<Action> {
        s.key(KeyEvent {
            code: KeyCode::Char(c),
            ctrl: true,
            alt: false,
            shift: false,
        })
        .1
    }

    #[test]
    fn command_chords_select_copy_and_cut_the_prompt_and_leave_the_rest_to_the_browser() {
        let mut s = selected_prompt();
        let (handled, action) = s.command(KeyCode::Char('c'), false);
        assert!(handled);
        assert!(
            matches!(action, Some(Action::Clipboard { ref text, cut: false }) if text == "lo wo")
        );
        let (_, action) = s.command(KeyCode::Char('x'), false);
        assert!(
            matches!(action, Some(Action::Clipboard { ref text, cut: true }) if text == "lo wo")
        );
        // The cut waits for the clipboard's answer.
        assert_eq!(s.input.value(), "hello world");
        assert!(s.command(KeyCode::Char('a'), false).0);
        assert_eq!(s.input.selected_text().as_deref(), Some("hello world"));
        assert!(s.command(KeyCode::Left, false).0);
        assert_eq!(s.input.selected_text(), None);
        assert!(s.command(KeyCode::Right, true).0);
        assert_eq!(s.input.selected_text().as_deref(), Some("hello world"));
        assert!(s.command(KeyCode::Right, false).0);
        // With nothing selected a copy is the browser's, and so is a chord the prompt does not
        // know; none of them types.
        for c in ['c', 'x', 'r', 'k', 'v'] {
            let (handled, action) = s.command(KeyCode::Char(c), false);
            assert!(!handled && action.is_none(), "{c}");
        }
        assert_eq!(s.input.value(), "hello world");
        assert!(s.command(KeyCode::Backspace, false).0);
        assert_eq!(s.input.value(), "");
    }

    #[test]
    fn copying_the_prompt_selection_sends_exactly_the_selection_and_changes_nothing() {
        let mut s = selected_prompt();
        let Some(Action::Clipboard { text, cut }) = chord(&mut s, 'c') else {
            panic!("ctrl+c with a selection is a copy");
        };
        assert_eq!((text.as_str(), cut), ("lo wo", false));
        assert_eq!(s.input.value(), "hello world");
        assert_eq!(s.input.selected_text().as_deref(), Some("lo wo"));
    }

    #[test]
    fn a_cut_the_clipboard_took_removes_the_selection() {
        let mut s = selected_prompt();
        let Some(Action::Clipboard { text, cut }) = chord(&mut s, 'x') else {
            panic!("ctrl+x with a selection is a cut");
        };
        assert!(cut);
        assert_eq!(
            s.input.value(),
            "hello world",
            "nothing goes before the answer"
        );
        s.clipboard_done(&text, cut, None);
        assert_eq!(s.input.value(), "helrld");
    }

    #[test]
    fn a_refused_cut_keeps_the_text_and_says_so() {
        let mut s = selected_prompt();
        s.clipboard_done("lo wo", true, Some("permission denied"));
        assert_eq!(s.input.value(), "hello world");
        assert_eq!(s.input.selected_text().as_deref(), Some("lo wo"));
        assert_eq!(s.notice.as_ref().unwrap().0, "Not cut: permission denied");
        s.clipboard_done("lo wo", false, Some("permission denied"));
        assert_eq!(
            s.notice.as_ref().unwrap().0,
            "Not copied: permission denied"
        );
    }

    #[test]
    fn a_cut_after_the_selection_changed_removes_nothing() {
        let mut s = selected_prompt();
        press(&mut s, KeyCode::Left, false, false);
        s.clipboard_done("lo wo", true, None);
        assert_eq!(s.input.value(), "hello world");
    }

    #[test]
    fn without_a_selection_ctrl_c_still_clears_the_prompt_and_stops_a_run() {
        let mut s = Session::new("t".into(), "T".into(), false);
        s.input.insert("hello");
        assert!(chord(&mut s, 'c').is_none());
        assert_eq!(s.input.value(), "");
        assert!(chord(&mut s, 'x').is_none());
        s.snapshot.running = true;
        assert!(matches!(chord(&mut s, 'c'), Some(Action::Cancel)));
    }

    #[test]
    fn shift_left_then_typing_replaces_in_the_prompt_and_select_all_replaces_it_all() {
        let mut s = Session::new("t".into(), "T".into(), false);
        for c in "hello".chars() {
            press(&mut s, KeyCode::Char(c), false, false);
        }
        press(&mut s, KeyCode::Left, false, true);
        press(&mut s, KeyCode::Left, false, true);
        press(&mut s, KeyCode::Char('X'), false, false);
        assert_eq!(s.input.value(), "helX");
        press(&mut s, KeyCode::Char('a'), true, false);
        press(&mut s, KeyCode::Char('y'), false, false);
        assert_eq!(s.input.value(), "y");
    }

    #[test]
    fn a_paste_replaces_the_selection_and_lands_on_one_line() {
        let mut s = Session::new("t".into(), "T".into(), false);
        for c in "hello".chars() {
            press(&mut s, KeyCode::Char(c), false, false);
        }
        press(&mut s, KeyCode::Char('a'), true, false);
        s.paste("a\nb");
        assert_eq!(s.input.value(), "a b");
    }

    #[test]
    fn a_notice_with_hostile_characters_is_spelled_out() {
        let mut s = Session::new("t".into(), "T".into(), false);
        s.notify("saved \u{202e}name\u{7}");
        assert_eq!(s.notice.as_ref().unwrap().0, "saved \\u{202e}name\\u{7}");
    }

    // The status row as the plain terminal drew it before `hint_in_footer`
    // existed; the spinner cell is masked.
    const GOLDEN_IDLE: &str =
        "                                                            |0:Reset/Reset/NONE";
    const GOLDEN_ACTIVITY: &str = " * reading src/panel.rs           enter sends · ctrl+c stop |0:Rgb(138, 168, 160)/Reset/NONE 3:Rgb(143, 152, 160)/Reset/NONE 23:Reset/Reset/NONE 34:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_WORKING: &str = " * working                        enter sends · ctrl+c stop |0:Rgb(138, 168, 160)/Reset/NONE 3:Rgb(143, 152, 160)/Reset/NONE 10:Reset/Reset/NONE 34:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_APPROVAL: &str = " ? edit_file needs approval · enlarge to read it     n deny |0:Rgb(214, 188, 138)/Reset/BOLD 3:Rgb(228, 234, 238)/Reset/NONE 28:Rgb(143, 152, 160)/Reset/NONE 48:Reset/Reset/NONE 53:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_BRANCH: &str = "                                    branch 2 of 3 · alt+[ ] |0:Reset/Reset/NONE 36:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_OUTPUT: &str = "                                         ctrl+o show output |0:Reset/Reset/NONE 41:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_SCROLLED: &str = "                                            ↓ 4 more · pgdn |0:Reset/Reset/NONE 44:Rgb(143, 152, 160)/Reset/NONE";
    const GOLDEN_NOTICE: &str = " copied                                                     |0:Rgb(138, 168, 160)/Reset/NONE";

    #[test]
    fn the_plain_terminal_draws_its_status_row_as_before() {
        let cases = [
            ("{}", GOLDEN_IDLE),
            (
                r#"{"running":true,"activity":"reading src/panel.rs"}"#,
                GOLDEN_ACTIVITY,
            ),
            (r#"{"running":true}"#, GOLDEN_WORKING),
            (
                r#"{"approval":{"tool":"edit_file","summary":"Write src/panel.rs"}}"#,
                GOLDEN_APPROVAL,
            ),
            (r#"{"branches":{"position":2,"total":3}}"#, GOLDEN_BRANCH),
        ];
        for (json, golden) in cases {
            assert!(!session(json).hint_in_footer);
            assert_eq!(row(&mut session(json)), golden, "{json}");
        }
        let mut s = session("{}");
        s.has_output = true;
        assert_eq!(row(&mut s), GOLDEN_OUTPUT);
        let mut s = session("{}");
        s.scroll_back = 4;
        assert_eq!(row(&mut s), GOLDEN_SCROLLED);
        let mut s = session("{}");
        s.notify("copied");
        assert_eq!(row(&mut s), GOLDEN_NOTICE);
    }

    #[test]
    fn the_drawer_reads_a_program_in_its_card_and_the_status_row_offers_no_allow() {
        let code = (1..=40)
            .map(|n| format!("step_{n:02}()"))
            .collect::<Vec<_>>()
            .join("\n");
        let state = serde_json::json!({
            "approval": {"tool": "python.run", "summary": "Run a program",
                         "args": serde_json::json!({ "code": code }).to_string()},
        })
        .to_string();
        let mut app = App::new(false);
        app.sessions
            .push(Session::new("t".into(), "T".into(), false));
        app.sessions[0].set_state(&state).unwrap();
        let shown = |app: &mut App, width, height| {
            let mut terminal =
                ratatui::Terminal::new(ratatui::backend::TestBackend::new(width, height)).unwrap();
            terminal.draw(|frame| app.draw(frame)).unwrap();
            let buf = terminal.backend().buffer().clone();
            (0..height)
                .map(|y| {
                    (0..width)
                        .map(|x| buf[(x, y)].symbol().to_owned())
                        .collect::<String>()
                })
                .collect::<Vec<_>>()
                .join("\n")
        };
        let drawn = shown(&mut app, 70, 24);
        for part in [
            "python.run needs your approval",
            "Run a program",
            "step_01()",
            "step_02()",
        ] {
            assert!(drawn.lines().any(|l| l.contains(part)), "{part}\n{drawn}");
        }
        assert!(drawn.contains("y allow \u{b7} n deny"), "{drawn}");
        assert!(!drawn.contains("step_40()"), "{drawn}");
        let alt = |app: &mut App, code| {
            app.sessions[0].key(KeyEvent {
                code,
                ctrl: false,
                alt: true,
                shift: false,
            })
        };
        for _ in 0..8 {
            alt(&mut app, KeyCode::PageDown);
        }
        let end = shown(&mut app, 70, 24);
        assert!(end.contains("step_40()"), "{end}");
        assert!(end.contains("y allow \u{b7} n deny"), "{end}");
        let plain = |app: &mut App, c| app.sessions[0].key(press_of(KeyCode::Char(c))).1;
        // A card only just drawn takes no `y`.
        let mut fresh = App::new(false);
        fresh
            .sessions
            .push(Session::new("t".into(), "T".into(), false));
        fresh.sessions[0].set_state(&state).unwrap();
        assert!(plain(&mut fresh, 'y').is_none(), "not drawn");
        let _ = shown(&mut fresh, 70, 24);
        assert!(plain(&mut fresh, 'y').is_none(), "only just drawn");
        approval::wait(approval::SETTLE_MS);
        assert!(matches!(
            plain(&mut fresh, 'y'),
            Some(Action::Approve(true))
        ));
        // What is asked changes between frames: the new card starts over.
        fresh.sessions[0]
            .set_state(&state.replace("Run a program", "Run another program"))
            .unwrap();
        assert!(plain(&mut fresh, 'y').is_none(), "replaced");
        let _ = shown(&mut fresh, 70, 24);
        assert!(plain(&mut fresh, 'y').is_none(), "replaced, just drawn");
        approval::wait(approval::SETTLE_MS);
        assert!(matches!(
            plain(&mut fresh, 'y'),
            Some(Action::Approve(true))
        ));
        // So does another approval that asks exactly the same.
        for id in ["ap-1", "ap-2"] {
            let mut same: serde_json::Value = serde_json::from_str(&state).unwrap();
            same["approval"]["id"] = id.into();
            fresh.sessions[0].set_state(&same.to_string()).unwrap();
            let _ = shown(&mut fresh, 70, 24);
            assert!(plain(&mut fresh, 'y').is_none(), "{id}");
            approval::wait(approval::SETTLE_MS);
            assert!(plain(&mut fresh, 'y').is_some(), "{id}");
        }
        // A tab that went off screen has no card until it is drawn again.
        fresh
            .sessions
            .push(Session::new("u".into(), "U".into(), false));
        fresh.active = 1;
        let _ = shown(&mut fresh, 70, 24);
        fresh.active = 0;
        assert!(plain(&mut fresh, 'y').is_none(), "back before a frame");

        approval::wait(approval::SETTLE_MS);
        assert!(matches!(plain(&mut app, 'y'), Some(Action::Approve(true))));

        // Too short for a card: the status row says so, and only n answers.
        let small = shown(&mut app, 70, 7);
        assert!(small.contains("enlarge to read it"), "{small}");
        assert!(!small.contains("allow"), "{small}");
        assert!(plain(&mut app, 'y').is_none());
        assert!(matches!(plain(&mut app, 'n'), Some(Action::Approve(false))));
    }

    fn press_of(code: KeyCode) -> KeyEvent {
        KeyEvent {
            code,
            ctrl: false,
            alt: false,
            shift: false,
        }
    }

    fn drawer_frame(app: &mut App, width: u16, height: u16) -> String {
        let mut terminal =
            ratatui::Terminal::new(ratatui::backend::TestBackend::new(width, height)).unwrap();
        terminal.draw(|frame| app.draw(frame)).unwrap();
        let buf = terminal.backend().buffer().clone();
        (0..height)
            .map(|y| {
                (0..width)
                    .map(|x| buf[(x, y)].symbol().to_owned())
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn the_drawer_drops_wrap_points_only_in_the_summary() {
        let long = "a".repeat(40);
        let state = serde_json::json!({
            "approval": {
                "id": "ap-wrap",
                "tool": format!("{long}\u{200b}t"),
                "summary": format!("Open {long}\u{200b}bbbb x\u{200b}y"),
                "args": serde_json::json!({ "command": format!("{long}\u{200b}arg") }).to_string(),
            },
        })
        .to_string();
        let mut app = App::new(false);
        app.sessions
            .push(Session::new("t".into(), "T".into(), false));
        app.sessions[0].set_state(&state).unwrap();
        let drawn = drawer_frame(&mut app, 90, 20);
        assert!(
            drawn.contains(&format!("Open {long}bbbb x\\u{{200b}}y")),
            "{drawn}"
        );
        assert!(drawn.contains(&format!("{long}\\u{{200b}}t")), "{drawn}");
        assert!(drawn.contains(&format!("{long}\\u{{200b}}arg")), "{drawn}");
    }

    #[test]
    fn a_deny_only_approval_in_the_drawer_offers_no_allow_and_y_says_why() {
        let state = serde_json::json!({
            "approval": {
                "id": "ap-deny",
                "tool": "shell",
                "summary": "Delete build artifacts",
                "denyOnly": true,
            },
        })
        .to_string();
        let mut app = App::new(false);
        app.sessions
            .push(Session::new("t".into(), "T".into(), false));
        app.sessions[0].set_state(&state).unwrap();
        let drawn = drawer_frame(&mut app, 70, 20);
        assert!(!drawn.contains("y allow"), "{drawn}");
        assert!(drawn.contains("n deny \u{b7} deny only"), "{drawn}");
        approval::wait(approval::SETTLE_MS);
        let (_, action) = app.sessions[0].key(press_of(KeyCode::Char('y')));
        assert!(action.is_none(), "deny-only must never allow");
        assert!(app.sessions[0].input.value().is_empty(), "y not typed");
        let after = drawer_frame(&mut app, 70, 20);
        assert!(after.contains("cannot be allowed"), "{after}");
        let (_, deny) = app.sessions[0].key(press_of(KeyCode::Char('n')));
        assert!(matches!(deny, Some(Action::Approve(false))));
    }

    #[test]
    fn a_failed_receipt_reads_failed() {
        let text: String = receipt_line("Write notes.txt", "failed")
            .spans
            .iter()
            .map(|span| span.content.as_ref())
            .collect();
        assert!(text.contains("✗ Failed: Write notes.txt"), "{text}");
        assert!(!text.contains("answer failed"), "{text}");
    }

    #[test]
    fn ordinary_text_keeps_braille_arabic_and_mongolian_while_drawer_approvals_spell_them_out() {
        let chart = "chart \u{2800}\u{28ff}";
        let arabic = "a\u{6dd}b";
        let mongolian = "m\u{180b}n";
        let sample = format!("{chart} {arabic} {mongolian}");
        let state = serde_json::json!({
            "messages": [
                {
                    "role": "assistant",
                    "parts": [
                        {"type": "text", "text": format!("msg {arabic} {mongolian}")},
                        {
                            "type": "tool",
                            "name": "plot",
                            "summary": "draw",
                            "status": "complete",
                            "output": {"lines": [[{"t": chart}]]}
                        }
                    ]
                }
            ],
            "approval": {
                "id": "ap-strict",
                "tool": format!("run\u{2800}sh"),
                "summary": format!("Ask {sample}"),
                "args": serde_json::json!({ "command": format!("echo {sample}") }).to_string(),
            },
        })
        .to_string();
        let mut app = App::new(false);
        let mut s = Session::new("t".into(), "T".into(), false);
        s.expanded = true;
        s.set_state(&state).unwrap();
        app.sessions.push(s);

        // Positive control: message and tool output keep U+2800, U+06DD and U+180B unchanged.
        let drawn = drawer_frame(&mut app, 110, 24);
        let transcript: String = drawn
            .lines()
            .filter(|line| !line.contains('\u{258E}'))
            .collect::<Vec<_>>()
            .join("\n");
        let card: String = drawn
            .lines()
            .filter(|line| line.contains('\u{258E}'))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(transcript.contains(chart), "{transcript}");
        assert!(transcript.contains(arabic), "{transcript}");
        assert!(transcript.contains(mongolian), "{transcript}");
        assert!(!transcript.contains("\\u{2800}"), "{transcript}");
        assert!(!transcript.contains("\\u{6dd}"), "{transcript}");
        assert!(!transcript.contains("\\u{180b}"), "{transcript}");

        // Strict approval rule: tool, summary and args spell them out once, leaving U+28FF intact.
        let spelled = "chart \\u{2800}\u{28ff} a\\u{6dd}b m\\u{180b}n";
        assert!(
            card.contains("run\\u{2800}sh needs your approval"),
            "{card}"
        );
        assert!(card.contains(&format!("Ask {spelled}")), "{card}");
        assert!(card.contains(&format!("$ echo {spelled}")), "{card}");
        assert!(!card.contains('\u{2800}'), "{card}");
        assert!(!card.contains('\u{6dd}'), "{card}");
        assert!(!card.contains('\u{180b}'), "{card}");
        assert!(!card.contains("\\\\u{"), "never double-escaped:\n{card}");
    }

    #[test]
    fn waiting_approval_row_and_receipt_in_drawer_use_approval_rule_while_normal_calls_do_not() {
        let long = "a".repeat(40);
        let state = serde_json::json!({
            "messages": [
                {
                    "role": "assistant",
                    "parts": [
                        {
                            "type": "tool",
                            "name": "plot\u{2800}",
                            "summary": "normal a\u{a0}b \u{2800}\u{28ff}",
                            "status": "complete"
                        },
                        {
                            "type": "receipt",
                            "text": "Done \u{2800}a\u{a0}b /\u{200d}/",
                            "outcome": "approved",
                            "approval": "ap-0"
                        },
                        {
                            "type": "tool",
                            "name": "run\u{2800}\u{a0}sh",
                            "summary": "rm \u{2800}/\u{200d}/ a\u{a0}b",
                            "status": "approval"
                        }
                    ]
                }
            ],
            "approval": {
                "id": "ap-1",
                "tool": "run\u{2800}\u{a0}sh",
                "summary": format!("{long}\u{200b}\nkeep \u{1F468}\u{200D}\u{1F469}"),
                "args": serde_json::json!({ "command": "rm /\u{200d}/" }).to_string(),
            },
        })
        .to_string();
        let mut app = App::new(false);
        let mut s = Session::new("t".into(), "T".into(), false);
        s.set_state(&state).unwrap();
        app.sessions.push(s);

        let drawn = drawer_frame(&mut app, 110, 24);
        let transcript: String = drawn
            .lines()
            .filter(|line| !line.contains('\u{258E}'))
            .collect::<Vec<_>>()
            .join("\n");
        let card: String = drawn
            .lines()
            .filter(|line| line.contains('\u{258E}'))
            .collect::<Vec<_>>()
            .join("\n");

        // Non-waiting tool row keeps ordinary U+2800 and U+00A0 unchanged.
        assert!(transcript.contains("plot\u{2800}"), "{transcript}");
        assert!(
            transcript.contains("normal a\u{a0}b \u{2800}\u{28ff}"),
            "{transcript}"
        );
        // Answered receipt uses the approval rule.
        assert!(
            transcript.contains("Allowed: Done \\u{2800}a\\u{a0}b /\\u{200d}/"),
            "{transcript}"
        );
        // Waiting approval scroll row spells out U+2800, U+00A0, and U+200D.
        assert!(transcript.contains("run\\u{2800}\\u{a0}sh"), "{transcript}");
        assert!(
            transcript.contains("rm \\u{2800}/\\u{200d}/ a\\u{a0}b"),
            "{transcript}"
        );
        // Card keeps U+200B before \n (R2) and spells out U+200D inside emoji and paths (R1).
        assert!(card.contains(&format!("{long}\\u{{200b}}")), "{card}");
        assert!(card.contains("keep \u{1F468} \\u{200d}\u{1F469}"), "{card}");
        assert!(card.contains("$ rm /\\u{200d}/"), "{card}");
    }

    #[test]
    fn waiting_diff_in_drawer_escapes_shown_path_and_body_without_altering_opened_path() {
        let raw_path = "src/a\u{2800}\u{a0}\u{200d}\u{202e}\u{110cd}b.rs";
        let spelled_path = "src/a\\u{2800}\\u{a0}\\u{200d}\\u{202e}\\u{110cd}b.rs";
        let long = "a".repeat(40);
        let state = serde_json::json!({
            "messages": [
                {
                    "role": "assistant",
                    "parts": [
                        {
                            "type": "tool",
                            "id": "call-done-diff",
                            "name": "edit_file",
                            "summary": "done",
                            "status": "complete",
                            "open": { "path": "src/ok\u{2800}\u{202e}c.rs" },
                            "output": {
                                "diff": [{ "k": "add", "t": [{ "t": "let ok = \"\u{2800}\";" }] }]
                            }
                        },
                        {
                            "type": "tool",
                            "id": "call-wait-diff",
                            "name": "edit\u{2800}file",
                            "summary": "waiting",
                            "status": "approval",
                            "open": { "path": raw_path, "start": 3 },
                            "output": {
                                "diff": [
                                    { "k": "add", "t": [{ "t": "let x = \"a\u{2800}\u{a0}\u{200d}\u{202e}\u{110cd}b\";" }] }
                                ]
                            }
                        },
                        {
                            "type": "tool",
                            "id": "call-wait-lines",
                            "name": "bash",
                            "summary": "run",
                            "status": "approval",
                            "output": {
                                "lines": [
                                    [{ "t": "line \u{2800}\u{a0}\u{200d}\u{202e}\u{110cd}" }]
                                ]
                            }
                        },
                        {
                            "type": "receipt",
                            "text": format!("Run {long}\u{200b}end:\r\n\techo one\recho two\n"),
                            "outcome": "approved",
                            "approval": "ap-ml"
                        }
                    ]
                }
            ],
            "approval": {
                "id": "ap-diff",
                "tool": "edit\u{2800}file",
                "summary": "Edit file",
            },
        })
        .to_string();
        let mut app = App::new(false);
        let mut s = Session::new("t".into(), "T".into(), false);
        s.expanded = true;
        s.set_state(&state).unwrap();
        app.sessions.push(s);

        let drawn = drawer_frame(&mut app, 130, 32);
        let transcript: String = drawn
            .lines()
            .filter(|line| !line.contains('\u{258E}'))
            .collect::<Vec<_>>()
            .join("\n");

        // Non-waiting diff keeps U+2800 in path/body while escaping U+202E via ordinary escaped.
        assert!(
            transcript.contains("src/ok\u{2800}\\u{202e}c.rs"),
            "{transcript}"
        );
        assert!(
            transcript.contains("let ok = \"\u{2800}\";"),
            "{transcript}"
        );

        // Waiting diff spells out all 5 characters in shown path and diff body, and waiting output.lines too.
        assert!(transcript.contains(spelled_path), "{transcript}");
        assert!(
            transcript.contains("let x = \"a\\u{2800}\\u{a0}\\u{200d}\\u{202e}\\u{110cd}b\";"),
            "{transcript}"
        );
        assert!(
            transcript.contains("line \\u{2800}\\u{a0}\\u{200d}\\u{202e}\\u{110cd}"),
            "{transcript}"
        );

        // Opened path stays byte-for-byte original, and path_cols covers the drawn escaped path.
        let diff_block = app.sessions[0]
            .blocks
            .iter()
            .find(|b| b.key == "diff:call-wait-diff")
            .expect("waiting diff block");
        assert_eq!(
            diff_block.open.as_ref().map(|o| o.path.as_str()),
            Some(raw_path)
        );
        assert!(
            diff_block.name.contains(spelled_path),
            "{}",
            diff_block.name
        );
        let (from, to) = diff_block.path_cols.expect("path_cols");
        assert_eq!(usize::from(to - from), spelled_path.len());

        // R3: multi-line drawer receipt drops wrap points, collapses CRLF/LF/tab, trims ends, keeps bare CR as \u{d}.
        assert!(
            transcript.contains(&format!("Allowed: Run {long}end: echo one\\u{{d}}echo two")),
            "{transcript}"
        );
        assert!(!transcript.contains("\\u{a}"), "{transcript}");
        assert!(!transcript.contains("\\u{9}"), "{transcript}");
    }

    #[test]
    fn diff_row_path_cols_measures_display_width_for_wide_paths_and_emoji_names() {
        let wait_raw = "src/日本語\u{2800}.rs";
        let wait_spelled = "src/日本語\\u{2800}.rs";
        let done_raw = "src/日本語.rs";
        let state = serde_json::json!({
            "messages": [
                {
                    "role": "assistant",
                    "parts": [
                        {
                            "type": "tool",
                            "id": "call-wide-done",
                            "name": "edit\u{1f525}",
                            "summary": "done",
                            "status": "complete",
                            "open": { "path": done_raw },
                            "output": {
                                "diff": [{ "k": "add", "t": [{ "t": "let a = 1;" }] }]
                            }
                        },
                        {
                            "type": "tool",
                            "id": "call-wide-wait",
                            "name": "edit\u{1f525}",
                            "summary": "waiting",
                            "status": "approval",
                            "open": { "path": wait_raw, "start": 1 },
                            "output": {
                                "diff": [{ "k": "add", "t": [{ "t": "let b = 2;" }] }]
                            }
                        }
                    ]
                }
            ],
            "approval": {
                "id": "ap-wide",
                "tool": "edit\u{1f525}",
                "summary": "Edit wide path",
            },
        })
        .to_string();
        let mut app = App::new(false);
        let mut s = Session::new("t".into(), "T".into(), false);
        s.set_state(&state).unwrap();
        app.sessions.push(s);
        let _ = drawer_frame(&mut app, 100, 24);

        let session = &app.sessions[0];
        let body = session.body;
        // INDENT (2) + glyph (1) + space (1) + "edit🔥" (6 display cols) + "  " (2) = 12.
        let expected_from = 12u16;
        for (key, raw, drawn) in [
            ("diff:call-wide-done", done_raw, done_raw),
            ("diff:call-wide-wait", wait_raw, wait_spelled),
        ] {
            let block = session
                .blocks
                .iter()
                .find(|b| b.key == key)
                .expect("diff block");
            let expected_width = unicode_width::UnicodeWidthStr::width(drawn) as u16;
            let expected = (expected_from, expected_from + expected_width);
            assert_eq!(block.path_cols, Some(expected), "{key}");
            assert_eq!(block.open.as_ref().map(|o| o.path.as_str()), Some(raw));

            // Clicking the last displayed column of the path hits the path and opens the file;
            // one column past the end is outside the path.
            let row = session.rows[block.line];
            let y = body.y + (row - session.top) as u16;
            let last_cell = Position::new(body.x + expected.1 - 1, y);
            let past_cell = Position::new(body.x + expected.1, y);
            assert_eq!(
                session
                    .block_at(last_cell)
                    .map(|(b, on)| (b.key.as_str(), on)),
                Some((key, true)),
                "last col of {key}"
            );
            assert_eq!(
                session
                    .block_at(past_cell)
                    .map(|(b, on)| (b.key.as_str(), on)),
                Some((key, false)),
                "past end of {key}"
            );
        }
    }

    #[test]
    fn a_footer_that_owns_the_hint_takes_only_the_send_hint_off_the_row() {
        let mut working = session(r#"{"running":true}"#);
        working.hint_in_footer = true;
        let got = row(&mut working);
        assert!(got.starts_with(" * working "), "{got}");
        assert!(!got.contains("enter sends"), "{got}");
        assert!(!got.contains("ctrl+c stop"), "{got}");
        // What only the status row knows stays.
        for (json, golden) in [
            (
                r#"{"approval":{"tool":"edit_file","summary":"Write src/panel.rs"}}"#,
                GOLDEN_APPROVAL,
            ),
            (r#"{"branches":{"position":2,"total":3}}"#, GOLDEN_BRANCH),
        ] {
            let mut s = session(json);
            s.hint_in_footer = true;
            assert_eq!(row(&mut s), golden, "{json}");
        }
        let mut s = session(r#"{"running":true,"branches":{"position":2,"total":3}}"#);
        s.hint_in_footer = true;
        assert!(row(&mut s).contains("branch 2 of 3"));
        let mut s = session("{}");
        s.hint_in_footer = true;
        s.notify("copied");
        assert_eq!(row(&mut s), GOLDEN_NOTICE);
    }

    fn text_of(line: &Line) -> String {
        line.spans
            .iter()
            .map(|span| span.content.as_ref())
            .collect()
    }

    #[test]
    fn every_heading_level_is_bold() {
        for level in 1..=6 {
            assert!(
                Markdown
                    .heading(level)
                    .add_modifier
                    .contains(Modifier::BOLD),
                "level {level}"
            );
        }
    }

    #[test]
    fn a_call_target_reads_in_call_ink_and_is_underlined_only_when_it_opens() {
        let p = palette();
        let opens = tool_row("Read", "src/lib.rs", "complete", true, 60);
        let span = opens
            .spans
            .iter()
            .find(|s| s.content == "src/lib.rs")
            .unwrap();
        assert_eq!(span.style.fg, Some(p.call_ink()));
        assert!(span.style.add_modifier.contains(Modifier::UNDERLINED));
        let plain = tool_row("Bash", "ls", "complete", false, 60);
        let span = plain.spans.iter().find(|s| s.content == "ls").unwrap();
        assert_eq!(span.style.fg, Some(p.call_ink()));
        assert!(!span.style.add_modifier.contains(Modifier::UNDERLINED));
    }

    #[test]
    fn calls_draw_as_blocks_apart_and_parts_with_nothing_to_show_add_no_rows() {
        let mut s = session(
            &serde_json::json!({"messages": [{"role": "assistant", "parts": [
                {"type": "text", "text": "Looking first."},
                {"type": "text", "text": "  "},
                {"type": "tool", "name": "Read", "summary": "a.rs", "status": "complete"},
                {"type": "other"},
                {"type": "tool", "name": "Grep", "summary": "fn main", "status": "complete"},
                {"type": "text", "text": "Found it."},
            ]}]})
            .to_string(),
        );
        s.set_level(blocks::Activity::All);
        s.build(60);
        let rows: Vec<String> = s.lines.iter().map(text_of).collect();
        let at = |needle: &str| rows.iter().position(|row| row.contains(needle)).unwrap();
        let (read, grep, first, last) = (
            at("a.rs"),
            at("fn main"),
            at("Looking first."),
            at("Found it."),
        );
        // Each call is one row on the canvas with a blank row between calls; the
        // blank text and the unknown part add nothing.
        assert_eq!(grep, read + 2, "{rows:#?}");
        assert!(rows[read + 1..grep].iter().all(|row| row.trim().is_empty()), "{rows:#?}");
        // The text follows the calls, each part keeping a blank row from the next.
        assert!(first > grep, "{rows:#?}");
        assert_eq!(last, first + 2, "{rows:#?}");
        assert!(rows[first + 1].trim().is_empty(), "{rows:#?}");
    }

    #[test]
    fn a_wrapped_list_item_hangs_under_its_words() {
        let mut s = session(
            r#"{"messages":[{"role":"assistant","parts":[
                {"type":"text","text":"- one two three four five six seven eight nine"}
            ]}]}"#,
        );
        let area = Rect::new(0, 0, 18, 12);
        let mut buf = Buffer::empty(area);
        s.draw_body(&mut buf, area);
        let item = s
            .lines
            .iter()
            .position(|line| text_of(line).contains("- one"))
            .unwrap();
        let (first, end) = (s.rows[item], s.rows[item + 1]);
        assert!(end - first > 1, "the item wrapped");
        let row = |at: usize| -> String {
            let y = s.body.y + (at - s.top) as u16;
            (s.body.x..s.body.x + s.body.width)
                .map(|x| buf[(x, y)].symbol())
                .collect()
        };
        assert!(row(first).starts_with("  - one"), "{:?}", row(first));
        for at in first + 1..end {
            let text = row(at);
            assert!(
                text.starts_with("    ") && !text.starts_with("     "),
                "{text:?}"
            );
        }
    }

    #[test]
    fn a_lead_is_the_marker_and_quote_spans_and_never_more_than_half_the_row() {
        let first = |markdown: &str| {
            own(tui_markdown::from_str(markdown))
                .into_iter()
                .find(|line| text_of(line).contains("one"))
                .unwrap()
        };
        assert_eq!(lead(&first("12. one two"), 40), 1);
        assert_eq!(lead(&first("- [x] one two"), 40), 1);
        assert_eq!(lead(&first("> one two"), 40), 2);
        assert_eq!(lead(&first("plain one two"), 40), 0);
        let nested = first("- zero\n    - one two");
        assert_eq!(lead(&nested, 40), 1);
        assert_eq!(
            lead(&nested, 10),
            0,
            "a six-column lead in a ten-column row"
        );
    }
}
