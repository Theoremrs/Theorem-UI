//! Workbench palettes, WCAG contrast verification, and color-capability
//! projection (`TrueColor`, `Ansi256`, `Ansi16`, `Monochrome` / `NO_COLOR`).

use ratatui::style::{Color, Modifier, Style};
use serde::Deserialize;
use theorem_workbench_core::Theme;
use theorem_workbench_process::ProcessStyles;
use theorem_workbench_vt::Palette as VtPalette;

/// The workbench's semantic colour contract.
///
/// The web page computes these from the surrounding workspace theme and passes
/// them as camelCase JSON; native hosts select a named preset such as
/// [`THEOREM_SOLARIZED_DARK`], [`THEOREM_SOLARIZED_LIGHT`], or [`SLATE`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Palette {
    #[serde(deserialize_with = "colour")]
    pub bg: Color,
    /// Tool rows and elevated surfaces.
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
    /// Markdown headings.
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
    /// A comment's changed words lifted to read on either diff tint.
    #[serde(deserialize_with = "colour")]
    pub comment_on_words: Color,
    #[serde(deserialize_with = "colour")]
    pub heading: Color,
    #[serde(deserialize_with = "colour")]
    pub accent: Color,
    #[serde(deserialize_with = "colour")]
    pub focus: Color,
    /// Letters of the chosen or matched item.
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
    #[serde(deserialize_with = "optional_colour")]
    pub canvas: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub selected_row: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub completed_ink: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub info: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub text_disabled: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub diff_added_mark: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub diff_removed_mark: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub cursor: Option<Color>,
    #[serde(deserialize_with = "optional_ansi")]
    pub ansi: [Option<Color>; 16],
    #[serde(deserialize_with = "optional_colour")]
    pub call: Option<Color>,
    #[serde(deserialize_with = "optional_colour")]
    pub call_ink: Option<Color>,
}

impl Palette {
    /// Where Theo's transcript and composer sit: the panels' own ground unless a canvas is set.
    #[must_use]
    pub const fn canvas(&self) -> Color {
        match self.canvas {
            Some(c) => c,
            None => self.bg,
        }
    }

    #[must_use]
    pub const fn completed_ink(&self) -> Color {
        match self.completed_ink {
            Some(c) => c,
            None => self.bright,
        }
    }

    #[must_use]
    pub const fn text_disabled(&self) -> Color {
        match self.text_disabled {
            Some(c) => c,
            None => self.muted,
        }
    }

    #[must_use]
    pub const fn diff_added_mark(&self) -> Color {
        match self.diff_added_mark {
            Some(c) => c,
            None => self.syntax_tag,
        }
    }

    #[must_use]
    pub const fn diff_removed_mark(&self) -> Color {
        match self.diff_removed_mark {
            Some(c) => c,
            None => self.syntax_keyword,
        }
    }

    #[must_use]
    pub const fn cursor(&self) -> Color {
        match self.cursor {
            Some(c) => c,
            None => self.sage,
        }
    }

    #[must_use]
    pub const fn call(&self) -> Color {
        match self.call {
            Some(c) => c,
            None => self.raised,
        }
    }

    #[must_use]
    pub const fn call_ink(&self) -> Color {
        match self.call_ink {
            Some(c) => c,
            None => self.accent,
        }
    }
}

/// The default slate palette (GitHub Sharp baseline).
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
    removed_line: Color::Rgb(0x36, 0x29, 0x27),
    added_line: Color::Rgb(0x26, 0x2f, 0x26),
    removed_words: Color::Rgb(0x5e, 0x21, 0x1d),
    added_words: Color::Rgb(0x0e, 0x43, 0x18),
    comment_on_words: Color::Rgb(0x9a, 0xa4, 0xae),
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
    syntax_comment: Color::Rgb(0x8e, 0x98, 0xa2),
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

/// Exact sRGB role tokens for **Theorem Solarized Dark** (`profiles/roles.json`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SolarizedDarkRoles {
    pub chrome_bg: Color,
    pub chrome_text: Color,
    pub chrome_muted: Color,
    pub chrome_line: Color,
    pub chrome_focus: Color,
    pub chrome_selected: Color,
    pub on_selection: Color,
    pub surface: Color,
    pub surface_text: Color,
    pub path: Color,
    pub number: Color,
    pub active_link: Color,
    pub emphasis: Color,
    pub state_success: Color,
    pub state_warning: Color,
    pub state_error: Color,
    pub diff_added_line: Color,
    pub diff_removed_line: Color,
    pub error_mark: Color,
}

/// Authoritative sRGB values from `profiles/roles.json` for Theorem Solarized Dark.
pub const SOLARIZED_DARK_ROLES: SolarizedDarkRoles = SolarizedDarkRoles {
    chrome_bg: Color::Rgb(0x00, 0x2b, 0x36),
    chrome_text: Color::Rgb(0xee, 0xe8, 0xd5),
    chrome_muted: Color::Rgb(0x93, 0xa1, 0xa1),
    chrome_line: Color::Rgb(0x60, 0x91, 0x95),
    chrome_focus: Color::Rgb(0x2a, 0xa1, 0x98),
    chrome_selected: Color::Rgb(0x2a, 0xa1, 0x98),
    on_selection: Color::Rgb(0x00, 0x2b, 0x36),
    surface: Color::Rgb(0x07, 0x36, 0x42),
    surface_text: Color::Rgb(0xa2, 0xb7, 0xb7),
    path: Color::Rgb(0x2a, 0xa1, 0x98),
    number: Color::Rgb(0x85, 0x99, 0x00),
    active_link: Color::Rgb(0x67, 0xd4, 0xca),
    emphasis: Color::Rgb(0xb6, 0xcc, 0x50),
    state_success: Color::Rgb(0xb6, 0xcc, 0x50),
    state_warning: Color::Rgb(0xee, 0xb9, 0x5e),
    state_error: Color::Rgb(0xff, 0x81, 0x77),
    diff_added_line: Color::Rgb(0xb6, 0xcc, 0x50),
    diff_removed_line: Color::Rgb(0xff, 0x81, 0x77),
    error_mark: Color::Rgb(0xdc, 0x32, 0x2f),
};

