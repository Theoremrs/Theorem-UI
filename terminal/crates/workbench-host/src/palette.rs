//! The terminal's palette: the colour roles every host of the workbench sets,
//! and what is derived from them (the sixteen ANSI colours, the core's style
//! roles, the process pane's VT colours).
//!
//! The web page sends the roles as JSON (`set_palette`); a native host fills
//! them from its own theme. Either way the derivations below are the one place
//! the roles become colours, so the same theme draws the same terminal.

use ratatui::style::{Color, Modifier, Style};
use serde::Deserialize;
use theorem_workbench_core::Theme;

/// The terminal's colours. The page works them out from the workspace around
/// the terminal (src/components/terminal/terminal-theme.ts) and sets them with
/// `set_palette`; until then the terminal draws pi's slate.
///
/// The page sends the complete role contract (terminal-roles.ts): the legacy
/// keys through its one compatibility map, and the semantic roles beside
/// them. A role it leaves out keeps the slate's, so an older page still draws.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Palette {
    #[serde(deserialize_with = "colour")]
    pub bg: Color,
    /// Tool rows: green belongs to a diff's added lines.
    #[serde(deserialize_with = "colour")]
    pub raised: Color,
    #[serde(deserialize_with = "colour")]
    pub line: Color,
    #[serde(deserialize_with = "colour")]
    pub ink: Color,
    #[serde(deserialize_with = "colour")]
    pub bright: Color,
    #[serde(deserialize_with = "colour")]
    pub muted: Color,
    /// The prompt's cursor while the terminal is not focused.
    #[serde(deserialize_with = "colour")]
    pub idle: Color,
    #[serde(deserialize_with = "colour")]
    pub sage: Color,
    /// The transcript's Markdown headings, as pi's are gold (owner, 2026-11-22).
    #[serde(deserialize_with = "colour")]
    pub gold: Color,
    #[serde(deserialize_with = "colour")]
    pub error: Color,
    #[serde(deserialize_with = "colour")]
    pub removed_line: Color,
    #[serde(deserialize_with = "colour")]
    pub added_line: Color,
    #[serde(deserialize_with = "colour")]
    pub removed_words: Color,
    #[serde(deserialize_with = "colour")]
    pub added_words: Color,
    /// A comment's changed words: the code grey, lifted to read on either tint.
    #[serde(deserialize_with = "colour")]
    pub comment_on_words: Color,
    // Semantic roles (SPEC-THEOREM-ARTIFACT-CABINET-1.0 §7). Headings are the
    // bright text in bold; the prompt, caret and progress take the accent;
    // amber is the warning family only.
    #[serde(deserialize_with = "colour")]
    pub heading: Color,
    #[serde(deserialize_with = "colour")]
    pub accent: Color,
    #[serde(deserialize_with = "colour")]
    pub focus: Color,
    /// The letters of the thing that is chosen or matched.
    #[serde(deserialize_with = "colour")]
    pub mark: Color,
    #[serde(deserialize_with = "colour")]
    pub selection: Color,
    #[serde(deserialize_with = "colour")]
    pub disabled: Color,
    #[serde(deserialize_with = "colour")]
    pub deep: Color,
    #[serde(deserialize_with = "colour")]
    pub warning: Color,
    #[serde(deserialize_with = "colour")]
    pub success: Color,
    #[serde(deserialize_with = "colour")]
    pub link: Color,
    #[serde(deserialize_with = "colour")]
    pub approval: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_keyword: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_string: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_number: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_function: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_variable: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_type: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_tag: Color,
    #[serde(deserialize_with = "colour")]
    pub syntax_comment: Color,
    // The roles the surface ladder adds (src/components/terminal/terminal-ladder.ts,
    // which the page sends by default). Each is optional and, left out, resolves
    // (through the accessor under `impl Palette`) to exactly what the thing drew
    // before the ladder, so a host that sends none of them still draws.
    /// The conversation's ground, a step below the panels'.
    #[serde(deserialize_with = "optional_colour")]
    pub canvas: Option<Color>,
    /// The band behind a selected row; none draws no band.
    #[serde(deserialize_with = "optional_colour")]
    pub selected_row: Option<Color>,
    /// The name of a completed tool call.
    #[serde(deserialize_with = "optional_colour")]
    pub completed_ink: Option<Color>,
    /// Informational marks (the unread dot).
    #[serde(deserialize_with = "optional_colour")]
    pub info: Option<Color>,
    /// Low-value metadata: a time, a line number.
    #[serde(deserialize_with = "optional_colour")]
    pub text_disabled: Option<Color>,
    /// The mark in front of an added and a removed diff line.
    #[serde(deserialize_with = "optional_colour")]
    pub diff_added_mark: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub diff_removed_mark: Option<Color>,
    /// The caret's colour; the accent when the page sends none.
    #[serde(deserialize_with = "optional_colour")]
    pub cursor: Option<Color>,
    /// The sixteen ANSI colours, normal then bright, where the person set them;
    /// each one left out (null, or no list) is derived from the roles
    /// ([`ansi_of`]).
    #[serde(deserialize_with = "optional_ansi")]
    pub ansi: [Option<Color>; 16],
    /// A tool call's block, the one ground besides a diff's and the selected row's.
    #[serde(deserialize_with = "optional_colour")]
    pub call: Option<Color>,
    /// A tool call's target (its file or command) on its block.
    #[serde(deserialize_with = "optional_colour")]
    pub call_ink: Option<Color>,
}