/// One required WCAG contrast pair from `profiles/roles.json`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ContrastPair {
    pub fg_name: &'static str,
    pub bg_name: &'static str,
    pub fg: Color,
    pub bg: Color,
    pub min_ratio: f64,
}

/// All 18 contrast pairs required by `profiles/roles.json` for Theorem Solarized Dark.
#[must_use]
pub const fn solarized_dark_contrast_pairs() -> [ContrastPair; 18] {
    let r = SOLARIZED_DARK_ROLES;
    [
        ContrastPair { fg_name: "chrome.text", bg_name: "chrome.bg", fg: r.chrome_text, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "chrome.muted", bg_name: "chrome.bg", fg: r.chrome_muted, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "chrome.line", bg_name: "chrome.bg", fg: r.chrome_line, bg: r.chrome_bg, min_ratio: 3.0 },
        ContrastPair { fg_name: "chrome.line", bg_name: "surface", fg: r.chrome_line, bg: r.surface, min_ratio: 3.0 },
        ContrastPair { fg_name: "chrome.focus", bg_name: "chrome.bg", fg: r.chrome_focus, bg: r.chrome_bg, min_ratio: 3.0 },
        ContrastPair { fg_name: "path", bg_name: "chrome.bg", fg: r.path, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "number", bg_name: "chrome.bg", fg: r.number, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "onSelection", bg_name: "chrome.selected", fg: r.on_selection, bg: r.chrome_selected, min_ratio: 4.5 },
        ContrastPair { fg_name: "surfaceText", bg_name: "surface", fg: r.surface_text, bg: r.surface, min_ratio: 4.5 },
        ContrastPair { fg_name: "activeLink", bg_name: "surface", fg: r.active_link, bg: r.surface, min_ratio: 4.5 },
        ContrastPair { fg_name: "emphasis", bg_name: "surface", fg: r.emphasis, bg: r.surface, min_ratio: 4.5 },
        ContrastPair { fg_name: "state.success", bg_name: "chrome.bg", fg: r.state_success, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "state.warning", bg_name: "chrome.bg", fg: r.state_warning, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "state.error", bg_name: "chrome.bg", fg: r.state_error, bg: r.chrome_bg, min_ratio: 4.5 },
        ContrastPair { fg_name: "state.error", bg_name: "surface", fg: r.state_error, bg: r.surface, min_ratio: 4.5 },
        ContrastPair { fg_name: "errorMark", bg_name: "chrome.bg", fg: r.error_mark, bg: r.chrome_bg, min_ratio: 3.0 },
        ContrastPair { fg_name: "diff.addedLine", bg_name: "surface", fg: r.diff_added_line, bg: r.surface, min_ratio: 4.5 },
        ContrastPair { fg_name: "diff.removedLine", bg_name: "surface", fg: r.diff_removed_line, bg: r.surface, min_ratio: 4.5 },
    ]
}

/// **Theorem Solarized Dark** preset (`SPEC-THEOREM-TUI-1.1.md` §5, `profiles/roles.json`).
pub const THEOREM_SOLARIZED_DARK: Palette = Palette {
    bg: SOLARIZED_DARK_ROLES.chrome_bg,
    raised: SOLARIZED_DARK_ROLES.surface,
    line: SOLARIZED_DARK_ROLES.chrome_line,
    ink: SOLARIZED_DARK_ROLES.chrome_text,
    bright: SOLARIZED_DARK_ROLES.chrome_text,
    muted: SOLARIZED_DARK_ROLES.chrome_muted,
    idle: SOLARIZED_DARK_ROLES.chrome_line,
    sage: SOLARIZED_DARK_ROLES.path,
    gold: SOLARIZED_DARK_ROLES.emphasis,
    error: SOLARIZED_DARK_ROLES.state_error,
    removed_line: Color::Rgb(0x2d, 0x1e, 0x26),
    added_line: Color::Rgb(0x16, 0x35, 0x29),
    removed_words: Color::Rgb(0x4c, 0x22, 0x29),
    added_words: Color::Rgb(0x21, 0x4b, 0x32),
    comment_on_words: SOLARIZED_DARK_ROLES.surface_text,
    heading: SOLARIZED_DARK_ROLES.chrome_text,
    accent: SOLARIZED_DARK_ROLES.chrome_focus,
    focus: SOLARIZED_DARK_ROLES.chrome_focus,
    mark: SOLARIZED_DARK_ROLES.active_link,
    selection: SOLARIZED_DARK_ROLES.surface,
    disabled: SOLARIZED_DARK_ROLES.chrome_line,
    deep: Color::Rgb(0x00, 0x1f, 0x27),
    warning: SOLARIZED_DARK_ROLES.state_warning,
    success: SOLARIZED_DARK_ROLES.state_success,
    link: SOLARIZED_DARK_ROLES.active_link,
    approval: SOLARIZED_DARK_ROLES.state_warning,
    syntax_keyword: SOLARIZED_DARK_ROLES.state_error,
    syntax_string: SOLARIZED_DARK_ROLES.active_link,
    syntax_number: SOLARIZED_DARK_ROLES.number,
    syntax_function: SOLARIZED_DARK_ROLES.emphasis,
    syntax_variable: SOLARIZED_DARK_ROLES.state_warning,
    syntax_type: SOLARIZED_DARK_ROLES.state_warning,
    syntax_tag: SOLARIZED_DARK_ROLES.state_success,
    syntax_comment: SOLARIZED_DARK_ROLES.chrome_muted,
    canvas: Some(SOLARIZED_DARK_ROLES.chrome_bg),
    selected_row: Some(SOLARIZED_DARK_ROLES.surface),
    completed_ink: Some(SOLARIZED_DARK_ROLES.chrome_text),
    info: Some(SOLARIZED_DARK_ROLES.active_link),
    text_disabled: Some(SOLARIZED_DARK_ROLES.chrome_muted),
    diff_added_mark: Some(SOLARIZED_DARK_ROLES.diff_added_line),
    diff_removed_mark: Some(SOLARIZED_DARK_ROLES.diff_removed_line),
    cursor: Some(SOLARIZED_DARK_ROLES.chrome_focus),
    ansi: [None; 16],
    call: Some(SOLARIZED_DARK_ROLES.surface),
    call_ink: Some(SOLARIZED_DARK_ROLES.path),
};

/// **Theorem Solarized Light** preset tuned for OS light mode with WCAG 4.5 / 3.0 contrast.
pub const THEOREM_SOLARIZED_LIGHT: Palette = Palette {
    bg: Color::Rgb(0xfd, 0xf6, 0xe3),
    raised: Color::Rgb(0xee, 0xe8, 0xd5),
    line: Color::Rgb(0x65, 0x7b, 0x83),
    ink: Color::Rgb(0x07, 0x36, 0x42),
    bright: Color::Rgb(0x00, 0x2b, 0x36),
    muted: Color::Rgb(0x52, 0x67, 0x6f),
    idle: Color::Rgb(0x65, 0x7b, 0x83),
    sage: Color::Rgb(0x16, 0x6e, 0x68),
    gold: Color::Rgb(0x6c, 0x56, 0x00),
    error: Color::Rgb(0xb4, 0x23, 0x20),
    removed_line: Color::Rgb(0xfa, 0xe3, 0xdf),
    added_line: Color::Rgb(0xe8, 0xf2, 0xd8),
    removed_words: Color::Rgb(0xf2, 0xc9, 0xc3),
    added_words: Color::Rgb(0xd1, 0xe5, 0xb8),
    comment_on_words: Color::Rgb(0x47, 0x5c, 0x63),
    heading: Color::Rgb(0x00, 0x2b, 0x36),
    accent: Color::Rgb(0x16, 0x6e, 0x68),
    focus: Color::Rgb(0x16, 0x6e, 0x68),
    mark: Color::Rgb(0x16, 0x6e, 0x68),
    selection: Color::Rgb(0xee, 0xe8, 0xd5),
    disabled: Color::Rgb(0x65, 0x7b, 0x83),
    deep: Color::Rgb(0xe4, 0xdd, 0xc9),
    warning: Color::Rgb(0x82, 0x56, 0x00),
    success: Color::Rgb(0x47, 0x66, 0x00),
    link: Color::Rgb(0x14, 0x5f, 0x8f),
    approval: Color::Rgb(0x82, 0x56, 0x00),
    syntax_keyword: Color::Rgb(0xb4, 0x23, 0x20),
    syntax_string: Color::Rgb(0x16, 0x6e, 0x68),
    syntax_number: Color::Rgb(0x47, 0x66, 0x00),
    syntax_function: Color::Rgb(0x14, 0x5f, 0x8f),
    syntax_variable: Color::Rgb(0x82, 0x56, 0x00),
    syntax_type: Color::Rgb(0x82, 0x56, 0x00),
    syntax_tag: Color::Rgb(0x47, 0x66, 0x00),
    syntax_comment: Color::Rgb(0x52, 0x67, 0x6f),
    canvas: Some(Color::Rgb(0xfd, 0xf6, 0xe3)),
    selected_row: Some(Color::Rgb(0xee, 0xe8, 0xd5)),
    completed_ink: Some(Color::Rgb(0x00, 0x2b, 0x36)),
    info: Some(Color::Rgb(0x14, 0x5f, 0x8f)),
    text_disabled: Some(Color::Rgb(0x52, 0x67, 0x6f)),
    diff_added_mark: Some(Color::Rgb(0x47, 0x66, 0x00)),
    diff_removed_mark: Some(Color::Rgb(0xb4, 0x23, 0x20)),
    cursor: Some(Color::Rgb(0x16, 0x6e, 0x68)),
    ansi: [None; 16],
    call: Some(Color::Rgb(0xee, 0xe8, 0xd5)),
    call_ink: Some(Color::Rgb(0x16, 0x6e, 0x68)),
};

impl Default for Palette {
    fn default() -> Self {
        SLATE
    }
}

/// Terminal colour capability level for role projection (`A27`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ColorMode {
    /// Full 24-bit RGB.
    #[default]
    TrueColor,
    /// xterm-256 indexed palette (`Color::Indexed`).
    Ansi256,
    /// 16-color ANSI with non-color modifiers preserved.
    Ansi16,
    /// `NO_COLOR` / monochrome: zero colour escapes, distinguished purely by
    /// weight, underline, reverse, dim, crossed-out, and explicit markers.
    Monochrome,
}

/// Semantic indicator categories that must remain distinguishable without color (`A27`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StatusIndicator {
    Focus,
    Selected,
    Error,
    Warning,
    Success,
    DiffAdded,
    DiffRemoved,
    Disabled,
}

/// Explicit non-color prefix/marker for a semantic state so `Ansi16` and
/// `Monochrome` (`NO_COLOR`) views never rely on color alone (`A27`).
#[must_use]
pub const fn status_marker(kind: StatusIndicator) -> &'static str {
    match kind {
        StatusIndicator::Focus => ">",
        StatusIndicator::Selected => "*",
        StatusIndicator::Error => "!",
        StatusIndicator::Warning => "~",
        StatusIndicator::Success => "+",
        StatusIndicator::DiffAdded => "+",
        StatusIndicator::DiffRemoved => "-",
        StatusIndicator::Disabled => "·",
    }
}

/// How far a bright ANSI colour is carried from its normal one toward bright text.
const BRIGHT_LIFT: f32 = 1.0 / 3.0;

/// Linearly interpolate `from` toward `to` by `t`, channel by channel; non-RGB stays unchanged.
#[must_use]
pub fn mix(from: Color, to: Color, t: f32) -> Color {
    match (from, to) {
        (Color::Rgb(r, g, b), Color::Rgb(r2, g2, b2)) => {
            let at = |a: u8, b: u8| {
                (f32::from(a) + (f32::from(b) - f32::from(a)) * t)
                    .round()
                    .clamp(0.0, 255.0) as u8
            };
            Color::Rgb(at(r, r2), at(g, g2), at(b, b2))
        }
        _ => from,
    }
}

/// The sixteen ANSI colours derived from a palette, honoring explicit overrides.
#[must_use]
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