impl Palette {
    /// Where Theo's transcript and composer sit: the panels' own ground unless the page sends a canvas.
    pub fn canvas(&self) -> Color {
        self.canvas.unwrap_or(self.bg)
    }
    pub fn completed_ink(&self) -> Color {
        self.completed_ink.unwrap_or(self.bright)
    }
    pub fn text_disabled(&self) -> Color {
        self.text_disabled.unwrap_or(self.muted)
    }
    pub fn diff_added_mark(&self) -> Color {
        self.diff_added_mark.unwrap_or(self.syntax_tag)
    }
    pub fn diff_removed_mark(&self) -> Color {
        self.diff_removed_mark.unwrap_or(self.syntax_keyword)
    }
    pub fn cursor(&self) -> Color {
        self.cursor.unwrap_or(self.sage)
    }
    pub fn call(&self) -> Color {
        self.call.unwrap_or(self.raised)
    }
    pub fn call_ink(&self) -> Color {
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
pub const SLATE: Palette = Palette {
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
    call: None,
    call_ink: None,
};

impl Default for Palette {
    fn default() -> Self {
        SLATE
    }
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

/// The sixteen ANSI colours: each one the person set (the page sends them), the rest from the
/// palette's roles: black the
/// deep surface, red the error colour and so on, white the text. The bright eight are distinct
/// colours of the same hues, each carried a third of the way toward the bright text, with muted
/// for bright black and the bright text for bright white, so a program that tells a bright colour
/// from its normal one keeps the difference (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.2).
pub fn ansi_of(p: &Palette) -> [Color; 16] {
    let derived = derived_ansi(p);
    std::array::from_fn(|i| p.ansi[i].unwrap_or(derived[i]))
}

fn derived_ansi(p: &Palette) -> [Color; 16] {
    let normal = [
        p.deep,
        p.error,
        p.success,
        p.warning,
        p.link,
        p.syntax_keyword,
        p.accent,
        p.ink,
    ];
    let lift = |c: Color| mix(c, p.bright, BRIGHT_LIFT);
    [
        normal[0],
        normal[1],
        normal[2],
        normal[3],
        normal[4],
        normal[5],
        normal[6],
        normal[7],
        p.muted,
        lift(normal[1]),
        lift(normal[2]),
        lift(normal[3]),
        lift(normal[4]),
        lift(normal[5]),
        lift(normal[6]),
        p.bright,
    ]
}

/// How far a bright ANSI colour is carried from its normal one toward the bright text.
pub const BRIGHT_LIFT: f32 = 1.0 / 3.0;

/// `from` carried `t` of the way to `to`, channel by channel; a colour that is not RGB stays.
pub fn mix(from: Color, to: Color, t: f32) -> Color {
    match (from, to) {
        (Color::Rgb(r, g, b), Color::Rgb(r2, g2, b2)) => {
            let at =
                |a: u8, b: u8| (f32::from(a) + (f32::from(b) - f32::from(a)) * t).round() as u8;
            Color::Rgb(at(r, r2), at(g, g2), at(b, b2))
        }
        _ => from,
    }
}

/// The core's style roles from the terminal's palette roles, so the workbench
/// changes with the workspace's theme exactly as the agent terminal does. The
/// state and diff roles take the palette field of the same name: a diff line is
/// text on the line's tint, changed words on the stronger one.
pub fn theme_of(p: &Palette) -> Theme {
    let on = |bg| Style::new().fg(p.ink).bg(bg);
    let fg = |color| Style::new().fg(color);
    // The chosen thing is told by its letters, never by a band behind them: the mark colour,
    // bold, where the panel holds the keyboard; bright ink, bold, where it does not.
    let mark = fg(p.mark).add_modifier(Modifier::BOLD);
    let chosen = fg(p.bright).add_modifier(Modifier::BOLD);
    // What still needs a fill to have an extent: the caret, a form field that holds focus and
    // a button.
    let filled = Style::new()
        .fg(p.bg)
        .bg(p.focus)
        .add_modifier(Modifier::BOLD);
    let theme = Theme::chrome(
        Style::new().fg(p.ink).bg(p.bg),
        Style::new().fg(p.ink),
        Style::new().fg(p.muted),
        Style::new().fg(p.line),
        mark,
        chosen,
    )
    .with_state(
        Style::new().fg(p.error),
        Style::new().fg(p.warning),
        Style::new().fg(p.success),
    )
    .with_diff(
        on(p.added_line),
        on(p.removed_line),
        on(p.added_words),
        on(p.removed_words),
    )
    // The syntax roles are the page's own token colours, as the transcript's code is drawn.
    .with_syntax(
        fg(p.syntax_keyword).add_modifier(Modifier::BOLD),
        fg(p.syntax_string),
        fg(p.syntax_number),
        fg(p.syntax_comment).add_modifier(Modifier::ITALIC),
        fg(p.syntax_function).add_modifier(Modifier::BOLD),
        fg(p.syntax_variable),
    )
    .with_ansi(ansi_of(p))
    // A popup is ink on the raised surface; its chosen row is the mark colour on that same
    // surface, so nothing is drawn behind the letters but the popup itself.
    .with_popup(Style::new().fg(p.ink).bg(p.raised), mark.bg(p.raised))
    // Every match is underlined in the mark colour; the current one is bold as well.
    .with_search(
        fg(p.mark).add_modifier(Modifier::UNDERLINED),
        mark.add_modifier(Modifier::UNDERLINED),
    );
    Theme {
        // Text a person selected stays a band: selected spaces would not show as letters.
        selection: Style::new().fg(p.bright).bg(p.selection),
        caret: filled,
        field_focus: filled,
        control: filled,
        hunk_current: mark,
        // The surface ladder's roles: each is what the panels drew before the ladder
        // until the page sends a value for it (the `Palette` accessors).
        canvas: Style::new().fg(p.ink).bg(p.canvas()),
        selected_region: p
            .selected_row
            .map_or_else(Style::new, |bg| Style::new().bg(bg)),
        text_disabled: fg(p.text_disabled()),
        info: p.info.map_or_else(Style::new, fg),
        diff_added_mark: fg(p.diff_added_mark()),
        diff_removed_mark: fg(p.diff_removed_mark()),
        // Where the gutter and a time are low-value metadata, not secondary text.
        gutter: fg(p.text_disabled()),
        ..theme
    }
}

/// The process pane's colours from the palette: the sixteen ANSI colours take the
/// palette's roles (black the deep surface, red the error colour, and so on), the
/// default pair is ink on the surface, and the overlays are the selection and a
/// search tint.
pub fn process_palette(p: &Palette) -> theorem_workbench_vt::Palette {
    theorem_workbench_vt::Palette {
        fg: p.ink,
        bg: p.bg,
        ansi: ansi_of(p),
        selection: Style::new().bg(p.selection),
        search_match: Style::new().fg(p.mark).add_modifier(Modifier::UNDERLINED),
        search_current: Style::new()
            .fg(p.mark)
            .add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
    }
}