/// Build the embedded VT terminal palette from a workbench [`Palette`].
#[must_use]
pub fn process_palette(p: &Palette) -> VtPalette {
    VtPalette {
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

/// Build [`ProcessStyles`] from a workbench [`Palette`].
#[must_use]
pub fn process_styles(p: &Palette) -> ProcessStyles {
    ProcessStyles::new(process_palette(p))
}

/// Convert a [`Palette`] into a [`Theme`] (true-color mode).
#[must_use]
pub fn theme_of(p: &Palette) -> Theme {
    let on = |bg| Style::new().fg(p.ink).bg(bg);
    let fg = |color| Style::new().fg(color);
    let mark = fg(p.mark).add_modifier(Modifier::BOLD);
    let chosen = fg(p.bright).add_modifier(Modifier::BOLD);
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
    .with_syntax(
        fg(p.syntax_keyword).add_modifier(Modifier::BOLD),
        fg(p.syntax_string),
        fg(p.syntax_number),
        fg(p.syntax_comment).add_modifier(Modifier::ITALIC),
        fg(p.syntax_function).add_modifier(Modifier::BOLD),
        fg(p.syntax_variable),
    )
    .with_ansi(ansi_of(p))
    .with_popup(Style::new().fg(p.ink).bg(p.raised), mark.bg(p.raised))
    .with_search(
        fg(p.mark).add_modifier(Modifier::UNDERLINED),
        mark.add_modifier(Modifier::UNDERLINED),
    );
    Theme {
        selection: Style::new().fg(p.bright).bg(p.selection),
        caret: filled,
        field_focus: filled,
        control: filled,
        hunk_current: mark,
        canvas: Style::new().fg(p.ink).bg(p.canvas()),
        selected_region: p
            .selected_row
            .map_or_else(Style::new, |bg| Style::new().bg(bg)),
        text_disabled: fg(p.text_disabled()),
        info: p.info.map_or_else(Style::new, fg),
        diff_added_mark: fg(p.diff_added_mark()),
        diff_removed_mark: fg(p.diff_removed_mark()),
        gutter: fg(p.text_disabled()),
        ..theme
    }
}

/// Project a [`Palette`] to a [`Theme`] honoring the terminal's [`ColorMode`] (`A27`).
#[must_use]
pub fn theme_for_mode(p: &Palette, mode: ColorMode) -> Theme {
    match mode {
        ColorMode::TrueColor => theme_of(p),
        ColorMode::Ansi256 => {
            let mapped_bg = project_color(p.bg, ColorMode::Ansi256);
            let mapped_raised = project_color(p.raised, ColorMode::Ansi256);
            let surfaces = [(p.bg, mapped_bg), (p.raised, mapped_raised)];
            let mut theme = map_theme_styles_ansi256(theme_of(p), &surfaces);
            // Keep non-color cues on essential indicators even when quantized.
            theme.focus = theme.focus.add_modifier(Modifier::BOLD);
            theme.selected = theme.selected.add_modifier(Modifier::UNDERLINED);
            theme.control_disabled = theme.control_disabled.add_modifier(Modifier::DIM);
            theme
        }
        ColorMode::Ansi16 => {
            let mut theme = map_theme_colors(theme_of(p), |c| project_color(c, ColorMode::Ansi16));
            // Guarantee non-color distinction for focus, selection, states, diffs, and disabled controls.
            theme.focus = theme.focus.add_modifier(Modifier::REVERSED | Modifier::BOLD);
            theme.selected = theme.selected.add_modifier(Modifier::UNDERLINED | Modifier::BOLD);
            theme.selection = theme.selection.add_modifier(Modifier::REVERSED);
            theme.error = theme.error.add_modifier(Modifier::BOLD | Modifier::UNDERLINED);
            theme.warning = theme.warning.add_modifier(Modifier::UNDERLINED);
            theme.success = theme.success.add_modifier(Modifier::BOLD);
            theme.added_line = theme.added_line.add_modifier(Modifier::UNDERLINED);
            theme.removed_line = theme.removed_line.add_modifier(Modifier::CROSSED_OUT);
            theme.added_words = theme.added_words.add_modifier(Modifier::BOLD | Modifier::UNDERLINED);
            theme.removed_words = theme.removed_words.add_modifier(Modifier::BOLD | Modifier::CROSSED_OUT);
            theme.diff_added_mark = theme.diff_added_mark.add_modifier(Modifier::BOLD);
            theme.diff_removed_mark = theme.diff_removed_mark.add_modifier(Modifier::BOLD | Modifier::UNDERLINED);
            theme.control_disabled = theme.control_disabled.add_modifier(Modifier::DIM);
            theme.text_disabled = theme.text_disabled.add_modifier(Modifier::DIM);
            theme
        }
        ColorMode::Monochrome => monochrome_theme(),
    }
}

/// A zero-color (`NO_COLOR`) theme preserving focus, selection, errors,
/// warnings, diffs, and disabled controls purely via terminal modifiers (`A27`).
#[must_use]
pub fn monochrome_theme() -> Theme {
    let base = Theme::plain();
    Theme {
        focus: Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD),
        selected: Style::new().add_modifier(Modifier::UNDERLINED | Modifier::BOLD),
        selection: Style::new().add_modifier(Modifier::REVERSED),
        caret: Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD),
        field_focus: Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD),
        control: Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD),
        control_disabled: Style::new().add_modifier(Modifier::DIM),
        text_disabled: Style::new().add_modifier(Modifier::DIM),
        error: Style::new().add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
        warning: Style::new().add_modifier(Modifier::ITALIC | Modifier::UNDERLINED),
        success: Style::new().add_modifier(Modifier::BOLD),
        added_line: Style::new().add_modifier(Modifier::UNDERLINED),
        removed_line: Style::new().add_modifier(Modifier::CROSSED_OUT),
        added_words: Style::new().add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
        removed_words: Style::new().add_modifier(Modifier::BOLD | Modifier::CROSSED_OUT),
        diff_added_mark: Style::new().add_modifier(Modifier::BOLD),
        diff_removed_mark: Style::new().add_modifier(Modifier::CROSSED_OUT | Modifier::BOLD),
        ansi: [Color::Reset; 16],
        ..base
    }
}

fn map_style(mut s: Style, f: impl Fn(Color) -> Color) -> Style {
    s.fg = s.fg.map(&f);
    s.bg = s.bg.map(&f);
    s
}

fn contrast_tier(ratio: f64) -> f64 {
    if ratio >= 4.5 {
        4.5
    } else if ratio >= 3.0 {
        3.0
    } else {
        0.0
    }
}

fn map_style_ansi256(mut s: Style, surfaces: &[(Color, Color)]) -> Style {
    if let Some(orig_bg) = s.bg {
        let mapped_bg = project_color(orig_bg, ColorMode::Ansi256);
        s.bg = Some(mapped_bg);
        if let Some(Color::Rgb(r, g, b)) = s.fg {
            let min_ratio = contrast_tier(contrast_ratio(Color::Rgb(r, g, b), orig_bg));
            let idx = if min_ratio > 0.0 {
                rgb_to_ansi256_for_surfaces(r, g, b, &[(mapped_bg, min_ratio)])
            } else {
                rgb_to_ansi256(r, g, b)
            };
            s.fg = Some(Color::Indexed(idx));
        } else {
            s.fg = s.fg.map(|c| project_color(c, ColorMode::Ansi256));
        }
        return s;
    }
    if let Some(Color::Rgb(r, g, b)) = s.fg {
        let fg = Color::Rgb(r, g, b);
        let mut constraints = Vec::with_capacity(surfaces.len());
        for &(orig_bg, mapped_bg) in surfaces {
            let tier = contrast_tier(contrast_ratio(fg, orig_bg));
            if tier > 0.0 {
                constraints.push((mapped_bg, tier));
            }
        }
        let idx = if constraints.is_empty() {
            rgb_to_ansi256(r, g, b)
        } else {
            rgb_to_ansi256_for_surfaces(r, g, b, &constraints)
        };
        s.fg = Some(Color::Indexed(idx));
    } else {
        s.fg = s.fg.map(|c| project_color(c, ColorMode::Ansi256));
    }
    s
}

fn map_theme_styles_ansi256(mut t: Theme, surfaces: &[(Color, Color)]) -> Theme {
    let map = |s: Style| map_style_ansi256(s, surfaces);
    t.bg = map(t.bg);
    t.text = map(t.text);
    t.muted = map(t.muted);
    t.line = map(t.line);
    t.focus = map(t.focus);
    t.selected = map(t.selected);
    t.error = map(t.error);
    t.warning = map(t.warning);
    t.success = map(t.success);
    t.added_line = map(t.added_line);
    t.removed_line = map(t.removed_line);
    t.added_words = map(t.added_words);
    t.removed_words = map(t.removed_words);
    t.gutter = map(t.gutter);
    t.gutter_current = map(t.gutter_current);
    t.current_line = map(t.current_line);
    t.selection = map(t.selection);
    t.preedit = map(t.preedit);
    t.search_match = map(t.search_match);
    t.current_match = map(t.current_match);
    t.caret = map(t.caret);
    t.conflict = map(t.conflict);
    t.atomic = map(t.atomic);
    t.popup = map(t.popup);
    t.popup_selected = map(t.popup_selected);
    t.editing_bar = map(t.editing_bar);
    t.held_bar = map(t.held_bar);
    t.divider = map(t.divider);
    t.diagnostic_error = map(t.diagnostic_error);
    t.diagnostic_warning = map(t.diagnostic_warning);
    t.diagnostic_info = map(t.diagnostic_info);
    t.diagnostic_hint = map(t.diagnostic_hint);
    t.syntax_keyword = map(t.syntax_keyword);
    t.syntax_string = map(t.syntax_string);
    t.syntax_number = map(t.syntax_number);
    t.syntax_comment = map(t.syntax_comment);
    t.syntax_function = map(t.syntax_function);
    t.syntax_name = map(t.syntax_name);
    for h in &mut t.heading {
        *h = map(*h);
    }
    t.code = map(t.code);
    t.link = map(t.link);
    t.quote = map(t.quote);
    t.heading_meta = map(t.heading_meta);
    t.front_matter = map(t.front_matter);
    t.html = map(t.html);
    t.math = map(t.math);
    t.footnote_ref = map(t.footnote_ref);
    t.footnote_def = map(t.footnote_def);
    for a in &mut t.alert {
        *a = map(*a);
    }
    t.table_header = map(t.table_header);
    t.table_cell = map(t.table_cell);
    t.table_border = map(t.table_border);
    t.list_marker = map(t.list_marker);
    t.image_alt = map(t.image_alt);
    t.change_added = map(t.change_added);
    t.change_changed = map(t.change_changed);
    t.change_deleted = map(t.change_deleted);
    t.change_conflict = map(t.change_conflict);
    t.change_untracked = map(t.change_untracked);
    t.section_heading = map(t.section_heading);
    t.hunk_header = map(t.hunk_header);
    t.hunk_current = map(t.hunk_current);
    t.control = map(t.control);
    t.control_disabled = map(t.control_disabled);
    t.field_focus = map(t.field_focus);
    t.canvas = map(t.canvas);
    t.selected_region = map(t.selected_region);
    t.text_disabled = map(t.text_disabled);
    t.info = map(t.info);
    t.diff_added_mark = map(t.diff_added_mark);
    t.diff_removed_mark = map(t.diff_removed_mark);
    for c in &mut t.ansi {
        *c = project_color(*c, ColorMode::Ansi256);
    }
    t
}

fn map_theme_colors(mut t: Theme, f: impl Fn(Color) -> Color + Copy) -> Theme {
    t.bg = map_style(t.bg, f);
    t.text = map_style(t.text, f);
    t.muted = map_style(t.muted, f);
    t.line = map_style(t.line, f);
    t.focus = map_style(t.focus, f);
    t.selected = map_style(t.selected, f);
    t.error = map_style(t.error, f);
    t.warning = map_style(t.warning, f);
    t.success = map_style(t.success, f);
    t.added_line = map_style(t.added_line, f);
    t.removed_line = map_style(t.removed_line, f);
    t.added_words = map_style(t.added_words, f);
    t.removed_words = map_style(t.removed_words, f);
    t.gutter = map_style(t.gutter, f);
    t.gutter_current = map_style(t.gutter_current, f);
    t.current_line = map_style(t.current_line, f);
    t.selection = map_style(t.selection, f);
    t.preedit = map_style(t.preedit, f);
    t.search_match = map_style(t.search_match, f);
    t.current_match = map_style(t.current_match, f);
    t.caret = map_style(t.caret, f);
    t.conflict = map_style(t.conflict, f);
    t.atomic = map_style(t.atomic, f);
    t.popup = map_style(t.popup, f);
    t.popup_selected = map_style(t.popup_selected, f);
    t.editing_bar = map_style(t.editing_bar, f);
    t.held_bar = map_style(t.held_bar, f);
    t.divider = map_style(t.divider, f);
    t.diagnostic_error = map_style(t.diagnostic_error, f);
    t.diagnostic_warning = map_style(t.diagnostic_warning, f);
    t.diagnostic_info = map_style(t.diagnostic_info, f);
    t.diagnostic_hint = map_style(t.diagnostic_hint, f);
    t.syntax_keyword = map_style(t.syntax_keyword, f);
    t.syntax_string = map_style(t.syntax_string, f);
    t.syntax_number = map_style(t.syntax_number, f);
    t.syntax_comment = map_style(t.syntax_comment, f);
    t.syntax_function = map_style(t.syntax_function, f);
    t.syntax_name = map_style(t.syntax_name, f);
    for h in &mut t.heading {
        *h = map_style(*h, f);
    }
    t.code = map_style(t.code, f);
    t.link = map_style(t.link, f);
    t.quote = map_style(t.quote, f);
    t.heading_meta = map_style(t.heading_meta, f);
    t.front_matter = map_style(t.front_matter, f);
    t.html = map_style(t.html, f);
    t.math = map_style(t.math, f);
    t.footnote_ref = map_style(t.footnote_ref, f);
    t.footnote_def = map_style(t.footnote_def, f);
    for a in &mut t.alert {
        *a = map_style(*a, f);
    }
    t.table_header = map_style(t.table_header, f);
    t.table_cell = map_style(t.table_cell, f);
    t.table_border = map_style(t.table_border, f);
    t.list_marker = map_style(t.list_marker, f);
    t.image_alt = map_style(t.image_alt, f);
    t.change_added = map_style(t.change_added, f);
    t.change_changed = map_style(t.change_changed, f);
    t.change_deleted = map_style(t.change_deleted, f);
    t.change_conflict = map_style(t.change_conflict, f);
    t.change_untracked = map_style(t.change_untracked, f);
    t.section_heading = map_style(t.section_heading, f);
    t.hunk_header = map_style(t.hunk_header, f);
    t.hunk_current = map_style(t.hunk_current, f);
    t.control = map_style(t.control, f);
    t.control_disabled = map_style(t.control_disabled, f);
    t.field_focus = map_style(t.field_focus, f);
    t.canvas = map_style(t.canvas, f);
    t.selected_region = map_style(t.selected_region, f);
    t.text_disabled = map_style(t.text_disabled, f);
    t.info = map_style(t.info, f);
    t.diff_added_mark = map_style(t.diff_added_mark, f);
    t.diff_removed_mark = map_style(t.diff_removed_mark, f);
    for c in &mut t.ansi {
        *c = f(*c);
    }
    t
}

/// Project a single colour to the requested [`ColorMode`].
#[must_use]
pub fn project_color(color: Color, mode: ColorMode) -> Color {
    match mode {
        ColorMode::TrueColor => color,
        ColorMode::Ansi256 => match color {
            Color::Rgb(r, g, b) => Color::Indexed(rgb_to_ansi256(r, g, b)),
            other => other,
        },
        ColorMode::Ansi16 => match color {
            Color::Rgb(r, g, b) => rgb_to_ansi16(r, g, b),
            Color::Indexed(idx) => {
                let (r, g, b) = ansi256_to_rgb(idx);
                rgb_to_ansi16(r, g, b)
            }
            other => other,
        },
        ColorMode::Monochrome => Color::Reset,
    }
}

/// Project a foreground colour to `mode` while preserving at least `min_ratio`
/// WCAG 2.1 contrast against the projected `bg` (`SPEC §5`, `A27`).
///
/// In [`ColorMode::Ansi256`], picks the nearest xterm-256 index (`16..=255`)
/// whose contrast against `project_color(bg, ColorMode::Ansi256)` meets
/// `min_ratio`.
#[must_use]
pub fn project_color_on_bg(fg: Color, bg: Color, mode: ColorMode, min_ratio: f64) -> Color {
    match mode {
        ColorMode::TrueColor => fg,
        ColorMode::Ansi256 => match fg {
            Color::Rgb(r, g, b) => {
                Color::Indexed(rgb_to_ansi256_contrast(r, g, b, bg, min_ratio))
            }
            other => other,
        },
        ColorMode::Ansi16 | ColorMode::Monochrome => project_color(fg, mode),
    }
}

const CUBE_LEVELS: [u8; 6] = [0, 95, 135, 175, 215, 255];

/// Decode an xterm-256 palette index into its canonical sRGB triplet.
#[must_use]
pub const fn ansi256_to_rgb(idx: u8) -> (u8, u8, u8) {
    match idx {
        0 => (0x00, 0x00, 0x00),
        1 => (0x80, 0x00, 0x00),
        2 => (0x00, 0x80, 0x00),
        3 => (0x80, 0x80, 0x00),
        4 => (0x00, 0x00, 0x80),
        5 => (0x80, 0x00, 0x80),
        6 => (0x00, 0x80, 0x80),
        7 => (0xc0, 0xc0, 0xc0),
        8 => (0x80, 0x80, 0x80),
        9 => (0xff, 0x00, 0x00),
        10 => (0x00, 0xff, 0x00),
        11 => (0xff, 0xff, 0x00),
        12 => (0x00, 0x00, 0xff),
        13 => (0xff, 0x00, 0xff),
        14 => (0x00, 0xff, 0xff),
        15 => (0xff, 0xff, 0xff),
        16..=231 => {
            let n = idx - 16;
            let r = CUBE_LEVELS[(n / 36) as usize];
            let g = CUBE_LEVELS[((n % 36) / 6) as usize];
            let b = CUBE_LEVELS[(n % 6) as usize];
            (r, g, b)
        }
        232..=255 => {
            let v = 8 + 10 * (idx - 232);
            (v, v, v)
        }
    }
}

/// Map an sRGB triplet to the closest xterm-256 index (`16..=255`).
#[must_use]
pub fn rgb_to_ansi256(r: u8, g: u8, b: u8) -> u8 {
    let mut best_idx = 16u8;
    let mut best_dist = u32::MAX;
    for idx in 16..=255u8 {
        let (cr, cg, cb) = ansi256_to_rgb(idx);
        let dr = i32::from(r) - i32::from(cr);
        let dg = i32::from(g) - i32::from(cg);
        let db = i32::from(b) - i32::from(cb);
        let dist = (dr * dr + dg * dg + db * db) as u32;
        if dist < best_dist {
            best_dist = dist;
            best_idx = idx;
        }
    }
    best_idx
}

/// Map an sRGB triplet to the closest xterm-256 index (`16..=255`) that meets
/// `min_ratio` WCAG contrast against `project_color(bg, ColorMode::Ansi256)`.
#[must_use]
pub fn rgb_to_ansi256_contrast(r: u8, g: u8, b: u8, bg: Color, min_ratio: f64) -> u8 {
    let mapped_bg = project_color(bg, ColorMode::Ansi256);
    rgb_to_ansi256_for_surfaces(r, g, b, &[(mapped_bg, min_ratio)])
}

fn rgb_to_ansi256_for_surfaces(r: u8, g: u8, b: u8, constraints: &[(Color, f64)]) -> u8 {
    let mut best_passing: Option<(u8, u32)> = None;
    let mut best_fallback: (u8, f64) = (16, f64::NEG_INFINITY);
    for idx in 16..=255u8 {
        let candidate = Color::Indexed(idx);
        let mut min_margin = f64::INFINITY;
        let mut passes = true;
        for &(bg, required) in constraints {
            let margin = contrast_ratio(candidate, bg) - required;
            if margin < 0.0 {
                passes = false;
            }
            if margin < min_margin {
                min_margin = margin;
            }
        }
        if passes {
            let (cr, cg, cb) = ansi256_to_rgb(idx);
            let dr = i32::from(r) - i32::from(cr);
            let dg = i32::from(g) - i32::from(cg);
            let db = i32::from(b) - i32::from(cb);
            let dist = (dr * dr + dg * dg + db * db) as u32;
            if best_passing.is_none_or(|(_, d)| dist < d) {
                best_passing = Some((idx, dist));
            }
        } else if min_margin > best_fallback.1 {
            best_fallback = (idx, min_margin);
        }
    }
    best_passing.map_or(best_fallback.0, |(idx, _)| idx)
}

const ANSI16_TABLE: [(Color, (u8, u8, u8)); 16] = [
    (Color::Black, (0x00, 0x00, 0x00)),
    (Color::Red, (0x80, 0x00, 0x00)),
    (Color::Green, (0x00, 0x80, 0x00)),
    (Color::Yellow, (0x80, 0x80, 0x00)),
    (Color::Blue, (0x00, 0x00, 0x80)),
    (Color::Magenta, (0x80, 0x00, 0x80)),
    (Color::Cyan, (0x00, 0x80, 0x80)),
    (Color::Gray, (0xc0, 0xc0, 0xc0)),
    (Color::DarkGray, (0x80, 0x80, 0x80)),
    (Color::LightRed, (0xff, 0x00, 0x00)),
    (Color::LightGreen, (0x00, 0xff, 0x00)),
    (Color::LightYellow, (0xff, 0xff, 0x00)),
    (Color::LightBlue, (0x00, 0x00, 0xff)),
    (Color::LightMagenta, (0xff, 0x00, 0xff)),
    (Color::LightCyan, (0x00, 0xff, 0xff)),
    (Color::White, (0xff, 0xff, 0xff)),
];

/// Map an sRGB triplet to the nearest standard 16-color ANSI constant.
#[must_use]
pub fn rgb_to_ansi16(r: u8, g: u8, b: u8) -> Color {
    let mut best = Color::White;
    let mut best_dist = u32::MAX;
    for (color, (cr, cg, cb)) in ANSI16_TABLE {
        let dr = i32::from(r) - i32::from(cr);
        let dg = i32::from(g) - i32::from(cg);
        let db = i32::from(b) - i32::from(cb);
        let dist = (dr * dr + dg * dg + db * db) as u32;
        if dist < best_dist {
            best_dist = dist;
            best = color;
        }
    }
    best
}

/// Extract sRGB channels from `Color::Rgb`, `Color::Indexed`, or standard ANSI16 constants.
#[must_use]
pub fn color_to_rgb(color: Color) -> Option<(u8, u8, u8)> {
    match color {
        Color::Rgb(r, g, b) => Some((r, g, b)),
        Color::Indexed(idx) => Some(ansi256_to_rgb(idx)),
        Color::Reset => None,
        other => ANSI16_TABLE
            .iter()
            .find(|(c, _)| *c == other)
            .map(|(_, rgb)| *rgb),
    }
}

/// WCAG 2.1 relative luminance for an sRGB triplet (`0.0` black .. `1.0` white).
#[must_use]
pub fn relative_luminance(r: u8, g: u8, b: u8) -> f64 {
    let channel = |c: u8| {
        let s = f64::from(c) / 255.0;
        if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/// WCAG 2.1 contrast ratio between `fg` and `bg` (`1.0..=21.0`).
///
/// Supports `Color::Rgb`, `Color::Indexed` (via exact xterm-256 RGB values),
/// and the 16 standard ANSI colors. Returns `1.0` when either colour is `Reset`.
#[must_use]
pub fn contrast_ratio(fg: Color, bg: Color) -> f64 {
    let (Some((fr, fg_, fb)), Some((br, bg_, bb))) = (color_to_rgb(fg), color_to_rgb(bg)) else {
        return 1.0;
    };
    let l1 = relative_luminance(fr, fg_, fb);
    let l2 = relative_luminance(br, bg_, bb);
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

fn colour<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Color, D::Error> {
    String::deserialize(deserializer)?
        .parse()
        .map_err(serde::de::Error::custom)
}

fn optional_colour<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Color>, D::Error> {
    Option::<String>::deserialize(deserializer)?
        .map(|text| text.parse().map_err(serde::de::Error::custom))
        .transpose()
}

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solarized_dark_all_18_role_pairs_meet_wcag_targets() {
        let pairs = solarized_dark_contrast_pairs();
        assert_eq!(pairs.len(), 18);
        for pair in pairs {
            let ratio = contrast_ratio(pair.fg, pair.bg);
            assert!(
                ratio >= pair.min_ratio,
                "pair {} on {} contrast {:.2} < target {:.1}",
                pair.fg_name,
                pair.bg_name,
                ratio,
                pair.min_ratio
            );
        }
    }

    #[test]
    fn ansi256_remaps_rgb_to_indexed_and_preserves_legible_contrast() {
        let theme = theme_for_mode(&THEOREM_SOLARIZED_DARK, ColorMode::Ansi256);
        assert!(matches!(theme.bg.bg, Some(Color::Indexed(_))));
        assert!(matches!(theme.text.fg, Some(Color::Indexed(_))));
        assert!(matches!(theme.error.fg, Some(Color::Indexed(_))));
        assert_ne!(theme.text.fg, theme.bg.bg);

        // Verify actual remapped xterm-256 contrast pairs for all 18 roles meet pair.min_ratio.
        for pair in solarized_dark_contrast_pairs() {
            let fg = project_color_on_bg(pair.fg, pair.bg, ColorMode::Ansi256, pair.min_ratio);
            let bg = project_color(pair.bg, ColorMode::Ansi256);
            assert!(matches!(fg, Color::Indexed(_)));
            assert!(matches!(bg, Color::Indexed(_)));
            let ratio = contrast_ratio(fg, bg);
            assert!(
                ratio >= pair.min_ratio,
                "256-color pair {} ({fg:?}) on {} ({bg:?}) contrast {:.2} < target {:.1}",
                pair.fg_name,
                pair.bg_name,
                ratio,
                pair.min_ratio
            );
        }

        // Verify theme_for_mode(..., ColorMode::Ansi256) itself lifts `syntax_number`
        // (#859900) on chrome.bg (234) and preserves required contrast on all mapped roles.
        let bg = theme.bg.bg.expect("theme.bg.bg indexed");
        let surface = theme.popup.bg.expect("theme.popup.bg indexed");
        assert!(
            contrast_ratio(theme.syntax_number.fg.unwrap(), bg) >= 4.5,
            "theme.syntax_number {:?} on {:?} contrast {:.2} < 4.5",
            theme.syntax_number.fg,
            bg,
            contrast_ratio(theme.syntax_number.fg.unwrap(), bg)
        );
        assert!(contrast_ratio(theme.text.fg.unwrap(), bg) >= 4.5);
        assert!(contrast_ratio(theme.muted.fg.unwrap(), bg) >= 4.5);
        assert!(contrast_ratio(theme.line.fg.unwrap(), bg) >= 3.0);
        assert!(contrast_ratio(theme.line.fg.unwrap(), surface) >= 3.0);
        assert!(contrast_ratio(theme.focus.fg.unwrap(), bg) >= 3.0);
        assert!(contrast_ratio(theme.caret.fg.unwrap(), theme.caret.bg.unwrap()) >= 4.5);
        assert!(contrast_ratio(theme.success.fg.unwrap(), bg) >= 4.5);
        assert!(contrast_ratio(theme.warning.fg.unwrap(), bg) >= 4.5);
        assert!(contrast_ratio(theme.error.fg.unwrap(), bg) >= 4.5);
        assert!(contrast_ratio(theme.error.fg.unwrap(), surface) >= 4.5);
        assert!(contrast_ratio(theme.info.fg.unwrap(), surface) >= 4.5);
        assert!(contrast_ratio(theme.syntax_function.fg.unwrap(), surface) >= 4.5);
        assert!(contrast_ratio(theme.diff_added_mark.fg.unwrap(), surface) >= 4.5);
        assert!(contrast_ratio(theme.diff_removed_mark.fg.unwrap(), surface) >= 4.5);
    }

    #[test]
    fn ansi16_and_monochrome_never_rely_on_color_alone() {
        for mode in [ColorMode::Ansi16, ColorMode::Monochrome] {
            let theme = theme_for_mode(&THEOREM_SOLARIZED_DARK, mode);
            assert!(theme.focus.add_modifier.contains(Modifier::REVERSED));
            assert!(theme.focus.add_modifier.contains(Modifier::BOLD));
            assert!(theme.selected.add_modifier.contains(Modifier::UNDERLINED));
            assert!(theme.error.add_modifier.contains(Modifier::BOLD));
            assert!(theme.error.add_modifier.contains(Modifier::UNDERLINED));
            assert!(theme.warning.add_modifier.contains(Modifier::UNDERLINED));
            assert!(theme.added_line.add_modifier.contains(Modifier::UNDERLINED));
            assert!(theme.removed_line.add_modifier.contains(Modifier::CROSSED_OUT));
            assert!(theme.control_disabled.add_modifier.contains(Modifier::DIM));
            assert_ne!(theme.focus.add_modifier, theme.selected.add_modifier);
            assert_ne!(theme.error.add_modifier, theme.warning.add_modifier);
            assert_ne!(theme.added_line.add_modifier, theme.removed_line.add_modifier);

            if mode == ColorMode::Monochrome {
                assert_eq!(theme.bg.fg, None);
                assert_eq!(theme.bg.bg, None);
                assert_eq!(theme.focus.fg, None);
                assert_eq!(theme.focus.bg, None);
                assert_eq!(theme.error.fg, None);
            }
        }
        assert_ne!(
            status_marker(StatusIndicator::Error),
            status_marker(StatusIndicator::Warning)
        );
        assert_ne!(
            status_marker(StatusIndicator::DiffAdded),
            status_marker(StatusIndicator::DiffRemoved)
        );
    }

    #[test]
    fn solarized_light_meets_core_contrast_targets() {
        let p = THEOREM_SOLARIZED_LIGHT;
        assert!(contrast_ratio(p.ink, p.bg) >= 4.5);
        assert!(contrast_ratio(p.muted, p.bg) >= 4.5);
        assert!(contrast_ratio(p.focus, p.bg) >= 4.5);
        assert!(contrast_ratio(p.error, p.bg) >= 4.5);
        assert!(contrast_ratio(p.warning, p.bg) >= 4.5);
        assert!(contrast_ratio(p.success, p.bg) >= 4.5);
    }
}
