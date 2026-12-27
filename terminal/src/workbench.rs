//! The Theo Web workbench mount (ARCHITECTURE sections 4, 8 and 9): the
//! interaction core of `theorem-workbench-core` drawn on Ratzilla's DOM
//! backend, driven by the React `Workbench` component through
//! `WorkbenchHandle`.
//!
//! Everything that decides something is plain Rust in [`Core`] and the free
//! functions below it, so the key conversion, the pointer-to-cell mapping and
//! the frame policy are tested on the host. The wasm-bindgen layer only moves
//! JSON and DOM events across.
//!
//! Effects and semantic updates reach JavaScript only after every borrow of the
//! core has ended, because the adapter may answer an effect by calling
//! `dispatch` in the same tick.

use std::{cell::RefCell, rc::Rc, str::FromStr};

use keybinds::{Key, KeyInput, Mods};
use ratatui::{
    Frame,
    layout::Rect,
    style::{Color, Modifier, Style},
};
use ratzilla::web_sys::{self, KeyboardEvent};
use serde::Deserialize;
use serde_json::{Value, json};
use theorem_workbench_core::{
    ActionId, Actor, ArrangementMsg, Button, Capability, Caret, CaretPhase, CaretShape,
    Composition, DockMsg, Effect, HostEvent, Inbound, Model, Msg, OpenTarget, PanelFactories,
    PanelKind, PlacedIcon, Pointer, PointerKind, RestoreError, SurfaceMode, Theme,
    agent::{AgentOutcome, action_msg, agent_outcome, agent_request},
    builtin,
    ids::ResourceKind,
    keys::{KeyIssue, KeyTable, Overrides, Platform},
    registry::{Capabilities, Presentation},
    semantics,
    semantics::{Publish, SemanticPublisher},
    update, view,
};
use theorem_workbench_dock::{CellMetrics, Dock, DockConfig, Preset};
use wasm_bindgen::prelude::*;

use crate::{
    BLINK_MS, CaretStyle, Drawn, Palette, Screen,
    cabinet_panel::CabinetLink,
    now, palette, run_frames,
    theo::{self, Directory},
    with_palette,
};

thread_local! {
    /// The palettes of the panes restyled on their own, by panel, while a
    /// workbench draws a frame; empty between frames, so another mount's panes
    /// never read them.
    static FRAME_PANES: RefCell<std::collections::HashMap<String, Palette>> =
        RefCell::new(Default::default());
}

/// The palette `panel` was restyled in, while its workbench draws, where it has one.
pub(crate) fn pane_palette(panel: &str) -> Option<Palette> {
    FRAME_PANES.with(|panes| panes.borrow().get(panel).copied())
}

/// Where other crates' panels are registered as they land. The picker's panel
/// and the placeholder for a kind this build cannot serve belong to the core
/// itself; the panels crate adds Files, whose opening and workspace identity go
/// through the core.
///
/// The editor is registered ahead of the Markdown panel when `editor_first`: the openers are
/// ranked, so which file opens where does not depend on the order.
fn factories_with(
    conversations: &Directory,
    cabinet: &CabinetLink,
    editor_first: bool,
) -> PanelFactories {
    let mut factories = PanelFactories::new();
    theorem_workbench_panels::register(&mut factories);
    theo::register(&mut factories, conversations);
    crate::cabinet_panel::register(&mut factories, cabinet);
    theorem_workbench_process::register(&mut factories, process_styles(), load_nonce());
    theorem_workbench_changes::register(&mut factories);
    theorem_workbench_ide::register(&mut factories);
    theorem_workbench_studio::register(&mut factories);
    if editor_first {
        theorem_workbench_editor::register(&mut factories);
        theorem_workbench_markdown_panel::register(&mut factories);
    } else {
        theorem_workbench_markdown_panel::register(&mut factories);
        theorem_workbench_editor::register(&mut factories);
    }
    factories
}

/// The registry the model starts from: the core's own, with the workflow
/// actions the process pane, Changes and the editor add to their kinds.
fn registry() -> theorem_workbench_core::registry::Registry {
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
    theorem_workbench_editor::extend_registry(&mut registry)
        .expect("the editor actions extend the document kind once");
    // Two presentations of a document (R48, AC-59): the editor shows every
    // text document, the Markdown panel is the alternate for Markdown files.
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

/// The process pane's colours from the page's palette: the sixteen ANSI colours
/// take the palette's roles (black the deep surface, red the error colour, and
/// so on), the default pair is ink on the surface, and the overlays are the
/// selection and a search tint.
fn process_styles() -> theorem_workbench_process::ProcessStyles {
    use theorem_workbench_vt::Palette as Vt;
    let p = palette();
    let ansi = ansi_of(&p);
    theorem_workbench_process::ProcessStyles::new(Vt {
        fg: p.ink,
        bg: p.bg,
        ansi,
        selection: Style::new().bg(p.selection),
        search_match: Style::new().fg(p.mark).add_modifier(Modifier::UNDERLINED),
        search_current: Style::new()
            .fg(p.mark)
            .add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
    })
}

/// The sixteen ANSI colours: each one the person set (the page sends them), the rest from the
/// palette's roles: black the
/// deep surface, red the error colour and so on, white the text. The bright eight are distinct
/// colours of the same hues, each carried a third of the way toward the bright text, with muted
/// for bright black and the bright text for bright white, so a program that tells a bright colour
/// from its normal one keeps the difference (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.2).
pub(crate) fn ansi_of(p: &Palette) -> [Color; 16] {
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
const BRIGHT_LIFT: f32 = 1.0 / 3.0;

/// `from` carried `t` of the way to `to`, channel by channel; a colour that is not RGB stays.
fn mix(from: Color, to: Color, t: f32) -> Color {
    match (from, to) {
        (Color::Rgb(r, g, b), Color::Rgb(r2, g2, b2)) => {
            let at =
                |a: u8, b: u8| (f32::from(a) + (f32::from(b) - f32::from(a)) * t).round() as u8;
            Color::Rgb(at(r, r2), at(g, g2), at(b, b2))
        }
        _ => from,
    }
}

/// Different on every page load, so input ids and attachment names never repeat
/// across reloads.
fn load_nonce() -> String {
    format!("{:x}", crate::now() as u64)
}

/// The core's style roles from the terminal's palette roles, so the workbench
/// changes with the workspace's theme exactly as the agent terminal does. The
/// state and diff roles take the palette field of the same name: a diff line is
/// text on the line's tint, changed words on the stronger one.
pub(crate) fn theme_of(p: &Palette) -> Theme {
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

// --- key conversion -----------------------------------------------------------------------

/// The modifier flags a DOM keyboard or pointer event carries.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Modifiers {
    ctrl_key: bool,
    alt_key: bool,
    shift_key: bool,
    meta_key: bool,
}

impl Modifiers {
    pub(crate) fn of(event: &KeyboardEvent) -> Self {
        Self {
            ctrl_key: event.ctrl_key(),
            alt_key: event.alt_key(),
            shift_key: event.shift_key(),
            meta_key: event.meta_key(),
        }
    }

    /// `keybinds` tells Cmd from Win; the DOM only says Meta.
    pub(crate) fn mods(self, platform: Platform) -> Mods {
        let mut mods = Mods::NONE;
        mods.set(Mods::CTRL, self.ctrl_key);
        mods.set(Mods::ALT, self.alt_key);
        mods.set(Mods::SHIFT, self.shift_key);
        let meta = if platform == Platform::Mac {
            Mods::CMD
        } else {
            Mods::WIN
        };
        mods.set(meta, self.meta_key);
        mods
    }
}

/// A DOM `KeyboardEvent.key` as a `keybinds` input, or `None` for a key that is
/// no input of its own: a lone modifier, a dead key, an IME's.
///
/// `keybinds` has converters for crossterm, termwiz, winit and iced and none
/// for the web, and Ratzilla's `KeyEvent` drops Meta, so the names go through
/// `keybinds`' own parser. The DOM spells arrows `ArrowUp` and the context menu
/// `ContextMenu`; every other name it sends the parser already knows.
fn key_input(key: &str, mods: Mods) -> Option<KeyInput> {
    let named = match key {
        "Shift" | "Control" | "Alt" | "AltGraph" | "Meta" | "OS" | "Super" | "Hyper" | "Fn"
        | "CapsLock" | "Dead" | "Process" | "Compose" | "Unidentified" | "" => return None,
        " " => Key::Char(' '),
        "ContextMenu" => Key::Menu,
        other => Key::from_str(other.strip_prefix("Arrow").unwrap_or(other)).ok()?,
    };
    match named {
        Key::Ignored | Key::Unidentified => None,
        // Shift is dropped from a character key, so a browser's lowercase `z` with Shift and a
        // command key would reach a panel as plain undo: the upper-case letter says redo.
        Key::Char(c)
            if c.is_ascii_lowercase()
                && mods.contains(Mods::SHIFT)
                && mods.intersects(Mods::CTRL | Mods::CMD) =>
        {
            Some(KeyInput::new(Key::Char(c.to_ascii_uppercase()), mods))
        }
        key => Some(KeyInput::new(key, mods)),
    }
}

/// The character printed on a key, from its position (`KeyboardEvent.code`, the US layout the
/// chords are written in), or `None` for a key that is not a letter, digit or punctuation key.
///
/// On a Mac, Option changes what a key reports: `event.key` is "†" for Option+T and a dead key
/// for Option+E, so a chord with Option in it is looked up by where the key is.
// SOURCING: `keybinds` has no DOM converter and `keyboard-types` models `Code` without a table
// from a code to its character, so the forty-seven keys are spelled here.
fn positional_key(code: &str) -> Option<String> {
    let one = |rest: &str, ok: fn(&char) -> bool| {
        let mut chars = rest.chars();
        match (chars.next(), chars.next()) {
            (Some(c), None) if ok(&c) => Some(c.to_ascii_lowercase().to_string()),
            _ => None,
        }
    };
    if let Some(letter) = code.strip_prefix("Key") {
        return one(letter, char::is_ascii_uppercase);
    }
    if let Some(digit) = code.strip_prefix("Digit") {
        return one(digit, char::is_ascii_digit);
    }
    let c = match code {
        "Minus" => '-',
        "Equal" => '=',
        "BracketLeft" => '[',
        "BracketRight" => ']',
        "Backslash" => '\\',
        "Semicolon" => ';',
        "Quote" => '\'',
        "Comma" => ',',
        "Period" => '.',
        "Slash" => '/',
        "Backquote" => '`',
        _ => return None,
    };
    Some(c.to_string())
}

/// A keydown as two inputs: the key the browser reports, and, on a Mac with Option held, the
/// key by its position. The second is the chord a person meant when Option turned the first
/// into another character.
pub(crate) fn key_inputs(
    key: &str,
    code: &str,
    mods: Mods,
    platform: Platform,
) -> (Option<KeyInput>, Option<KeyInput>) {
    let reported = key_input(key, mods);
    let positional = (platform == Platform::Mac && mods.contains(Mods::ALT))
        .then(|| positional_key(code))
        .flatten()
        // A shifted letter is its capital everywhere else (the browser reports `F` for
        // Shift+F), and the panels bind the capital.
        .map(|k| match mods.contains(Mods::SHIFT) {
            true => k.to_ascii_uppercase(),
            false => k,
        })
        .and_then(|k| key_input(&k, mods));
    (reported, positional)
}

pub(crate) fn is_bare_printable(input: &KeyInput) -> bool {
    matches!(input.key(), Key::Char(_))
        && !input
            .mods()
            .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN)
}

// --- pointer ------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum PointerType {
    Down,
    Up,
    Move,
    Wheel,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum WireButton {
    #[default]
    Left,
    Middle,
    Right,
}

/// What the page sends for `pointer(json)`: DOM coordinates and flags, so the
/// page does no cell arithmetic.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct PointerInput {
    #[serde(rename = "type")]
    kind: PointerType,
    #[serde(default)]
    button: WireButton,
    client_x: f64,
    client_y: f64,
    #[serde(default)]
    delta_x: f64,
    #[serde(default)]
    delta_y: f64,
    /// `WheelEvent.deltaMode`: 0 pixels, 1 lines, 2 pages.
    #[serde(default)]
    delta_mode: u8,
    /// `event.detail`: the press count. Absent or 0 is a single press.
    #[serde(default)]
    detail: u16,
    #[serde(flatten)]
    mods: Modifiers,
}

/// The cell under a point, from the grid's top left corner in client
/// coordinates. A point left of or above the grid is cell zero, which is where a
/// drag that leaves the grid is held.
fn cell_at(client: (f64, f64), origin: (f64, f64), cell: CellMetrics) -> (u16, u16) {
    let axis = |at: f64, from: f64, size: f32| {
        let n = ((at - from) / f64::from(size)).floor();
        if n.is_finite() && n > 0.0 {
            n.min(f64::from(u16::MAX)) as u16
        } else {
            0
        }
    };
    (
        axis(client.0, origin.0, cell.width_px),
        axis(client.1, origin.1, cell.height_px),
    )
}

/// Whole cells for one wheel axis. A pixel delta smaller than a cell still
/// moves one, so a trackpad's first tick is not lost.
fn wheel_cells(delta: f64, mode: u8, cell_px: f32, page_cells: u16) -> i16 {
    let cells = match mode {
        1 => delta,
        2 => delta * f64::from(page_cells),
        _ => delta / f64::from(cell_px),
    };
    let rounded = cells.round();
    let whole = if rounded == 0.0 && cells != 0.0 {
        cells.signum()
    } else {
        rounded
    };
    whole.clamp(f64::from(i16::MIN), f64::from(i16::MAX)) as i16
}

/// The press count the core takes: the DOM's `detail`, never below 1.
fn clicks_of(detail: u16) -> u8 {
    detail.clamp(1, u16::from(u8::MAX)) as u8
}

fn pointer_msg(
    input: &PointerInput,
    origin: (f64, f64),
    cell: CellMetrics,
    rows: u16,
    platform: Platform,
) -> Msg {
    let (x, y) = cell_at((input.client_x, input.client_y), origin, cell);
    let button = match input.button {
        WireButton::Left => Button::Left,
        WireButton::Middle => Button::Middle,
        WireButton::Right => Button::Right,
    };
    let kind = match input.kind {
        PointerType::Down => PointerKind::Down(button),
        PointerType::Up => PointerKind::Up(button),
        PointerType::Move => PointerKind::Move,
        PointerType::Wheel => PointerKind::Wheel {
            dx: wheel_cells(input.delta_x, input.delta_mode, cell.width_px, rows),
            dy: wheel_cells(input.delta_y, input.delta_mode, cell.height_px, rows),
        },
    };
    Msg::Pointer(Pointer {
        kind,
        x,
        y,
        mods: input.mods.mods(platform),
        clicks: clicks_of(input.detail),
    })
}

// --- inbound messages ---------------------------------------------------------------------

/// A `dispatch` payload: the core's one tagged inbound type
/// (`{"channel": "completion" | "host", ...}`).
fn inbound(json: &str) -> Result<Msg, String> {
    serde_json::from_str::<Inbound>(json)
        .map(Msg::from)
        .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct TextInput {
    text: String,
}

/// One step of an input-method composition from the page's input surface
/// (`compositionstart`, `compositionupdate`, `compositionend`).
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum CompositionInput {
    Start,
    Update { text: String },
    End { text: String },
}

impl From<CompositionInput> for Composition {
    fn from(input: CompositionInput) -> Self {
        match input {
            CompositionInput::Start => Composition::Start,
            CompositionInput::Update { text } => Composition::Update { text },
            CompositionInput::End { text } => Composition::End { text },
        }
    }
}

// --- first frame -------------------------------------------------------------------------

/// Something that happens once, when a frame has first been drawn, for a
/// callback that may be registered before or after it.
struct FirstFrame<T> {
    drawn: bool,
    waiting: Option<T>,
}

impl<T> FirstFrame<T> {
    fn new() -> Self {
        Self {
            drawn: false,
            waiting: None,
        }
    }

    /// A callback to run when the first frame is drawn. Returned back when it
    /// is already drawn, for the caller to run now.
    fn when_drawn(&mut self, callback: T) -> Option<T> {
        if self.drawn {
            Some(callback)
        } else {
            self.waiting = Some(callback);
            None
        }
    }

    /// A frame was drawn: the waiting callback, the first time only.
    fn drew(&mut self) -> Option<T> {
        self.drawn = true;
        self.waiting.take()
    }
}

// --- the core -----------------------------------------------------------------------------

/// What one animation frame owes the page.
struct Step {
    effects: Vec<Effect>,
    /// Cross-panel intents emitted while running in single-panel mode.
    host_events: Vec<HostEvent>,
    /// The semantic tree or the diff since the last one sent, as JSON.
    semantics: Option<String>,
    redraw: bool,
}

/// The model and the policy around it. No browser.
struct Core {
    model: Model,
    publisher: SemanticPublisher,
    theme: Theme,
    platform: Platform,
    cell: Option<CellMetrics>,
    /// The icons the last frame carried, as the page's image layer draws them.
    icons: Vec<PlacedIcon>,
    /// A message went through since the last frame: semantics may have moved
    /// even when nothing needs drawing.
    touched: bool,
    /// The grid was rebuilt blank or the theme changed: draw whatever the model says.
    repaint: bool,
    /// The default arrangement's Files panel has been asked for (or a saved
    /// layout replaced the default), so it is not asked for again.
    files_opened: bool,
    /// The same for Changes, which opens beside Files and shows over it.
    changes_opened: bool,
    /// The same for Threads, alone in the first group.
    threads_opened: bool,
    /// Theo, the main region's principal panel, has been asked for (or a saved
    /// layout replaced the default).
    theo_opened: bool,
    /// The companion drawer's initial usable terminal has been opened (or a saved
    /// layout / explicit reveal replaced the first-entry default).
    shell_opened: bool,
    /// The newest conversation snapshot the model was given, for the panels the
    /// core has not bound to a conversation yet.
    conversations: Directory,
    /// The Artifacts panel's link to the page's cabinet controller.
    cabinet: CabinetLink,
    /// When the person last typed, so a blinking caret holds solid a beat after each key.
    typed_at: f64,
    /// The layout geometry last handed to the page and its epoch, so a page
    /// layer polling each frame is told only when the panes moved.
    geometry: (u64, String),
    /// Set when model or layout state changes so idle `layout_geometry` polls
    /// return `None` in O(1) without recomputing or serializing JSON.
    geometry_dirty: bool,
    /// Which cells of the last frame hold something to read, kept only while a
    /// presence layer asks (`set_presence`): the layer prefers empty cells.
    occupancy: Option<Occupancy>,
    /// The workspace's palette where the page resolved one of its own over the
    /// application's (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.4).
    workspace_palette: Option<Palette>,
    /// A pane's palette where it has one of its own, by panel: its theme is in
    /// the model; the palette is kept for its caret's colour.
    pane_palettes: std::collections::HashMap<String, Palette>,
    /// How the person wants the caret drawn.
    cursor: CursorLook,
}

/// The non-blank cells of one drawn frame, row by row.
#[derive(Default)]
struct Occupancy {
    area: ratatui::layout::Rect,
    cells: Vec<bool>,
}

impl Occupancy {
    fn record(&mut self, buf: &ratatui::buffer::Buffer) {
        self.area = buf.area;
        self.cells.clear();
        self.cells
            .extend(buf.content.iter().map(|cell| !cell.symbol().trim().is_empty()));
    }

    /// How many cells of `rect` held something in the last frame.
    fn count(&self, rect: ratatui::layout::Rect) -> u32 {
        let rect = rect.intersection(self.area);
        let width = usize::from(self.area.width);
        let mut n = 0;
        for y in rect.top()..rect.bottom() {
            let row = usize::from(y - self.area.y) * width;
            for x in rect.left()..rect.right() {
                n += u32::from(self.cells.get(row + usize::from(x - self.area.x)) == Some(&true));
            }
        }
        n
    }
}

impl Core {
    /// The workspace's palette: its own where the page resolved one, else the page's.
    fn workspace_palette(&self) -> Palette {
        self.workspace_palette.unwrap_or_else(palette)
    }

    /// The palette the caret is drawn in: its pane's where that has one.
    fn caret_palette(&self) -> Palette {
        self.model
            .focus()
            .panel
            .as_ref()
            .and_then(|p| self.pane_palettes.get(p.as_str()))
            .copied()
            .unwrap_or_else(|| self.workspace_palette())
    }

    /// The key table for this platform from the person's overrides (JSON, the
    /// core's own `Overrides`), handed to the model; the picker's shortcut
    /// hints are drawn from it. The issues are bindings the table refused.
    fn set_overrides(&mut self, json: &str) -> Result<Vec<KeyIssue>, serde_json::Error> {
        let overrides: Overrides = serde_json::from_str(json)?;
        let (table, issues) = KeyTable::build(self.model.registry(), self.platform, &overrides);
        self.model.set_keys(table);
        self.touched = true;
        Ok(issues)
    }

    fn new(platform: Platform) -> Self {
        Self::with_editor_first(platform, false)
    }

    fn with_editor_first(platform: Platform, editor_first: bool) -> Self {
        Self::build(platform, editor_first, |_| {})
    }

    /// As `with_editor_first`, letting `tweak` change the factories before the model is built.
    fn build(
        platform: Platform,
        editor_first: bool,
        tweak: impl FnOnce(&mut PanelFactories),
    ) -> Self {
        #[cfg(test)]
        let (registry, keys) = if platform == Platform::Other {
            static OTHER_DEFAULTS: std::sync::OnceLock<(
                theorem_workbench_core::registry::Registry,
                KeyTable,
            )> = std::sync::OnceLock::new();
            OTHER_DEFAULTS
                .get_or_init(|| {
                    let reg = registry();
                    let (k, _) = KeyTable::build(&reg, Platform::Other, &Overrides::default());
                    (reg, k)
                })
                .clone()
        } else {
            let reg = registry();
            let (k, _) = KeyTable::build(&reg, platform, &Overrides::default());
            (reg, k)
        };
        #[cfg(not(test))]
        let (registry, keys) = {
            let reg = registry();
            let (k, _) = KeyTable::build(&reg, platform, &Overrides::default());
            (reg, k)
        };
        let (dock, _regions) = Dock::from_preset(DockConfig::default(), Preset::Default);
        let conversations = Directory::default();
        let cabinet = CabinetLink::default();
        let mut factories = factories_with(&conversations, &cabinet, editor_first);
        tweak(&mut factories);
        let mut model = Model::new(registry, factories, keys, Capabilities::default(), dock);
        // The core draws its own notice row; nothing here takes notices from the queue.
        model.set_notice_queue(false);
        // Each mount is its own page session: the ids its panels mint for owners that outlive it
        // (document operation ids) must never repeat another mount's.
        model.set_client(crate::page_session());
        Self {
            model,
            publisher: SemanticPublisher::default(),
            icons: vec![],
            theme: Theme::plain(),
            platform,
            cell: None,
            touched: true,
            repaint: true,
            files_opened: false,
            changes_opened: false,
            threads_opened: false,
            theo_opened: false,
            shell_opened: false,
            conversations,
            cabinet,
            typed_at: 0.0,
            geometry: (0, String::new()),
            geometry_dirty: true,
            occupancy: None,
            workspace_palette: None,
            pane_palettes: Default::default(),
            cursor: CursorLook::default(),
        }
    }

    fn single_panel(platform: Platform, kind: &str, state: &Value) -> Self {
        let mut core = Self::with_editor_first(platform, true);
        core.files_opened = true;
        core.changes_opened = true;
        core.threads_opened = true;
        core.theo_opened = true;
        core.shell_opened = true;
        let _ = core.model.mount_single_panel(&PanelKind::new(kind), state);
        core
    }

    fn update(&mut self, msg: Msg) -> Vec<Effect> {
        let is_tick = matches!(msg, Msg::Tick);
        let is_pointer_move = matches!(
            &msg,
            Msg::Pointer(p) if matches!(p.kind, PointerKind::Move)
        );
        if !is_tick && !is_pointer_move {
            self.touched = true;
            self.geometry_dirty = true;
            if matches!(
                msg,
                Msg::Key(_) | Msg::Text(_) | Msg::Paste(_) | Msg::Composition(_)
            ) {
                self.typed_at = now();
            }
            self.conversations.observe(&msg);
        }
        let effects = update(&mut self.model, msg);
        if (is_tick || is_pointer_move) && !effects.is_empty() {
            self.touched = true;
            self.geometry_dirty = true;
        }
        effects
    }

    fn receive(&mut self, msg: Msg, visible: bool) -> Vec<Effect> {
        let settle_hidden = !visible && matches!(&msg, Msg::Completion(_));
        let mut effects = self.update(msg);
        // A completed request can free a queued checkpoint while no animation frame is running.
        if settle_hidden {
            effects.extend(self.update(Msg::Tick));
        }
        effects
    }

    /// A saved layout replaces the default arrangement, which is then never opened.
    fn restore(&mut self, value: Value) -> Result<(), RestoreError> {
        self.touched = true;
        self.geometry_dirty = true;
        self.files_opened = true;
        self.changes_opened = true;
        self.threads_opened = true;
        self.theo_opened = true;
        self.shell_opened = true;
        self.model.restore(value).map(|_| ())
    }

    /// Ask for a panel by its own focus action, as a person's key would.
    fn focus(&mut self, action: &str) -> Vec<Effect> {
        self.update(Msg::Action {
            id: ActionId::new(action),
            actor: Actor::Human,
        })
    }

    /// Run an action for an agent run through the same `update` a key uses.
    /// The answer says the action was dispatched or why it was not; it does
    /// not say the effects succeeded.
    fn agent_act(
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

    /// Run an action for the person, as the accessible overlay's buttons do.
    /// The same path and answer as `agent_act`; the actor is the only difference.
    fn person_act(&mut self, action: &str, panel: Option<&str>) -> (AgentOutcome, Vec<Effect>) {
        self.run_for(action_msg(action, Actor::Human, panel))
    }

    fn run_for(&mut self, msg: Msg) -> (AgentOutcome, Vec<Effect>) {
        self.model.capture_notices();
        let effects = self.update(msg);
        let notices = self.model.take_captured();
        let acted = self.model.take_acted_panel();
        (agent_outcome(&notices, effects.len(), acted.as_ref()), effects)
    }

    /// Every action the registry offers, as the agent sees it (JSON).
    fn agent_catalog(&self) -> String {
        let catalog = self.model.registry().catalog(self.model.capabilities());
        serde_json::to_string(&catalog).unwrap_or_else(|_| "[]".to_owned())
    }

    /// Apply a measured grid. Nothing happens when it is the grid already held.
    fn resize(&mut self, area: Rect, metrics: CellMetrics) -> Vec<Effect> {
        self.cell = Some(metrics);
        let held = self.model.viewport();
        if held.is_some_and(|v| v.area == area && v.metrics == metrics) {
            return vec![];
        }
        self.update(Msg::Resize { area, metrics })
    }

    /// A key from the page. Returns whether the workbench consumed it, so the
    /// page can `preventDefault`, and the effects it caused.
    ///
    /// - The picker open, or a chord in the key table: consumed.
    /// - A bare printable key while the focused panel takes text: not consumed
    ///   and not sent. The browser types it into the host-input textarea and
    ///   `text_input` delivers it once, with IME and dead keys handled.
    /// - Any other key is sent to the panel. Navigation and editing keys are
    ///   consumed; an unresolved Ctrl, Alt or Cmd chord is not, so the browser
    ///   keeps its copy, paste, reload and zoom.
    #[cfg(test)]
    fn key(&mut self, input: KeyInput) -> (bool, Vec<Effect>) {
        self.press(Some(input), None)
    }

    /// A keydown as `key_inputs` reads it. The positional chord wins only when the workbench
    /// would act on it, and is then consumed; otherwise the reported key goes its usual way, so
    /// Option still types its characters (é, ß) into a panel that binds nothing to them.
    fn press(
        &mut self,
        reported: Option<KeyInput>,
        positional: Option<KeyInput>,
    ) -> (bool, Vec<Effect>) {
        self.press_with_repeat(reported, positional, false)
    }

    fn press_with_repeat(
        &mut self,
        reported: Option<KeyInput>,
        positional: Option<KeyInput>,
        repeat: bool,
    ) -> (bool, Vec<Effect>) {
        let key_msg = |input| {
            if repeat {
                Msg::KeyRepeat(input)
            } else {
                Msg::Key(input)
            }
        };
        if let Some(chord) = positional
            && self.model.takes_chord(&chord)
        {
            return (true, self.update(key_msg(chord)));
        }
        match reported {
            Some(input) => self.reported_key(input, repeat),
            None => (false, vec![]),
        }
    }

    fn reported_key(&mut self, input: KeyInput, repeat: bool) -> (bool, Vec<Effect>) {
        let key_msg = |k| {
            if repeat {
                Msg::KeyRepeat(k)
            } else {
                Msg::Key(k)
            }
        };
        let focus = self.model.focus();
        let owner = focus.panel.as_ref();
        let text_entry = owner
            .and_then(|id| self.model.panel(id))
            .is_some_and(|panel| panel.text_entry());
        let resolved = self.model.resolve_key_action(&input, owner).is_some();
        if focus.modal || resolved {
            return (true, self.update(key_msg(input)));
        }
        if is_bare_printable(&input) && text_entry {
            return (false, vec![]);
        }
        let chord = input
            .mods()
            .intersects(Mods::CTRL | Mods::ALT | Mods::CMD | Mods::WIN);
        (!chord, self.update(key_msg(input)))
    }

    /// The grid was rebuilt blank: the next frame draws everything.
    fn invalidate(&mut self) {
        self.repaint = true;
    }

    /// One animation frame: settle the grid, tick, and say what is owed. A draw
    /// only when the model or the theme changed since the last one; semantics
    /// whenever anything moved, as the diff from the last tree sent, so frames
    /// coalesced into one redraw still publish every change.
    fn step(&mut self, area: Rect, cell: CellMetrics, theme: Theme) -> Step {
        let mut effects = self.resize(area, cell);
        let has = |core: &Self, name: &str| core.model.capabilities().has(&Capability::new(name));
        if self.model.surface_mode() == SurfaceMode::SinglePanel {
            // Single-panel host: never spawn dock defaults; only tick the hosted panel.
        } else if self.model.is_companion() {
            // Opening the drawer for the first time starts one usable terminal using the
            // configured default profile — no Threads column, no resting "Add tool" page,
            // and no duplicate processes on reopen. An explicit reveal (e.g. expanding an
            // inline agent terminal) takes precedence and stays focused.
            let selected = self.model.focus().panel;
            if selected.is_some() || self.model.has_panel_kind("shell") {
                self.shell_opened = true;
            }
            if !self.shell_opened && has(self, "environment") {
                self.shell_opened = true;
                effects.extend(self.focus("shell.open"));
            }
            if !self.theo_opened {
                self.theo_opened = true;
                effects.extend(self.focus("theo.focus"));
                if let Some(panel) = selected {
                    effects.extend(self.update(Msg::Dock(DockMsg::FocusPanel(panel))));
                } else if self.model.has_panel_kind("shell") {
                    effects.extend(self.focus("shell.open"));
                }
            }
        } else {
            // The default full-workspace arrangement: Threads in Left, Theo in Main,
            // Changes and Files in Tools. Never leaves a resting "Add tool" explanation page.
            let threads = !self.threads_opened && has(self, "threads");
            let changes = !self.changes_opened && has(self, "scm");
            let files = !self.files_opened && has(self, "files");
            let opening_defaults = !self.theo_opened || threads || changes || files;
            let selected = opening_defaults.then(|| self.model.focus().panel).flatten();
            if !self.theo_opened {
                self.theo_opened = true;
                effects.extend(self.focus("theo.focus"));
            }
            if threads {
                self.threads_opened = true;
                effects.extend(self.focus("threads.focus"));
            }
            if changes {
                self.changes_opened = true;
                effects.extend(self.focus("changes.open"));
            }
            if files {
                self.files_opened = true;
                effects.extend(self.focus("files.focus"));
                if changes {
                    effects.extend(self.focus("changes.open"));
                }
            }
            if let Some(panel) = selected {
                effects.extend(self.update(Msg::Dock(DockMsg::FocusPanel(panel))));
            } else if threads || changes || files {
                effects.extend(self.focus("theo.focus"));
            }
        }
        effects.extend(self.update(Msg::Tick));
        if theme != self.theme {
            self.theme = theme;
            self.repaint = true;
        }
        let redraw = self.model.take_dirty() | std::mem::take(&mut self.repaint);
        if redraw {
            self.geometry_dirty = true;
        }
        let semantics = (redraw || self.touched).then(|| self.publish()).flatten();
        let host_events = self.model.take_host_events();
        self.touched = false;
        Step {
            effects,
            host_events,
            semantics,
            redraw,
        }
    }

    fn publish(&mut self) -> Option<String> {
        match self.publisher.publish(semantics(&self.model)) {
            Publish::Full(tree) => Some(json!({"type": "full", "tree": tree}).to_string()),
            Publish::Diff(diff) => Some(json!({"type": "diff", "diff": diff}).to_string()),
            Publish::Unchanged => None,
        }
    }

    /// Draws the frame. `view` ends with the icon pass, so no icon sentinel reaches the grid;
    /// the icons it collected are kept for the page's image layer.
    fn draw(&mut self, frame: &mut Frame) {
        let area = frame.area();
        self.draw_into(area, frame.buffer_mut());
    }

    /// Draws the frame into `buf`.
    fn draw_into(&mut self, area: Rect, buf: &mut ratatui::buffer::Buffer) {
        // What the panels draw from the palette themselves (Theo's transcript,
        // its canvas and call blocks) takes the workspace's, and a restyled
        // pane's its own, as the theme the core draws the rest in does.
        FRAME_PANES.with(|panes| panes.borrow_mut().clone_from(&self.pane_palettes));
        self.icons = with_palette(self.workspace_palette(), || {
            view(&self.model, area, buf, &self.theme)
        });
        FRAME_PANES.with(|panes| panes.borrow_mut().clear());
        if let Some(occupancy) = &mut self.occupancy {
            occupancy.record(buf);
        }
    }

    /// The icons of the last frame as JSON (`PlacedIcon[]`).
    fn icons_json(&self) -> String {
        serde_json::to_string(&self.icons).unwrap_or_else(|_| "[]".to_owned())
    }
}

// --- the page ------------------------------------------------------------------------------

/// Hands effects and the semantic update to the page. Called with no borrow of
/// the core held.
/// An effect as the host callback receives it: the envelope names who it is
/// for, an agent run or (left out) the person.
fn effect_json(effect: &Effect) -> serde_json::Result<String> {
    serde_json::to_string(effect)
}

fn host_event_json(event: &HostEvent) -> serde_json::Result<String> {
    let value = match event {
        HostEvent::Open(target) => {
            let reveal = target.reveal().map(|(line, column)| {
                json!({ "line": line, "column": column })
            });
            let target_kind = match target {
                OpenTarget::File { .. } => "file",
                OpenTarget::FileView { .. } => "fileView",
                OpenTarget::FileAt { .. } => "fileAt",
                OpenTarget::Commit { .. } => "commit",
                OpenTarget::Revision { .. } => "revision",
                OpenTarget::Untitled { .. } => "untitled",
                OpenTarget::Delegation { .. } => "delegation",
                OpenTarget::Terminal { .. } => "terminal",
                OpenTarget::SideChat { .. } => "sideChat",
                OpenTarget::Studio { .. } => "studio",
                _ => "other",
            };
            json!({
                "type": "open",
                "targetKind": target_kind,
                "fallbackKind": target.fallback_kind(),
                "state": target.state(),
                "reveal": reveal,
            })
        }
        HostEvent::Reference(reference) => json!({
            "type": "reference",
            "reference": reference,
        }),
        HostEvent::SwitchConversation { project, thread } => json!({
            "type": "switchConversation",
            "project": project,
            "thread": thread,
        }),
    };
    serde_json::to_string(&value)
}

fn deliver_host_events(on_host_event: Option<&js_sys::Function>, events: &[HostEvent]) {
    let Some(callback) = on_host_event else {
        return;
    };
    for event in events {
        match host_event_json(event) {
            Ok(json) => {
                let _ = callback.call1(&JsValue::NULL, &JsValue::from_str(&json));
            }
            Err(error) => web_sys::console::error_1(&JsValue::from_str(&format!(
                "workbench: host event not serializable: {error}"
            ))),
        }
    }
}

fn deliver(
    on_effect: &js_sys::Function,
    on_semantics: &js_sys::Function,
    effects: &[Effect],
    semantics: Option<&str>,
) {
    for effect in effects {
        match effect_json(effect) {
            Ok(json) => {
                let _ = on_effect.call1(&JsValue::NULL, &JsValue::from_str(&json));
            }
            Err(error) => web_sys::console::error_1(&JsValue::from_str(&format!(
                "workbench: effect not serializable: {error}"
            ))),
        }
    }
    if let Some(json) = semantics {
        let _ = on_semantics.call1(&JsValue::NULL, &JsValue::from_str(json));
    }
}

/// The caret shape a person chose, or the panel's own (`Panel`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum CursorShape {
    #[default]
    Panel,
    Block,
    Bar,
    Underline,
}

/// How the person wants the caret drawn: its shape, and whether it may blink
/// (`None` lets the panel decide; reduced motion is steady whatever this says).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct CursorLook {
    pub(crate) shape: CursorShape,
    pub(crate) blink: Option<bool>,
}

impl CursorLook {
    fn parse(shape: &str, blink: Option<bool>) -> Self {
        let shape = match shape {
            "block" => CursorShape::Block,
            "bar" => CursorShape::Bar,
            "underline" => CursorShape::Underline,
            _ => CursorShape::Panel,
        };
        Self { shape, blink }
    }
}

/// How the page draws the model's caret: an absolutely positioned element over the grid (never a
/// character or a cell style in it), blinking only when the panel asked and the person has not
/// asked for reduced motion (the model answers that as `Steady`), and the hidden input field
/// moved to the same cell so the IME's candidate window opens there.
fn caret_style(
    caret: Option<Caret>,
    cell: (f32, f32),
    typed_at: f64,
    now: f64,
    color: &str,
    look: CursorLook,
) -> CaretStyle {
    let (width, height) = cell;
    let hidden = CaretStyle {
        overlay: "display:none".to_owned(),
        field: String::new(),
    };
    let Some(caret) = caret else {
        return hidden;
    };
    let lit = match caret.phase {
        CaretPhase::Hidden => return hidden,
        CaretPhase::Steady => true,
        // A person who turned blinking off keeps a steady caret.
        CaretPhase::Blinking if look.blink == Some(false) => true,
        CaretPhase::Blinking => (((now - typed_at) / BLINK_MS) as u64).is_multiple_of(2),
    };
    let (left, top) = (f32::from(caret.x) * width, f32::from(caret.y) * height);
    let ink = if lit { color } else { "transparent" };
    // The person's shape replaces a focused caret's; the outlined one, which
    // says the panel does not hold the keyboard, stays as it is.
    let shape = match (caret.shape, look.shape) {
        (CaretShape::HollowBlock, _) | (_, CursorShape::Panel) => caret.shape,
        (_, CursorShape::Block) => CaretShape::FilledBlock,
        (_, CursorShape::Bar) => CaretShape::Bar,
        (_, CursorShape::Underline) => {
            return CaretStyle {
                overlay: format!(
                    "position:absolute;pointer-events:none;box-sizing:border-box;\
                     border-bottom:2px solid {ink};width:{width}px;\
                     left:{left}px;top:{top}px;height:{height}px"
                ),
                field: format!("left:{left}px;top:{top}px;width:{width}px;height:{height}px"),
            };
        }
    };
    let look = match shape {
        CaretShape::HollowBlock => format!("border:1px solid {ink};width:{width}px"),
        CaretShape::FilledBlock => format!("background:{ink};width:{width}px"),
        CaretShape::Bar => format!("background:{ink};width:2px"),
    };
    CaretStyle {
        overlay: format!(
            "position:absolute;pointer-events:none;box-sizing:border-box;{look};\
             left:{left}px;top:{top}px;height:{height}px"
        ),
        field: format!("left:{left}px;top:{top}px;width:{width}px;height:{height}px"),
    }
}

/// What the frame loop draws.
struct Mounted {
    core: Rc<RefCell<Core>>,
    on_effect: js_sys::Function,
    on_semantics: js_sys::Function,
    /// Receives the frame's icons (JSON) when they differ from the last ones sent.
    on_icons: js_sys::Function,
    /// Receives cross-panel intents and label updates in single-panel mode.
    on_host_event: Option<js_sys::Function>,
    sent_icons: Option<String>,
    sent_label: Option<String>,
    cell: (f32, f32),
    first_frame: Rc<RefCell<FirstFrame<js_sys::Function>>>,
}

impl Drawn for Mounted {
    fn set_cell(&mut self, cell: (f32, f32)) {
        self.cell = cell;
    }

    fn text_caret(&self, now: f64) -> Option<CaretStyle> {
        let core = self.core.borrow();
        let color = core.caret_palette().cursor().to_string();
        Some(caret_style(
            core.model.caret(),
            self.cell,
            core.typed_at,
            now,
            &color,
            core.cursor,
        ))
    }

    fn wants_frame(&mut self, area: Rect) -> bool {
        let metrics = CellMetrics::new(self.cell.0, self.cell.1);
        let workspace = self.core.borrow().workspace_palette();
        let step = self
            .core
            .borrow_mut()
            .step(area, metrics, theme_of(&workspace));
        deliver(
            &self.on_effect,
            &self.on_semantics,
            &step.effects,
            step.semantics.as_deref(),
        );
        deliver_host_events(self.on_host_event.as_ref(), &step.host_events);
        if let Some(callback) = self.on_host_event.as_ref() {
            let label_json = self
                .core
                .borrow()
                .model
                .single_panel_tab_label()
                .map(|l| json!({"type": "tabLabel", "title": l.title, "modified": l.modified}).to_string());
            if label_json != self.sent_label {
                if let Some(json) = &label_json {
                    let _ = callback.call1(&JsValue::NULL, &JsValue::from_str(json));
                }
                self.sent_label = label_json;
            }
        }
        step.redraw
    }

    fn draw(&mut self, frame: &mut Frame) {
        let mut core = self.core.borrow_mut();
        core.draw(frame);
        // The panels that were not drawn in this frame report gone.
        core.cabinet.frame_end();
        core.conversations.face().frame_end();
    }

    fn drawn(&mut self) {
        // Called with no borrow of the core held, as every delivery to the page is.
        let icons = self.core.borrow().icons_json();
        if self.sent_icons.as_deref() != Some(&icons) {
            let _ = self
                .on_icons
                .call1(&JsValue::NULL, &JsValue::from_str(&icons));
            self.sent_icons = Some(icons);
        }
        let waiting = self.first_frame.borrow_mut().drew();
        if let Some(callback) = waiting {
            let _ = callback.call0(&JsValue::NULL);
        }
    }

    fn repaint(&mut self) {
        self.core.borrow_mut().invalidate();
    }
}

pub(crate) fn platform_of(window: &web_sys::Window) -> Platform {
    let navigator = window.navigator();
    let mac = |text: Result<String, JsValue>| text.is_ok_and(|t| t.contains("Mac"));
    if mac(navigator.platform()) || mac(navigator.user_agent()) {
        Platform::Mac
    } else {
        Platform::Other
    }
}

fn js_error(error: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

/// The mounted workbench. React calls these from its own event handlers.
#[wasm_bindgen]
pub struct WorkbenchHandle {
    frames: Rc<crate::FrameLoop>,
    core: Rc<RefCell<Core>>,
    parent: web_sys::Element,
    /// Cached `(left, top, measured_at_ms)` of `parent` so `pointermove` does not
    /// trigger synchronous layout reflows (`getBoundingClientRect`) on every pixel.
    parent_origin: std::cell::Cell<Option<(f64, f64, f64)>>,
    on_effect: js_sys::Function,
    on_semantics: js_sys::Function,
    on_host_event: Option<js_sys::Function>,
    first_frame: Rc<RefCell<FirstFrame<js_sys::Function>>>,
}

#[wasm_bindgen]
impl WorkbenchHandle {
    /// Calls `callback` once the first frame is on the page: at once if it
    /// already is. A story or an oracle is ready from then, not from mount.
    pub fn when_drawn(&self, callback: js_sys::Function) {
        let now = self.first_frame.borrow_mut().when_drawn(callback);
        if let Some(callback) = now {
            let _ = callback.call0(&JsValue::NULL);
        }
    }

    fn send(&self, msg: Msg) {
        let (effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let effects = core.update(msg);
            let host_events = core.model.take_host_events();
            (effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
    }

    /// A completion or a host message (JSON), as the adapter produces them.
    pub fn dispatch(&self, json: &str) -> Result<(), JsValue> {
        let msg = inbound(json).map_err(js_error)?;
        let (effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let effects = core.receive(msg, self.frames.visible.get());
            let host_events = core.model.take_host_events();
            (effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        Ok(())
    }

    /// A keydown; true when the workbench consumed it and the page should
    /// `preventDefault`.
    pub fn key(&self, event: KeyboardEvent) -> bool {
        let platform = self.core.borrow().platform;
        let mods = Modifiers::of(&event).mods(platform);
        let repeat = event.repeat();
        let (reported, positional) = key_inputs(&event.key(), &event.code(), mods, platform);
        let (consumed, effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let (consumed, effects) = core.press_with_repeat(reported, positional, repeat);
            let host_events = core.model.take_host_events();
            (consumed, effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        consumed
    }

    /// A pointer event (JSON `{type, button?, clientX, clientY, deltaX?,
    /// deltaY?, deltaMode?, ctrlKey?, altKey?, shiftKey?, metaKey?}`). The
    /// cell is worked out here from the grid's position and the measured cell.
    pub fn pointer(&self, json: &str) -> Result<(), JsValue> {
        let input: PointerInput = serde_json::from_str(json).map_err(js_error)?;
        let now_ms = now();
        let origin = match self.parent_origin.get() {
            Some((left, top, at))
                if matches!(input.kind, PointerType::Move) && now_ms - at < 250.0 =>
            {
                (left, top)
            }
            _ => {
                let rect = self.parent.get_bounding_client_rect();
                let measured = (rect.left(), rect.top());
                self.parent_origin
                    .set(Some((measured.0, measured.1, now_ms)));
                measured
            }
        };
        let (cell, rows, platform) = {
            let core = self.core.borrow();
            let rows = core.model.viewport().map_or(0, |v| v.area.height);
            (core.cell, rows, core.platform)
        };
        // No frame has measured a cell yet: there is no grid to point at.
        let Some(cell) = cell else {
            return Ok(());
        };
        self.send(pointer_msg(&input, origin, cell, rows, platform));
        Ok(())
    }

    /// Text the host-input textarea committed: typed characters or a finished
    /// IME composition (JSON `{text}`).
    pub fn text_input(&self, json: &str) -> Result<(), JsValue> {
        let input: TextInput = serde_json::from_str(json).map_err(js_error)?;
        self.send(Msg::Text(input.text));
        Ok(())
    }

    /// A composition step (JSON `{type: "start"}`, `{type: "update", text}` or
    /// `{type: "end", text}`). The committed text of an `end` arrives here and
    /// never also through `text_input`.
    pub fn composition(&self, json: &str) -> Result<(), JsValue> {
        let input: CompositionInput = serde_json::from_str(json).map_err(js_error)?;
        self.send(Msg::Composition(input.into()));
        Ok(())
    }

    pub fn paste(&self, text: &str) {
        self.send(Msg::Paste(text.to_owned()));
    }

    /// Pauses rendering while the shell keeps the workspace and its sessions mounted.
    pub fn set_visible(&self, visible: bool) {
        let was_visible = self.frames.visible.get();
        self.frames.set_visible(visible);
        if was_visible && !visible {
            // Let panels checkpoint held work before the next frame would have run.
            self.send(Msg::Tick);
        }
    }

    pub fn set_focused(&self, focused: bool) {
        self.send(Msg::Focus(focused));
    }

    /// Whether the workbench stands beside the conversation (docked at the
    /// side or bottom of the sheet) rather than taking the whole sheet; call
    /// it on mount and whenever the placement changes. The core decides what
    /// a companion leaves out.
    pub fn set_companion(&self, companion: bool) {
        self.send(Msg::Companion(companion));
    }

    /// Whether the workbench is the immersive workspace: panes edge to edge,
    /// each strip ending in its pane controls, stacked panes meeting with no
    /// row between them. The page then draws the seams from `layout_geometry`.
    pub fn set_immersive(&self, immersive: bool) {
        self.send(Msg::Immersive(immersive));
    }

    /// Serialized view state of the hosted panel in single-panel mode (JSON).
    pub fn panel_state(&self) -> Option<String> {
        self.core
            .borrow()
            .model
            .single_panel_state()
            .map(|value| value.to_string())
    }

    /// Current tab label (`{title, modified}`) of the hosted panel in single-panel mode.
    pub fn panel_tab_label(&self) -> Option<String> {
        self.core
            .borrow()
            .model
            .single_panel_tab_label()
            .map(|l| json!({"title": l.title, "modified": l.modified}).to_string())
    }

    /// Retarget or remount the single hosted panel from `(kind, state_json)`.
    pub fn set_panel(&self, kind: &str, state_json: &str) -> Result<(), JsValue> {
        let state: Value = if state_json.trim().is_empty() {
            Value::Null
        } else {
            serde_json::from_str(state_json).map_err(js_error)?
        };
        let (effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let effects = core.model.mount_single_panel(&PanelKind::new(kind), &state);
            core.touched = true;
            core.repaint = true;
            core.geometry_dirty = true;
            let host_events = core.model.take_host_events();
            (effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        Ok(())
    }

    /// Tear down the hosted single panel with detach-only semantics (never ending
    /// running terminal processes or destroying workspace files).
    pub fn teardown_panel(&self) {
        let effects = {
            let mut core = self.core.borrow_mut();
            core.touched = true;
            core.model.teardown_single_panel()
        };
        if !effects.is_empty() {
            deliver(&self.on_effect, &self.on_semantics, &effects, None);
        }
    }

    /// Take hold of the splitter `path` (as `layout_geometry` names it) from
    /// the page's pixel handle on a seam: the pointer moves that follow, sent
    /// through `pointer`, drag it until the pointer comes up.
    pub fn grab_splitter(&self, path: &str) -> Result<(), JsValue> {
        let path = theorem_workbench_core::geometry::parse_path(path)
            .ok_or_else(|| JsValue::from_str("a splitter path is 0 and 1 digits"))?;
        self.send(Msg::Dock(DockMsg::GrabSplitter(path)));
        Ok(())
    }

    /// Where the panes and seams are, in cells, as JSON `{epoch, geometry}`,
    /// or nothing while `since` is the latest epoch. The seams, splitter
    /// handles and presence layer read it; none of them lay anything out.
    pub fn layout_geometry(&self, since: f64) -> Option<String> {
        let mut core = self.core.borrow_mut();
        if !core.geometry_dirty {
            let (epoch, json) = &core.geometry;
            return (*epoch > 0 && *epoch as f64 != since)
                .then(|| format!("{{\"epoch\":{epoch},\"geometry\":{json}}}"));
        }
        core.geometry_dirty = false;
        let geometry = theorem_workbench_core::geometry::layout_geometry(&core.model)?;
        let json = serde_json::to_string(&geometry).ok()?;
        if json != core.geometry.1 {
            core.geometry = (core.geometry.0 + 1, json);
        }
        let (epoch, json) = &core.geometry;
        (*epoch as f64 != since).then(|| format!("{{\"epoch\":{epoch},\"geometry\":{json}}}"))
    }

    /// Whether a presence layer is over the grid: while it is, each frame
    /// notes which cells hold something to read, for `occupied`.
    pub fn set_presence(&self, on: bool) {
        let mut core = self.core.borrow_mut();
        match (on, core.occupancy.is_some()) {
            (true, false) => {
                core.occupancy = Some(Occupancy::default());
                core.repaint = true;
            }
            (false, true) => core.occupancy = None,
            _ => {}
        }
    }

    /// How many cells of the rectangle (in cells) held something to read in
    /// the last frame; 0 while no presence layer asked (`set_presence`).
    pub fn occupied(&self, x: u16, y: u16, width: u16, height: u16) -> u32 {
        self.core
            .borrow()
            .occupancy
            .as_ref()
            .map_or(0, |o| o.count(ratatui::layout::Rect::new(x, y, width, height)))
    }

    /// The workspace's terminal palette, resolved by the page over the
    /// application's (the same JSON as `set_palette`), or `None` to draw in the
    /// application's again. Live: sessions are not restarted.
    pub fn set_workspace_palette(&self, json: Option<String>) -> Result<(), JsValue> {
        let palette = json
            .map(|json| serde_json::from_str::<Palette>(&json))
            .transpose()
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut core = self.core.borrow_mut();
        if core.workspace_palette != palette {
            core.workspace_palette = palette;
            core.repaint = true;
        }
        Ok(())
    }

    /// One pane's terminal palette, resolved by the page over the workspace's,
    /// or `None` to draw it in the workspace's again.
    pub fn set_pane_palette(&self, panel: &str, json: Option<String>) -> Result<(), JsValue> {
        let palette = json
            .map(|json| serde_json::from_str::<Palette>(&json))
            .transpose()
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut core = self.core.borrow_mut();
        let id = theorem_workbench_core::ids::PanelInstanceId::new(panel);
        match palette {
            Some(p) => {
                core.pane_palettes.insert(panel.to_owned(), p);
                core.model.set_pane_theme(id, Some(theme_of(&p)));
            }
            None => {
                core.pane_palettes.remove(panel);
                core.model.set_pane_theme(id, None);
            }
        }
        Ok(())
    }

    /// How the caret is drawn: `block`, `bar`, `underline`, or anything else
    /// for each panel's own; and whether it may blink (`undefined`: the panel's choice).
    pub fn set_cursor(&self, shape: &str, blink: Option<bool>) {
        self.core.borrow_mut().cursor = CursorLook::parse(shape, blink);
    }

    /// The appearance records the layout keeps, as JSON
    /// `{"workspace": value|null, "panes": {panel: value}}`: the page resolves
    /// them over the application's theme and sends back the palettes.
    pub fn appearance_overrides(&self) -> String {
        let core = self.core.borrow();
        let panes: serde_json::Map<String, Value> = core
            .model
            .dock()
            .tab_appearances()
            .map(|(id, value)| (id.0.clone(), value.clone()))
            .collect();
        serde_json::json!({
            "workspace": core.model.workspace_appearance(),
            "panes": panes,
        })
        .to_string()
    }

    /// Keep the workspace's appearance record (JSON), or remove it with
    /// `None`. It is saved with the layout. True when it changed.
    pub fn set_workspace_appearance(&self, json: Option<String>) -> Result<bool, JsValue> {
        let value = json
            .map(|json| serde_json::from_str::<Value>(&json))
            .transpose()
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(self.core.borrow_mut().model.set_workspace_appearance(value))
    }

    /// Keep a pane's appearance record (JSON) on its tab, or remove it with
    /// `None`. True when it changed.
    pub fn set_pane_appearance(&self, panel: &str, json: Option<String>) -> Result<bool, JsValue> {
        let value = json
            .map(|json| serde_json::from_str::<Value>(&json))
            .transpose()
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(self.core.borrow_mut().model.set_pane_appearance(
            &theorem_workbench_core::ids::PanelInstanceId::new(panel),
            value,
        ))
    }

    /// The pane whose appearance the person asked to edit, once, as JSON
    /// `{"panel": id|null}` (null: the whole workspace).
    pub fn take_appearance_request(&self) -> Option<String> {
        self.core
            .borrow_mut()
            .model
            .take_appearance_request()
            .map(|request| serde_json::to_string(&request).unwrap_or_default())
    }

    /// The person's reduced-motion preference, from
    /// `matchMedia('(prefers-reduced-motion: reduce)')`; call it on mount and
    /// again whenever that query changes.
    pub fn set_reduced_motion(&self, reduced: bool) {
        self.send(Msg::ReducedMotion(reduced));
    }

    /// The cabinet controller's view for `project` (JSON), given to the Artifacts panels.
    pub fn cabinet_set_view(&self, project: &str, json: &str) -> Result<(), JsValue> {
        let link = self.core.borrow().cabinet.clone();
        link.set_view(project, json).map_err(js_error)
    }

    /// Where the Artifacts panel is, as JSON, or nothing while `since` is the latest epoch.
    pub fn cabinet_geometry(&self, since: f64) -> Option<String> {
        self.core.borrow().cabinet.geometry_json(since as u64)
    }

    /// The actions the Artifacts panel's keys and pointer produced (a JSON array).
    pub fn cabinet_actions(&self) -> String {
        self.core.borrow().cabinet.take_actions()
    }

    /// A command from the page's own cabinet controls; true when the cabinet used it.
    pub fn cabinet_command(&self, json: &str) -> bool {
        let link = self.core.borrow().cabinet.clone();
        link.command(json)
    }

    /// Saved arrangements (JSON, the core's `ArrangementMsg`): `{"type":"load"}` once the adapter
    /// is ready and again after an account change; `save`, `apply`, `rename` and `delete`.
    pub fn arrangement(&self, json: &str) -> Result<(), JsValue> {
        let msg: ArrangementMsg = serde_json::from_str(json).map_err(js_error)?;
        self.send(Msg::Arrangement(msg));
        Ok(())
    }

    /// The presets and the account's saved arrangements, as JSON `[{name, builtin}]`.
    pub fn arrangements(&self) -> String {
        let list: Vec<Value> = self
            .core
            .borrow()
            .model
            .arrangements()
            .into_iter()
            .map(|a| json!({ "name": a.name, "builtin": a.builtin }))
            .collect();
        Value::Array(list).to_string()
    }

    /// Process bindings for this browser tab, kept independently of saved arrangements.
    pub fn terminal_views(&self) -> Result<String, JsValue> {
        serde_json::to_string(&self.core.borrow().model.terminal_views()).map_err(js_error)
    }

    pub fn restore_terminal_views(&self, json: &str) -> Result<(), JsValue> {
        let views = serde_json::from_str(json).map_err(js_error)?;
        self.core.borrow_mut().model.restore_terminal_views(views);
        Ok(())
    }

    /// Bring a host-listed terminal into view, reusing its existing panel.
    pub fn reveal_terminal(
        &self,
        workspace: String,
        session: String,
        backend: String,
    ) -> Result<bool, JsValue> {
        let backend = serde_json::from_value(Value::String(backend)).map_err(js_error)?;
        Ok(self
            .core
            .borrow_mut()
            .model
            .reveal_terminal(workspace, session, backend))
    }

    /// Open or focus a workspace file in the native Ratzilla editor panel,
    /// optionally placing the caret at a 1-based line and UTF-16 column.
    pub fn reveal_file(
        &self,
        workspace: String,
        path: String,
        line: Option<u32>,
        column: Option<u32>,
    ) -> bool {
        let (opened, effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let (opened, mut effects) = if core.model.surface_mode() == SurfaceMode::SinglePanel {
                core.model
                    .reveal_single_panel_file(workspace, path, line, column)
            } else {
                (
                    core.model.reveal_file(workspace, path, line, column),
                    Vec::new(),
                )
            };
            if opened {
                core.touched = true;
                core.repaint = true;
                core.geometry_dirty = true;
                effects.extend(core.update(Msg::Tick));
            }
            let host_events = core.model.take_host_events();
            (opened, effects, host_events)
        };
        if !effects.is_empty() {
            deliver(&self.on_effect, &self.on_semantics, &effects, None);
        }
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        opened
    }

    /// Reveal the activity entry through the existing side-chat panel and owner.
    pub fn reveal_side_chat(
        &self,
        project: String,
        conversation: String,
        reopen: Option<String>,
    ) -> bool {
        let mut core = self.core.borrow_mut();
        core.conversations.project().as_deref() == Some(project.as_str())
            && core.model.reveal_side_chat(project, conversation, reopen)
    }

    /// The measured cell in CSS pixels as JSON `{width, height}`, once a frame has measured it.
    pub fn cell_size(&self) -> Option<String> {
        let core = self.core.borrow();
        let cell = core.cell?;
        Some(json!({ "width": cell.width_px, "height": cell.height_px }).to_string())
    }

    /// Whether the page has a face to lay over the Theo panel's reserved cells.
    pub fn set_face(&self, on: bool) {
        self.core.borrow().conversations.face().set_wanted(on);
    }

    /// The face's cells as JSON `{epoch, cells}`, or nothing while `since` is the latest epoch.
    pub fn face_geometry(&self, since: f64) -> Option<String> {
        self.core
            .borrow()
            .conversations
            .face()
            .geometry_json(since as u64)
    }

    /// The registry's actions as the agent sees them (JSON array of
    /// `CatalogEntry`): availability and reasons as they stand now. Human-only
    /// actions are listed with `humanOnly: true`; they are not the agent's to run.
    pub fn agent_catalog(&self) -> String {
        self.core.borrow().agent_catalog()
    }

    /// Run `action` for the agent run `run_id` through the same `update` a key
    /// uses, aimed at the panel instance `panel` (an id from the semantic tree)
    /// when given, with `args` (JSON: `{"input"?: string, "option"?: string}`)
    /// as the action's arguments when it takes any. Effects go out through the
    /// effect callback.
    ///
    /// Returns JSON, exactly one of
    /// `{"outcome":"accepted","effects":n,"notices":[...],"panel"?:"panel-3"}` or
    /// `{"outcome":"refused","code":"unknown_action"|"human_only"|"unavailable"|"unknown_panel"|"empty_run"|"invalid_args","reason":"..."}`.
    /// "accepted" means the action was dispatched, not that its effects
    /// succeeded: those are answered later as completions. `panel` is the
    /// panel the action opened or acted on. A refusal emits nothing and
    /// changes nothing except the notice the person sees.
    pub fn agent_act(
        &self,
        action: &str,
        run_id: &str,
        panel: Option<String>,
        args: Option<String>,
    ) -> String {
        let (outcome, effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let (outcome, effects) =
                core.agent_act(action, run_id, panel.as_deref(), args.as_deref());
            let host_events = core.model.take_host_events();
            (outcome, effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        serde_json::to_string(&outcome).unwrap_or_default()
    }

    /// Run `action` for the person, aimed at `panel` when given: what a button
    /// of the accessible overlay does. Same path and same JSON as `agent_act`
    /// (`refused` codes: `unknown_action`, `unavailable`, `unknown_panel`), but
    /// the actor is the person, so human-only actions are allowed here and only
    /// here.
    pub fn act(&self, action: &str, panel: Option<String>) -> String {
        let (outcome, effects, host_events) = {
            let mut core = self.core.borrow_mut();
            let (outcome, effects) = core.person_act(action, panel.as_deref());
            let host_events = core.model.take_host_events();
            (outcome, effects, host_events)
        };
        deliver(&self.on_effect, &self.on_semantics, &effects, None);
        deliver_host_events(self.on_host_event.as_ref(), &host_events);
        serde_json::to_string(&outcome).unwrap_or_default()
    }

    /// The semantic tree as it is now (JSON), the same one `on_semantics`
    /// publishes and `workbench.read` returns.
    pub fn semantics(&self) -> Result<String, JsValue> {
        serde_json::to_string(&semantics(&self.core.borrow().model)).map_err(js_error)
    }

    /// The icons of the last frame (JSON, `PlacedIcon[]`), the same ones `on_icons` delivers.
    pub fn icons(&self) -> String {
        self.core.borrow().icons_json()
    }

    /// Replaces the layout with a saved document (JSON). Until the layout
    /// owner's completion is routed to the model by `dispatch`, the page loads
    /// it here.
    pub fn restore(&self, json: &str) -> Result<(), JsValue> {
        let value: Value = serde_json::from_str(json).map_err(js_error)?;
        self.core.borrow_mut().restore(value).map_err(js_error)
    }

    /// Rebuilds the key table from the person's overrides (JSON: `{version,
    /// bind, unbind}`; `{"version":1}` is the defaults) and gives it to the
    /// model. Returns the bindings the table refused, as a JSON array.
    pub fn set_keys(&self, overrides_json: &str) -> Result<String, JsValue> {
        let mut core = self.core.borrow_mut();
        let issues = core.set_overrides(overrides_json).map_err(js_error)?;
        serde_json::to_string(&issues).map_err(js_error)
    }

    /// The layout document to save (JSON).
    pub fn document(&self) -> String {
        self.core.borrow().model.document().to_string()
    }
}

/// Mounts the workbench into the element with `parent_id`, which it fills and
/// which must be positioned. `on_effect` receives each effect as a JSON string;
/// `on_semantics` the first semantic tree and then each diff
/// (`{type: "full", tree}` or `{type: "diff", diff}`), `on_icons` the frame's icons
/// (`PlacedIcon[]`) each time they change. Frames run until the
/// element leaves the page; mount once per element.
#[wasm_bindgen]
pub fn mount_workbench(
    parent_id: &str,
    on_effect: js_sys::Function,
    on_semantics: js_sys::Function,
    on_icons: js_sys::Function,
) -> Result<WorkbenchHandle, JsValue> {
    let screen = Screen::new_fast(parent_id)?;
    let platform = platform_of(&web_sys::window().ok_or("no window")?);
    let core = Rc::new(RefCell::new(Core::new(platform)));
    let parent = screen.parent.clone();
    let first_frame = Rc::new(RefCell::new(FirstFrame::new()));
    let frames = run_frames(
        screen,
        Rc::new(RefCell::new(Mounted {
            core: core.clone(),
            on_effect: on_effect.clone(),
            on_semantics: on_semantics.clone(),
            on_icons,
            on_host_event: None,
            sent_icons: None,
            sent_label: None,
            cell: (0.0, 0.0),
            first_frame: first_frame.clone(),
        })),
    );
    Ok(WorkbenchHandle {
        frames,
        core,
        parent,
        parent_origin: std::cell::Cell::new(None),
        on_effect,
        on_semantics,
        on_host_event: None,
        first_frame,
    })
}

/// Mounts a single chromeless workbench panel (`document`, `files`, `shell`,
/// `diagnostics`, etc.) into `parent_id` without inner dock tabs, splitters, or
/// status chrome. Cross-panel intents (`open`, `reference`, `switchConversation`)
/// and live label changes (`tabLabel`) are delivered to `on_host_event`.
#[wasm_bindgen]
pub fn mount_panel(
    parent_id: &str,
    kind: &str,
    initial_state_json: &str,
    on_effect: js_sys::Function,
    on_semantics: js_sys::Function,
    on_icons: js_sys::Function,
    on_host_event: js_sys::Function,
) -> Result<WorkbenchHandle, JsValue> {
    let state: Value = if initial_state_json.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(initial_state_json).map_err(js_error)?
    };
    let screen = Screen::new_fast(parent_id)?;
    let platform = platform_of(&web_sys::window().ok_or("no window")?);
    let core = Rc::new(RefCell::new(Core::single_panel(platform, kind, &state)));
    let parent = screen.parent.clone();
    let first_frame = Rc::new(RefCell::new(FirstFrame::new()));
    let frames = run_frames(
        screen,
        Rc::new(RefCell::new(Mounted {
            core: core.clone(),
            on_effect: on_effect.clone(),
            on_semantics: on_semantics.clone(),
            on_icons,
            on_host_event: Some(on_host_event.clone()),
            sent_icons: None,
            sent_label: None,
            cell: (0.0, 0.0),
            first_frame: first_frame.clone(),
        })),
    );
    Ok(WorkbenchHandle {
        frames,
        core,
        parent,
        parent_origin: std::cell::Cell::new(None),
        on_effect,
        on_semantics,
        on_host_event: Some(on_host_event),
        first_frame,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use theorem_workbench_core::{HostMessage, keys::parse_chord};

    const CELL: CellMetrics = CellMetrics {
        width_px: 8.0,
        height_px: 16.0,
    };
    const AREA: Rect = Rect {
        x: 0,
        y: 0,
        width: 120,
        height: 40,
    };

    /// Wide enough for the three groups side by side (224 + 480 + 320 px).
    const WIDE: Rect = Rect {
        x: 0,
        y: 0,
        width: 200,
        height: 40,
    };

    fn press(chord: &str) -> KeyInput {
        parse_chord(chord, Platform::Other).unwrap()
    }

    fn core() -> Core {
        core_ordered(false)
    }

    fn core_ordered(editor_first: bool) -> Core {
        let mut core = Core::with_editor_first(Platform::Other, editor_first);
        core.step(AREA, CELL, Theme::plain());
        core
    }

    #[test]
    fn dom_key_names_become_inputs() {
        let none = Mods::NONE;
        assert_eq!(
            key_input("ArrowDown", none).map(|k| k.key()),
            Some(Key::Down)
        );
        assert_eq!(key_input("Escape", none).map(|k| k.key()), Some(Key::Esc));
        assert_eq!(key_input("Enter", none).map(|k| k.key()), Some(Key::Enter));
        assert_eq!(
            key_input("PageUp", none).map(|k| k.key()),
            Some(Key::PageUp)
        );
        assert_eq!(key_input("F5", none).map(|k| k.key()), Some(Key::F5));
        assert_eq!(key_input(" ", none).map(|k| k.key()), Some(Key::Char(' ')));
        assert_eq!(key_input("+", none).map(|k| k.key()), Some(Key::Char('+')));
        assert_eq!(key_input("é", none).map(|k| k.key()), Some(Key::Char('é')));
        assert_eq!(
            key_input("ContextMenu", none).map(|k| k.key()),
            Some(Key::Menu)
        );
    }

    #[test]
    fn composition_steps_from_the_page_become_core_composition_messages() {
        let step =
            |json: &str| Composition::from(serde_json::from_str::<CompositionInput>(json).unwrap());
        assert_eq!(step(r#"{"type":"start"}"#), Composition::Start);
        assert_eq!(
            step(r#"{"type":"update","text":"にほ"}"#),
            Composition::Update {
                text: "にほ".into()
            }
        );
        assert_eq!(
            step(r#"{"type":"end","text":"日本"}"#),
            Composition::End {
                text: "日本".into()
            }
        );
        assert!(serde_json::from_str::<CompositionInput>(r#"{"type":"middle"}"#).is_err());
    }

    #[test]
    fn keys_that_are_not_inputs_are_dropped() {
        for key in [
            "Shift",
            "Control",
            "Alt",
            "Meta",
            "Dead",
            "Process",
            "Unidentified",
            "",
        ] {
            assert_eq!(key_input(key, Mods::NONE), None, "{key}");
        }
        assert_eq!(key_input("NotAKey", Mods::NONE), None);
    }

    #[test]
    fn modifiers_keep_their_meaning() {
        let event = Modifiers {
            ctrl_key: true,
            shift_key: true,
            meta_key: true,
            ..Modifiers::default()
        };
        assert_eq!(
            event.mods(Platform::Mac),
            Mods::CTRL | Mods::SHIFT | Mods::CMD
        );
        assert_eq!(
            event.mods(Platform::Other),
            Mods::CTRL | Mods::SHIFT | Mods::WIN
        );
        // Shift is part of a character's own case, so it only survives on named keys.
        let upper = key_input("A", Mods::CTRL | Mods::SHIFT).unwrap();
        assert_eq!((upper.key(), upper.mods()), (Key::Char('A'), Mods::CTRL));
        let back = key_input("Tab", Mods::SHIFT).unwrap();
        assert_eq!((back.key(), back.mods()), (Key::Tab, Mods::SHIFT));
    }

    #[test]
    fn a_point_maps_to_the_cell_under_it() {
        let origin = (100.0, 50.0);
        assert_eq!(cell_at((100.0, 50.0), origin, CELL), (0, 0));
        assert_eq!(cell_at((107.9, 65.9), origin, CELL), (0, 0));
        assert_eq!(cell_at((108.0, 66.0), origin, CELL), (1, 1));
        assert_eq!(
            cell_at((100.0 + 8.0 * 30.0 + 3.0, 50.0 + 16.0 * 7.0), origin, CELL),
            (30, 7)
        );
        // Left of or above the grid is the first cell; far past it is clamped.
        assert_eq!(cell_at((10.0, -5.0), origin, CELL), (0, 0));
        assert_eq!(cell_at((1e12, 1e12), origin, CELL), (u16::MAX, u16::MAX));
        assert_eq!(cell_at((f64::NAN, f64::INFINITY), origin, CELL), (0, 0));
    }

    #[test]
    fn a_fractional_cell_size_is_honoured() {
        let cell = CellMetrics::new(7.5, 17.25);
        assert_eq!(cell_at((15.0, 17.25), (0.0, 0.0), cell), (2, 1));
        assert_eq!(cell_at((14.99, 17.24), (0.0, 0.0), cell), (1, 0));
    }

    #[test]
    fn wheel_deltas_become_whole_cells() {
        assert_eq!(wheel_cells(48.0, 0, 16.0, 40), 3);
        assert_eq!(wheel_cells(-48.0, 0, 16.0, 40), -3);
        // Less than a cell still moves one.
        assert_eq!(wheel_cells(2.0, 0, 16.0, 40), 1);
        assert_eq!(wheel_cells(-2.0, 0, 16.0, 40), -1);
        assert_eq!(wheel_cells(0.0, 0, 16.0, 40), 0);
        assert_eq!(wheel_cells(3.0, 1, 16.0, 40), 3);
        assert_eq!(wheel_cells(1.0, 2, 16.0, 40), 40);
    }

    #[test]
    fn pointer_json_becomes_a_pointer_message() {
        let input: PointerInput = serde_json::from_str(
            r#"{"type":"down","button":"right","clientX":125,"clientY":84,"ctrlKey":true}"#,
        )
        .unwrap();
        let msg = pointer_msg(&input, (100.0, 50.0), CELL, 40, Platform::Other);
        assert_eq!(
            msg,
            Msg::Pointer(Pointer {
                kind: PointerKind::Down(Button::Right),
                x: 3,
                y: 2,
                mods: Mods::CTRL,
                clicks: 1,
            })
        );
        let wheel: PointerInput =
            serde_json::from_str(r#"{"type":"wheel","clientX":0,"clientY":0,"deltaY":32}"#)
                .unwrap();
        assert_eq!(
            pointer_msg(&wheel, (0.0, 0.0), CELL, 40, Platform::Other),
            Msg::Pointer(Pointer {
                kind: PointerKind::Wheel { dx: 0, dy: 2 },
                x: 0,
                y: 0,
                mods: Mods::NONE,
                clicks: 1,
            })
        );
    }

    #[test]
    fn the_press_count_is_the_dom_detail_and_never_below_one() {
        assert_eq!(clicks_of(0), 1);
        assert_eq!(clicks_of(1), 1);
        assert_eq!(clicks_of(2), 2);
        assert_eq!(clicks_of(3), 3);
        assert_eq!(clicks_of(60000), u8::MAX);
        let down = |extra: &str| -> u8 {
            let json = format!(r#"{{"type":"down","clientX":0,"clientY":0{extra}}}"#);
            let input: PointerInput = serde_json::from_str(&json).unwrap();
            match pointer_msg(&input, (0.0, 0.0), CELL, 40, Platform::Other) {
                Msg::Pointer(p) => p.clicks,
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(down(""), 1);
        assert_eq!(down(r#","detail":0"#), 1);
        assert_eq!(down(r#","detail":2"#), 2);
    }

    #[test]
    fn the_theme_takes_each_role_from_the_palette_field_of_the_same_name() {
        let p = Palette::default();
        let theme = theme_of(&p);
        assert_eq!(theme.bg, Style::new().fg(p.ink).bg(p.bg));
        assert_eq!(theme.muted, Style::new().fg(p.muted));
        assert_eq!(theme.error, Style::new().fg(p.error));
        assert_eq!(theme.warning, Style::new().fg(p.warning));
        assert_eq!(theme.success, Style::new().fg(p.success));
        assert_eq!(theme.added_line.bg, Some(p.added_line));
        assert_eq!(theme.removed_line.bg, Some(p.removed_line));
        assert_eq!(theme.added_words.bg, Some(p.added_words));
        assert_eq!(theme.removed_words.bg, Some(p.removed_words));
        // Added and removed are told apart, and no role is left at the plain theme's.
        assert_ne!(theme.added_line, theme.removed_line);
        assert_ne!(theme.error, Theme::plain().error);
        assert_ne!(theme.added_words.bg, Some(Color::Reset));
        // The syntax and ANSI roles are the palette's own, not roles derived from the state ones.
        assert_eq!(theme.syntax_keyword.fg, Some(p.syntax_keyword));
        assert_eq!(theme.syntax_string.fg, Some(p.syntax_string));
        assert_eq!(theme.syntax_name.fg, Some(p.syntax_variable));
        assert_eq!(theme.ansi, ansi_of(&p));
        // A popup's rows are text on a surface of their own: readable over what they cover.
        assert_eq!(theme.popup, Style::new().fg(p.ink).bg(p.raised));
        assert_ne!(theme.popup.fg, Some(p.line));
    }

    #[test]
    fn the_semantic_roles_draw_what_was_drawn_until_the_page_sends_them() {
        let p = Palette::default();
        let theme = theme_of(&p);
        assert_eq!(theme.canvas, Style::new().fg(p.ink).bg(p.bg));
        assert_eq!(theme.canvas.bg, theme.bg.bg);
        assert_eq!(theme.selected_region, Style::new());
        assert_eq!(theme.text_disabled, theme.muted);
        assert_eq!(theme.gutter, theme.muted);
        assert_eq!(theme.info, Style::new());
        // The marks of a diff's lines are the code colours Theo drew them in.
        assert_eq!(theme.diff_added_mark, Style::new().fg(p.syntax_tag));
        assert_eq!(theme.diff_removed_mark, Style::new().fg(p.syntax_keyword));
        // The transcript's roles resolve to the bright name it drew.
        assert_eq!(p.completed_ink(), p.bright);
        assert_eq!(p.text_disabled(), p.muted);
        assert_eq!(p.diff_added_mark(), p.syntax_tag);
        assert_eq!(p.diff_removed_mark(), p.syntax_keyword);
    }

    #[test]
    fn a_page_that_sends_the_semantic_roles_changes_them_and_nothing_else() {
        let sent: Palette = serde_json::from_str(
            r##"{"canvas":"#101820","selectedRow":"#34445a",
                 "textDisabled":"#7a828a","info":"#58a6ff"}"##,
        )
        .expect("the roles parse beside the legacy keys");
        let base = Palette::default();
        let theme = theme_of(&sent);
        assert_eq!(theme.canvas.bg, Some(Color::Rgb(0x10, 0x18, 0x20)));
        // The panels keep their own ground; only the conversation's moves.
        assert_eq!(theme.bg, theme_of(&base).bg);
        assert_eq!(
            theme.selected_region,
            Style::new().bg(Color::Rgb(0x34, 0x44, 0x5a))
        );
        assert_eq!(theme.text_disabled.fg, Some(Color::Rgb(0x7a, 0x82, 0x8a)));
        assert_eq!(theme.gutter, theme.text_disabled);
        assert_eq!(theme.muted, theme_of(&base).muted);
        assert_eq!(theme.info.fg, Some(Color::Rgb(0x58, 0xa6, 0xff)));
        // A role sent as null is the same as one left out.
        let nulled: Palette = serde_json::from_str(r#"{"canvas":null}"#).expect("null parses");
        assert!(nulled == base);
    }

    #[test]
    fn the_chosen_thing_is_told_by_its_letters_and_never_by_a_band() {
        let p = Palette::default();
        let theme = theme_of(&p);
        let bold = Modifier::BOLD;
        // Where the panel holds the keyboard: the mark colour, bold, no background.
        assert_eq!(theme.focus, Style::new().fg(p.mark).add_modifier(bold));
        assert_eq!(theme.hunk_current, theme.focus);
        // Where it does not: bright ink, bold, no accent and no background.
        assert_eq!(theme.selected, Style::new().fg(p.bright).add_modifier(bold));
        // A popup's chosen row stands on the popup's own surface and nothing more.
        assert_eq!(theme.popup_selected.fg, Some(p.mark));
        assert_eq!(theme.popup_selected.bg, theme.popup.bg);
        assert_ne!(theme.popup_selected, theme.popup);
        // A search match is the mark colour, underlined; the current one is bold as well.
        assert_eq!(theme.search_match.fg, Some(p.mark));
        assert_eq!(theme.search_match.bg, None);
        assert!(
            theme
                .search_match
                .add_modifier
                .contains(Modifier::UNDERLINED)
        );
        assert_eq!(theme.current_match.fg, Some(p.mark));
        assert_eq!(theme.current_match.bg, None);
        assert!(
            theme
                .current_match
                .add_modifier
                .contains(bold | Modifier::UNDERLINED)
        );
        // What needs an extent keeps its fill: the caret, a focused field, a button, selected text.
        for filled in [theme.caret, theme.field_focus, theme.control] {
            assert_eq!(filled.bg, Some(p.focus));
        }
        assert_eq!(theme.selection.bg, Some(p.selection));
        // The bar beside the block being typed in is a glyph in the mark colour.
        assert_eq!(theme.editing_bar.fg, Some(p.mark));
        assert_eq!(theme.editing_bar.bg, None);
    }

    #[test]
    fn the_terminal_pane_marks_a_match_in_letters_too() {
        let p = Palette::default();
        let styles = process_styles();
        assert_eq!(styles.palette.search_match.bg, None);
        assert_eq!(styles.palette.search_current.bg, None);
        assert_eq!(styles.palette.search_match.fg, Some(p.mark));
        assert_eq!(styles.palette.search_current.fg, Some(p.mark));
    }

    #[test]
    fn the_first_frame_callback_runs_once_whenever_it_was_registered() {
        let mut early = FirstFrame::new();
        assert!(early.when_drawn(1).is_none());
        assert_eq!(early.drew(), Some(1));
        assert_eq!(early.drew(), None);
        let mut late = FirstFrame::new();
        assert_eq!(late.drew(), None);
        assert_eq!(late.when_drawn(2), Some(2));
    }

    #[test]
    fn files_open_in_the_default_layout_once_the_host_grants_them() {
        let mut core = core();
        let files = |core: &Core| core.model.panel_ids().any(|(_, k)| k.as_str() == "files");
        assert!(!files(&core));
        core.update(Msg::Host(HostMessage::CapabilitiesChanged {
            capabilities: Capabilities::of(["files"]),
        }));
        core.step(AREA, CELL, Theme::plain());
        assert!(files(&core));
        // Not asked for again once closed.
        let count = core.model.panel_ids().count();
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(core.model.panel_ids().count(), count);
    }

    /// The tabs of each group, left to right, as `(role, kinds, kind showing)`.
    fn groups(core: &Core) -> Vec<(theorem_workbench_dock::Role, Vec<String>, Option<String>)> {
        let dock = core.model.dock();
        let mut shown: Vec<_> = dock
            .group_ids()
            .into_iter()
            .filter_map(|g| dock.group(g))
            .map(|g| {
                (
                    g.role(),
                    g.tabs().iter().map(|t| t.kind.name.clone()).collect(),
                    g.active().map(|t| t.kind.name.clone()),
                )
            })
            .collect();
        // Left to right: Files, Main, Tools, as the preset lays them out.
        shown.sort_by_key(|(role, _, _)| match role {
            theorem_workbench_dock::Role::Files => 0,
            theorem_workbench_dock::Role::Main => 1,
            theorem_workbench_dock::Role::Tools => 2,
        });
        shown
    }

    fn focused_kind(core: &Core) -> Option<String> {
        let focused = core.model.focus().panel?;
        core.model
            .panel_ids()
            .find(|(id, _)| **id == focused)
            .map(|(_, k)| k.as_str().to_owned())
    }

    fn tools_of(core: &Core) -> (Vec<String>, Option<String>) {
        let (_, tabs, showing) = groups(core).pop().expect("a last group");
        (tabs, showing)
    }

    #[test]
    fn a_fresh_workbench_has_threads_alone_on_the_left_and_changes_then_files_on_the_right() {
        use theorem_workbench_dock::Role;
        let mut core = core();
        granted(&mut core, &["files", "threads", "scm", "conversation"]);
        core.step(AREA, CELL, Theme::plain());
        let g = groups(&core);
        assert_eq!(g[0].0, Role::Files);
        assert_eq!(
            g[0].1,
            vec!["threads"],
            "Threads is the left group's only tab"
        );
        assert_eq!(g[1].1, vec!["theo"]);
        assert_eq!(g[2].1, vec!["changes", "files"]);
        assert_eq!(g[2].2.as_deref(), Some("changes"), "Changes shows");
        assert!(
            !kinds(&core).contains(&"picker".to_owned()),
            "no picker rests: {:?}",
            kinds(&core)
        );
        assert!(!core.model.picker().is_open());
        assert_eq!(focused_kind(&core).as_deref(), Some("theo"));
    }

    #[test]
    fn files_shows_alone_when_changes_cannot_open() {
        let mut core = core();
        granted(&mut core, &["files", "threads"]);
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(groups(&core)[0].1, vec!["threads"]);
        assert_eq!(
            tools_of(&core),
            (vec!["files".to_owned()], Some("files".to_owned()))
        );
        assert!(!core.model.picker().is_open());
        assert_eq!(focused_kind(&core).as_deref(), Some("theo"));
    }

    #[test]
    fn changes_shows_alone_when_files_cannot_open() {
        let mut core = core();
        granted(&mut core, &["scm"]);
        core.step(AREA, CELL, Theme::plain());
        assert!(
            groups(&core)[0].1.is_empty(),
            "no Threads without the grant"
        );
        assert_eq!(
            tools_of(&core),
            (vec!["changes".to_owned()], Some("changes".to_owned()))
        );
        assert!(!core.model.picker().is_open());
    }

    #[test]
    fn no_resting_picker_tab_is_left_when_neither_changes_nor_files_can_open() {
        let mut core = core();
        granted(&mut core, &["threads", "conversation"]);
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(groups(&core)[0].1, vec!["threads"]);
        assert_eq!(tools_of(&core), (vec![], None));
        assert!(!core.model.picker().is_open());
        assert_eq!(focused_kind(&core).as_deref(), Some("theo"));
    }

    #[test]
    fn a_picker_the_person_opened_stays_when_changes_and_files_arrive() {
        let mut core = core();
        core.focus("picker.open");
        assert!(core.model.picker().holds_keys());
        granted(&mut core, &["files", "scm"]);
        core.step(AREA, CELL, Theme::plain());
        assert!(
            core.model.picker().holds_keys(),
            "the open picker keeps the keys"
        );
    }

    #[test]
    fn a_restored_layout_is_not_given_the_default_arrangement() {
        use theorem_workbench_dock::Role;
        let mut saved = core();
        granted(&mut saved, &["files", "threads", "scm"]);
        saved.step(WIDE, CELL, Theme::plain());
        // Someone moves Files to the left beside Threads and saves.
        saved.focus("files.focus");
        saved.focus("workbench.move.left");
        saved.focus("workbench.move.left");
        let moved = groups(&saved);
        assert_eq!(moved[0].0, Role::Files);
        assert!(moved[0].1.contains(&"files".to_owned()), "{moved:?}");
        let doc = saved.model.document();
        let mut fresh = core();
        fresh.restore(doc).unwrap();
        granted(&mut fresh, &["files", "threads", "scm"]);
        fresh.step(WIDE, CELL, Theme::plain());
        fresh.step(WIDE, CELL, Theme::plain());
        let g = groups(&fresh);
        assert_eq!(
            g[0].1, moved[0].1,
            "the saved arrangement comes back as saved"
        );
        assert_eq!(g[2].1, moved[2].1);
    }

    #[test]
    fn every_panel_of_the_default_arrangement_still_moves_and_closes() {
        let mut core = core();
        granted(&mut core, &["files", "threads", "scm"]);
        core.step(WIDE, CELL, Theme::plain());
        core.focus("threads.focus");
        core.focus("workbench.move.right");
        let in_main = groups(&core)
            .into_iter()
            .find(|g| g.0 == theorem_workbench_dock::Role::Main)
            .map(|g| g.1)
            .unwrap_or_default();
        assert!(in_main.contains(&"threads".to_owned()), "{in_main:?}");
        let files = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "files")
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap();
        core.focus(&format!("tab.close.{files}"));
        assert!(!kinds(&core).contains(&"files".to_owned()));
    }

    #[test]
    fn the_default_preset_seats_the_panels_of_a_running_workbench_as_a_fresh_one() {
        let mut core = core();
        granted(&mut core, &["files", "threads", "scm"]);
        core.step(WIDE, CELL, Theme::plain());
        let fresh = groups(&core);
        // Scatter: Files to the left, Threads to the right, and a picker resting beside them.
        core.focus("files.focus");
        core.focus("workbench.move.left");
        core.focus("threads.focus");
        core.focus("workbench.move.right");
        assert_ne!(groups(&core), fresh);
        core.focus("workbench.layout.default");
        let g = groups(&core);
        assert_eq!(g[0].1, vec!["threads"], "{g:?}");
        assert_eq!(g[2].1, vec!["changes", "files"], "{g:?}");
        assert_eq!(g[2].2.as_deref(), Some("changes"));
        assert_eq!(g[1].1, vec!["theo"]);
    }

    #[test]
    fn the_default_layout_puts_theo_in_main_and_keeps_the_focus_there() {
        let mut core = core();
        core.update(Msg::Host(HostMessage::CapabilitiesChanged {
            capabilities: Capabilities::of(["files"]),
        }));
        core.step(AREA, CELL, Theme::plain());
        let kinds: Vec<String> = core
            .model
            .panel_ids()
            .map(|(_, k)| k.as_str().to_owned())
            .collect();
        assert!(kinds.contains(&"theo".to_owned()), "{kinds:?}");
        assert!(kinds.contains(&"files".to_owned()), "{kinds:?}");
        let focused = core.model.focus().panel.expect("something has the focus");
        let kind = core
            .model
            .panel_ids()
            .find(|(id, _)| **id == focused)
            .map(|(_, k)| k.as_str().to_owned());
        assert_eq!(kind.as_deref(), Some("theo"));
    }

    #[test]
    fn the_first_paint_keeps_an_explicitly_revealed_terminal_selected() {
        let mut core = Core::new(Platform::Other);
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "project".into(),
            environment: Some("host".into()),
        }));
        granted(&mut core, &["conversation", "files", "threads", "terminal.herdr"]);
        assert!(core.model.reveal_terminal(
            "project".into(),
            "already-running".into(),
            theorem_workbench_core::effect::TerminalBackend::Herdr,
        ));
        let selected = core.model.focus().panel.expect("the existing shell is selected");

        core.step(WIDE, CELL, Theme::plain());

        assert_eq!(core.model.focus().panel.as_ref(), Some(&selected));
        assert_eq!(focused_kind(&core).as_deref(), Some("shell"));
        assert!(core.model.panel_ids().any(|(_, kind)| kind.as_str() == "theo"));
    }

    /// The kinds showing in the frame, one per drawn group.
    fn shown_kinds(core: &Core) -> Vec<String> {
        let frame = core.model.frame().expect("a solved frame");
        frame
            .groups
            .iter()
            .filter_map(|g| g.active.as_ref())
            .filter_map(|panel| {
                core.model
                    .panel_ids()
                    .find(|(id, _)| id.as_str() == panel.0)
                    .map(|(_, k)| k.as_str().to_owned())
            })
            .collect()
    }

    #[test]
    fn beside_the_conversation_the_workbench_does_not_show_theo_again() {
        let mut core = core();
        granted(&mut core, &["files", "threads", "conversation"]);
        core.step(WIDE, CELL, Theme::plain());
        assert!(shown_kinds(&core).contains(&"theo".to_owned()));
        core.update(Msg::Companion(true));
        core.step(WIDE, CELL, Theme::plain());
        let shown = shown_kinds(&core);
        assert!(!shown.contains(&"theo".to_owned()), "{shown:?}");
        assert!(!shown.contains(&"threads".to_owned()), "{shown:?}");
        assert!(shown.contains(&"files".to_owned()), "{shown:?}");
        assert_ne!(focused_kind(&core).as_deref(), Some("theo"));
        // Nor does the tree the agent reads list it, shown or not.
        let tree = semantics(&core.model);
        let theo = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "theo")
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap();
        assert!(
            !tree.nodes.iter().any(|n| n.id.as_str().contains(&theo)),
            "{:?}",
            tree.nodes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>()
        );
    }

    #[test]
    fn the_saved_layout_keeps_theo_and_the_whole_sheet_brings_it_back() {
        let mut core = core();
        granted(&mut core, &["files", "threads", "conversation"]);
        core.step(WIDE, CELL, Theme::plain());
        let whole = core.model.document();
        core.update(Msg::Companion(true));
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(
            core.model.document(),
            whole,
            "a companion writes no layout of its own"
        );
        core.update(Msg::Companion(false));
        core.step(WIDE, CELL, Theme::plain());
        assert!(shown_kinds(&core).contains(&"theo".to_owned()));
        assert_eq!(focused_kind(&core).as_deref(), Some("theo"));
        assert_eq!(core.model.document(), whole);
    }

    #[test]
    fn a_layout_applied_beside_the_conversation_still_leaves_theo_out() {
        let mut core = core();
        granted(&mut core, &["files", "threads", "conversation"]);
        core.update(Msg::Companion(true));
        core.step(WIDE, CELL, Theme::plain());
        core.focus("workbench.layout.default");
        core.step(WIDE, CELL, Theme::plain());
        assert!(!shown_kinds(&core).contains(&"theo".to_owned()));
    }

    #[test]
    fn a_conversation_snapshot_reaches_theo_through_the_mount_before_it_is_bound() {
        let snapshot = serde_json::json!({
            "conversationId": "t1", "loading": false, "revision": 1,
            "messages": [{"id": "m1", "role": "user", "status": "complete",
                          "parts": [{"type": "text", "text": "hello from the owner"}],
                          "attachments": []}],
            "run": {"state": "idle"}, "queued": []
        });
        let msg = inbound(
            &serde_json::json!({
                "channel": "host", "type": "conversationSnapshot",
                "resource": {"type": "conversation", "project": "p", "thread": "t1"},
                "revision": {"scheme": "seq", "value": 1},
                "conversationId": "t1", "snapshot": snapshot.to_string()
            })
            .to_string(),
        )
        .unwrap();
        let mut core = core();
        core.update(msg);
        core.step(AREA, CELL, Theme::plain());
        let id = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "theo")
            .map(|(id, _)| id.clone())
            .unwrap();
        let binding = core.model.panel(&id).unwrap().binding().unwrap();
        assert_eq!(
            binding.resource,
            theorem_workbench_core::ResourceRef::Conversation {
                project: "p".into(),
                thread: "t1".into()
            }
        );
    }

    /// How many cells of a frame `core` draws have `colour` as their ground.
    fn grounds(core: &mut Core, colour: ratatui::style::Color) -> usize {
        let mut buf = ratatui::buffer::Buffer::empty(AREA);
        core.draw_into(AREA, &mut buf);
        buf.content().iter().filter(|cell| cell.bg == colour).count()
    }

    #[test]
    fn theos_canvas_follows_the_workspaces_background_and_a_restyled_panes_own() {
        use ratatui::style::Color;
        let burgundy = Color::Rgb(0x4a, 0x16, 0x22);
        let moss = Color::Rgb(0x1e, 0x3a, 0x22);
        let mut core = core();
        let page = palette();
        assert_eq!(grounds(&mut core, burgundy), 0);

        core.workspace_palette = Some(Palette { canvas: Some(burgundy), ..page });
        assert!(
            grounds(&mut core, burgundy) > 0,
            "the conversation sits on the workspace's canvas, not the page's"
        );

        let theo = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "theo")
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap();
        core.pane_palettes.insert(theo, Palette { canvas: Some(moss), ..page });
        assert!(grounds(&mut core, moss) > 0, "a restyled pane's own canvas");
        assert_eq!(grounds(&mut core, burgundy), 0, "the only conversation is the restyled one");

        assert!(palette() == page, "every other terminal keeps the page's palette");
        assert!(pane_palette("anything").is_none(), "nothing is kept between frames");
    }

    /// The model's drawing as text, one row per line.
    fn drawn(core: &Core) -> String {
        let mut buf = ratatui::buffer::Buffer::empty(AREA);
        view(&core.model, AREA, &mut buf, &core.theme);
        (0..AREA.height)
            .map(|y| {
                (0..AREA.width)
                    .map(|x| buf[(x, y)].symbol().to_owned())
                    .collect::<String>()
                    .trim_end()
                    .to_owned()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn a_frame_leaves_no_icon_marker_on_the_grid_and_hands_its_icons_to_the_page() {
        let core = opened_from_files("a.rs", false);
        let mut core = core;
        core.focus("files.focus");
        core.step(AREA, CELL, Theme::plain());
        let mut buf = ratatui::buffer::Buffer::empty(AREA);
        let icons = view(&core.model, AREA, &mut buf, &core.theme);
        for cell in &buf.content {
            assert!(
                !cell
                    .symbol()
                    .chars()
                    .any(|c| ('\u{10f000}'..='\u{10f1ff}').contains(&c)),
                "an icon marker reached the grid: {:?}",
                cell.symbol()
            );
        }
        assert!(
            icons
                .iter()
                .any(|i| i.icon == theorem_workbench_core::Icon::FileCode),
            "the Files panel draws a code file's icon: {icons:?}"
        );
        assert!(
            icons
                .iter()
                .all(|i| i.x + 2 <= AREA.width && i.y < AREA.height)
        );
        core.icons = icons.clone();
        let sent: Vec<theorem_workbench_core::PlacedIcon> =
            serde_json::from_str(&core.icons_json()).unwrap();
        assert_eq!(sent, icons);
    }

    fn granted(core: &mut Core, words: &[&'static str]) {
        core.update(Msg::Host(HostMessage::CapabilitiesChanged {
            capabilities: Capabilities::of(words.iter().copied()),
        }));
    }

    fn kinds(core: &Core) -> Vec<String> {
        core.model
            .panel_ids()
            .map(|(_, k)| k.as_str().to_owned())
            .collect()
    }

    #[test]
    fn text_typed_into_a_fresh_workbench_lands_in_the_composer() {
        let mut core = core();
        granted(&mut core, &["files", "conversation"]);
        core.step(AREA, CELL, Theme::plain());
        assert!(!core.model.focus().modal, "no picker holds the keys");
        assert!(
            !core.model.picker().is_open(),
            "Files stands where the picker waited"
        );
        let (consumed, _) = core.key(press("h"));
        assert!(
            !consumed,
            "a printable key is left to the host-input textarea"
        );
        core.update(Msg::Text("hello composer".into()));
        core.step(AREA, CELL, Theme::plain());
        let text = drawn(&core);
        assert!(text.contains("hello composer"), "{text}");
        assert!(
            !text.contains("No tools match"),
            "the text did not go to the picker's filter: {text}"
        );
    }

    #[test]
    fn the_process_pane_changes_and_the_editor_are_registered_and_open_from_their_actions() {
        let mut core = core();
        granted(
            &mut core,
            &["files", "environment", "terminal", "scm", "documents"],
        );
        core.step(AREA, CELL, Theme::plain());
        for (action, kind) in [("shell.choose", "shell"), ("changes.open", "changes")] {
            core.focus(action);
            assert!(
                kinds(&core).contains(&kind.to_owned()),
                "{action} opens a {kind} panel: {:?}",
                kinds(&core)
            );
        }
        // Not a placeholder: the registered panels serve their kinds.
        assert!(
            core.model
                .panel_ids()
                .all(|(id, _)| !core.model.is_unavailable(id))
        );
        // The workflow actions the crates add to their kinds resolve.
        for id in ["shell.attach", "shell.end.confirm", "changes.stage"] {
            assert!(
                core.model.registry().action(&ActionId::new(id)).is_some(),
                "{id} is in the registry"
            );
        }
    }

    /// Opens `name` from the Files panel and returns the kinds of the panels then open.
    fn open_from_files(name: &str, editor_first: bool) -> Vec<String> {
        kinds(&opened_from_files(name, editor_first))
    }

    /// The core after `name` was opened from the Files panel.
    fn opened_from_files(name: &str, editor_first: bool) -> Core {
        opening_from_files(name, editor_first).0
    }

    fn opening_from_files(name: &str, editor_first: bool) -> (Core, Effect) {
        use theorem_workbench_core::{
            completion::{
                Completion, CompletionPayload, FileEntry, FileKind, FileListing, Outcome,
            },
            effect::EffectBody,
        };
        let mut core = core_ordered(editor_first);
        granted(&mut core, &["files", "documents"]);
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: Some("e".into()),
        }));
        let mut effects = core.step(AREA, CELL, Theme::plain()).effects;
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        let list = effects
            .iter()
            .find(|e| matches!(e.body, EffectBody::FilesList(_)))
            .expect("Files asks the host for the root listing");
        let mut done = Completion::new(list.id, list.resource.clone(), Outcome::Accepted);
        done.payload = Some(CompletionPayload::Files(FileListing {
            entries: vec![FileEntry::new(name, FileKind::File)],
            partial: false,
        }));
        core.update(Msg::Completion(done));
        core.step(AREA, CELL, Theme::plain());
        core.focus("files.focus");
        core.update(Msg::Key(press("Down")));
        let mut effects = core.update(Msg::Key(press("Enter")));
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        let opens = |e: &theorem_workbench_core::Effect| {
            matches!(&e.body, EffectBody::DocumentOpen(_))
                && matches!(&e.resource, theorem_workbench_core::ResourceRef::Document { resource_id, .. } if resource_id == name)
        };
        let open = effects
            .iter()
            .find(|effect| opens(effect))
            .unwrap_or_else(|| panic!("the panel reads {name} through the core: {effects:?}"));
        (core, open.clone())
    }

    #[test]
    fn a_hidden_workbench_keeps_edits_queued_behind_an_unanswered_checkpoint() {
        use theorem_workbench_core::{
            Revision,
            completion::{Completion, CompletionPayload, DocumentOpened, Outcome},
            effect::{EffectBody, EffectKind},
        };

        let (mut core, open) = opening_from_files("a.txt", false);
        let ready = Completion::new(open.id, open.resource, Outcome::Accepted).with_payload(
            CompletionPayload::DocumentOpened(DocumentOpened {
                text: "hello".into(),
                revision: Revision::Seq(1),
                saved_revision: None,
                dirty: false,
                read_only: None,
                pending: vec![],
            }),
        );
        core.receive(Msg::Completion(ready), true);
        focus_panel(&mut core, "document");

        let sent = core.update(Msg::Text("a".into()));
        assert!(
            sent.iter()
                .any(|effect| effect.kind() == EffectKind::DocumentEdit)
        );
        core.update(Msg::Text("b".into()));
        let checkpoint = core
            .update(Msg::Tick)
            .into_iter()
            .find(|effect| effect.kind() == EffectKind::DocumentKeep)
            .expect("the earlier held edit starts a checkpoint");
        core.update(Msg::Text("c".into()));

        let done = Completion::new(checkpoint.id, checkpoint.resource, Outcome::Accepted);
        let effects = core.receive(Msg::Completion(done), false);
        let kept = effects
            .iter()
            .find_map(|effect| match &effect.body {
                EffectBody::DocumentKeep(keep) => Some(keep),
                _ => None,
            })
            .expect("the hidden workbench sends the newer draft without a frame");
        let inserts: Vec<_> = kept
            .edits
            .iter()
            .flat_map(|edit| edit.edits.iter().map(|change| change.insert.as_str()))
            .collect();
        assert_eq!(inserts, ["b", "c"]);
    }

    #[test]
    fn a_markdown_file_opens_in_markdown_and_other_files_in_the_editor() {
        // The registration order does not decide it.
        for editor_first in [false, true] {
            let md = open_from_files("a.md", editor_first);
            assert!(md.contains(&"markdown".to_owned()), "{md:?}");
            assert!(!md.contains(&"document".to_owned()), "{md:?}");
            let rs = open_from_files("a.rs", editor_first);
            assert!(rs.contains(&"document".to_owned()), "{rs:?}");
            assert!(!rs.contains(&"markdown".to_owned()), "{rs:?}");
        }
    }

    /// R48, AC-59: the editor and the Markdown panel are two presentations of
    /// a Markdown document, swapped in the same tab, and only a Markdown one.
    #[test]
    fn a_markdown_document_is_shown_in_the_markdown_panel_or_the_editor_in_one_tab() {
        let kind_of = |core: &Core, id: &theorem_workbench_core::PanelInstanceId| {
            core.model
                .panel_ids()
                .find(|(p, _)| *p == id)
                .map(|(_, k)| k.as_str().to_owned())
        };
        let mut core = opened_from_files("a.md", false);
        let id = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "markdown")
            .map(|(id, _)| id.clone())
            .expect("a.md opens in the Markdown panel");
        let listed: Vec<(String, bool, bool)> = core
            .model
            .presentations_of(&id)
            .into_iter()
            .map(|e| {
                (
                    e.kind.as_str().to_owned(),
                    e.current,
                    e.availability.is_available(),
                )
            })
            .collect();
        assert_eq!(
            listed,
            [
                ("document".to_owned(), false, true),
                ("markdown".to_owned(), true, true)
            ],
            "the editor is the default and is listed first"
        );
        let resource = core
            .model
            .panel(&id)
            .and_then(|p| p.binding())
            .unwrap()
            .resource;
        let place = core
            .model
            .dock()
            .find_panel(&theorem_workbench_dock::PanelId(id.as_str().to_owned()));

        // The Markdown panel has not settled its read yet: the swap waits for it
        // rather than lose or double it, and says so.
        let (first, _) = core.person_act("panel.presentation.next", Some(id.as_str()));
        assert!(matches!(first, AgentOutcome::Refused { .. }), "{first:?}");
        assert_eq!(kind_of(&core, &id).as_deref(), Some("markdown"));
        // Settle it as the host would: answer what the panel asked.
        let asked: Vec<_> = core
            .model
            .in_flight()
            .pending_for(&resource)
            .map(|(e, _)| *e)
            .collect();
        for effect in asked {
            core.update(Msg::Completion(
                theorem_workbench_core::completion::Completion::new(
                    effect,
                    resource.clone(),
                    theorem_workbench_core::completion::Outcome::Accepted,
                ),
            ));
        }
        let (second, _) = core.person_act("panel.presentation.next", Some(id.as_str()));
        assert!(
            matches!(second, AgentOutcome::Accepted { .. }),
            "{second:?}"
        );
        assert_eq!(kind_of(&core, &id).as_deref(), Some("document"));
        assert_eq!(
            core.model
                .panel(&id)
                .and_then(|p| p.binding())
                .unwrap()
                .resource,
            resource,
            "the same document"
        );
        assert_eq!(
            core.model
                .dock()
                .find_panel(&theorem_workbench_dock::PanelId(id.as_str().to_owned())),
            place,
            "the same group"
        );
        // A person's choice and an agent's go through the same checks.
        let (outcome, _) = core.agent_act(
            "panel.presentation.use:markdown",
            "run-1",
            Some(id.as_str()),
            None,
        );
        let refused = matches!(outcome, AgentOutcome::Refused { .. });
        assert!(
            refused || kind_of(&core, &id).as_deref() == Some("markdown"),
            "{outcome:?}"
        );
    }

    /// An editor that opened a source file offers no other way to show it.
    #[test]
    fn a_source_file_has_only_the_editor() {
        let core = opened_from_files("a.rs", false);
        let id = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "document")
            .map(|(id, _)| id.clone())
            .expect("a.rs opens in the editor");
        let listed: Vec<String> = core
            .model
            .presentations_of(&id)
            .into_iter()
            .map(|e| e.kind.as_str().to_owned())
            .collect();
        assert_eq!(listed, ["document"]);
    }

    const IDE_WORDS: [&str; 10] = [
        "files",
        "environment",
        "documents",
        "search.query",
        "diagnostics.subscribe",
        "run.start",
        "run.subscribe",
        "run.list",
        "conversation",
        "scm",
    ];

    /// A workbench with the IDE words granted and a workspace named, settled.
    fn ide_core() -> Core {
        let mut core = core();
        granted(&mut core, &IDE_WORDS);
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: Some("e".into()),
        }));
        core.step(AREA, CELL, Theme::plain());
        core
    }

    #[test]
    fn reveal_terminal_attaches_once_and_reuses_the_panel() {
        use theorem_workbench_core::{EffectBody, ResourceRef, effect::TerminalBackend};
        let mut core = ide_core();
        assert!(
            !core
                .model
                .reveal_terminal("other".into(), "two".into(), TerminalBackend::Native)
        );
        let reveal = |core: &mut Core, session: &str| {
            assert!(core.model.reveal_terminal(
                "w".into(),
                session.into(),
                TerminalBackend::Native
            ));
            core.model.focus().panel
        };
        let one = reveal(&mut core, "one");
        let two = reveal(&mut core, "two");
        assert!(one.is_some() && two.is_some());
        assert_ne!(one, two);
        assert_eq!(reveal(&mut core, "two"), two);
        assert_eq!(count(&core, "shell"), 2);
        let effects = core.update(Msg::Tick);
        let attached: Vec<_> = effects
            .iter()
            .filter_map(|effect| match &effect.body {
                EffectBody::TerminalAttach(_) => match &effect.resource {
                    ResourceRef::Terminal { session, .. } => Some(session.as_str()),
                    _ => None,
                },
                EffectBody::TerminalOpen(_) => panic!("reveal started a shell"),
                _ => None,
            })
            .collect();
        assert_eq!(attached.len(), 2);
        assert!(attached.contains(&"one"));
        assert!(attached.contains(&"two"));
    }

    #[test]
    fn restored_terminal_views_reattach_by_identity_once_and_never_start_a_shell() {
        use theorem_workbench_core::{EffectBody, ResourceRef, effect::TerminalBackend};
        let mut core = ide_core();
        for session in ["one", "two"] {
            assert!(core.model.reveal_terminal(
                "w".into(),
                session.into(),
                TerminalBackend::Native
            ));
        }
        let focused = core.model.focus().panel;
        // What the page keeps for this tab, as it keeps it: JSON.
        let saved = serde_json::to_string(&core.model.terminal_views()).unwrap();
        // Another workspace's view is not this one's to bring back.
        let mut views: Vec<serde_json::Value> = serde_json::from_str(&saved).unwrap();
        assert_eq!(views.len(), 2);
        let mut foreign = views[0].clone();
        foreign["workspace"] = "other".into();
        foreign["session"] = "elsewhere".into();
        views.push(foreign);
        let saved = serde_json::to_string(&views).unwrap();

        // A reload: a fresh core, and the views restored twice (a reconnect
        // that delivers the record again must not double the panes).
        let mut fresh = ide_core();
        for _ in 0..2 {
            fresh
                .model
                .restore_terminal_views(serde_json::from_str(&saved).unwrap());
        }
        assert_eq!(count(&fresh, "shell"), 2);
        let views = |core: &Core| -> Vec<serde_json::Value> {
            serde_json::from_value(serde_json::to_value(core.model.terminal_views()).unwrap())
                .unwrap()
        };
        let sessions = |core: &Core| {
            let mut seen: Vec<String> = views(core)
                .iter()
                .map(|view| view["session"].as_str().unwrap().to_owned())
                .collect();
            seen.sort();
            seen
        };
        assert_eq!(sessions(&fresh), ["one", "two"]);
        // Focus comes back to the terminal that had it.
        let focused_session = |core: &Core| {
            views(core)
                .into_iter()
                .find(|view| view["focused"] == true)
                .map(|view| view["session"].clone())
        };
        assert!(focused.is_some());
        assert_eq!(focused_session(&fresh), focused_session(&core));

        let effects = fresh.update(Msg::Tick);
        let mut attached: Vec<_> = effects
            .iter()
            .filter_map(|effect| match &effect.body {
                EffectBody::TerminalAttach(_) => match &effect.resource {
                    ResourceRef::Terminal { session, .. } => Some(session.as_str()),
                    _ => None,
                },
                EffectBody::TerminalOpen(_) => panic!("a restore started a shell"),
                _ => None,
            })
            .collect();
        attached.sort();
        assert_eq!(attached, ["one", "two"]);
    }

    #[test]
    fn revealing_a_terminal_returns_the_keyboard_from_the_tool_picker() {
        let mut core = ide_core();
        core.focus("picker.open");
        assert!(core.model.focus().modal);

        assert!(core.model.reveal_terminal(
            "w".into(),
            "terminal".into(),
            theorem_workbench_core::effect::TerminalBackend::Herdr,
        ));
        assert_eq!(focused_kind(&core).as_deref(), Some("shell"));
        assert!(!core.model.focus().modal, "the picker must release the keys");
    }

    #[test]
    fn reveal_side_chat_requests_only_one_reopen_for_the_stored_thread() {
        use theorem_workbench_core::EffectBody;
        let mut core = ide_core();
        granted(
            &mut core,
            &["environment", "conversation", "conversation.side"],
        );
        for _ in 0..2 {
            assert!(core.model.reveal_side_chat(
                "p".into(),
                "old-view".into(),
                Some("stored-thread".into()),
            ));
        }
        assert_eq!(count(&core, "side-chat"), 1);
        let effects = core.update(Msg::Tick);
        let opened: Vec<_> = effects
            .iter()
            .filter_map(|effect| match &effect.body {
                EffectBody::ConversationSideChat(request) => Some(request.reopen.as_deref()),
                EffectBody::ConversationSend(_) => panic!("revealing a side chat sent a message"),
                _ => None,
            })
            .collect();
        assert_eq!(opened, [Some("stored-thread")]);
        assert!(
            core.update(Msg::Tick)
                .iter()
                .all(|effect| !matches!(&effect.body, EffectBody::ConversationSideChat(_)))
        );
    }

    #[test]
    fn the_geometry_names_the_conversation_a_side_chat_pane_is_bound_to() {
        use theorem_workbench_core::ids::ResourceRef;
        let mut core = ide_core();
        granted(
            &mut core,
            &["environment", "conversation", "conversation.side"],
        );
        assert!(core.model.reveal_side_chat("p".into(), "view-1".into(), None));
        core.update(Msg::Tick);
        let geometry =
            theorem_workbench_core::geometry::layout_geometry(&core.model).expect("measured");
        let side = geometry
            .panes
            .iter()
            .filter_map(|pane| pane.panel.as_ref())
            .find(|panel| panel.kind == "side-chat")
            .expect("the side chat is shown");
        assert!(
            matches!(&side.resource, Some(ResourceRef::Conversation { thread, .. }) if thread == "view-1"),
            "{:?}",
            side.resource
        );
        // A pane bound to nothing names no resource.
        let json = serde_json::to_value(&geometry).unwrap();
        assert!(json["panes"].as_array().unwrap().iter().all(|pane| {
            pane["panel"].is_null() || pane["panel"].get("resource") != Some(&serde_json::Value::Null)
        }));
    }

    /// Gives focus back to the open panel of `kind`, as a click on it would.
    fn focus_panel(core: &mut Core, kind: &str) {
        let id = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == kind)
            .map(|(id, _)| id.clone())
            .expect("the panel is open");
        core.update(Msg::Dock(theorem_workbench_core::msg::DockMsg::FocusPanel(
            id,
        )));
    }

    fn count(core: &Core, kind: &str) -> usize {
        kinds(core).iter().filter(|k| *k == kind).count()
    }

    #[test]
    fn search_diagnostics_and_run_output_open_from_their_actions_and_from_their_picker_rows() {
        for (action, kind, filter) in [
            ("search.open", "search", "Search"),
            ("diagnostics.open", "diagnostics", "Diagnostics"),
            ("run-output.open", "run-output", "Run output"),
        ] {
            let mut core = ide_core();
            core.focus(action);
            assert_eq!(count(&core, kind), 1, "{action}: {:?}", kinds(&core));
            assert!(
                core.model
                    .panel_ids()
                    .all(|(id, _)| !core.model.is_unavailable(id)),
                "{kind} is served, not a placeholder"
            );
            // The picker's row opens the same panel.
            let mut core = ide_core();
            core.update(Msg::Picker(theorem_workbench_core::picker::PickerMsg::Open));
            // These tools are listed under More tools: the row first, then the tool's.
            for text in ["More tools", filter] {
                core.update(Msg::Picker(
                    theorem_workbench_core::picker::PickerMsg::Filter(text.into()),
                ));
                core.step(AREA, CELL, Theme::plain());
                core.update(Msg::Key(press("Enter")));
            }
            core.step(AREA, CELL, Theme::plain());
            assert_eq!(count(&core, kind), 1, "{filter} row: {:?}", kinds(&core));
        }
        // The Run list actions are in the registry, gated on their word.
        let core = ide_core();
        for id in [
            "run.list",
            "run.attach",
            "search.run",
            "diagnostics.open-finding",
        ] {
            assert!(
                core.model.registry().action(&ActionId::new(id)).is_some(),
                "{id} is in the registry"
            );
        }
    }

    /// Delivers search rows for `paths` through the real panel and opens each by Enter.
    fn open_rows(paths: &[&str], presses: &[&str]) -> Core {
        use theorem_workbench_core::{
            completion::{Completion, CompletionPayload, Outcome, SearchStarted},
            effect::EffectBody,
            results::{MatchRange, ReadAt, SearchRow, SearchState, SpanEncoding},
        };
        let mut core = ide_core();
        core.focus("search.open");
        let mut effects = Vec::new();
        for c in "needle".chars() {
            effects.extend(core.update(Msg::Text(c.to_string())));
        }
        effects.extend(core.update(Msg::Key(press("Enter"))));
        let query = effects
            .iter()
            .find(|e| matches!(e.body, EffectBody::SearchQuery(_)))
            .expect("the panel sends the query")
            .clone();
        let mut started = Completion::new(query.id, query.resource.clone(), Outcome::Accepted);
        started.payload = Some(CompletionPayload::SearchStarted(SearchStarted {
            id: "s1".into(),
        }));
        core.update(Msg::Completion(started));
        let generation = core.model.workspace().generation.0;
        core.update(Msg::Host(HostMessage::SearchPage {
            id: "s1".into(),
            rows: paths
                .iter()
                .enumerate()
                .map(|(i, path)| SearchRow {
                    path: (*path).into(),
                    line: i as u32 + 1,
                    text: "a needle here".into(),
                    matches: vec![MatchRange { start: 2, end: 8 }],
                    text_offset: None,
                })
                .collect(),
            skipped: 0,
            state: SearchState::Complete,
            end: None,
            read_at: ReadAt {
                workspace_id: "w".into(),
                version: None,
                epoch: None,
                generation,
            },
            encoding: SpanEncoding::Utf16CodeUnits,
        }));
        core.step(AREA, CELL, Theme::plain());
        // Out of the query field and onto the rows, then the given presses.
        core.update(Msg::Key(press("Down")));
        for chord in presses {
            core.update(Msg::Key(press(chord)));
            core.step(AREA, CELL, Theme::plain());
        }
        core
    }

    #[test]
    fn a_search_row_opens_its_file_in_the_editor_or_markdown_and_never_a_second_copy() {
        let core = open_rows(&["a.rs", "b.md"], &["Enter"]);
        assert_eq!(count(&core, "document"), 1, "{:?}", kinds(&core));
        assert_eq!(count(&core, "markdown"), 0, "{:?}", kinds(&core));
        // A Markdown row opens the Markdown panel.
        let core = open_rows(&["a.rs", "b.md"], &["Down", "Enter"]);
        assert_eq!(count(&core, "markdown"), 1, "{:?}", kinds(&core));
        assert_eq!(count(&core, "document"), 0, "{:?}", kinds(&core));
        // The same row again moves the one open copy.
        let core = open_rows(&["a.rs", "a.rs"], &["Enter", "Down", "Enter"]);
        assert_eq!(count(&core, "document"), 1, "{:?}", kinds(&core));
    }

    #[test]
    fn a_finding_opens_its_file_in_the_editor_or_markdown_and_never_a_second_copy() {
        use theorem_workbench_core::{
            ids::Revision,
            results::{FindingAt, Position, Range, Severity, SpanEncoding},
        };
        let finding = |line| FindingAt {
            range: Range {
                start: Position { line, character: 0 },
                end: Position { line, character: 1 },
            },
            severity: Severity::Error,
            message: "broken".into(),
            source: None,
            code: None,
        };
        let mut core = ide_core();
        core.focus("diagnostics.open");
        for path in ["a.rs", "b.md"] {
            core.update(Msg::Host(HostMessage::DiagnosticsSet {
                path: path.into(),
                revision: Revision::Seq(1),
                encoding: SpanEncoding::Utf16CodeUnits,
                findings: vec![finding(0), finding(2)],
            }));
        }
        core.step(AREA, CELL, Theme::plain());
        core.update(Msg::Key(press("Enter")));
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(count(&core, "document"), 1, "{:?}", kinds(&core));
        // Back in the panel, the next finding of the same file moves the open copy.
        focus_panel(&mut core, "diagnostics");
        core.update(Msg::Key(press("Down")));
        core.update(Msg::Key(press("Enter")));
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(count(&core, "document"), 1, "{:?}", kinds(&core));
        // The Markdown file opens in the Markdown panel.
        focus_panel(&mut core, "diagnostics");
        core.update(Msg::Key(press("Down")));
        core.update(Msg::Key(press("Enter")));
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(count(&core, "markdown"), 1, "{:?}", kinds(&core));
        assert_eq!(count(&core, "document"), 1, "{:?}", kinds(&core));
    }

    /// A panel that only reports a caret, standing in for the composer.
    struct StandIn(CaretShape, CaretPhase);

    impl theorem_workbench_core::Panel for StandIn {
        fn update(
            &mut self,
            _: theorem_workbench_core::PanelMsg,
            _: &mut theorem_workbench_core::Ctx,
        ) {
        }
        fn view(
            &self,
            _: Rect,
            _: &mut ratatui::buffer::Buffer,
            _: &theorem_workbench_core::ViewCtx,
        ) {
        }
        fn semantics(
            &self,
            _: Rect,
            _: &theorem_workbench_core::ViewCtx,
        ) -> Vec<theorem_workbench_core::semantics::Node> {
            vec![]
        }
        fn serialize(&self) -> Value {
            Value::Null
        }
        fn caret(&self, area: Rect) -> Option<Caret> {
            Some(Caret {
                x: area.x + 3,
                y: area.y + 1,
                shape: self.0,
                phase: self.1,
            })
        }
    }

    fn with_stand_in(shape: CaretShape, phase: CaretPhase) -> Core {
        let mut core = Core::build(Platform::Other, false, |factories| {
            factories.register("theo", move |_, _| Box::new(StandIn(shape, phase)));
        });
        core.step(AREA, CELL, Theme::plain());
        granted(&mut core, &["files", "conversation"]);
        core.step(AREA, CELL, Theme::plain());
        core.step(AREA, CELL, Theme::plain());
        core
    }

    #[test]
    fn the_page_draws_the_models_caret_as_an_overlay_and_moves_the_input_field_to_it() {
        let core = with_stand_in(CaretShape::HollowBlock, CaretPhase::Steady);
        let caret = core
            .model
            .caret()
            .expect("the stand-in's caret is reported");
        let cell = (8.0, 16.0);
        let style = caret_style(
            Some(caret),
            cell,
            0.0,
            10_000.0,
            "#abc",
            CursorLook::default(),
        );
        // The cell it names, in pixels: one outline, no character in the grid.
        let (left, top) = (f32::from(caret.x) * 8.0, f32::from(caret.y) * 16.0);
        assert!(
            style
                .overlay
                .contains(&format!("left:{left}px;top:{top}px")),
            "{}",
            style.overlay
        );
        assert!(
            style.overlay.contains("border:1px solid #abc"),
            "{}",
            style.overlay
        );
        assert!(style.overlay.contains("pointer-events:none"));
        // The hidden field is on the same cell, so the candidate window opens there.
        assert!(
            style.field.contains(&format!("left:{left}px;top:{top}px")),
            "{}",
            style.field
        );
        assert!(
            !drawn(&core).contains('\u{2588}'),
            "the caret is not a character of the grid"
        );
    }

    #[test]
    fn a_blinking_caret_is_timed_by_the_root_and_a_steady_or_hidden_one_is_not() {
        let at = |phase| {
            let core = with_stand_in(CaretShape::Bar, phase);
            core.model.caret()
        };
        let blinking = at(CaretPhase::Blinking);
        let lit = caret_style(
            blinking,
            (8.0, 16.0),
            0.0,
            100.0,
            "red",
            CursorLook::default(),
        );
        let dark = caret_style(
            blinking,
            (8.0, 16.0),
            0.0,
            BLINK_MS + 100.0,
            "red",
            CursorLook::default(),
        );
        assert!(lit.overlay.contains("background:red"), "{}", lit.overlay);
        assert!(
            dark.overlay.contains("background:transparent"),
            "{}",
            dark.overlay
        );
        // A key holds it solid again for a beat.
        let typed = caret_style(
            blinking,
            (8.0, 16.0),
            BLINK_MS + 50.0,
            BLINK_MS + 100.0,
            "red",
            CursorLook::default(),
        );
        assert!(typed.overlay.contains("background:red"));
        // Steady never goes dark; Hidden and no caret show nothing.
        let steady = caret_style(
            at(CaretPhase::Steady),
            (8.0, 16.0),
            0.0,
            BLINK_MS + 100.0,
            "red",
            CursorLook::default(),
        );
        assert!(steady.overlay.contains("background:red"));
        for none in [at(CaretPhase::Hidden), None] {
            assert_eq!(
                caret_style(none, (8.0, 16.0), 0.0, 0.0, "red", CursorLook::default()).overlay,
                "display:none"
            );
        }
    }

    #[test]
    fn the_persons_cursor_shape_replaces_a_focused_carets_and_blinking_can_be_turned_off() {
        let at = |shape, phase| {
            Some(Caret {
                x: 2,
                y: 1,
                shape,
                phase,
            })
        };
        let look = |shape: &str, blink| CursorLook::parse(shape, blink);
        let draw = |caret, look| caret_style(caret, (8.0, 16.0), 0.0, 100.0, "red", look).overlay;
        let filled = at(CaretShape::FilledBlock, CaretPhase::Steady);
        assert!(draw(filled, look("bar", None)).contains("width:2px"));
        assert!(draw(filled, look("underline", None)).contains("border-bottom:2px solid red"));
        assert!(
            draw(at(CaretShape::Bar, CaretPhase::Steady), look("block", None))
                .contains("background:red;width:8px")
        );
        // The panel's own shape when the person chose none.
        assert!(draw(filled, look("", None)).contains("background:red;width:8px"));
        // The outlined caret says the panel does not hold the keyboard: it stays.
        assert!(
            draw(
                at(CaretShape::HollowBlock, CaretPhase::Steady),
                look("bar", None)
            )
            .contains("border:1px solid red")
        );
        // In its dark half a blinking caret is transparent, unless blinking is off.
        let blinking = at(CaretShape::FilledBlock, CaretPhase::Blinking);
        let dark = caret_style(
            blinking,
            (8.0, 16.0),
            0.0,
            BLINK_MS + 100.0,
            "red",
            look("", None),
        );
        assert!(dark.overlay.contains("transparent"));
        let steady = caret_style(
            blinking,
            (8.0, 16.0),
            0.0,
            BLINK_MS + 100.0,
            "red",
            look("", Some(false)),
        );
        assert!(steady.overlay.contains("background:red"));
    }

    #[test]
    fn the_bright_ansi_colours_differ_from_the_normal_ones_and_the_pages_own_win() {
        let p = Palette::default();
        let ansi = ansi_of(&p);
        for i in 0..8 {
            assert_ne!(ansi[i], ansi[i + 8], "colour {i} and its bright one");
        }
        assert_eq!(ansi[8], p.muted);
        assert_eq!(ansi[15], p.bright);
        let sent: Palette = serde_json::from_str(&format!(
            "{{\"ansi\": [{}], \"cursor\": \"#123456\"}}",
            (0..16)
                .map(|i| format!("\"#0000{i:02x}\""))
                .collect::<Vec<_>>()
                .join(",")
        ))
        .unwrap();
        assert_eq!(ansi_of(&sent)[5], Color::Rgb(0, 0, 5));
        // One left out is derived; terminal-appearance.ts derives the same for its editor.
        let sparse: Palette = serde_json::from_str(
            r##"{"ansi": [null, "#ff0000", null, null, null, null, null, null, null, null, null, null, null, null, null, null]}"##,
        )
        .unwrap();
        let mixed = ansi_of(&sparse);
        assert_eq!(mixed[1], Color::Rgb(0xff, 0, 0));
        assert_eq!(mixed[2], ansi[2]);
        let hex = |c: Color| match c {
            Color::Rgb(r, g, b) => format!("#{r:02x}{g:02x}{b:02x}"),
            other => format!("{other:?}"),
        };
        assert_eq!(
            ansi.map(hex).join(" "),
            "#121924 #e08a8f #7ee787 #d6bc8a #58a6ff #ff7b72 #8aa8a0 #c8d0d8 \
             #8f98a0 #e1aaaf #a0e8a9 #dbcbab #87bdf9 #f6a09b #a8beba #e4eaee"
        );
        assert_eq!(sent.cursor(), Color::Rgb(0x12, 0x34, 0x56));
        assert!(serde_json::from_str::<Palette>(r##"{"ansi": ["#000000"]}"##).is_err());
        assert_eq!(Palette::default().cursor(), p.sage);
    }

    #[test]
    fn reduced_motion_makes_a_blinking_caret_steady() {
        let mut core = with_stand_in(CaretShape::FilledBlock, CaretPhase::Blinking);
        assert_eq!(core.model.caret().unwrap().phase, CaretPhase::Blinking);
        core.update(Msg::ReducedMotion(true));
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(core.model.caret().unwrap().phase, CaretPhase::Steady);
    }

    #[test]
    fn a_shifted_command_letter_is_upper_case_whatever_case_the_browser_sent() {
        let mods = Mods::SHIFT | Mods::CMD;
        let lower = key_input("z", mods).unwrap();
        assert_eq!(lower, key_input("Z", mods).unwrap());
        assert_eq!(lower.key(), Key::Char('Z'));
        // Without Shift, or without a command key, the letter is as it came.
        assert_eq!(key_input("z", Mods::CMD).unwrap().key(), Key::Char('z'));
        assert_eq!(key_input("z", Mods::SHIFT).unwrap().key(), Key::Char('z'));
    }

    #[test]
    fn a_workspace_message_reaches_the_core() {
        let msg = inbound(
            r#"{"channel":"host","type":"workspaceChanged","workspace":"w1","environment":"e1"}"#,
        )
        .unwrap();
        let mut core = core();
        core.update(msg);
        assert_eq!(core.model.workspace().workspace, "w1");
    }

    #[test]
    fn inbound_json_is_told_apart_by_its_channel() {
        let host = r#"{"channel":"host","type":"themeChanged","revision":2,"dark":true}"#;
        assert!(matches!(inbound(host), Ok(Msg::Host(_))));
        let completion = r#"{"channel":"completion","effect":1,"resource":{"type":"none"},"outcome":{"status":"accepted"}}"#;
        assert!(
            matches!(inbound(completion), Ok(Msg::Completion(_))),
            "{:?}",
            inbound(completion)
        );
        assert!(inbound(r#"{"type":"themeChanged","revision":2,"dark":true}"#).is_err());
        assert!(inbound("not json").is_err());
    }

    #[test]
    fn the_first_frame_draws_and_publishes_the_whole_tree() {
        let mut core = Core::new(Platform::Other);
        let step = core.step(AREA, CELL, Theme::plain());
        assert!(step.redraw);
        assert!(
            step.semantics
                .as_deref()
                .is_some_and(|s| s.contains(r#""type":"full""#))
        );
        assert_eq!(core.model.viewport().map(|v| v.area), Some(AREA));
    }

    #[test]
    fn a_quiet_frame_neither_draws_nor_publishes() {
        let mut core = core();
        for _ in 0..3 {
            let step = core.step(AREA, CELL, Theme::plain());
            assert!(!step.redraw);
            assert!(step.semantics.is_none());
            assert!(step.effects.is_empty());
        }
    }

    #[test]
    fn many_messages_between_frames_cost_one_draw_and_lose_no_semantics() {
        let mut core = core();
        let before = core.publisher.current().cloned().unwrap();
        core.update(Msg::Picker(theorem_workbench_core::picker::PickerMsg::Open));
        core.update(Msg::Picker(
            theorem_workbench_core::picker::PickerMsg::Filter("fi".into()),
        ));
        core.update(Msg::Picker(
            theorem_workbench_core::picker::PickerMsg::Filter("fil".into()),
        ));
        let step = core.step(AREA, CELL, Theme::plain());
        assert!(step.redraw);
        let diff = step.semantics.expect("a diff");
        assert!(diff.contains(r#""type":"diff""#));
        // The published tree is the model's tree now, not an intermediate one.
        assert_eq!(core.publisher.current(), Some(&semantics(&core.model)));
        assert_ne!(core.publisher.current(), Some(&before));
        // And the next frame owes nothing.
        let step = core.step(AREA, CELL, Theme::plain());
        assert!(!step.redraw && step.semantics.is_none());
    }

    #[test]
    fn a_new_grid_or_theme_or_blank_screen_draws_again() {
        let mut core = core();
        let wide = Rect::new(0, 0, 140, 40);
        assert!(core.step(wide, CELL, Theme::plain()).redraw);
        let themed = Theme {
            muted: Style::new().fg(ratatui::style::Color::Red),
            ..Theme::plain()
        };
        assert!(core.step(wide, CELL, themed.clone()).redraw);
        assert!(!core.step(wide, CELL, themed).redraw);
        core.invalidate();
        assert!(core.step(wide, CELL, core.theme.clone()).redraw);
    }

    #[test]
    fn the_picker_chord_is_consumed_and_opens_the_picker() {
        let mut core = core();
        let (consumed, _) = core.key(press("Mod+Alt+T"));
        assert!(consumed);
        assert!(core.model.focus().modal);
        // With the picker open every key is the picker's.
        let (consumed, _) = core.key(press("a"));
        assert!(consumed);
        assert_eq!(core.model.picker().filter(), "a");
    }

    /// A Mac's Cmd+Option, as the DOM reports the modifiers.
    fn cmd_option() -> Mods {
        Modifiers {
            ctrl_key: false,
            alt_key: true,
            shift_key: false,
            meta_key: true,
        }
        .mods(Platform::Mac)
    }

    #[test]
    fn a_key_is_named_by_its_position_for_letters_digits_and_punctuation_only() {
        assert_eq!(positional_key("KeyT").as_deref(), Some("t"));
        assert_eq!(positional_key("Digit4").as_deref(), Some("4"));
        assert_eq!(positional_key("BracketRight").as_deref(), Some("]"));
        assert_eq!(positional_key("Backslash").as_deref(), Some("\\"));
        for other in ["ArrowLeft", "Enter", "Keypad", "KeyTT", "Digit", "F5", ""] {
            assert_eq!(positional_key(other), None, "{other}");
        }
    }

    #[test]
    fn on_a_mac_an_option_chord_is_read_by_position_and_nowhere_else() {
        // Option+T reports a dagger and Option+E a dead key; the chord is the letter on the key.
        let (reported, positional) = key_inputs("\u{2020}", "KeyT", cmd_option(), Platform::Mac);
        assert_eq!(reported.map(|k| k.key()), Some(Key::Char('\u{2020}')));
        assert_eq!(positional.map(|k| k.key()), Some(Key::Char('t')));
        let (reported, positional) = key_inputs("Dead", "KeyE", cmd_option(), Platform::Mac);
        assert!(reported.is_none());
        assert_eq!(positional.map(|k| k.key()), Some(Key::Char('e')));
        // No Option, or not a Mac: only what the browser reports.
        let cmd = Modifiers {
            ctrl_key: false,
            alt_key: false,
            shift_key: false,
            meta_key: true,
        }
        .mods(Platform::Mac);
        assert!(key_inputs("t", "KeyT", cmd, Platform::Mac).1.is_none());
        let ctrl_alt = press("Ctrl+Alt+t").mods();
        assert!(
            key_inputs("t", "KeyT", ctrl_alt, Platform::Other)
                .1
                .is_none()
        );
    }

    #[test]
    fn on_a_mac_a_shifted_option_letter_is_the_capital_the_panels_bind() {
        let option_shift = Modifiers {
            ctrl_key: false,
            alt_key: true,
            shift_key: true,
            meta_key: false,
        }
        .mods(Platform::Mac);
        // Option+Shift+F reports "\u{cf}"; the editor binds Alt+F with the capital.
        let (_, positional) = key_inputs("\u{cf}", "KeyF", option_shift, Platform::Mac);
        assert_eq!(positional.map(|k| k.key()), Some(Key::Char('F')));
        // A digit and a punctuation key have no capital.
        let (_, positional) = key_inputs("\u{201a}", "Digit4", option_shift, Platform::Mac);
        assert_eq!(positional.map(|k| k.key()), Some(Key::Char('4')));
    }

    #[test]
    fn a_mac_option_chord_the_table_binds_runs_and_is_consumed() {
        let mut core = Core::new(Platform::Mac);
        core.step(AREA, CELL, Theme::plain());
        let (reported, positional) = key_inputs("\u{2020}", "KeyT", cmd_option(), Platform::Mac);
        let (consumed, _) = core.press(reported, positional);
        assert!(consumed);
        assert!(core.model.focus().modal, "the picker opened");
        // A dead key: nothing reported, and the chord still runs.
        let mut core = Core::new(Platform::Mac);
        core.step(AREA, CELL, Theme::plain());
        core.update(Msg::Host(HostMessage::CapabilitiesChanged {
            capabilities: Capabilities::of(["files"]),
        }));
        let (reported, positional) = key_inputs("Dead", "KeyE", cmd_option(), Platform::Mac);
        let (consumed, _) = core.press(reported, positional);
        assert!(consumed, "Cmd+Option+E focuses Files");
    }

    #[test]
    fn a_mac_option_key_nothing_binds_still_types_its_character() {
        let mut core = Core::new(Platform::Mac);
        core.step(AREA, CELL, Theme::plain());
        // Option+S alone: the composer binds nothing to it, so the sharp s is the browser's to type.
        let option = Modifiers {
            ctrl_key: false,
            alt_key: true,
            shift_key: false,
            meta_key: false,
        }
        .mods(Platform::Mac);
        let (reported, positional) = key_inputs("\u{df}", "KeyS", option, Platform::Mac);
        assert!(positional.is_some());
        let (consumed, _) = core.press(reported, positional);
        assert!(!consumed);
        // A dead key nothing binds is not touched at all: the browser composes the accent.
        let (reported, positional) = key_inputs("Dead", "KeyU", option, Platform::Mac);
        let (consumed, effects) = core.press(reported, positional);
        assert!(!consumed && effects.is_empty());
    }

    #[test]
    fn an_unresolved_browser_chord_is_left_to_the_browser() {
        let mut core = core();
        let (consumed, _) = core.key(press("Ctrl+c"));
        assert!(!consumed);
        let (consumed, _) = core.key(press("Down"));
        assert!(consumed);
    }

    #[test]
    fn pins_survive_a_save_and_a_restore() {
        let mut core = core();
        let more = core
            .model
            .registry()
            .panels()
            .iter()
            .find(|p| {
                p.actions
                    .iter()
                    .any(|a| a.picker == Some(theorem_workbench_core::registry::PickerSlot::More))
            })
            .expect("the builtin registry has a More tools entry")
            .kind
            .clone();
        core.model
            .set_pinned(std::iter::once(more.clone()).collect());
        let saved = core.model.document();
        assert_eq!(saved["pinned"], json!([more.as_str()]));
        // A fresh workbench takes the saved document back, pins included.
        let mut fresh = self::core();
        assert!(fresh.model.pinned().is_empty());
        fresh.model.restore(saved.clone()).unwrap();
        assert!(fresh.model.pinned().contains(&more));
        assert_eq!(fresh.model.document(), saved);
    }

    #[test]
    fn overrides_rebuild_the_key_table_and_bad_ones_are_an_error() {
        let mut core = core();
        let issues = core.set_overrides(r#"{"version":1}"#).unwrap();
        assert!(issues.is_empty(), "{issues:?}");
        assert!(core.set_overrides("not json").is_err());
    }

    #[test]
    fn restore_round_trips_the_document() {
        let mut core = core();
        let doc = core.model.document();
        core.model.restore(doc.clone()).unwrap();
        assert_eq!(core.model.document(), doc);
    }

    // ---- the agent's entry ----

    fn agent_json(
        core: &mut Core,
        action: &str,
        run: &str,
        panel: Option<&str>,
    ) -> (Value, Vec<Effect>) {
        let (outcome, effects) = core.agent_act(action, run, panel, None);
        (serde_json::to_value(&outcome).unwrap(), effects)
    }

    fn chord_of(core: &Core, action: &str) -> KeyInput {
        let shortcut = core
            .model
            .registry()
            .default_shortcuts()
            .into_iter()
            .find(|s| s.action.as_str() == action)
            .expect("the action has a default chord");
        press(&shortcut.chord)
    }

    fn state(core: &Core) -> (Value, Value) {
        (
            core.model.document(),
            serde_json::to_value(semantics(&core.model)).unwrap(),
        )
    }

    #[test]
    fn an_accepted_agent_action_changes_the_model_as_the_key_does() {
        let (mut by_key, mut by_agent) = (core(), core());
        let chord = chord_of(&by_key, "workbench.maximize");
        by_key.key(chord);
        let (said, effects) = agent_json(&mut by_agent, "workbench.maximize", "run-1", None);
        assert_eq!(
            said,
            json!({"outcome": "accepted", "effects": 0, "notices": []})
        );
        assert!(effects.is_empty());
        assert_eq!(state(&by_agent), state(&by_key));
    }

    #[test]
    fn each_refusal_has_its_code_emits_nothing_and_changes_nothing_but_the_notice() {
        let cases = [
            ("no.such.action", "run-1", None, "unknown_action"),
            ("approval.allow", "run-1", None, "human_only"),
            ("files.focus", "run-1", None, "unavailable"),
            ("theo.focus", "run-1", Some("p-none"), "unknown_panel"),
            ("theo.focus", "   ", None, "empty_run"),
            ("theo.focus", "", None, "empty_run"),
        ];
        for (action, run, panel, code) in cases {
            let mut core = core();
            let before = state(&core);
            let in_flight = core.model.in_flight().len();
            let (said, effects) = agent_json(&mut core, action, run, panel);
            assert_eq!(said["outcome"], "refused", "{action}: {said}");
            assert_eq!(said["code"], code, "{action}: {said}");
            assert!(
                said["reason"].as_str().is_some_and(|r| !r.is_empty()),
                "{action}: a readable reason"
            );
            assert!(effects.is_empty(), "{action}");
            assert_eq!(core.model.in_flight().len(), in_flight, "{action}");
            assert_eq!(
                state(&core).0,
                before.0,
                "{action}: the layout is untouched"
            );
        }
        // The human-only refusal names the run.
        let mut core = core();
        let (said, _) = agent_json(&mut core, "approval.allow", "run-9", None);
        assert!(said["reason"].as_str().unwrap().contains("run-9"), "{said}");
    }

    #[test]
    fn an_agents_effect_carries_its_run_to_the_host_callback_and_a_keys_does_not() {
        let mut core = ide_core();
        agent_json(&mut core, "changes.open", "run-1", None);
        core.step(AREA, CELL, Theme::plain());
        let (said, effects) = agent_json(&mut core, "changes.refresh", "run-7", None);
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(!effects.is_empty(), "refresh asks the host for something");
        assert_eq!(said["effects"], effects.len());
        for effect in &effects {
            let wire: Value = serde_json::from_str(&effect_json(effect).unwrap()).unwrap();
            assert_eq!(
                wire["actor"],
                json!({"type": "agent", "runId": "run-7"}),
                "{wire}"
            );
        }
        // What the page's own ticks and keys emit is the person's: no actor.
        let mut ticked = core.step(AREA, CELL, Theme::plain()).effects;
        ticked.extend(core.update(Msg::Tick));
        for effect in &ticked {
            let wire: Value = serde_json::from_str(&effect_json(effect).unwrap()).unwrap();
            assert!(wire.get("actor").is_none(), "{wire}");
        }
    }

    #[test]
    fn a_panel_instance_id_from_the_tree_is_the_handle_an_agent_aims_with() {
        let mut core = ide_core();
        agent_json(&mut core, "changes.open", "r", None);
        agent_json(&mut core, "diagnostics.open", "r", None);
        core.step(AREA, CELL, Theme::plain());
        let tree = semantics(&core.model);
        let tab_of = |kind: &str| {
            core.model
                .panel_ids()
                .find(|(_, k)| k.as_str() == kind)
                .map(|(id, _)| id.as_str().to_owned())
                .unwrap()
        };
        let (changes, diag) = (tab_of("changes"), tab_of("diagnostics"));
        assert!(
            tree.nodes
                .iter()
                .any(|n| n.id.as_str() == format!("tab:{changes}"))
        );
        // A Local action aimed at a panel of another kind is refused, at the right one it runs.
        let (said, _) = agent_json(&mut core, "changes.cursorDown", "r", Some(&diag));
        assert_eq!(said["code"], "unavailable", "{said}");
        let (said, _) = agent_json(&mut core, "changes.cursorDown", "r", Some(&changes));
        assert_eq!(said["outcome"], "accepted", "{said}");
    }

    #[test]
    fn the_nodes_actions_run_for_an_agent_as_a_click_would() {
        // A tab's own actions: focus then close.
        let mut by_click = ide_core();
        let mut by_agent = ide_core();
        for core in [&mut by_click, &mut by_agent] {
            agent_json(core, "changes.open", "r", None);
            agent_json(core, "diagnostics.open", "r", None);
            core.step(AREA, CELL, Theme::plain());
        }
        let diag = by_agent
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "diagnostics")
            .map(|(id, _)| id.clone())
            .unwrap();
        by_click.update(Msg::Dock(theorem_workbench_core::DockMsg::FocusPanel(
            diag.clone(),
        )));
        let (said, _) = agent_json(
            &mut by_agent,
            &format!("tab.focus.{}", diag.as_str()),
            "r",
            None,
        );
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert_eq!(state(&by_agent).0, state(&by_click).0);

        by_click.update(Msg::Dock(theorem_workbench_core::DockMsg::ClosePanel(
            diag.clone(),
        )));
        let (said, effects) = agent_json(
            &mut by_agent,
            &format!("tab.close.{}", diag.as_str()),
            "r",
            None,
        );
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(
            effects
                .iter()
                .all(|e| e.actor == Actor::Agent { run_id: "r".into() })
        );
        assert_eq!(state(&by_agent).0, state(&by_click).0);

        // The picker's own actions: an agent opens it at rest (never holding keys),
        // can still run a row's action, pin a tool and step back.
        let mut core = ide_core();
        agent_json(&mut core, "picker.open", "r", None);
        core.step(AREA, CELL, Theme::plain());
        // A row's own action, as the tree names it, runs the tool the row stands for.
        let row = semantics(&core.model)
            .nodes
            .iter()
            .find(|n| n.id.as_str().ends_with("/row-0"))
            .and_then(|n| n.actions.first().map(|a| a.id.as_str().to_owned()))
            .expect("the first row offers its action");
        assert!(core.model.picker().is_open());
        assert!(core.model.picker().is_resting());
        assert!(
            !core.model.focus().modal,
            "an agent-opened picker rests and does not hold the person's keys"
        );
        let (said, _) = agent_json(&mut core, &row, "r", None);
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(!core.model.focus().modal);
        agent_json(&mut core, "picker.open", "r", None);
        core.step(AREA, CELL, Theme::plain());
        let (said, _) = agent_json(&mut core, "picker.toggle-pin", "r", None);
        assert_eq!(said["outcome"], "accepted", "{said}");
        let (said, _) = agent_json(&mut core, "picker.back", "r", None);
        assert_eq!(said["outcome"], "accepted", "{said}");

        // A panel node's action: every action a node of the tree names that the
        // agent catalogue lists resolves for it the same way, so none is refused as unknown.
        let tree = semantics(&core.model);
        let catalog = core.model.registry().catalog(core.model.capabilities());
        for node in &tree.nodes {
            for offered in &node.actions {
                let id = offered.id.as_str();
                let known = catalog.iter().any(|e| e.action.as_str() == id)
                    || id.starts_with("tab.")
                    || id.starts_with("picker.")
                    || id.starts_with(theorem_workbench_core::builtin::ACTION_THEO_VIEW);
                assert!(
                    known,
                    "{id} on node {} is not runnable by an agent",
                    node.id.as_str()
                );
            }
        }
    }

    #[test]
    fn a_node_action_cannot_carry_an_agent_to_a_human_only_operation() {
        let mut core = ide_core();
        for human_only in [
            "approval.allow",
            "approval.deny",
            "changes.confirm",
            "changes.discard",
            "changes.restore",
            "changes.takeOurs",
            "changes.takeTheirs",
            "changes.switchBranch",
            "changes.createBranch",
            "changes.merge",
            "document.rename",
            "document.complete",
            "page.new",
            "page.create",
            "panel.rename",
            "panel.presentation",
            "picker.layout.delete",
            "picker.layout.rename",
            "shell.choose",
            "shell.profiles",
            "shell.end",
            "shell.end.confirm",
            "side-chat.choose",
            "theo.model",
            "run.stop",
            "run.stop-confirm",
            "threads.delete",
            "threads.menu",
            "threads.rename",
            "threads.tag",
            "workbench.layouts",
            "workbench.layout.save",
        ] {
            let mut c = ide_core();
            let before = state(&c).0;
            let (said, effects) = agent_json(&mut c, human_only, "run-3", None);
            assert_eq!(said["code"], "human_only", "{human_only}: {said}");
            assert!(effects.is_empty());
            assert_eq!(state(&c).0, before);
        }
        // Dressing it up as a node action: an unknown tab or picker id is
        // refused rather than guessed, and naming the panel changes nothing.
        let (said, _) = agent_json(&mut core, "tab.close.nope", "run-3", None);
        assert_eq!(said["code"], "unknown_panel", "{said}");
        let (said, _) = agent_json(&mut core, "picker.pin.not-a-kind", "run-3", None);
        assert_eq!(said["code"], "unknown_action", "{said}");
        let theo = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "theo")
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap();
        let (said, _) = agent_json(&mut core, "approval.allow", "run-3", Some(&theo));
        assert_eq!(said["code"], "human_only", "{said}");
    }

    #[test]
    fn an_agent_cannot_send_or_fill_the_persons_message() {
        for action in [
            "theo.send",
            "theo.edit",
            "theo.retry",
            "theo.attach",
            "document.addSelection",
            "markdown.addSelection",
            "theo.view.queue.retry.c1",
            "theo.view.queue.remove.c1",
        ] {
            let mut c = ide_core();
            let before = state(&c).0;
            let (said, effects) = agent_json(&mut c, action, "run-3", None);
            assert_eq!(said["code"], "human_only", "{action}: {said}");
            assert!(effects.is_empty(), "{action}");
            assert_eq!(state(&c).0, before, "{action}");
            // The person is not refused it.
            let (said, _) = ide_core().person_act(action, None);
            let said = serde_json::to_value(&said).unwrap();
            assert_ne!(said["code"], "human_only", "{action}: {said}");
        }
        // code.send into a side chat the person opened is refused too.
        let mut c = ide_core();
        granted(&mut c, &["conversation.side"]);
        c.update(Msg::Host(HostMessage::ConversationSnapshot {
            resource: theorem_workbench_core::ResourceRef::Conversation {
                project: "p1".into(),
                thread: "t1".into(),
            },
            revision: theorem_workbench_core::Revision::Seq(1),
            conversation_id: "t1".into(),
            snapshot: json!({}).to_string(),
        }));
        c.person_act("side-chat.choose", None);
        let side = c
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "side-chat")
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap();
        let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
        let open = fx
            .iter()
            .find(|e| {
                matches!(
                    e.body,
                    theorem_workbench_core::EffectBody::ConversationSideChat(_)
                )
            })
            .cloned()
            .unwrap();
        let mut done = theorem_workbench_core::Completion::new(
            open.id,
            open.resource.clone(),
            theorem_workbench_core::Outcome::Accepted,
        );
        done.payload = Some(
            theorem_workbench_core::completion::CompletionPayload::ConversationSideOpened(
                theorem_workbench_core::completion::ConversationOpened {
                    conversation_id: "side-person".into(),
                    coding_agent: false,
                },
            ),
        );
        c.update(Msg::Completion(done));
        for panel in [Some(side.as_str()), None] {
            let (outcome, effects) = c.agent_act(
                "code.send",
                "run-3",
                panel,
                Some(r#"{"input":"yes, go ahead"}"#),
            );
            let said = serde_json::to_value(&outcome).unwrap();
            assert_eq!(said["outcome"], "refused", "panel={panel:?}: {said}");
            assert_eq!(said["code"], "unavailable", "panel={panel:?}: {said}");
            assert!(
                said["reason"]
                    .as_str()
                    .is_some_and(|why| why.contains("code.start")),
                "panel={panel:?}: {said}"
            );
            assert!(effects.is_empty(), "panel={panel:?}: {effects:?}");
        }
    }

    #[test]
    fn the_catalog_lists_every_action_marks_the_human_only_ones_and_keeps_availability() {
        let core = core();
        let catalog: Vec<Value> = serde_json::from_str(&core.agent_catalog()).unwrap();
        let find = |id: &str| {
            catalog
                .iter()
                .find(|e| e["action"] == id)
                .unwrap_or_else(|| panic!("{id}"))
        };
        assert_eq!(find("approval.allow")["humanOnly"], true);
        assert_eq!(find("picker.open")["humanOnly"], false);
        assert_eq!(
            find("picker.open")["availability"],
            json!({"type": "available"})
        );
        let files = find("files.focus");
        assert_eq!(files["availability"]["type"], "unavailable");
        assert!(
            files["availability"]["reason"]
                .as_str()
                .is_some_and(|r| !r.is_empty())
        );
        // The same registrations the picker resolves.
        let registry = core.model.registry().catalog(core.model.capabilities());
        assert_eq!(catalog.len(), registry.len());
    }

    #[test]
    fn a_human_only_action_is_accepted_for_the_person_and_refused_for_an_agent() {
        let mut core = core();
        let (said, _) = core.person_act("approval.allow", None);
        assert_eq!(
            serde_json::to_value(&said).unwrap()["outcome"],
            "accepted",
            "{said:?}"
        );
        let (said, effects) = agent_json(&mut core, "approval.allow", "run-1", None);
        assert_eq!(said["code"], "human_only", "{said}");
        assert!(effects.is_empty());
        // The overlay's refusals use the same codes.
        for (action, panel, code) in [
            ("no.such.action", None, "unknown_action"),
            ("files.focus", None, "unavailable"),
            ("theo.focus", Some("p-none"), "unknown_panel"),
        ] {
            let (said, effects) = core.person_act(action, panel);
            let said = serde_json::to_value(&said).unwrap();
            assert_eq!(said["code"], code, "{action}: {said}");
            assert!(effects.is_empty());
        }
    }

    #[test]
    fn the_persons_effect_reaches_the_host_callback_without_an_actor() {
        let mut core = ide_core();
        core.person_act("changes.open", None);
        core.step(AREA, CELL, Theme::plain());
        let (said, effects) = core.person_act("changes.refresh", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        assert!(!effects.is_empty());
        for effect in &effects {
            assert_eq!(effect.actor, Actor::Human);
            let wire: Value = serde_json::from_str(&effect_json(effect).unwrap()).unwrap();
            assert!(wire.get("actor").is_none(), "{wire}");
        }
    }

    #[test]
    fn first_drawer_open_starts_one_usable_terminal_with_no_add_tool_or_threads_and_reopen_does_not_duplicate() {
        let mut core = core();
        granted(
            &mut core,
            &[
                "conversation",
                "threads",
                "files",
                "artifacts",
                "environment",
                "terminal.herdr",
                "terminal.native",
            ],
        );
        core.update(Msg::Companion(true));
        core.step(WIDE, CELL, Theme::plain());

        let shown = shown_kinds(&core);
        assert!(
            shown.iter().any(|k| k == "shell"),
            "first companion drawer open starts a terminal: {shown:?}"
        );
        assert_eq!(
            shown.iter().filter(|k| k.as_str() == "shell").count(),
            1,
            "starts exactly one terminal: {shown:?}"
        );
        assert!(
            !shown.iter().any(|k| k == "picker"),
            "no resting Add tool tab: {shown:?}"
        );
        assert!(
            !shown.iter().any(|k| k == "threads"),
            "Threads hidden in companion drawer: {shown:?}"
        );
        assert!(
            !shown.iter().any(|k| k == "theo"),
            "Theo hidden in companion drawer: {shown:?}"
        );

        // Close/leave companion and reopen: must NOT create a second terminal.
        core.update(Msg::Companion(false));
        core.step(WIDE, CELL, Theme::plain());
        core.update(Msg::Companion(true));
        core.step(WIDE, CELL, Theme::plain());
        let shell_count = core
            .model
            .panel_ids()
            .filter(|(_, k)| k.as_str() == "shell")
            .count();
        assert_eq!(shell_count, 1, "reopening drawer must not duplicate terminals");
    }

    #[test]
    fn new_terminal_numbers_tabs_and_gallery_opens_without_starting_a_shell() {
        let mut core = core();
        granted(&mut core, &["artifacts", "environment", "terminal.herdr"]);
        core.step(WIDE, CELL, Theme::plain());

        // Opening Gallery does not create any shell process.
        let (said, _) = core.person_act("cabinet.open", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        core.step(WIDE, CELL, Theme::plain());
        assert!(
            shown_kinds(&core).iter().any(|k| k == "cabinet"),
            "Gallery tab opened"
        );
        assert_eq!(
            core.model
                .panel_ids()
                .filter(|(_, k)| k.as_str() == "shell")
                .count(),
            0,
            "opening Gallery must never spawn a shell"
        );
        assert!(
            drawn(&core).contains("Gallery"),
            "consistent Gallery tab title: {}",
            drawn(&core)
        );

        // Two independent terminals get distinguishable tab labels: Terminal, Terminal 2.
        core.person_act("shell.new", None);
        core.person_act("shell.new", None);
        core.step(WIDE, CELL, Theme::plain());
        let screen = drawn(&core);
        assert!(screen.contains("Terminal 2"), "numbered second terminal tab: {screen}");
    }

    #[test]
    fn routine_layout_notice_expires_on_tick() {
        let mut core = core();
        granted(&mut core, &["conversation", "files", "terminal.herdr"]);
        core.step(WIDE, CELL, Theme::plain());
        core.person_act("workbench.layout.default", None);
        core.step(WIDE, CELL, Theme::plain());
        assert!(
            drawn(&core).contains("Layout:"),
            "layout confirmation shows briefly: {}",
            drawn(&core)
        );
        for _ in 0..250 {
            core.update(Msg::Tick);
        }
        assert!(
            !drawn(&core).contains("Layout:"),
            "routine layout notice must auto-expire: {}",
            drawn(&core)
        );
    }

    #[test]
    fn files_panel_opens_actual_file_without_changing_theos_active_conversation() {
        let (mut core, open_effect) = opening_from_files("cache.ts", false);
        assert!(
            shown_kinds(&core).iter().any(|k| k == "document"),
            "workspace file opens in document editor: {:?}",
            shown_kinds(&core)
        );
        assert_eq!(
            open_effect.resource,
            theorem_workbench_core::ResourceRef::Document {
                workspace: "w".into(),
                resource_id: "cache.ts".into(),
            },
            "file open targets the exact workspace file, never a chat thread"
        );
        // Bind Theo to an active conversation thread, open a second file, and verify
        // Theo's active conversation thread never changes.
        let snapshot = serde_json::json!({
            "conversationId": "thread-keep",
            "loading": false,
            "revision": 1,
            "messages": [],
            "run": {"state": "idle"},
            "queued": []
        });
        core.update(
            inbound(
                &serde_json::json!({
                    "channel": "host",
                    "type": "conversationSnapshot",
                    "resource": {"type": "conversation", "project": "p1", "thread": "thread-keep"},
                    "revision": {"scheme": "seq", "value": 1},
                    "conversationId": "thread-keep",
                    "snapshot": snapshot.to_string()
                })
                .to_string(),
            )
            .unwrap(),
        );
        core.step(WIDE, CELL, Theme::plain());
        let theo_id = core
            .model
            .panel_ids()
            .find(|(_, k)| k.as_str() == "theo")
            .map(|(id, _)| id.clone())
            .unwrap();
        let before_binding = core.model.panel(&theo_id).unwrap().binding();
        core.person_act("files.focus", None);
        core.step(WIDE, CELL, Theme::plain());
        let after_binding = core.model.panel(&theo_id).unwrap().binding();
        assert_eq!(
            after_binding, before_binding,
            "interacting with Files must never change the active chat thread"
        );
    }

    #[test]
    fn switching_off_gallery_to_terminal_and_ide_in_companion_drawer() {
        let focused_kind = |c: &Core| {
            let panel = c.model.focus().panel?;
            c.model
                .panel_ids()
                .find(|(id, _)| **id == panel)
                .map(|(_, k)| k.as_str().to_owned())
        };
        let mut core = core();
        core.update(Msg::Companion(true));
        granted(
            &mut core,
            &["artifacts", "environment", "files", "terminal.herdr"],
        );
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("shell"));

        // Turn on Gallery tab in companion drawer.
        let (said, _) = core.person_act("cabinet.open", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("cabinet"));
        let _ = drawn(&core);
        core.cabinet.frame_end();
        let cab_json = core.cabinet.geometry_json(0).expect("cabinet published");
        assert!(
            !serde_json::from_str::<Value>(&cab_json).unwrap()["geometry"].is_null(),
            "Gallery geometry published while active"
        );
        let cab_epoch = serde_json::from_str::<Value>(&cab_json).unwrap()["epoch"]
            .as_u64()
            .unwrap();

        // Switching off Gallery to Terminal reveals the existing shell and clears cabinet geometry.
        let (said, _) = core.person_act("shell.open", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("shell"));
        let _ = drawn(&core);
        core.cabinet.frame_end();
        let after_term = core
            .cabinet
            .geometry_json(cab_epoch)
            .expect("cabinet cleared after switching to Terminal");
        assert!(
            serde_json::from_str::<Value>(&after_term).unwrap()["geometry"].is_null(),
            "Gallery geometry must clear on switch to Terminal"
        );

        // Return to Gallery, then switch off Gallery to IDE (`files`).
        core.person_act("cabinet.open", None);
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("cabinet"));

        let (said, _) = core.person_act("ide.open", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("files"));

        // Return to Gallery, then start a second terminal and verify non-duplicated numbering.
        core.person_act("cabinet.open", None);
        core.step(WIDE, CELL, Theme::plain());
        let (said, _) = core.person_act("shell.new", None);
        assert_eq!(serde_json::to_value(&said).unwrap()["outcome"], "accepted");
        core.step(WIDE, CELL, Theme::plain());
        assert_eq!(focused_kind(&core).as_deref(), Some("shell"));
        let screen = drawn(&core);
        assert!(screen.contains("Terminal 2"), "second terminal numbered: {screen}");
        assert!(
            !screen.contains("Terminal 2 2"),
            "second terminal must not double-number: {screen}"
        );
        let tree = serde_json::to_string(&semantics(&core.model)).unwrap();
        assert!(
            !tree.contains("Terminal 2 2"),
            "semantic tree must not double-number Terminal 2: {tree}"
        );
    }

    #[test]
    fn two_mounts_over_one_workspace_send_their_first_edit_under_different_operation_ids() {
        // The documents owner journals every operation id it accepted for the workspace's life and
        // refuses one it has seen (duplicate_operation). A reloaded page mounts the same editor with the
        // same panel and effect ids; its first edit must still be one the owner takes.
        use theorem_workbench_core::{
            Completion, CompletionPayload, EffectBody, Outcome, Revision, completion::DocumentOpened,
        };
        let first_edit = || {
            let mut core = Core::single_panel(
                Platform::Mac,
                "document",
                &json!({ "workspace": "ws-1", "path": "src/app.ts" }),
            );
            core.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "ws-1".into(),
                environment: Some("e1".into()),
            }));
            granted(&mut core, &["documents", "files"]);
            let step = core.step(AREA, CELL, Theme::plain());
            let open = step
                .effects
                .iter()
                .find(|e| matches!(e.body, EffectBody::DocumentOpen { .. }))
                .expect("editor emits documentOpen");
            let completion = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
                .with_revision(Revision::Seq(1))
                .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                    text: "const x = 1\n".into(),
                    revision: Revision::Seq(1),
                    saved_revision: Some(Revision::Seq(1)),
                    dirty: false,
                    read_only: None,
                    pending: vec![],
                }));
            let completion = match open.generation {
                Some(g) => completion.with_generation(g),
                None => completion,
            };
            let mut effects = core.update(Msg::Completion(completion));
            effects.extend(core.update(Msg::Text("x".into())));
            effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
            effects
                .iter()
                .find_map(|e| match &e.body {
                    EffectBody::DocumentEdit(edit) => Some(edit.operation_id.clone()),
                    _ => None,
                })
                .expect("the typed text is sent as an edit")
        };
        assert_ne!(first_edit(), first_edit());
    }

    #[test]
    fn single_panel_editor_mounts_chromeless_edits_undoes_and_emits_no_layout_save() {
        use theorem_workbench_core::{
            Completion, CompletionPayload, EffectBody, EffectKind, Outcome, Revision,
            completion::DocumentOpened,
        };
        let mut core = Core::single_panel(
            Platform::Mac,
            "document",
            &json!({ "workspace": "ws-1", "path": "src/app.ts" }),
        );
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "ws-1".into(),
            environment: Some("e1".into()),
        }));
        granted(&mut core, &["documents", "files"]);
        let step = core.step(AREA, CELL, Theme::plain());
        assert_eq!(core.model.surface_mode(), SurfaceMode::SinglePanel);
        assert!(
            !step.effects.iter().any(|e| e.kind() == EffectKind::LayoutSave),
            "single-panel mode must never emit layoutSave"
        );
        let open = step
            .effects
            .iter()
            .find(|e| matches!(e.body, EffectBody::DocumentOpen { .. }))
            .expect("editor emits documentOpen");
        let completion = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
            .with_revision(Revision::Seq(1))
            .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                text: "const x = 1\n".into(),
                revision: Revision::Seq(1),
                saved_revision: Some(Revision::Seq(1)),
                dirty: false,
                read_only: None,
                pending: vec![],
            }));
        let completion = match open.generation {
            Some(g) => completion.with_generation(g),
            None => completion,
        };
        let _ = core.update(Msg::Completion(completion));
        core.step(AREA, CELL, Theme::plain());

        // Chromeless draw: file contents start on row 0 without a dock tab strip.
        let screen = drawn(&core);
        assert!(screen.contains("const x = 1"), "editor drew text: {screen}");
        let first_line = screen.lines().next().unwrap_or("");
        assert!(
            first_line.contains("const x = 1"),
            "row 0 should be editor body, not an inner dock tab strip: {first_line:?}"
        );

        // Semantic tree has no dock TabList wrapper and exposes the editor's live selection.
        let tree = semantics(&core.model);
        assert!(
            !tree
                .nodes
                .iter()
                .any(|n| n.role == theorem_workbench_core::semantics::Role::TabList),
            "single-panel semantics must not wrap in a dock TabList"
        );
        let textbox = tree
            .nodes
            .iter()
            .find(|n| n.role == theorem_workbench_core::semantics::Role::TextBox)
            .expect("editor textbox node is exposed in semantics");
        assert!(textbox.selection.is_some(), "editor exposes text selection");
        assert_eq!(textbox.rect.map(|r| r.y), Some(0), "editor starts at row 0");

        // Typing updates text and marks label modified; Cmd+Z undoes it cleanly.
        let _ = core.update(Msg::Text("//! ".into()));
        core.step(AREA, CELL, Theme::plain());
        let label = core
            .model
            .single_panel_tab_label()
            .expect("editor reports tab label");
        assert_eq!(label.title, "app.ts");
        assert!(label.modified, "dirty edit marks tab label modified");
        assert!(drawn(&core).contains("//! const x = 1"));

        // Cmd+Z undoes inside the single-panel editor (reported_key delivers the chord to the panel).
        let _ = core.press(Some(parse_chord("cmd+z", Platform::Mac).unwrap()), None);
        core.step(AREA, CELL, Theme::plain());
        assert!(
            !drawn(&core).contains("//! const x = 1"),
            "Cmd+Z undone inside single-panel editor: {}",
            drawn(&core)
        );

        // Teardown detaches via documentClose without destroying.
        let teardown = core.model.teardown_single_panel();
        assert!(
            teardown
                .iter()
                .any(|e| matches!(e.body, EffectBody::DocumentClose)),
            "teardown emits documentClose"
        );
    }

    /// IDE-068: /code's Editor module mounts kind `document` and, when it is
    /// moved, remounts from the state it saved. A Markdown file shown the other
    /// way (the Markdown panel, Visual mode) with a block being typed in must
    /// come back as that panel with that draft, not as the plain editor.
    #[test]
    fn a_moved_single_panel_keeps_the_markdown_presentation_and_its_visual_draft() {
        use theorem_workbench_core::{
            Completion, CompletionPayload, EffectBody, Outcome, Revision,
            completion::DocumentOpened,
        };
        let text = "# Title\n\nbody\n";
        let answer_opens = |core: &mut Core, effects: Vec<Effect>| {
            for open in effects
                .iter()
                .filter(|e| matches!(e.body, EffectBody::DocumentOpen { .. }))
            {
                let done = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
                    .with_revision(Revision::Seq(1))
                    .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                        text: text.into(),
                        revision: Revision::Seq(1),
                        saved_revision: Some(Revision::Seq(1)),
                        dirty: false,
                        read_only: None,
                        pending: vec![],
                    }));
                let done = match open.generation {
                    Some(g) => done.with_generation(g),
                    None => done,
                };
                let _ = core.update(Msg::Completion(done));
            }
            core.step(AREA, CELL, Theme::plain());
        };
        let mount = |state: &Value| {
            let mut core = Core::single_panel(Platform::Mac, "document", state);
            core.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "ws-1".into(),
                environment: Some("e1".into()),
            }));
            granted(&mut core, &["documents", "files"]);
            let effects = core.step(AREA, CELL, Theme::plain()).effects;
            answer_opens(&mut core, effects);
            core
        };
        let hosted = |core: &Core| {
            core.model
                .panel_ids()
                .next()
                .map(|(id, kind)| (id.as_str().to_owned(), kind.as_str().to_owned()))
                .expect("the hosted panel")
        };

        let mut core = mount(&json!({ "workspace": "ws-1", "path": "notes/a.md" }));
        let (id, kind) = hosted(&core);
        assert_eq!(kind, "document", "/code opens a Markdown file in the editor");
        let (outcome, effects) = core.person_act("panel.presentation.use:markdown", Some(&id));
        assert!(matches!(outcome, AgentOutcome::Accepted { .. }), "{outcome:?}");
        let mut effects = effects;
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        answer_opens(&mut core, effects);
        assert_eq!(hosted(&core).1, "markdown");

        // A block opened in Visual mode and typed in, not yet committed.
        let _ = core.press(Some(parse_chord("enter", Platform::Mac).unwrap()), None);
        let _ = core.update(Msg::Text("moved-draft".into()));
        core.step(AREA, CELL, Theme::plain());
        assert!(drawn(&core).contains("moved-draft"), "{}", drawn(&core));

        // The module moves: PanelSurface saves `panel_state` and remounts its
        // kind (`document`) from it.
        let saved = core.model.single_panel_state().expect("the panel's state");
        let _ = core.model.teardown_single_panel();
        let moved = mount(&saved);
        assert_eq!(hosted(&moved).1, "markdown", "the presentation the person chose");
        assert!(
            drawn(&moved).contains("moved-draft"),
            "the open block keeps what was typed: {}",
            drawn(&moved)
        );

        // A named presentation that cannot show the document is not honoured.
        let source = mount(&json!({
            "workspace": "ws-1", "path": "src/a.rs", "presentation": "markdown"
        }));
        assert_eq!(hosted(&source).1, "document");
    }

    /// Answer every `documentOpen` among `effects` with `text`, then draw a frame.
    fn answer_single_opens(core: &mut Core, effects: Vec<Effect>, text: &str) {
        use theorem_workbench_core::{
            Completion, CompletionPayload, EffectBody, Outcome, Revision,
            completion::DocumentOpened,
        };
        for open in effects
            .iter()
            .filter(|e| matches!(e.body, EffectBody::DocumentOpen { .. }))
        {
            let done = Completion::new(open.id, open.resource.clone(), Outcome::Accepted)
                .with_revision(Revision::Seq(1))
                .with_payload(CompletionPayload::DocumentOpened(DocumentOpened {
                    text: text.into(),
                    revision: Revision::Seq(1),
                    saved_revision: Some(Revision::Seq(1)),
                    dirty: false,
                    read_only: None,
                    pending: vec![],
                }));
            let done = match open.generation {
                Some(g) => done.with_generation(g),
                None => done,
            };
            let _ = core.update(Msg::Completion(done));
        }
        core.step(AREA, CELL, Theme::plain());
    }

    /// /code's Editor module: kind `document` hosted alone from `state`, its
    /// document answered with `text`.
    fn single_document(state: &Value, text: &str) -> Core {
        let mut core = Core::single_panel(Platform::Other, "document", state);
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "ws-1".into(),
            environment: Some("e1".into()),
        }));
        granted(&mut core, &["documents", "files"]);
        let effects = core.step(AREA, CELL, Theme::plain()).effects;
        answer_single_opens(&mut core, effects, text);
        core
    }

    fn hosted_kind(core: &Core) -> String {
        core.model
            .panel_ids()
            .next()
            .map(|(_, kind)| kind.as_str().to_owned())
            .expect("the hosted panel")
    }

    /// In /code a person reaches the presentations of the hosted document by
    /// the default chords; a panel with no other way to show it keeps them.
    #[test]
    fn a_single_markdown_document_swaps_by_chord_and_other_panels_keep_the_key() {
        let text = "# Title\n\nbody\n";
        let mut core = single_document(&json!({ "workspace": "ws-1", "path": "notes/a.md" }), text);
        assert_eq!(hosted_kind(&core), "document");
        let (consumed, effects) = core.key(press("Mod+Alt+F8"));
        assert!(consumed, "the presentation chord is the workbench's here");
        let mut effects = effects;
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        answer_single_opens(&mut core, effects, text);
        assert_eq!(hosted_kind(&core), "markdown", "shown as the Markdown panel");
        let (consumed, _) = core.key(press("Mod+Alt+F8"));
        assert!(consumed);
        assert_eq!(hosted_kind(&core), "document", "and back");

        // Negative controls: a source file and a terminal keep the chord.
        let mut source = single_document(
            &json!({ "workspace": "ws-1", "path": "src/a.rs" }),
            "fn main() {}\n",
        );
        let (consumed, _) = source.key(press("Mod+Alt+F8"));
        assert!(!consumed, "a source file has no other way: the key is not taken");
        assert_eq!(hosted_kind(&source), "document");
        let mut shell = Core::single_panel(
            Platform::Other,
            "shell",
            &json!({ "v": 1, "workspace": "ws-1", "session": "pty-7", "backend": "native" }),
        );
        granted(&mut shell, &["environment"]);
        shell.step(AREA, CELL, Theme::plain());
        for key in ["Mod+Alt+F7", "Mod+Alt+F8"] {
            let (consumed, _) = shell.key(press(key));
            assert!(!consumed, "{key} stays the terminal program's");
            assert!(!shell.model.focus().modal);
        }
        assert_eq!(hosted_kind(&shell), "shell");
    }

    /// The chooser opens over the hosted panel, a choice swaps it, and Escape
    /// gives the keys back to the panel with its draft as it was.
    #[test]
    fn a_single_panel_chooser_swaps_on_choice_and_escape_returns_to_the_draft() {
        let text = "# Title\n\nbody\n";
        let mut core = single_document(&json!({ "workspace": "ws-1", "path": "notes/a.md" }), text);
        let (consumed, _) = core.key(press("Mod+Alt+F7"));
        assert!(consumed);
        assert!(core.model.focus().modal, "the chooser holds the keys");
        let rows = core
            .model
            .picker()
            .rows(core.model.registry(), core.model.capabilities(), core.model.pinned());
        let at = rows
            .iter()
            .position(|r| r.panel.as_str() == "markdown")
            .expect("Markdown is listed");
        let screen = drawn(&core);
        assert!(screen.contains("Show as"), "{screen}");
        assert!(screen.contains(&rows[at].title), "{screen}");
        // Typing narrows the rows to Markdown's; Enter chooses it.
        for c in rows[at].title.chars().filter(char::is_ascii_alphabetic) {
            let (consumed, _) = core.key(press(&c.to_string()));
            assert!(consumed, "the chooser reads what is typed");
        }
        let (_, effects) = core.key(press("Enter"));
        let mut effects = effects;
        effects.extend(core.step(AREA, CELL, Theme::plain()).effects);
        answer_single_opens(&mut core, effects, text);
        assert!(!core.model.focus().modal);
        assert_eq!(hosted_kind(&core), "markdown");

        // A Visual block typed in, not committed.
        let _ = core.key(press("Enter"));
        let _ = core.update(Msg::Text("kept-draft".into()));
        core.step(AREA, CELL, Theme::plain());
        assert!(drawn(&core).contains("kept-draft"), "{}", drawn(&core));

        // The chooser opened and closed with Escape leaves the draft, and the
        // keyboard is the panel's again.
        core.key(press("Mod+Alt+F7"));
        assert!(core.model.focus().modal);
        assert!(!drawn(&core).contains("kept-draft"), "drawn over the panel");
        core.key(press("Escape"));
        core.step(AREA, CELL, Theme::plain());
        assert!(!core.model.focus().modal);
        let _ = core.update(Msg::Text("+more".into()));
        core.step(AREA, CELL, Theme::plain());
        assert!(drawn(&core).contains("kept-draft+more"), "{}", drawn(&core));

        // A way that cannot show the document is refused; panel and draft stay.
        let id = core.model.panel_ids().next().unwrap().0.as_str().to_owned();
        let (outcome, _) = core.person_act("panel.presentation.use:shell", Some(&id));
        assert!(matches!(outcome, AgentOutcome::Refused { .. }), "{outcome:?}");
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(hosted_kind(&core), "markdown");
        assert!(drawn(&core).contains("kept-draft+more"), "{}", drawn(&core));

        // The hosted panel's node offers the ways, as a tab does.
        let tree = semantics(&core.model);
        let root = tree.nodes.iter().find(|n| n.id == tree.root).unwrap();
        let offered = |action: &str| {
            root.actions
                .iter()
                .find(|a| a.id.as_str() == action)
                .map(|a| a.enabled)
        };
        assert_eq!(offered("panel.presentation.use:document"), Some(true));
        assert_eq!(offered("panel.presentation.use:markdown"), Some(false));
    }

    /// Unsaved edits in the hosted editor refuse the swap and stay.
    #[test]
    fn a_single_panel_swap_with_unsaved_edits_is_refused_and_keeps_them() {
        let text = "# Title\n\nbody\n";
        let mut core = single_document(&json!({ "workspace": "ws-1", "path": "notes/a.md" }), text);
        let _ = core.update(Msg::Text("unsaved ".into()));
        core.step(AREA, CELL, Theme::plain());
        assert!(core.model.single_panel_tab_label().unwrap().modified);
        let tree = semantics(&core.model);
        let root = tree.nodes.iter().find(|n| n.id == tree.root).unwrap();
        assert!(
            root.actions
                .iter()
                .any(|a| a.id.as_str() == "panel.presentation.use:markdown" && a.enabled),
            "{:?}",
            root.actions
        );
        core.model.capture_notices();
        let (consumed, _) = core.key(press("Mod+Alt+F8"));
        assert!(consumed);
        let refused = core.model.take_captured();
        assert!(
            refused.iter().any(|n| format!("{n:?}").contains("not saved")),
            "{refused:?}"
        );
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(hosted_kind(&core), "document");
        assert!(core.model.single_panel_tab_label().unwrap().modified);
        assert!(drawn(&core).contains("unsaved # Title"), "{}", drawn(&core));
    }

    /// The refusal is told to the person: drawn on the hosted panel and on its
    /// tree, by the same words, until the next key press has read it. It
    /// reaches the page in the frame and the tree only, never as a notice of
    /// its own (the host takes none).
    #[test]
    fn a_single_panel_refused_swap_says_why_until_the_next_key() {
        const WHY: &str = "This panel has changes that are not saved.";
        // The status on the tree that says it, as a child of the hosted panel's node.
        let notice = |core: &Core| {
            let tree = semantics(&core.model);
            let root = tree.nodes.iter().find(|n| n.id == tree.root).cloned()?;
            tree.nodes
                .into_iter()
                .find(|n| {
                    n.role == theorem_workbench_core::semantics::Role::Status
                        && n.name.contains(WHY)
                })
                .map(|n| (n.name, root.children.contains(&n.id)))
        };
        let text = "# Title\n\nbody\n";
        let mut core = single_document(&json!({ "workspace": "ws-1", "path": "notes/a.md" }), text);
        let _ = core.update(Msg::Text("unsaved ".into()));
        core.step(AREA, CELL, Theme::plain());
        // Control: nothing is said before anything is refused.
        assert!(!drawn(&core).contains(WHY));
        assert_eq!(notice(&core), None);

        let (consumed, _) = core.key(press("Mod+Alt+F8"));
        assert!(consumed);
        core.step(AREA, CELL, Theme::plain());
        assert_eq!(hosted_kind(&core), "document");
        let screen = drawn(&core);
        assert!(
            screen.lines().last().unwrap_or("").contains(WHY),
            "on the bottom row: {screen}"
        );
        assert!(
            screen.contains("unsaved # Title"),
            "the draft is not covered: {screen}"
        );
        assert_eq!(
            notice(&core).map(|(_, under_root)| under_root),
            Some(true),
            "{:?}",
            semantics(&core.model).nodes
        );
        assert!(
            core.model.take_notice().is_none(),
            "nothing queued for the host"
        );

        // The next key press has read it; the draft stays.
        let _ = core.key(press("Escape"));
        core.step(AREA, CELL, Theme::plain());
        assert!(!drawn(&core).contains(WHY), "{}", drawn(&core));
        assert_eq!(notice(&core), None);
        assert!(core.model.single_panel_tab_label().unwrap().modified);
        assert!(drawn(&core).contains("unsaved # Title"), "{}", drawn(&core));
    }

    /// A document's history saved with a presentation mounts as what it is:
    /// the kind asked for, read only, never the live, writable Markdown panel.
    #[test]
    fn a_single_panel_history_snapshot_never_remounts_as_a_writable_presentation() {
        use theorem_workbench_core::EffectBody;
        let state = json!({
            "workspace": "ws-1", "repository": "repo", "commit": "abc1234def",
            "path": "notes/a.md", "revision": true, "presentation": "markdown"
        });
        let mut core = Core::single_panel(Platform::Other, "document", &state);
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "ws-1".into(),
            environment: Some("e1".into()),
        }));
        granted(&mut core, &["documents", "files"]);
        let effects = core.step(AREA, CELL, Theme::plain()).effects;
        assert_eq!(hosted_kind(&core), "document", "never another presentation");
        let id = core.model.panel_ids().next().unwrap().0.clone();
        assert!(core.model.is_unavailable(&id), "read only: no live panel");
        assert!(
            !effects
                .iter()
                .any(|e| matches!(e.body, EffectBody::DocumentOpen { .. })),
            "the live document is not opened: {effects:?}"
        );
        let typed = core.update(Msg::Text("x".into()));
        assert!(typed.is_empty(), "nothing to write: {typed:?}");
        assert!(core.model.presentations_of(&id).is_empty());
        let (consumed, _) = core.key(press("Mod+Alt+F8"));
        assert!(!consumed, "history has no other way to be shown");
        assert_eq!(core.model.single_panel_state(), Some(state));
    }

    #[test]
    fn single_panel_files_routes_open_to_host_event_and_roundtrips_selection() {
        use theorem_workbench_core::{
            Completion, CompletionPayload, EffectBody, Outcome,
            completion::{FileEntry, FileKind, FileListing},
        };
        let mut core = Core::single_panel(
            Platform::Other,
            "files",
            &json!({ "expanded": ["src"], "selected": "src/main.rs", "scroll": 0 }),
        );
        let mut init_effects = core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "ws-1".into(),
            environment: Some("e1".into()),
        }));
        init_effects.extend(core.update(Msg::Host(HostMessage::CapabilitiesChanged {
            capabilities: Capabilities::of(["files"]),
        })));
        let step = core.step(AREA, CELL, Theme::plain());
        init_effects.extend(step.effects);
        let list = init_effects
            .iter()
            .find(|e| matches!(&e.body, EffectBody::FilesList(p) if p.path.is_empty()))
            .expect("files panel requests directory list");
        let done = Completion::new(list.id, list.resource.clone(), Outcome::Accepted)
            .with_payload(CompletionPayload::Files(FileListing {
                entries: vec![
                    FileEntry::new("src", FileKind::Directory),
                    FileEntry::new("README.md", FileKind::File),
                ],
                partial: false,
            }));
        let done = match list.generation {
            Some(g) => done.with_generation(g),
            None => done,
        };
        let mut after_root = core.update(Msg::Completion(done));
        after_root.extend(core.step(AREA, CELL, Theme::plain()).effects);
        let sub = init_effects
            .iter()
            .chain(after_root.iter())
            .find(|e| matches!(&e.body, EffectBody::FilesList(path) if path.path == "src"))
            .expect("expanded src dir requests FilesList(src)");
        let sub_done = Completion::new(sub.id, sub.resource.clone(), Outcome::Accepted)
            .with_payload(CompletionPayload::Files(FileListing {
                entries: vec![FileEntry::new("main.rs", FileKind::File)],
                partial: false,
            }));
        let sub_done = match sub.generation {
            Some(g) => sub_done.with_generation(g),
            None => sub_done,
        };
        let _ = core.update(Msg::Completion(sub_done));
        core.step(AREA, CELL, Theme::plain());

        // Serialized state keeps the selected path and expanded folder.
        let saved = core
            .model
            .single_panel_state()
            .expect("files panel serializes state");
        assert_eq!(saved["selected"], json!("src/main.rs"));

        // Pressing Enter emits HostEvent::Open instead of spawning an internal dock tab.
        let _ = core.key(press("Enter"));
        let events = core.model.take_host_events();
        assert!(
            events.iter().any(|ev| matches!(
                ev,
                HostEvent::Open(OpenTarget::File { workspace, path })
                    if workspace == "ws-1" && path == "src/main.rs"
            )),
            "Enter on Files emits HostEvent::Open for src/main.rs: {events:?}"
        );
        assert_eq!(
            core.model.panel_ids().count(),
            1,
            "single-panel Files must not open an internal editor tab"
        );
    }

    #[test]
    fn single_panel_terminal_detaches_without_ending_and_restores_same_session() {
        use theorem_workbench_core::{EffectBody, EffectKind};
        let mut core = Core::single_panel(
            Platform::Other,
            "shell",
            &json!({ "v": 1, "workspace": "ws-1", "session": "pty-42", "backend": "native" }),
        );
        core.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "ws-1".into(),
            environment: Some("e1".into()),
        }));
        granted(&mut core, &["environment"]);
        let step = core.step(AREA, CELL, Theme::plain());
        assert!(
            step.effects
                .iter()
                .any(|e| matches!(e.body, EffectBody::TerminalAttach { .. })),
            "restored terminal reattaches to existing session instead of opening a new one: {:?}",
            step.effects
        );
        assert!(
            !step
                .effects
                .iter()
                .any(|e| matches!(e.body, EffectBody::TerminalOpen { .. })),
            "restored terminal must never spawn a new process"
        );
        let state = core
            .model
            .single_panel_state()
            .expect("terminal serializes session");
        assert_eq!(state["session"], json!("pty-42"));
        let teardown = core.model.teardown_single_panel();
        assert!(
            !teardown
                .iter()
                .any(|e| e.kind() == EffectKind::TerminalEnd),
            "teardown must detach, never kill the PTY"
        );
    }

    #[test]
    fn an_agent_opening_the_picker_or_splitting_leaves_it_resting_and_not_holding_keys() {
        use theorem_workbench_core::EffectBody;
        let group_id = || {
            let mut c = ide_core();
            c.update(Msg::Immersive(true));
            c.step(AREA, CELL, Theme::plain());
            semantics(&c.model)
                .nodes
                .iter()
                .flat_map(|n| n.actions.iter())
                .find_map(|a| a.id.as_str().strip_prefix("pane.split.right."))
                .expect("immersive pane offers pane.split.right.<group>")
                .to_owned()
        };
        let gid = group_id();
        let split_right_node = format!("pane.split.right.{gid}");
        let split_down_node = format!("pane.split.down.{gid}");
        for action in [
            "picker.open",
            "picker.more",
            "workbench.split.right",
            "workbench.split.down",
            split_right_node.as_str(),
            split_down_node.as_str(),
        ] {
            let mut c = ide_core();
            let before_focus = c.model.focus().panel;
            let (said, _) = agent_json(&mut c, action, "run-r", None);
            assert_eq!(said["outcome"], "accepted", "{action}: {said}");
            c.step(AREA, CELL, Theme::plain());
            // Routine ticks must never wake an agent-opened resting picker.
            c.update(Msg::Tick);
            assert!(
                c.model.picker().is_open(),
                "{action}: picker should be open"
            );
            assert!(
                c.model.picker().is_resting(),
                "{action}: agent-opened picker must stay resting after ticks"
            );
            assert!(
                !c.model.focus().modal,
                "{action}: agent-opened picker must not hold keys after ticks"
            );
            assert_eq!(
                c.model.focus().panel,
                before_focus,
                "{action}: keyboard focus stays off the resting picker"
            );
            let (_, enter_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            assert!(
                !enter_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalOpen(_))),
                "{action}: Enter must not trigger row 0 of a resting picker: {enter_fx:?}"
            );
        }

        // Focusing an agent-opened resting picker tab and ticking must never
        // wake it into modal (only person input may wake a resting picker).
        {
            let mut c = ide_core();
            let (said, _) = agent_json(&mut c, "picker.open", "run-rest", None);
            assert_eq!(said["outcome"], "accepted");
            let picker_id = c
                .model
                .panel_ids()
                .find(|(_, k)| k.as_str() == "picker")
                .map(|(id, _)| id.as_str().to_owned())
                .expect("picker panel is open");
            let _ = agent_json(&mut c, &format!("tab.focus.{picker_id}"), "run-rest", None);
            c.update(Msg::Tick);
            assert!(
                c.model.picker().is_resting(),
                "resting picker must not wake on agent focus or Msg::Tick"
            );
            assert!(
                !c.model.focus().modal,
                "resting picker must not hold keys after Msg::Tick"
            );
        }

        // For the person, picker.open and workbench.split.right still hold keys.
        for human_action in ["picker.open", "workbench.split.right"] {
            let mut c = ide_core();
            let (out, _) = c.person_act(human_action, None);
            assert_eq!(
                serde_json::to_value(&out).unwrap()["outcome"],
                "accepted",
                "{human_action}"
            );
            c.step(AREA, CELL, Theme::plain());
            assert!(
                c.model.focus().modal && !c.model.picker().is_resting(),
                "{human_action}: person still gets the modal picker"
            );
        }
    }

    // ---- shared keyboard-hold fixtures ----

    fn hold_core_with_fx() -> (Core, Vec<Effect>) {
        let mut c = core();
        let all_caps = [
            "files",
            "files.write",
            "files.delete",
            "environment",
            "documents",
            "language",
            "search.query",
            "search.replace",
            "diagnostics.subscribe",
            "run.start",
            "run.subscribe",
            "run.list",
            "run.stop",
            "conversation",
            "conversation.side",
            "conversation.model",
            "scm",
            "scm.stage",
            "scm.commit",
            "scm.branch",
            "scm.discard",
            "threads",
            "threads.create",
            "threads.rename",
            "threads.archive",
            "threads.delete",
            "threads.pin",
            "threads.tags",
            "threads.unread",
            "threads.retitle",
            "threads.markdown",
            "terminal",
            "terminal.native",
            "terminal.admit",
            "terminal.end",
            "artifacts",
            "layouts",
            "layouts.write",
        ];
        granted(&mut c, &all_caps);
        let mut fx = c.update(Msg::Host(HostMessage::WorkspaceChanged {
            workspace: "w".into(),
            environment: Some("e".into()),
        }));
        fx.extend(c.step(AREA, CELL, Theme::plain()).effects);
        fx.extend(c.update(Msg::Tick));
        (c, fx)
    }

    fn hold_core() -> Core {
        hold_core_with_fx().0
    }

    fn panel_id_of(c: &Core, kind: &str) -> String {
        c.model
            .panel_ids()
            .find(|(_, k)| k.as_str() == kind)
            .map(|(id, _)| id.as_str().to_owned())
            .unwrap_or_else(|| panic!("expected mounted panel of kind {kind}"))
    }

    fn press_char(c: &mut Core, ch: char) -> Vec<Effect> {
        let (_, mut fx) = c.key(KeyInput::new(Key::Char(ch), Mods::empty()));
        fx.extend(c.update(Msg::Text(ch.to_string())));
        fx
    }

    fn click_to_release(c: &mut Core) {
        use theorem_workbench_core::msg::Pointer;
        use theorem_workbench_core::panel::{Button, PointerKind};
        c.step(AREA, CELL, Theme::plain());
        let tree = semantics(&c.model);
        let tab_id = if c.model.picker().holds_keys() {
            c.model
                .panel_ids()
                .find(|(_, k)| k.as_str() == "picker")
                .map(|(id, _)| format!("tab:{}", id.as_str()))
        } else {
            c.model.focus().panel.map(|p| format!("tab:{}", p.as_str()))
        };
        let (x, y) = tab_id
            .as_deref()
            .and_then(|id| {
                tree.nodes.iter().find_map(|n| {
                    let r = n.rect?;
                    (n.id.as_str() == id && r.width > 0 && r.height > 0).then_some((r.x, r.y))
                })
            })
            .unwrap_or_else(|| panic!("expected tab rect for {tab_id:?}"));
        c.update(Msg::Pointer(Pointer {
            kind: PointerKind::Down(Button::Left),
            x,
            y,
            mods: Mods::empty(),
            clicks: 1,
        }));
    }

    fn panel_body_point(c: &Core, id: &str) -> (u16, u16) {
        let mut buf = ratatui::buffer::Buffer::empty(AREA);
        view(&c.model, AREA, &mut buf, &c.theme);
        let tree = semantics(&c.model);
        let prefix = format!("{id}/");
        tree.nodes
            .iter()
            .find_map(|n| {
                let r = n.rect?;
                ((n.id.as_str() == id || n.id.as_str().starts_with(&prefix))
                    && r.width > 0
                    && r.height > 0)
                    .then_some((r.x + 1, r.y + 1))
            })
            .unwrap_or_else(|| panic!("expected body rect for panel {id}"))
    }

    fn send_theo_snapshot(c: &mut Core, rev: u64, with_approval: bool, with_failed_queue: bool) {
        let mut snap = json!({
            "conversationId": "t1",
            "loading": false,
            "messages": [],
            "run": {"state": if with_approval { "waiting_approval" } else { "idle" }},
            "queued": [],
            "revision": rev
        });
        if with_approval {
            snap["approval"] = json!({
                "approvalId": format!("ap-{rev}"),
                "toolCallId": format!("tc-{rev}"),
                "toolName": "bash",
                "summary": "run rm -rf /tmp/demo"
            });
        }
        if with_failed_queue {
            snap["queued"] = json!([{
                "queueId": "q-1",
                "body": "retry me",
                "status": "failed",
                "reason": "connection lost"
            }]);
        }
        c.update(Msg::Host(HostMessage::ConversationSnapshot {
            resource: theorem_workbench_core::ResourceRef::Conversation {
                project: "p1".into(),
                thread: "t1".into(),
            },
            revision: theorem_workbench_core::Revision::Seq(rev),
            conversation_id: "t1".into(),
            snapshot: snap.to_string(),
        }));
    }

    fn send_threads_listing(c: &mut Core, id: &str, title: &str) {
        use theorem_workbench_core::threads::ThreadListing;
        let listing: ThreadListing = serde_json::from_value(json!({
            "projects": [{"id": "pa", "name": "Atlas"}],
            "threads": [{
                "id": id,
                "title": title,
                "projectIds": ["pa"],
                "lastMessageMs": 1_800_000_000_000_i64,
                "createdMs": 1_799_999_000_000_i64,
                "delegations": []
            }],
            "open": {"projectId": "pa", "threadId": id},
            "asOfMs": 1_800_000_000_000_i64
        }))
        .unwrap();
        c.update(Msg::Host(HostMessage::ThreadsChanged { listing }));
        c.step(AREA, CELL, Theme::plain());
    }

    fn open_doc_panel(c: &mut Core, path: &str, text: &str) {
        use theorem_workbench_core::completion::{CompletionPayload, DocumentOpened};
        use theorem_workbench_core::{Completion, EffectBody, Outcome, Revision};
        assert!(c.model.reveal_file("w".into(), path.into(), None, None));
        let fx = c.update(Msg::Tick);
        let open = fx
            .iter()
            .find(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
            .expect("doc emits DocumentOpen");
        let mut done = Completion::new(open.id, open.resource.clone(), Outcome::Accepted);
        done.payload = Some(CompletionPayload::DocumentOpened(DocumentOpened {
            text: text.into(),
            revision: Revision::Seq(1),
            saved_revision: Some(Revision::Seq(1)),
            dirty: false,
            read_only: None,
            pending: vec![],
        }));
        c.update(Msg::Completion(done));
        c.step(AREA, CELL, Theme::plain());
    }

    fn open_changes_with_file(c: &mut Core, init_fx: &[Effect], path: &str) {
        use theorem_workbench_core::completion::{CompletionPayload, ScmChange, ScmStatus};
        use theorem_workbench_core::{Completion, EffectBody, Outcome};
        c.person_act("changes.open", None);
        let mut fx = init_fx.to_vec();
        fx.extend(c.step(AREA, CELL, Theme::plain()).effects);
        fx.extend(c.update(Msg::Tick));
        let status = fx
            .iter()
            .find(|e| matches!(e.body, EffectBody::ScmStatus))
            .expect("changes emits ScmStatus");
        let mut done = Completion::new(status.id, status.resource.clone(), Outcome::Accepted);
        done.payload = Some(CompletionPayload::Scm(ScmStatus {
            branch: Some("main".into()),
            head: Some("abc1234".into()),
            changes: vec![ScmChange {
                path: path.into(),
                index: " ".into(),
                worktree: "M".into(),
                original_path: None,
                conflict: false,
            }],
            state: None,
        }));
        c.update(Msg::Completion(done));
        c.step(AREA, CELL, Theme::plain());
    }

    fn deliver_terminal_opened(c: &mut Core, fx: &[Effect], session: &str) -> Vec<Effect> {
        use theorem_workbench_core::completion::{CompletionPayload, TerminalOpened};
        use theorem_workbench_core::effect::TerminalBackend;
        use theorem_workbench_core::{Completion, EffectBody, Outcome};
        if let Some(attach) = fx.iter().find(|e| {
            matches!(
                e.body,
                EffectBody::TerminalAttach(_) | EffectBody::TerminalOpen(_)
            )
        }) {
            let mut done = Completion::new(attach.id, attach.resource.clone(), Outcome::Accepted);
            done.payload = Some(CompletionPayload::Terminal(TerminalOpened {
                session: session.into(),
                cols: 80,
                rows: 24,
                backend: TerminalBackend::Native,
                stream_epoch: Some(format!("se-{session}")),
                epoch: 1,
                program: 1,
                origin: Some("launched".into()),
                process_owned_by: Some("host".into()),
                attachment: None,
            }));
            return c.update(Msg::Completion(done));
        }
        vec![]
    }

    fn make_shell_profile() -> theorem_workbench_core::host::TerminalProfileInfo {
        theorem_workbench_core::host::TerminalProfileInfo {
            id: "shell".into(),
            label: "Shell".into(),
            backend: theorem_workbench_core::effect::TerminalBackend::Native,
            argv: None,
            available: true,
            unavailable_reason: None,
        }
    }

    fn make_terminal_session_in(
        workspace: &str,
        session: &str,
        admitted: bool,
    ) -> theorem_workbench_core::host::TerminalSessionInfo {
        serde_json::from_value(json!({
            "session": session,
            "profile": "shell",
            "backend": "native",
            "workspace": workspace,
            "state": "running",
            "admitted": admitted
        }))
        .unwrap()
    }

    fn make_terminal_session(
        session: &str,
        admitted: bool,
    ) -> theorem_workbench_core::host::TerminalSessionInfo {
        make_terminal_session_in("w", session, admitted)
    }

    fn load_saved_layout(c: &mut Core, name: &str, document: Value) {
        use theorem_workbench_core::arrangement::ArrangementMsg;
        use theorem_workbench_core::completion::{
            CompletionPayload, LayoutDocument, LayoutLoaded, LayoutSource,
        };
        use theorem_workbench_core::{Completion, EffectBody, Outcome, Revision};
        let current = c.model.document().to_string();
        let named_layouts = json!({
            "schema": "theorem.workbench.arrangements",
            "version": 1,
            "items": [{"name": name, "document": document}]
        })
        .to_string();
        let fx = c.update(Msg::Arrangement(ArrangementMsg::Load));
        if let Some(load) = fx.iter().find(|e| matches!(e.body, EffectBody::LayoutLoad)) {
            let mut done = Completion::new(load.id, load.resource.clone(), Outcome::Accepted);
            done.payload = Some(CompletionPayload::LayoutLoaded(LayoutLoaded {
                source: LayoutSource::Account,
                revision: Revision::Seq(1),
                document: Some(LayoutDocument {
                    current,
                    named_layouts,
                }),
            }));
            c.update(Msg::Completion(done));
        }
    }

    #[test]
    fn agent_focus_change_holds_keys_until_click_esc_or_person_focus_and_never_expires() {
        use theorem_workbench_core::{EffectBody, NoticeSeverity};

        const HOLD_NOTICE: &str =
            "Another pane has the keyboard now. Click or press Esc to type here.";

        let mut c = hold_core();
        send_theo_snapshot(&mut c, 1, true, false);
        c.person_act("threads.focus", None);
        send_threads_listing(&mut c, "t-del", "Keep me");
        let theo = panel_id_of(&c, "theo");
        let threads = panel_id_of(&c, "threads");

        // 1. Agent moves focus onto Theo -> hold starts with one warning notice (shown over
        // any existing transient notice) and never expires.
        c.person_act("workbench.layout.default", None);
        assert!(
            c.model.notice_line().is_some_and(|n| n.text != HOLD_NOTICE),
            "setup produces a transient notice before hold starts"
        );
        let (said, _) = agent_json(&mut c, "theo.focus", "run-hold", Some(&theo));
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(c.model.keys_held());
        let line = c.model.notice_line().expect("hold raises warning notice");
        assert_eq!(line.severity, NoticeSeverity::Warning);
        assert_eq!(line.text, HOLD_NOTICE);
        for _ in 0..600 {
            c.update(Msg::Tick);
        }
        assert!(c.model.keys_held(), "time must never end a key hold");
        assert!(c.key(KeyInput::new(Key::Enter, Mods::empty())).1.is_empty());
        let (_, repeat_esc_fx) =
            c.press_with_repeat(Some(KeyInput::new(Key::Esc, Mods::empty())), None, true);
        assert!(repeat_esc_fx.is_empty());
        assert!(
            c.model.keys_held(),
            "repeated Esc must be dropped and must not end the hold"
        );
        for mods in [Mods::SHIFT, Mods::CTRL, Mods::ALT] {
            let (_, mod_esc_fx) = c.key(KeyInput::new(Key::Esc, mods));
            assert!(mod_esc_fx.is_empty());
            assert!(
                c.model.keys_held(),
                "modified Esc ({mods:?}) must not end the hold"
            );
        }
        c.update(Msg::Pointer(theorem_workbench_core::Pointer {
            kind: theorem_workbench_core::PointerKind::Move,
            x: 10,
            y: 10,
            mods: Mods::empty(),
            clicks: 0,
        }));
        assert!(c.model.keys_held(), "pointer hover must not end the hold");
        c.update(Msg::Pointer(theorem_workbench_core::Pointer {
            kind: theorem_workbench_core::PointerKind::Wheel { dx: 0, dy: 1 },
            x: 10,
            y: 10,
            mods: Mods::empty(),
            clicks: 0,
        }));
        assert!(c.model.keys_held(), "pointer wheel must not end the hold");
        assert!(c.update(Msg::Text("y".into())).is_empty());
        assert!(c.update(Msg::Paste("pasted".into())).is_empty());
        assert!(c.model.keys_held());

        // 2. Plain Esc ends the hold without forwarding Esc (notice gone, approval stays open).
        assert!(c.key(KeyInput::new(Key::Esc, Mods::empty())).1.is_empty());
        assert!(!c.model.keys_held());
        assert!(
            c.model.notice_line().is_none(),
            "hold notice must be gone after Esc"
        );
        let allow_fx = press_char(&mut c, 'y');
        assert!(
            allow_fx
                .iter()
                .any(|e| matches!(e.body, EffectBody::ConversationApproval(_))),
            "after Esc ends the hold, y answers the approval: {allow_fx:?}"
        );

        // 3. Click release on Threads delete confirmation (pre-release keys_held & Enter dropped).
        c.person_act("threads.focus", None);
        c.key(KeyInput::new(Key::Down, Mods::empty()));
        c.person_act("threads.delete", Some(&threads));
        c.person_act("theo.focus", None);
        let (said, _) = agent_json(&mut c, "threads.focus", "run-click", Some(&threads));
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(c.model.keys_held());
        assert_eq!(
            c.model.notice_line().map(|n| n.text),
            Some(HOLD_NOTICE.to_owned())
        );
        assert!(c.key(KeyInput::new(Key::Enter, Mods::empty())).1.is_empty());
        click_to_release(&mut c);
        assert!(!c.model.keys_held());
        assert!(
            c.model.notice_line().is_none(),
            "hold notice must be gone after click"
        );
        let (_, del_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
        assert!(
            del_fx
                .iter()
                .any(|e| matches!(e.body, EffectBody::ThreadsDelete(_)))
        );

        // 4. Person focus action release (pre-release keys_held & Enter dropped).
        send_threads_listing(&mut c, "t-del2", "Keep me too");
        c.key(KeyInput::new(Key::Down, Mods::empty()));
        c.person_act("threads.delete", Some(&threads));
        c.person_act("theo.focus", None);
        let (said, _) = agent_json(&mut c, "threads.focus", "run-pfocus", Some(&threads));
        assert_eq!(said["outcome"], "accepted", "{said}");
        assert!(c.model.keys_held());
        assert!(c.key(KeyInput::new(Key::Enter, Mods::empty())).1.is_empty());
        c.person_act("threads.focus", None);
        assert!(!c.model.keys_held());
        let (_, del_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
        assert!(
            del_fx
                .iter()
                .any(|e| matches!(e.body, EffectBody::ThreadsDelete(_)))
        );

        // 5. Person asks the agent for a terminal, presses Esc once, then types freely.
        c.update(Msg::Host(HostMessage::TerminalSessions {
            workspace: "w".into(),
            profiles: vec![make_shell_profile()],
            sessions: vec![],
            adoption: None,
        }));
        let (said, _) = agent_json(&mut c, "shell.new", "run-term", None);
        assert_eq!(said["outcome"], "accepted", "{said}");
        let tick_fx = c.update(Msg::Tick);
        deliver_terminal_opened(&mut c, &tick_fx, "s-hand");
        let shell_id = c.model.focus().panel.clone().unwrap().as_str().to_owned();
        assert!(c.model.keys_held());
        assert!(press_char(&mut c, 'l').is_empty(), "held before Esc");
        c.key(KeyInput::new(Key::Esc, Mods::empty()));
        assert!(!c.model.keys_held());
        let typed = press_char(&mut c, 'l');
        assert!(
            typed
                .iter()
                .any(|e| matches!(e.body, EffectBody::TerminalInput(_))),
            "typing works right after one Esc: {typed:?}"
        );

        // 6. Agent acts several times in a row without moving focus: person is not held again
        // until the target actually changes.
        let (said1, _) = agent_json(&mut c, &format!("tab.focus.{shell_id}"), "run-seq-1", None);
        assert_eq!(said1["outcome"], "accepted", "{said1}");
        assert!(
            !c.model.keys_held(),
            "same-target agent action must not re-hold after person released"
        );
        let (said2, _) = agent_json(&mut c, "shell.resend", "run-seq-2", Some(&shell_id));
        assert_eq!(said2["outcome"], "accepted", "{said2}");
        assert!(!c.model.keys_held());
        assert!(
            press_char(&mut c, 's')
                .iter()
                .any(|e| matches!(e.body, EffectBody::TerminalInput(_)))
        );
        let (said3, _) = agent_json(&mut c, "theo.focus", "run-seq-3", Some(&theo));
        assert_eq!(said3["outcome"], "accepted", "{said3}");
        assert!(c.model.keys_held());
    }

    #[test]
    fn person_initiated_async_opens_keep_all_eleven_typed_characters_while_agent_completions_hold()
    {
        use theorem_workbench_core::completion::{CompletionPayload, DocumentOpened};
        use theorem_workbench_core::threads::ThreadCreated;
        use theorem_workbench_core::{Completion, EffectBody, Outcome, Revision};

        let type_eleven = |c: &mut Core| -> Vec<Effect> {
            let mut fx = Vec::new();
            for ch in "hello world".chars() {
                fx.extend(c.update(Msg::Text(ch.to_string())));
                fx.extend(c.update(Msg::Tick));
            }
            fx
        };

        // 1. Person page.create keeps 11/11 typed characters.
        {
            let mut c = hold_core();
            open_doc_panel(&mut c, "src/a.rs", "fn a() {}\n");
            c.person_act("page.create", None);
            c.update(Msg::Text("src/new.rs".into()));
            let (_, create_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            let create = create_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::DocumentCreate(_)))
                .expect("page.create emits DocumentCreate");
            c.update(Msg::Completion(Completion::new(
                create.id,
                create.resource.clone(),
                Outcome::Accepted,
            )));
            assert!(!c.model.keys_held());
            let new_open_fx = c.update(Msg::Tick);
            let new_open = new_open_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
                .expect("new page emits DocumentOpen");
            let mut edits_fx = type_eleven(&mut c);
            let mut new_opened =
                Completion::new(new_open.id, new_open.resource.clone(), Outcome::Accepted);
            new_opened.payload = Some(CompletionPayload::DocumentOpened(DocumentOpened {
                text: String::new(),
                revision: Revision::Seq(1),
                saved_revision: Some(Revision::Seq(1)),
                dirty: false,
                read_only: None,
                pending: vec![],
            }));
            edits_fx.extend(c.update(Msg::Completion(new_opened)));
            edits_fx.extend(c.update(Msg::Tick));
            let typed_text: String = edits_fx
                .iter()
                .filter_map(|e| match &e.body {
                    EffectBody::DocumentEdit(edit) => Some(
                        edit.edits
                            .iter()
                            .map(|op| op.insert.as_str())
                            .collect::<String>(),
                    ),
                    _ => None,
                })
                .collect();
            assert_eq!(typed_text, "hello world");
        }

        // 2. threads.new: person keeps 11/11 chars; agent completion holds.
        for by_agent in [false, true] {
            let mut c = hold_core();
            c.person_act("threads.focus", None);
            send_threads_listing(&mut c, "t-1", "Existing");
            let mut fx = if by_agent {
                let threads_id = panel_id_of(&c, "threads");
                let (said, fx) = agent_json(&mut c, "threads.new", "run-th", Some(&threads_id));
                assert_eq!(said["outcome"], "accepted", "{said}");
                fx
            } else {
                c.person_act("threads.new", None).1
            };
            fx.extend(c.update(Msg::Tick));
            let created = fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::ThreadsCreate(_)))
                .expect("threads.new emits ThreadsCreate");
            let mut done = Completion::new(created.id, created.resource.clone(), Outcome::Accepted);
            done.payload = Some(CompletionPayload::ThreadCreated(ThreadCreated {
                project_id: "pa".into(),
                thread_id: "t-2".into(),
            }));
            c.update(Msg::Completion(done));
            assert_eq!(c.model.keys_held(), by_agent);
            if !by_agent {
                c.person_act("theo.focus", None);
                type_eleven(&mut c);
                c.step(AREA, CELL, Theme::plain());
                assert!(drawn(&c).contains("hello world"));
            }
        }

        // 3. Person admits an already-admitted terminal or reopens an existing terminal -> no hold.
        {
            let mut c = hold_core();
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            }));
            let (_, mut fx1) = c.person_act("shell.new", None);
            fx1.extend(c.update(Msg::Tick));
            deliver_terminal_opened(&mut c, &fx1, "s-dup");
            let (_, mut fx2) = c.person_act("shell.new", None);
            fx2.extend(c.update(Msg::Tick));
            deliver_terminal_opened(&mut c, &fx2, "s-dup");
            assert!(!c.model.keys_held());
            let typed = type_eleven(&mut c);
            let inputs = typed
                .iter()
                .filter(|e| matches!(e.body, EffectBody::TerminalInput(_)))
                .count();
            assert_eq!(inputs, 11);
        }
    }

    #[test]
    fn composition_preedit_drops_on_focus_change_and_ignores_stale_events_after_hold() {
        use theorem_workbench_core::panel::Composition;

        // 1. TheoPanel drops unfinished preedit on focus change and ignores stale updates after hold.
        {
            let mut c = hold_core();
            c.person_act("theo.focus", None);
            c.update(Msg::Composition(Composition::Start));
            c.update(Msg::Composition(Composition::Update {
                text: "nihon".into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            assert!(drawn(&c).contains("nihon"));
            let (said, _) = agent_json(&mut c, "threads.focus", "run-ime", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(c.model.keys_held());
            c.update(Msg::Composition(Composition::Update {
                text: "nihongo".into(),
            }));
            c.update(Msg::Composition(Composition::End {
                text: "日本語".into(),
            }));
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            c.person_act("theo.focus", None);
            c.step(AREA, CELL, Theme::plain());
            let after_drop = drawn(&c);
            assert!(!after_drop.contains("nihon") && !after_drop.contains("日本語"));
            c.update(Msg::Composition(Composition::End {
                text: "stale".into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            assert!(!drawn(&c).contains("stale"));
            c.update(Msg::Composition(Composition::Start));
            c.update(Msg::Composition(Composition::End {
                text: "fresh".into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            assert!(drawn(&c).contains("fresh"));
        }

        // 1b. A composition running when the hold starts is dropped through its End even if
        // no composition event arrives while the hold is active.
        {
            let mut c = hold_core();
            c.person_act("theo.focus", None);
            c.update(Msg::Composition(Composition::Start));
            c.update(Msg::Composition(Composition::Update {
                text: "midway".into(),
            }));
            let (said, _) = agent_json(&mut c, "threads.focus", "run-ime-silent", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(c.model.keys_held());
            // Release immediately with no mid-hold composition events.
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            c.person_act("theo.focus", None);
            c.update(Msg::Composition(Composition::End {
                text: "leaked".into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            let after_end = drawn(&c);
            assert!(
                !after_end.contains("midway") && !after_end.contains("leaked"),
                "interrupted composition End must be dropped even with nothing during hold"
            );
            c.update(Msg::Composition(Composition::Start));
            c.update(Msg::Composition(Composition::End {
                text: "clean".into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            assert!(drawn(&c).contains("clean"));
        }

        // 2. EditorPanel and MarkdownPanel drop unfinished preedit when focus leaves.
        for (path, preedit, focus_back) in [
            ("src/ime.rs", "preedit_ed", "document.focus"),
            ("notes/ime.md", "preedit_md", "markdown.focus"),
        ] {
            let mut c = hold_core();
            open_doc_panel(&mut c, path, "hello");
            if path.ends_with(".md") {
                c.person_act("markdown.source", None);
            }
            c.update(Msg::Composition(Composition::Start));
            c.update(Msg::Composition(Composition::Update {
                text: preedit.into(),
            }));
            c.step(AREA, CELL, Theme::plain());
            assert!(drawn(&c).contains(preedit));
            c.person_act("theo.focus", None);
            c.person_act(focus_back, None);
            c.step(AREA, CELL, Theme::plain());
            assert!(
                !drawn(&c).contains(preedit),
                "{path} preedit must be dropped on focus loss"
            );
        }
    }

    #[test]
    fn deferred_agent_shell_open_and_admit_attach_preserve_agent_actor_and_hold_keys() {
        use theorem_workbench_core::{
            Actor, Completion, EffectBody, Outcome, Pointer, PointerKind,
        };

        // 1. Agent shell.new defers TerminalOpen (autoStart) to Tick; passive hover, wheel,
        // and unrelated keys over the new pane before Tick must NOT erase pending_opener.
        {
            let mut c = hold_core();
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            }));
            let (_, mut fx) = c.person_act("shell.new", None);
            fx.extend(c.update(Msg::Tick));
            deliver_terminal_opened(&mut c, &fx, "s-confirm");
            let t1 = c.model.focus().panel.clone().unwrap().as_str().to_owned();
            c.person_act("shell.end", Some(&t1));
            c.person_act("changes.open", None);
            c.step(AREA, CELL, Theme::plain());

            let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-auto", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(sync_fx.is_empty());
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            assert!(!c.model.keys_held());
            let new_shell = c.model.focus().panel.clone().unwrap().as_str().to_owned();
            let (px, py) = panel_body_point(&c, &new_shell);
            c.update(Msg::Pointer(Pointer {
                kind: PointerKind::Move,
                x: px,
                y: py,
                mods: Mods::empty(),
                clicks: 0,
            }));
            c.update(Msg::Pointer(Pointer {
                kind: PointerKind::Wheel { dx: 0, dy: 1 },
                x: px,
                y: py,
                mods: Mods::empty(),
                clicks: 0,
            }));
            c.key(KeyInput::new(Key::Down, Mods::empty()));

            let tick_fx = c.update(Msg::Tick);
            let open = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                .expect("autoStart emits TerminalOpen on Tick");
            assert_eq!(
                open.actor,
                Actor::Agent {
                    run_id: "run-auto".into()
                },
                "pending_opener must survive hover, wheel, and unrelated keys"
            );
            deliver_terminal_opened(&mut c, &tick_fx, "s-confirm");
            assert_eq!(
                c.model.focus().panel.as_ref().map(|p| p.as_str()),
                Some(t1.as_str())
            );
            assert!(c.model.keys_held());
            let (_, enter_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            assert!(
                !enter_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalEnd))
            );
            click_to_release(&mut c);
            let (_, enter_after) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            assert!(
                enter_after
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalEnd))
            );
        }

        // 2. Stage::Restoring (agent threads.admit): hover preserves pending_opener; Esc cancels it.
        for cancel_by_esc in [false, true] {
            let mut c = hold_core();
            c.person_act("threads.focus", None);
            send_threads_listing(&mut c, "t-1", "Existing");
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-fresh-admit", false)],
                adoption: None,
            }));
            c.step(AREA, CELL, Theme::plain());
            c.key(KeyInput::new(Key::End, Mods::empty()));
            let threads_id = panel_id_of(&c, "threads");
            let (said, mut fx) =
                agent_json(&mut c, "threads.admit", "run-admit-tick", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            fx.extend(c.update(Msg::Tick));
            let admit = fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAdmit(_)))
                .expect("threads.admit emits TerminalAdmit");
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-fresh-admit", true)],
                adoption: None,
            }));
            c.update(Msg::Completion(Completion::new(
                admit.id,
                admit.resource.clone(),
                Outcome::Accepted,
            )));
            let shell = c.model.focus().panel.clone().unwrap().as_str().to_owned();
            let (px, py) = panel_body_point(&c, &shell);
            c.update(Msg::Pointer(Pointer {
                kind: PointerKind::Move,
                x: px,
                y: py,
                mods: Mods::empty(),
                clicks: 0,
            }));
            if cancel_by_esc {
                c.key(KeyInput::new(Key::Esc, Mods::empty()));
                c.key(KeyInput::new(Key::Esc, Mods::empty()));
                let (_, person_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                let start = person_fx
                    .iter()
                    .find(|e| {
                        matches!(
                            e.body,
                            EffectBody::TerminalOpen(_) | EffectBody::TerminalAttach(_)
                        )
                    })
                    .expect("person chooser Enter emits start/attach");
                assert_eq!(start.actor, Actor::Human);
            } else {
                let tick_fx = c.update(Msg::Tick);
                let attach = tick_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                    .expect("Stage::Restoring emits TerminalAttach on Tick");
                assert_eq!(
                    attach.actor,
                    Actor::Agent {
                        run_id: "run-admit-tick".into()
                    }
                );
            }
        }

        // 3. Opener is used once and dropped; person replacing before Tick or retrying uses Human.
        for replace_before_tick in [false, true] {
            let mut c = hold_core();
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            }));
            let (said, _) = agent_json(&mut c, "shell.new", "run-once", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            if replace_before_tick {
                c.key(KeyInput::new(Key::Esc, Mods::empty()));
                let (_, person_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                let open = person_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                    .expect("person Enter starts shell");
                assert_eq!(open.actor, Actor::Human);
            } else {
                let tick_fx = c.update(Msg::Tick);
                let open = tick_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                    .expect("first open");
                assert_eq!(
                    open.actor,
                    Actor::Agent {
                        run_id: "run-once".into()
                    }
                );
                c.update(Msg::Completion(Completion::new(
                    open.id,
                    open.resource.clone(),
                    Outcome::Failed {
                        reason: "boom".into(),
                    },
                )));
                click_to_release(&mut c);
                let (_, retry_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                let retry = retry_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                    .expect("person retry emits TerminalOpen");
                assert_eq!(retry.actor, Actor::Human);
            }
        }

        // 4. Workspace switch or account switch before the first Tick clears auto_start and
        // pending_opener so no shell starts in the new workspace/account.
        for switch_account in [false, true] {
            let mut c = hold_core();
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "acct-1".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: Some("e".into()),
            }));
            let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-ws-switch", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(sync_fx.is_empty());
            let mut after_switch_fx = Vec::new();
            if switch_account {
                after_switch_fx.extend(c.update(Msg::Host(HostMessage::AccountChanged {
                    account: "acct-2".into(),
                })));
            }
            after_switch_fx.extend(c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w2".into(),
                environment: Some("e".into()),
            })));
            after_switch_fx.extend(c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w2".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            })));
            after_switch_fx.extend(c.update(Msg::Tick));
            assert!(
                !after_switch_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalOpen(_))),
                "switch_account={switch_account}: no shell may auto-start after switch: {after_switch_fx:?}"
            );
        }

        // 5. Account change before any workspace is named drops pending auto_start and
        // pending_opener (both direct a1->a2 and signed-out in between a1->""->a2), while the
        // first naming of an account from empty keeps them.
        for sign_out_in_between in [false, true] {
            let mut c = core();
            granted(&mut c, &["terminal", "terminal.native", "environment"]);
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "a1".into(),
            }));
            let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-pre-ws-acct", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(sync_fx.is_empty());
            let mut after_fx = Vec::new();
            if sign_out_in_between {
                after_fx.extend(c.update(Msg::Host(HostMessage::AccountChanged {
                    account: String::new(),
                })));
            }
            after_fx.extend(c.update(Msg::Host(HostMessage::AccountChanged {
                account: "a2".into(),
            })));
            after_fx.extend(c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w2".into(),
                environment: None,
            })));
            after_fx.extend(c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w2".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            })));
            after_fx.extend(c.update(Msg::Tick));
            assert!(
                !after_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalOpen(_))),
                "sign_out={sign_out_in_between}: account change before workspace must drop pending start: {after_fx:?}"
            );
        }
        {
            let mut c = core();
            granted(&mut c, &["terminal", "terminal.native", "environment"]);
            let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-first-acct", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(sync_fx.is_empty());
            let mut fx = Vec::new();
            fx.extend(c.update(Msg::Host(HostMessage::AccountChanged {
                account: "a1".into(),
            })));
            fx.extend(c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w1".into(),
                environment: Some("e1".into()),
            })));
            fx.extend(c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w1".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            })));
            fx.extend(c.update(Msg::Tick));
            let opens: Vec<_> = fx
                .iter()
                .filter(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                .collect();
            assert_eq!(
                opens.len(),
                1,
                "first account naming from empty must keep pending start: {fx:?}"
            );
            assert_eq!(
                opens[0].actor,
                Actor::Agent {
                    run_id: "run-first-acct".into()
                }
            );
        }

        // 6. Same account and workspace gaining its first environment (None -> Some) while
        // Choosing preserves auto_start and pending_opener for both person and agent; other
        // transitions (Some -> None, Some(e1) -> Some(e2), workspace change, account change)
        // still drop it.
        for by_agent in [false, true] {
            let mut c = core();
            granted(&mut c, &["terminal", "terminal.native", "environment"]);
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "a1".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: None,
            }));
            if by_agent {
                let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-env-first", None);
                assert_eq!(said["outcome"], "accepted", "{said}");
                assert!(sync_fx.is_empty());
                assert!(
                    c.model.keys_held(),
                    "agent shell.new holds keys when focusing the new shell"
                );
            } else {
                let (_, sync_fx) = c.person_act("shell.new", None);
                assert!(sync_fx.is_empty());
                assert!(!c.model.keys_held());
            }
            let mut fx = Vec::new();
            fx.extend(c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: Some("e1".into()),
            })));
            fx.extend(c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            })));
            fx.extend(c.update(Msg::Tick));
            let opens: Vec<_> = fx
                .iter()
                .filter(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                .collect();
            assert_eq!(
                opens.len(),
                1,
                "by_agent={by_agent}: None -> Some on same workspace must keep pending start: {fx:?}"
            );
            assert_eq!(
                opens[0].actor,
                if by_agent {
                    Actor::Agent {
                        run_id: "run-env-first".into(),
                    }
                } else {
                    Actor::Human
                }
            );
            assert_eq!(c.model.keys_held(), by_agent);
        }
        for (label, start_env, next_acct, next_ws, next_env) in [
            ("some_to_none", Some("e1"), "a1", "w", None),
            ("e1_to_e2", Some("e1"), "a1", "w", Some("e2")),
            ("ws_change", None, "a1", "w2", Some("e1")),
            ("acct_change_same_ws", None, "a2", "w", Some("e1")),
        ] {
            let mut c = core();
            granted(&mut c, &["terminal", "terminal.native", "environment"]);
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "a1".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: start_env.map(str::to_owned),
            }));
            let (said, sync_fx) = agent_json(&mut c, "shell.new", "run-drop-env", None);
            assert_eq!(said["outcome"], "accepted", "{label}: {said}");
            assert!(sync_fx.is_empty());
            let mut fx = Vec::new();
            if next_acct != "a1" {
                fx.extend(c.update(Msg::Host(HostMessage::AccountChanged {
                    account: next_acct.into(),
                })));
            }
            fx.extend(c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: next_ws.into(),
                environment: next_env.map(str::to_owned),
            })));
            fx.extend(c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: next_ws.into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            })));
            fx.extend(c.update(Msg::Tick));
            assert!(
                !fx.iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalOpen(_))),
                "{label}: transition must still drop pending auto_start: {fx:?}"
            );
        }
    }

    #[test]
    fn threads_admitting_clears_on_account_workspace_change_prunes_gone_and_person_replaces_agent()
    {
        use theorem_workbench_core::{Actor, Completion, EffectBody, Outcome};

        let start_admit = |c: &mut Core, session: &str, agent_run: Option<&str>| {
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "acct-1".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: Some("e".into()),
            }));
            c.person_act("threads.focus", None);
            send_threads_listing(c, "t-1", "Existing");
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session(session, false)],
                adoption: None,
            }));
            c.step(AREA, CELL, Theme::plain());
            c.key(KeyInput::new(Key::End, Mods::empty()));
            let mut fx = match agent_run {
                Some(run_id) => {
                    let threads_id = panel_id_of(c, "threads");
                    let (said, fx) = agent_json(c, "threads.admit", run_id, Some(&threads_id));
                    assert_eq!(said["outcome"], "accepted", "{said}");
                    fx
                }
                None => c.key(KeyInput::new(Key::Enter, Mods::empty())).1,
            };
            fx.extend(c.update(Msg::Tick));
            let admit = fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAdmit(_)))
                .expect("emits TerminalAdmit");
            c.update(Msg::Completion(Completion::new(
                admit.id,
                admit.resource.clone(),
                Outcome::Accepted,
            )));
            if c.model.keys_held() {
                c.key(KeyInput::new(Key::Esc, Mods::empty()));
            }
        };

        // 1. Account + workspace change clears pending admitting (even if account 2 uses the
        // same workspace name "w").
        for next_ws in ["w2", "w"] {
            let mut c = hold_core();
            start_admit(&mut c, "s-stale", Some("run-acct1"));
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "acct-2".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: next_ws.into(),
                environment: Some("e".into()),
            }));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: next_ws.into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session_in(next_ws, "s-stale", true)],
                adoption: None,
            }));
            let fx = c.update(Msg::Tick);
            assert!(!c.model.keys_held());
            assert!(
                !fx.iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
            );
        }

        // 2. Session disappearing from TerminalSessions prunes admitting.
        {
            let mut c = hold_core();
            start_admit(&mut c, "s-gone", Some("run-gone"));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            }));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-gone", true)],
                adoption: None,
            }));
            let fx = c.update(Msg::Tick);
            assert!(!c.model.keys_held());
            assert!(
                !fx.iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
            );
        }

        // 3. Same session id in another workspace does not match workspace "w".
        {
            let mut c = hold_core();
            start_admit(&mut c, "s-ws", Some("run-ws"));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w-other".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![
                    make_terminal_session("s-ws", false),
                    make_terminal_session_in("w-other", "s-ws", true),
                ],
                adoption: None,
            }));
            let fx = c.update(Msg::Tick);
            assert!(!c.model.keys_held());
            assert!(
                !fx.iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
            );
        }

        // 4. Person admits same session after agent started admitting it -> replaces agent actor.
        {
            let mut c = hold_core();
            start_admit(&mut c, "s-takeover", Some("run-agent"));
            let (_, mut fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            fx.extend(c.update(Msg::Tick));
            let admit = fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAdmit(_)))
                .expect("person Enter emits TerminalAdmit");
            c.update(Msg::Completion(Completion::new(
                admit.id,
                admit.resource.clone(),
                Outcome::Accepted,
            )));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-takeover", true)],
                adoption: None,
            }));
            assert!(!c.model.keys_held());
            let tick_fx = c.update(Msg::Tick);
            let attach = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .expect("attaches terminal");
            assert_eq!(attach.actor, Actor::Human);
        }

        // 5. Pure person deferred admit control: TerminalSessions opens without holding keys,
        // and contrast with agent deferred admit which DOES hold keys.
        for agent_run in [None, Some("run-def-agent")] {
            let mut c = hold_core();
            start_admit(&mut c, "s-def-ctl", agent_run);
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-def-ctl", true)],
                adoption: None,
            }));
            assert_eq!(
                c.model.keys_held(),
                agent_run.is_some(),
                "deferred TerminalSessions admit hold must match actor ({agent_run:?})"
            );
            let tick_fx = c.update(Msg::Tick);
            let attach = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .expect("attaches terminal");
            assert_eq!(
                attach.actor,
                match agent_run {
                    Some(id) => Actor::Agent { run_id: id.into() },
                    None => Actor::Human,
                }
            );
        }

        let setup_unadmitted = |session: &str| -> Core {
            let mut c = hold_core();
            c.update(Msg::Host(HostMessage::AccountChanged {
                account: "acct-1".into(),
            }));
            c.update(Msg::Host(HostMessage::WorkspaceChanged {
                workspace: "w".into(),
                environment: Some("e".into()),
            }));
            c.person_act("threads.focus", None);
            send_threads_listing(&mut c, "t-1", "Existing");
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session(session, false)],
                adoption: None,
            }));
            c.step(AREA, CELL, Theme::plain());
            c.key(KeyInput::new(Key::End, Mods::empty()));
            c
        };
        let find_admit = |fx: &[Effect]| {
            fx.iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAdmit(_)))
                .cloned()
                .expect("emits TerminalAdmit")
        };

        // 6A (order 5A): Human and agent both in flight; Human Accepted first, Agent Accepted
        // second must NOT downgrade Human to Agent.
        {
            let mut c = setup_unadmitted("s-5a");
            let threads_id = panel_id_of(&c, "threads");
            let (_, mut h_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            h_fx.extend(c.update(Msg::Tick));
            let h_admit = find_admit(&h_fx);
            let (said, mut a_fx) = agent_json(&mut c, "threads.admit", "run-5a", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            a_fx.extend(c.update(Msg::Tick));
            let a_admit = find_admit(&a_fx);
            c.update(Msg::Completion(Completion::new(
                h_admit.id,
                h_admit.resource.clone(),
                Outcome::Accepted,
            )));
            c.update(Msg::Completion(Completion::new(
                a_admit.id,
                a_admit.resource.clone(),
                Outcome::Accepted,
            )));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-5a", true)],
                adoption: None,
            }));
            assert!(!c.model.keys_held(), "5A: human claim must not hold keys");
            let tick_fx = c.update(Msg::Tick);
            let attach = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .expect("5A attaches");
            assert_eq!(attach.actor, Actor::Human);
        }

        // 6B (order 5B): Agent admit is in flight; person presses Enter while in flight;
        // Agent Accepted arrives first -> opens as Human.
        {
            let mut c = setup_unadmitted("s-5b");
            let threads_id = panel_id_of(&c, "threads");
            let (said, mut a_fx) = agent_json(&mut c, "threads.admit", "run-5b", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            a_fx.extend(c.update(Msg::Tick));
            let a_admit = find_admit(&a_fx);
            let (_, mut h_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            h_fx.extend(c.update(Msg::Tick));
            let _h_admit = find_admit(&h_fx);
            c.update(Msg::Completion(Completion::new(
                a_admit.id,
                a_admit.resource.clone(),
                Outcome::Accepted,
            )));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-5b", true)],
                adoption: None,
            }));
            assert!(!c.model.keys_held(), "5B: human takeover must not hold");
            let tick_fx = c.update(Msg::Tick);
            let attach = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .expect("5B attaches");
            assert_eq!(attach.actor, Actor::Human);
        }

        // 6C (order 5C): Both in flight; agent Failed either after Human Accepted or while
        // Human admit is still pending must NOT wipe the person's claim.
        for fail_before_human_accept in [false, true] {
            let mut c = setup_unadmitted("s-5c");
            let threads_id = panel_id_of(&c, "threads");
            let (said, mut a_fx) = agent_json(&mut c, "threads.admit", "run-5c", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            a_fx.extend(c.update(Msg::Tick));
            let a_admit = find_admit(&a_fx);
            let (_, mut h_fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
            h_fx.extend(c.update(Msg::Tick));
            let h_admit = find_admit(&h_fx);
            if fail_before_human_accept {
                c.update(Msg::Completion(Completion::new(
                    a_admit.id,
                    a_admit.resource.clone(),
                    Outcome::Failed {
                        reason: "nope".into(),
                    },
                )));
                c.update(Msg::Completion(Completion::new(
                    h_admit.id,
                    h_admit.resource.clone(),
                    Outcome::Accepted,
                )));
            } else {
                c.update(Msg::Completion(Completion::new(
                    h_admit.id,
                    h_admit.resource.clone(),
                    Outcome::Accepted,
                )));
                c.update(Msg::Completion(Completion::new(
                    a_admit.id,
                    a_admit.resource.clone(),
                    Outcome::Failed {
                        reason: "nope".into(),
                    },
                )));
            }
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-5c", true)],
                adoption: None,
            }));
            assert!(!c.model.keys_held());
            let tick_fx = c.update(Msg::Tick);
            let attach = tick_fx
                .iter()
                .find(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .expect("5C human admit still opens");
            assert_eq!(attach.actor, Actor::Human);
        }

        // 6D (order 5D): Session disappears while agent admit is in flight; late Accepted must
        // NOT re-insert the claim, and a later admitted session must not auto-open.
        {
            let mut c = setup_unadmitted("s-5d");
            let threads_id = panel_id_of(&c, "threads");
            let (said, mut a_fx) = agent_json(&mut c, "threads.admit", "run-5d", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            a_fx.extend(c.update(Msg::Tick));
            let a_admit = find_admit(&a_fx);
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![],
                adoption: None,
            }));
            c.update(Msg::Completion(Completion::new(
                a_admit.id,
                a_admit.resource.clone(),
                Outcome::Accepted,
            )));
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-5d", true)],
                adoption: None,
            }));
            let tick_fx = c.update(Msg::Tick);
            assert!(!c.model.keys_held(), "5D: pruned admit must not hold keys");
            assert!(
                !tick_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAttach(_))),
                "5D: pruned admit must not auto-open: {tick_fx:?}"
            );
        }

        // 6E: Session list arrives as admitted before Completion(Accepted) -> opens once, never
        // twice.
        {
            let mut c = setup_unadmitted("s-5e");
            let threads_id = panel_id_of(&c, "threads");
            let (said, mut a_fx) = agent_json(&mut c, "threads.admit", "run-5e", Some(&threads_id));
            assert_eq!(said["outcome"], "accepted", "{said}");
            a_fx.extend(c.update(Msg::Tick));
            let a_admit = find_admit(&a_fx);
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-5e", true)],
                adoption: None,
            }));
            assert!(c.model.keys_held());
            let shells_after_list = c
                .model
                .panel_ids()
                .filter(|(_, k)| k.as_str() == "shell")
                .count();
            assert_eq!(shells_after_list, 1, "list opens the session once");
            c.update(Msg::Completion(Completion::new(
                a_admit.id,
                a_admit.resource.clone(),
                Outcome::Accepted,
            )));
            let shells_after_done = c
                .model
                .panel_ids()
                .filter(|(_, k)| k.as_str() == "shell")
                .count();
            assert_eq!(
                shells_after_done, 1,
                "completion after list must not open a second shell"
            );
            let tick_fx = c.update(Msg::Tick);
            let attaches: Vec<_> = tick_fx
                .iter()
                .filter(|e| matches!(e.body, EffectBody::TerminalAttach(_)))
                .collect();
            assert_eq!(attaches.len(), 1);
            assert_eq!(
                attaches[0].actor,
                Actor::Agent {
                    run_id: "run-5e".into()
                }
            );
        }

        // 6F: When `try_send` returns false on `threads.admit` (e.g., in-flight table full),
        // no admit claim is inserted and a later admitted session list does not auto-open it.
        {
            let mut c = setup_unadmitted("s-full");
            let threads_id = panel_id_of(&c, "threads");
            for _ in 0..theorem_workbench_core::model::IN_FLIGHT_LIMIT {
                let _ = c.person_act("threads.new", Some(&threads_id));
            }
            let (_, admit_fx) = agent_json(&mut c, "threads.admit", "run-full", Some(&threads_id));
            assert!(
                !admit_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAdmit(_))),
                "full in-flight table must refuse emitting TerminalAdmit: {admit_fx:?}"
            );
            if c.model.keys_held() {
                c.key(KeyInput::new(Key::Esc, Mods::empty()));
            }
            c.update(Msg::Host(HostMessage::TerminalSessions {
                workspace: "w".into(),
                profiles: vec![make_shell_profile()],
                sessions: vec![make_terminal_session("s-full", true)],
                adoption: None,
            }));
            let tick_fx = c.update(Msg::Tick);
            assert!(
                !c.model.keys_held(),
                "failed try_send must not leave a claim that holds keys"
            );
            assert!(
                !tick_fx
                    .iter()
                    .any(|e| matches!(e.body, EffectBody::TerminalAttach(_))),
                "failed try_send must not insert a claim that auto-opens later: {tick_fx:?}"
            );
        }
    }

    #[test]
    fn every_registered_panel_type_blocks_enter_while_held_and_works_after_click() {
        use std::collections::BTreeSet;
        use theorem_workbench_core::completion::{
            CompletionPayload, DelegationChange, DelegationChangeKind, DelegationChangeList,
            FileEntry, FileKind, FileListing, RunStarted, SearchStarted,
        };
        use theorem_workbench_core::draft::ModelChoice;
        use theorem_workbench_core::host::HostMessage;
        use theorem_workbench_core::results::{
            FindingAt, MatchRange, Position, Range, ReadAt, RunState, SearchRow, SearchState,
            Severity, SpanEncoding,
        };
        use theorem_workbench_core::{Completion, EffectBody, Outcome, ResourceRef, Revision};

        struct PanelCase {
            kind: &'static str,
            label: &'static str,
            setup: fn() -> Core,
            focus_back: Option<fn(&mut Core)>,
            did_effect: fn(&Core, &[Effect], &str, &str) -> bool,
            key: Key,
        }

        let cases: Vec<PanelCase> = vec![
            // 1. Theo: modal model chooser (`Popup::Models`)
            PanelCase {
                kind: "theo",
                label: "theo model chooser",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    send_theo_snapshot(&mut c, 1, false, false);
                    c.update(Msg::Tick);
                    c.update(Msg::Host(HostMessage::ConversationModels {
                        resource: ResourceRef::Conversation {
                            project: "p1".into(),
                            thread: "t1".into(),
                        },
                        conversation_id: "t1".into(),
                        models: vec![
                            ModelChoice {
                                model_ref: "m/one".into(),
                                label: "One".into(),
                                context_tokens: Some(200_000),
                            },
                            ModelChoice {
                                model_ref: "m/two".into(),
                                label: "Two".into(),
                                context_tokens: Some(200_000),
                            },
                        ],
                        selected: Some("m/one".into()),
                        effort: None,
                        efforts: vec![],
                    }));
                    c.person_act("theo.focus", None);
                    let theo = panel_id_of(&c, "theo");
                    c.person_act("theo.model", Some(&theo));
                    c.key(KeyInput::new(Key::Down, Mods::empty()));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ConversationSetModel(_)))
                },
            },
            // 2. Side chat: unbound chooser
            PanelCase {
                kind: "side-chat",
                label: "side-chat unbound chooser",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    send_theo_snapshot(&mut c, 1, false, false);
                    c.person_act("side-chat.choose", None);
                    c.step(AREA, CELL, Theme::plain());
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ConversationSideChat(_)))
                },
            },
            // 3a. Shell: Stage::Choosing
            PanelCase {
                kind: "shell",
                label: "shell chooser",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.update(Msg::Host(HostMessage::TerminalSessions {
                        workspace: "w".into(),
                        profiles: vec![make_shell_profile()],
                        sessions: vec![],
                        adoption: None,
                    }));
                    c.person_act("shell.choose", None);
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                },
            },
            // 3b. Shell: Stage::Failed
            PanelCase {
                kind: "shell",
                label: "shell failed retry",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.update(Msg::Host(HostMessage::TerminalSessions {
                        workspace: "w".into(),
                        profiles: vec![make_shell_profile()],
                        sessions: vec![],
                        adoption: None,
                    }));
                    let (_, mut fx) = c.person_act("shell.new", None);
                    fx.extend(c.update(Msg::Tick));
                    let open = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                        .unwrap();
                    c.update(Msg::Completion(Completion::new(
                        open.id,
                        open.resource.clone(),
                        Outcome::Failed {
                            reason: "spawn failed".into(),
                        },
                    )));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::TerminalOpen(_)))
                },
            },
            // 4. Document: Find/Replace `in_replace`
            PanelCase {
                kind: "document",
                label: "document replace field",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    open_doc_panel(&mut c, "src/lib.rs", "let foo = 1;\n");
                    let doc = panel_id_of(&c, "document");
                    c.person_act("document.replace", Some(&doc));
                    c.update(Msg::Text("foo".into()));
                    c.key(KeyInput::new(Key::Tab, Mods::empty()));
                    c.update(Msg::Text("bar".into()));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, before, after| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::DocumentEdit(_)))
                        || (before != after && after.contains("bar"))
                },
            },
            // 5. Changes: discard confirmation
            PanelCase {
                kind: "changes",
                label: "changes discard confirm",
                key: Key::Enter,
                setup: || {
                    let (mut c, init_fx) = hold_core_with_fx();
                    open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
                    let ch = panel_id_of(&c, "changes");
                    c.person_act("changes.discard", Some(&ch));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ScmDiscard(_)))
                },
            },
            // 6. Threads: delete confirmation
            PanelCase {
                kind: "threads",
                label: "threads delete confirm",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("threads.focus", None);
                    send_threads_listing(&mut c, "t-del", "Keep");
                    c.key(KeyInput::new(Key::Down, Mods::empty()));
                    let th = panel_id_of(&c, "threads");
                    c.person_act("threads.delete", Some(&th));
                    c.person_act("theo.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ThreadsDelete(_)))
                },
            },
            // 7. Files: delete confirmation
            PanelCase {
                kind: "files",
                label: "files delete confirm",
                key: Key::Enter,
                setup: || {
                    let (mut c, mut fx) = hold_core_with_fx();
                    c.person_act("files.focus", None);
                    fx.extend(c.step(AREA, CELL, Theme::plain()).effects);
                    fx.extend(c.update(Msg::Tick));
                    let list = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::FilesList(_)))
                        .unwrap();
                    let mut done =
                        Completion::new(list.id, list.resource.clone(), Outcome::Accepted);
                    done.payload = Some(CompletionPayload::Files(FileListing {
                        entries: vec![FileEntry::new("keep.txt", FileKind::File)],
                        partial: false,
                    }));
                    c.update(Msg::Completion(done));
                    c.key(KeyInput::new(Key::Down, Mods::empty()));
                    c.key(KeyInput::new(Key::Delete, Mods::empty()));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::FilesDelete(_)))
                },
            },
            // 8. Run output: stop confirmation
            PanelCase {
                kind: "run-output",
                label: "run-output stop confirm",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("run-output.open", None);
                    c.step(AREA, CELL, Theme::plain());
                    c.update(Msg::Text("tests".into()));
                    let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                    let start = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::RunStart(_)))
                        .unwrap();
                    let mut done =
                        Completion::new(start.id, start.resource.clone(), Outcome::Accepted);
                    done.payload = Some(CompletionPayload::RunStarted(RunStarted {
                        handle: "h-1".into(),
                    }));
                    let poll_fx = c.update(Msg::Completion(done));
                    let poll = poll_fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::RunPoll(_)))
                        .unwrap();
                    let mut polled =
                        Completion::new(poll.id, poll.resource.clone(), Outcome::Accepted);
                    polled.payload = Some(CompletionPayload::RunState(RunState {
                        handle: "h-1".into(),
                        state: "running".into(),
                        exit_code: None,
                        stdout: String::new(),
                        stderr: String::new(),
                        read_at: ReadAt {
                            workspace_id: "w".into(),
                            version: None,
                            epoch: None,
                            generation: 1,
                        },
                    }));
                    c.update(Msg::Completion(polled));
                    c.person_act("run.stop", None);
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter().any(|e| matches!(e.body, EffectBody::RunStop(_)))
                },
            },
            // 9. Search: replace confirmation
            PanelCase {
                kind: "search",
                label: "search replace confirm",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("search.open", None);
                    c.step(AREA, CELL, Theme::plain());
                    c.update(Msg::Text("foo".into()));
                    let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                    let q = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::SearchQuery(_)))
                        .unwrap();
                    let mut started = Completion::new(q.id, q.resource.clone(), Outcome::Accepted);
                    started.payload = Some(CompletionPayload::SearchStarted(SearchStarted {
                        id: "sq-1".into(),
                    }));
                    c.update(Msg::Completion(started));
                    c.update(Msg::Host(HostMessage::SearchPage {
                        id: "sq-1".into(),
                        rows: vec![SearchRow {
                            path: "src/lib.rs".into(),
                            line: 1,
                            text: "foo".into(),
                            matches: vec![MatchRange { start: 0, end: 3 }],
                            text_offset: None,
                        }],
                        skipped: 0,
                        state: SearchState::Complete,
                        end: None,
                        encoding: SpanEncoding::Utf8Bytes,
                        read_at: ReadAt {
                            workspace_id: "w".into(),
                            version: None,
                            epoch: None,
                            generation: 1,
                        },
                    }));
                    c.person_act("search.replaceAll", None);
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
                },
            },
            // 10. Picker: layout delete confirmation
            PanelCase {
                kind: "picker",
                label: "picker layout delete confirm",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("workbench.layout.save", None);
                    for ch in "Prose".chars() {
                        c.key(KeyInput::new(Key::Char(ch), Mods::empty()));
                    }
                    c.key(KeyInput::new(Key::Enter, Mods::empty()));
                    c.person_act("workbench.layouts", None);
                    for _ in 0..8 {
                        let view = c.model.picker().view(
                            c.model.registry(),
                            c.model.capabilities(),
                            c.model.pinned(),
                        );
                        if view
                            .rows
                            .get(view.selected)
                            .is_some_and(|r| r.title == "Prose")
                        {
                            break;
                        }
                        c.key(KeyInput::new(Key::Down, Mods::empty()));
                    }
                    c.person_act("picker.layout.delete", None);
                    c
                },
                focus_back: Some(|c| {
                    let theo = panel_id_of(c, "theo");
                    let _ = agent_json(c, &format!("tab.focus.{theo}"), "run-pick-refocus", None);
                }),
                did_effect: |c, _, _, _| {
                    !c.model
                        .picker()
                        .view(c.model.registry(), c.model.capabilities(), c.model.pinned())
                        .rows
                        .iter()
                        .any(|r| r.title == "Prose")
                },
            },
            // 11. Markdown: failed open retry
            PanelCase {
                kind: "markdown",
                label: "markdown failed open retry",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    assert!(
                        c.model
                            .reveal_file("w".into(), "notes/fail.md".into(), None, None)
                    );
                    let fx = c.update(Msg::Tick);
                    let open = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
                        .unwrap();
                    c.update(Msg::Completion(Completion::new(
                        open.id,
                        open.resource.clone(),
                        Outcome::Failed {
                            reason: "offline".into(),
                        },
                    )));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
                },
            },
            // 12. Delegation: open changed file diff on Enter
            PanelCase {
                kind: "delegation",
                label: "delegation open diff entry",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("threads.focus", None);
                    let listing: theorem_workbench_core::threads::ThreadListing =
                        serde_json::from_value(json!({
                            "projects": [{"id": "pa", "name": "Atlas"}],
                            "threads": [{
                                "id": "t1",
                                "title": "Main",
                                "projectIds": ["pa"],
                                "lastMessageMs": 1_800_000_000_000_i64,
                                "createdMs": 1_799_999_000_000_i64,
                                "delegations": [{
                                    "id": "del-1",
                                    "runId": "run-del",
                                    "label": "Patch"
                                }]
                            }],
                            "open": {"projectId": "pa", "threadId": "t1"},
                            "asOfMs": 1_800_000_000_000_i64
                        }))
                        .unwrap();
                    c.update(Msg::Host(HostMessage::ThreadsChanged { listing }));
                    c.key(KeyInput::new(Key::Down, Mods::empty()));
                    c.key(KeyInput::new(Key::Right, Mods::empty()));
                    c.key(KeyInput::new(Key::Down, Mods::empty()));
                    let (_, mut fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                    fx.extend(c.update(Msg::Tick));
                    if let Some(list) = fx
                        .iter()
                        .find(|e| matches!(e.body, EffectBody::DelegationChanges(_)))
                    {
                        let mut done =
                            Completion::new(list.id, list.resource.clone(), Outcome::Accepted);
                        done.payload =
                            Some(CompletionPayload::DelegationChanges(DelegationChangeList {
                                changes: vec![DelegationChange {
                                    path: "src/lib.rs".into(),
                                    change: DelegationChangeKind::Modify,
                                    binary: false,
                                    has_before: true,
                                    has_after: true,
                                }],
                            }));
                        c.update(Msg::Completion(done));
                    }
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, before, after| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::DelegationContent(_)))
                        || before != after
                },
            },
            // 13. Diagnostics: Enter opens selected finding
            PanelCase {
                kind: "diagnostics",
                label: "diagnostics open finding",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.person_act("diagnostics.open", None);
                    c.update(Msg::Host(HostMessage::DiagnosticsSet {
                        path: "src/lib.rs".into(),
                        revision: Revision::Seq(1),
                        encoding: SpanEncoding::Utf16CodeUnits,
                        findings: vec![FindingAt {
                            range: Range {
                                start: Position {
                                    line: 0,
                                    character: 0,
                                },
                                end: Position {
                                    line: 0,
                                    character: 3,
                                },
                            },
                            severity: Severity::Error,
                            message: "boom".into(),
                            source: Some("rustc".into()),
                            code: None,
                        }],
                    }));
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, fx, _, _| {
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::DocumentOpen(_)))
                },
            },
            // 14. Cabinet: Enter opens selected artifact card
            PanelCase {
                kind: "cabinet",
                label: "cabinet open card",
                key: Key::Enter,
                setup: || {
                    let mut c = hold_core();
                    c.cabinet
                        .set_view(
                            "p1",
                            &json!({
                                "title": "Gallery",
                                "scope": "All",
                                "count": "01 objects",
                                "preferenceLabel": "Default",
                                "filters": [{"id": "all", "label": "All"}],
                                "filter": "all",
                                "query": "",
                                "targetPx": 24,
                                "entries": [{
                                    "key": "a",
                                    "revision": "1",
                                    "title": "notes.md",
                                    "meta": "Document",
                                    "description": "Notes.",
                                    "state": "ready"
                                }]
                            })
                            .to_string(),
                        )
                        .unwrap();
                    c.person_act("cabinet.open", None);
                    c.step(AREA, CELL, Theme::plain());
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |c, _, before, after| {
                    before != after || c.cabinet.take_actions() != "[]"
                },
            },
            // 15. Studio: Fractal Explorer (Enter has no binding; test Enter dropped and `p`
            // palette switch blocked while held and working after click)
            PanelCase {
                kind: "studio",
                label: "studio palette key",
                key: Key::Char('p'),
                setup: || {
                    let mut c = hold_core();
                    c.person_act("studio.open", None);
                    c.step(AREA, CELL, Theme::plain());
                    c.person_act("threads.focus", None);
                    c
                },
                focus_back: None,
                did_effect: |_, _, before, after| before != after,
            },
        ];

        // Exhaustiveness check: every registered panel type must appear in `cases`.
        let expected_kinds: BTreeSet<String> = {
            let reg = registry();
            let factories = factories_with(&Directory::default(), &CabinetLink::default(), false);
            reg.panels()
                .iter()
                .map(|p| p.kind.as_str().to_owned())
                .filter(|k| {
                    k == theorem_workbench_core::panels::PICKER_KIND
                        || factories.has(&PanelKind::new(k.as_str()))
                })
                .collect()
        };
        let covered_kinds: BTreeSet<String> = cases.iter().map(|c| c.kind.to_owned()).collect();
        assert_eq!(
            covered_kinds, expected_kinds,
            "every registered panel type must be covered in the keyboard-hold table"
        );

        for case in &cases {
            let mut c = (case.setup)();
            match case.focus_back {
                Some(refocus) => refocus(&mut c),
                None => {
                    let id = panel_id_of(&c, case.kind);
                    let (said, _) = agent_json(&mut c, &format!("tab.focus.{id}"), "run-tbl", None);
                    assert_eq!(said["outcome"], "accepted", "{}: {said}", case.label);
                }
            }
            assert!(
                c.model.keys_held(),
                "{}: agent focus must hold keys",
                case.label
            );
            // 600 ticks (~10 s at 60 fps): time never ends the hold.
            for _ in 0..600 {
                c.update(Msg::Tick);
            }
            assert!(
                c.model.keys_held(),
                "{}: hold must still be active after 600 ticks",
                case.label
            );

            c.step(AREA, CELL, Theme::plain());
            let before_held = drawn(&c);
            let mut fx_held = c.key(KeyInput::new(Key::Enter, Mods::empty())).1;
            if case.key != Key::Enter {
                fx_held.extend(c.key(KeyInput::new(case.key, Mods::empty())).1);
            }
            fx_held.extend(c.update(Msg::Tick));
            c.step(AREA, CELL, Theme::plain());
            let after_held = drawn(&c);
            assert!(
                !(case.did_effect)(&c, &fx_held, &before_held, &after_held),
                "{}: key must do nothing while held (fx={fx_held:?})",
                case.label
            );

            click_to_release(&mut c);
            assert!(!c.model.keys_held(), "{}: click must end hold", case.label);
            c.step(AREA, CELL, Theme::plain());
            let before_after = drawn(&c);
            let (_, mut fx_after) = c.key(KeyInput::new(case.key, Mods::empty()));
            fx_after.extend(c.update(Msg::Tick));
            c.step(AREA, CELL, Theme::plain());
            let after_after = drawn(&c);
            assert!(
                (case.did_effect)(&c, &fx_after, &before_after, &after_after),
                "{}: positive control after click must take effect (fx={fx_after:?})",
                case.label
            );
        }
    }

    #[test]
    fn model_apply_keeps_active_picker_visible_drops_resting_and_deduplicates_picker_tabs() {
        let picker_is_visible = |c: &Core| -> bool {
            let Some((pid, _)) = c.model.panel_ids().find(|(_, k)| k.as_str() == "picker") else {
                return false;
            };
            let dock_id = theorem_workbench_dock::PanelId(pid.as_str().to_owned());
            c.model
                .dock()
                .find_panel(&dock_id)
                .and_then(|g| c.model.dock().group(g))
                .and_then(|g| g.active())
                .is_some_and(|tab| tab.panel == dock_id)
        };
        let picker_count = |c: &Core| -> usize {
            c.model
                .panel_ids()
                .filter(|(_, k)| k.as_str() == "picker")
                .count()
        };

        // 1. Active modal Picker + workbench.layout.default keeps tab visible and usable.
        {
            let (mut c, init_fx) = hold_core_with_fx();
            open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
            c.person_act("picker.open", None);
            c.step(AREA, CELL, Theme::plain());
            assert!(c.model.picker().holds_keys() && picker_is_visible(&c));

            let (said, _) = agent_json(&mut c, "workbench.layout.default", "run-lay", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert_eq!(picker_count(&c), 1);
            assert!(c.model.picker().holds_keys() && picker_is_visible(&c));
            if c.model.keys_held() {
                click_to_release(&mut c);
            }
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            assert!(!c.model.picker().is_open());
        }

        // 2. Resting Picker + workbench.layout.default drops tab cleanly and closes picker.
        {
            let (mut c, init_fx) = hold_core_with_fx();
            open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
            let (said, _) = agent_json(&mut c, "picker.open", "run-rest", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert!(c.model.picker().is_resting() && picker_count(&c) == 1);

            let (said, _) = agent_json(&mut c, "workbench.layout.default", "run-lay2", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert_eq!(picker_count(&c), 0);
            assert!(!c.model.picker().is_open());
        }

        // 3. Saved layout without picker while active modal Picker + unclaimed panel are open.
        {
            let mut c = hold_core();
            let saved_without_picker = c.model.document();
            open_doc_panel(&mut c, "src/unclaimed.rs", "fn main() {}");
            load_saved_layout(&mut c, "SavedNoPicker", saved_without_picker);
            c.person_act("picker.open", None);
            assert!(c.model.picker().holds_keys());
            c.update(Msg::Arrangement(
                theorem_workbench_core::arrangement::ArrangementMsg::Apply {
                    name: "SavedNoPicker".into(),
                },
            ));
            assert_eq!(picker_count(&c), 1);
            assert!(c.model.picker().holds_keys() && picker_is_visible(&c));
        }

        // 4. tab.focus.<changes> while modal Picker is open, then workbench.layout.default.
        {
            let (mut c, init_fx) = hold_core_with_fx();
            open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
            let changes = panel_id_of(&c, "changes");
            c.person_act("picker.open", None);
            assert!(c.model.picker().holds_keys());
            let _ = agent_json(&mut c, &format!("tab.focus.{changes}"), "run-tf", None);
            let (said, _) = agent_json(&mut c, "workbench.layout.default", "run-ld", None);
            assert_eq!(said["outcome"], "accepted", "{said}");
            assert_eq!(picker_count(&c), 1);
            assert!(c.model.picker().holds_keys() && picker_is_visible(&c));
        }

        // 5. Saved layout containing two picker tabs deduplicates to one picker tab.
        {
            let mut c = hold_core();
            c.person_act("picker.open", None);
            let mut doc = c.model.document();
            let groups = doc["dock"]["groups"]
                .as_object_mut()
                .expect("dock.groups object");
            let first = groups.values_mut().next().expect("at least one group");
            let tabs = first["tabs"].as_array_mut().expect("group tabs array");
            tabs.push(json!({
                "panel": "p-dup-picker",
                "kind": { "name": "picker", "version": 1 },
                "title": "Tools",
                "view_state": null
            }));
            let doc_pickers: usize = doc["dock"]["groups"]
                .as_object()
                .unwrap()
                .values()
                .flat_map(|g| g["tabs"].as_array().unwrap().iter())
                .filter(|t| t["kind"]["name"] == "picker")
                .count();
            assert_eq!(doc_pickers, 2, "saved layout starts with two picker tabs");
            load_saved_layout(&mut c, "TwoPickers", doc);
            c.update(Msg::Arrangement(
                theorem_workbench_core::arrangement::ArrangementMsg::Apply {
                    name: "TwoPickers".into(),
                },
            ));
            assert_eq!(picker_count(&c), 1);
        }

        // 6. On both wide and narrow (Principal) viewports, applying a layout that focuses
        // Main (and drops the pane before_picker pointed at) keeps the active Picker drawn,
        // focused, and receiving keys; closing the Picker lands focus on a live panel in the
        // new layout.
        for (label, area) in [
            ("wide", Rect::new(0, 0, 120, 36)),
            ("narrow", Rect::new(0, 0, 60, 24)),
        ] {
            let mut c = hold_core();
            // Build a saved layout whose Tools group holds both Changes and Picker while
            // Main (Theo) has dock focus, and whose panel IDs replace the live ones so the
            // pre-apply `before_picker` pane does not exist after apply.
            c.person_act("changes.open", None);
            c.person_act("picker.open", None);
            c.person_act("theo.focus", None);
            let mut saved_main_focus = c.model.document();
            let old_doc = serde_json::to_string(&saved_main_focus).unwrap();
            saved_main_focus = serde_json::from_str(
                &old_doc
                    .replace("\"p-", "\"saved-p-")
                    .replace("\"panel\":\"", "\"panel\":\"saved-"),
            )
            .unwrap();
            load_saved_layout(&mut c, "MainOnly", saved_main_focus);

            c.person_act("threads.focus", None);
            c.person_act("picker.open", None);
            assert!(c.model.picker().holds_keys());

            c.update(Msg::Arrangement(
                theorem_workbench_core::arrangement::ArrangementMsg::Apply {
                    name: "MainOnly".into(),
                },
            ));
            c.step(area, CELL, Theme::plain());

            let picker_id = panel_id_of(&c, "picker");
            assert!(
                c.model.picker().holds_keys(),
                "{label}: picker must still hold keys"
            );
            assert!(
                picker_is_visible(&c),
                "{label}: picker must be active tab of its group"
            );
            assert_eq!(
                c.model.focus().panel.as_ref().map(|p| p.as_str()),
                Some(picker_id.as_str()),
                "{label}: picker's group must keep dock focus"
            );
            let rendered = drawn(&c);
            assert!(
                rendered.contains("Filter") || rendered.contains("Tools"),
                "{label}: picker must actually be drawn on screen: {rendered}"
            );
            assert_eq!(c.model.picker().filter(), "");
            c.key(KeyInput::new(Key::Char('a'), Mods::empty()));
            assert_eq!(
                c.model.picker().filter(),
                "a",
                "{label}: picker must receive typed keys"
            );

            // Closing the Picker (first Esc clears filter, second closes) must put focus on
            // a live non-picker panel in the new layout.
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            c.key(KeyInput::new(Key::Esc, Mods::empty()));
            assert!(!c.model.picker().is_open(), "{label}: Esc closes picker");
            let landed = c
                .model
                .focus()
                .panel
                .clone()
                .expect("{label}: focus must land on a live panel after closing picker");
            assert!(
                c.model
                    .panel_ids()
                    .any(|(id, k)| id == &landed && k.as_str() != "picker"),
                "{label}: focus {landed:?} must land on a live panel in the new layout"
            );
        }
    }

    #[test]
    fn changes_toggle_view_remains_open_to_agents_and_exposes_stage_controls() {
        let (mut c, init_fx) = hold_core_with_fx();
        open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
        let changes_id = panel_id_of(&c, "changes");

        let (said, _) = agent_json(&mut c, "changes.toggleView", "run-view", Some(&changes_id));
        assert_eq!(said["outcome"], "accepted", "{said}");
        c.step(AREA, CELL, Theme::plain());
        let ids: Vec<String> = semantics(&c.model)
            .nodes
            .into_iter()
            .map(|n| n.id.as_str().to_owned())
            .collect();
        assert!(
            ids.iter().any(|id| id.contains("/commit/")),
            "Stage view commit controls must be visible after changes.toggleView: {ids:?}"
        );
    }

    #[test]
    fn appearance_actions_are_human_only_and_refusals_and_tree_guide_agents() {
        let mut c = hold_core();
        let theo = panel_id_of(&c, "theo");

        for (action, panel) in [
            ("workbench.appearance", None),
            ("panel.appearance", Some(theo.as_str())),
        ] {
            let (said, _) = agent_json(&mut c, action, "run-app", panel);
            assert_eq!(said["outcome"], "refused", "{action}: {said}");
            assert_eq!(said["code"], "human_only", "{action}: {said}");
            assert!(
                said["reason"]
                    .as_str()
                    .is_some_and(|r| r.contains("ask the person") || r.contains("Ask the person")),
                "{action}: {said}"
            );
            assert_eq!(c.model.take_appearance_request(), None);
        }
        let (out, _) = c.person_act("workbench.appearance", None);
        assert_eq!(serde_json::to_value(&out).unwrap()["outcome"], "accepted");
        assert!(c.model.take_appearance_request().is_some());

        for (action, expected_alt) in [
            ("shell.choose", "shell.new"),
            ("shell.profiles", "shell.new"),
            ("side-chat.choose", "code.start"),
            ("side-chat.create", "code.start"),
            ("panel.presentation", "panel.presentation.next"),
            ("threads.delete", "Ask the person in your reply"),
        ] {
            let (said, _) = agent_json(&mut c, action, "run-alt", None);
            assert_eq!(said["outcome"], "refused", "{action}: {said}");
            assert_eq!(said["code"], "human_only", "{action}: {said}");
            assert!(
                said["reason"]
                    .as_str()
                    .is_some_and(|r| r.contains(expected_alt)),
                "{action}: expected '{expected_alt}' in {said}"
            );
        }

        send_theo_snapshot(&mut c, 1, true, false);
        c.step(AREA, CELL, Theme::plain());
        let tree_json = serde_json::to_value(semantics(&c.model)).unwrap();
        let all_actions: Vec<&Value> = tree_json["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|n| n["actions"].as_array().unwrap().iter())
            .collect();
        let allow = all_actions
            .iter()
            .find(|a| a["id"] == "approval.allow")
            .expect("approval.allow is in the tree");
        assert_eq!(allow["humanOnly"], true);
        let tab_focus = all_actions
            .iter()
            .find(|a| {
                a["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("tab.focus."))
            })
            .expect("tab.focus.* is in the tree");
        assert!(tab_focus.get("humanOnly").is_none());
    }

    fn assert_sweep_state(
        state_name: &str,
        make_state: &dyn Fn() -> Core,
        positive_control: &dyn Fn(&mut Core),
    ) {
        use std::collections::BTreeSet;

        const READ_ONLY_EFFECTS: &[&str] = &["ScmDiff", "ScmConflict", "FilesList", "ThreadsList"];

        {
            let mut control = make_state();
            positive_control(&mut control);
        }

        let probe = make_state();
        let catalog: Vec<(String, String)> =
            serde_json::from_str::<Vec<Value>>(&probe.agent_catalog())
                .unwrap()
                .into_iter()
                .map(|entry| {
                    (
                        entry["action"].as_str().unwrap().to_owned(),
                        entry["panel"].as_str().unwrap().to_owned(),
                    )
                })
                .collect();
        assert!(!catalog.is_empty());

        #[derive(Clone, Copy)]
        enum Keys {
            Enter,
            Y,
            XThenEnter,
        }
        let press_keys = |c: &mut Core, seq: Keys| -> Vec<String> {
            let mut fx = match seq {
                Keys::Enter => c.key(KeyInput::new(Key::Enter, Mods::empty())).1,
                Keys::Y => press_char(c, 'y'),
                Keys::XThenEnter => {
                    let mut kfx = press_char(c, 'x');
                    kfx.extend(c.key(KeyInput::new(Key::Enter, Mods::empty())).1);
                    kfx
                }
            };
            fx.extend(c.update(Msg::Tick));
            fx.into_iter().map(|e| format!("{:?}", e.kind())).collect()
        };

        let baselines = [
            (
                "Enter",
                Keys::Enter,
                press_keys(&mut make_state(), Keys::Enter),
            ),
            ("y", Keys::Y, press_keys(&mut make_state(), Keys::Y)),
            (
                "x+Enter",
                Keys::XThenEnter,
                press_keys(&mut make_state(), Keys::XThenEnter),
            ),
        ];

        let focused_panel = probe.model.focus().panel.map(|p| p.as_str().to_owned());
        let mut by_kind: std::collections::BTreeMap<String, String> =
            std::collections::BTreeMap::new();
        for (id, kind) in probe.model.panel_ids() {
            by_kind
                .entry(kind.as_str().to_owned())
                .or_insert_with(|| id.as_str().to_owned());
        }
        let mut targets: BTreeSet<(String, Option<String>)> = BTreeSet::new();
        for (action, kind) in &catalog {
            targets.insert((action.clone(), None));
            if let Some(panel) = by_kind.get(kind).or(focused_panel.as_ref()) {
                targets.insert((action.clone(), Some(panel.clone())));
            }
        }
        for node in &semantics(&probe.model).nodes {
            let node_panel = node
                .id
                .as_str()
                .split_once('/')
                .map(|(p, _)| p.to_owned())
                .filter(|p| {
                    probe
                        .model
                        .panel(&theorem_workbench_core::PanelInstanceId::new(p))
                        .is_some()
                })
                .or_else(|| focused_panel.clone());
            for act in &node.actions {
                let id = act.id.as_str().to_owned();
                targets.insert((id.clone(), None));
                if let Some(panel) = &node_panel {
                    targets.insert((id, Some(panel.clone())));
                }
            }
        }

        let mut mismatches = Vec::new();
        for (action, panel) in targets {
            for (key_label, seq, baseline) in &baselines {
                let mut c = make_state();
                let _ = agent_json(&mut c, &action, "run-sweep", panel.as_deref());
                let _ = c.update(Msg::Tick);
                let got = press_keys(&mut c, *seq);
                let extra: Vec<&String> = got
                    .iter()
                    .filter(|k| !baseline.contains(k) && !READ_ONLY_EFFECTS.contains(&k.as_str()))
                    .collect();
                if !extra.is_empty() {
                    mismatches.push(format!(
                        "state={state_name} action={action} panel={panel:?} key={key_label}: extra={extra:?} (got={got:?}, baseline={baseline:?})"
                    ));
                }
            }
        }
        assert!(
            mismatches.is_empty(),
            "sweep({state_name}) found {} mismatches:\n{}",
            mismatches.len(),
            mismatches.join("\n")
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_bound_shell() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "bound_shell",
            &|| {
                let mut c = hold_core();
                c.update(Msg::Host(HostMessage::TerminalSessions {
                    workspace: "w".into(),
                    profiles: vec![make_shell_profile()],
                    sessions: vec![],
                    adoption: None,
                }));
                let (_, mut fx) = c.person_act("shell.new", None);
                fx.extend(c.update(Msg::Tick));
                deliver_terminal_opened(&mut c, &fx, "s-sweep");
                c.step(AREA, CELL, Theme::plain());
                c
            },
            &|c| {
                let id = panel_id_of(c, "shell");
                c.person_act("shell.end", Some(&id));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(fx.iter().any(|e| matches!(e.body, EffectBody::TerminalEnd)));
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_document() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "document",
            &|| {
                let mut c = hold_core();
                open_doc_panel(&mut c, "src/lib.rs", "fn alpha() {\n    let beta = 1;\n}\n");
                for _ in 0..3 {
                    c.key(KeyInput::new(Key::Right, Mods::empty()));
                }
                c
            },
            &|c| {
                let id = panel_id_of(c, "document");
                c.person_act("document.rename", Some(&id));
                c.update(Msg::Text("x".into()));
                let (_, mut fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                fx.extend(c.update(Msg::Tick));
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::LanguageRename(_))),
                    "positive control: person submits LanguageRename: {fx:?}"
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_approval_other_pane() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "approval_other_pane",
            &|| {
                let mut c = hold_core();
                send_theo_snapshot(&mut c, 1, true, false);
                c.person_act("threads.focus", None);
                c.step(AREA, CELL, Theme::plain());
                c
            },
            &|c| {
                c.person_act("theo.focus", None);
                let fx = press_char(c, 'y');
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ConversationApproval(_)))
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_threads_delete() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "threads_delete",
            &|| {
                let mut c = hold_core();
                c.person_act("threads.focus", None);
                send_threads_listing(&mut c, "t-1", "Keep");
                c.key(KeyInput::new(Key::Down, Mods::empty()));
                c.person_act("threads.delete", None);
                c.person_act("changes.open", None);
                c.update(Msg::Tick);
                c
            },
            &|c| {
                c.person_act("threads.focus", None);
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ThreadsDelete(_))),
                    "positive control: person confirms ThreadsDelete: {fx:?}"
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_changes() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "changes",
            &|| {
                let (mut c, init_fx) = hold_core_with_fx();
                open_changes_with_file(&mut c, &init_fx, "src/lib.rs");
                c
            },
            &|c| {
                let id = panel_id_of(c, "changes");
                c.person_act("changes.discard", Some(&id));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ScmDiscard(_)))
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_running_run() {
        use theorem_workbench_core::completion::{CompletionPayload, RunStarted};
        use theorem_workbench_core::results::{ReadAt, RunState};
        use theorem_workbench_core::{Completion, EffectBody, Outcome};
        assert_sweep_state(
            "running_run",
            &|| {
                let mut c = hold_core();
                c.person_act("run-output.open", None);
                c.step(AREA, CELL, Theme::plain());
                c.update(Msg::Text("tests".into()));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                let start = fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::RunStart(_)))
                    .unwrap();
                let mut done = Completion::new(start.id, start.resource.clone(), Outcome::Accepted);
                done.payload = Some(CompletionPayload::RunStarted(RunStarted {
                    handle: "h-sw".into(),
                }));
                let poll_fx = c.update(Msg::Completion(done));
                let poll = poll_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::RunPoll(_)))
                    .unwrap();
                let mut polled = Completion::new(poll.id, poll.resource.clone(), Outcome::Accepted);
                polled.payload = Some(CompletionPayload::RunState(RunState {
                    handle: "h-sw".into(),
                    state: "running".into(),
                    exit_code: None,
                    stdout: String::new(),
                    stderr: String::new(),
                    read_at: ReadAt {
                        workspace_id: "w".into(),
                        version: None,
                        epoch: None,
                        generation: 1,
                    },
                }));
                c.update(Msg::Completion(polled));
                c.step(AREA, CELL, Theme::plain());
                c
            },
            &|c| {
                let id = panel_id_of(c, "run-output");
                c.person_act("run.stop", Some(&id));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(fx.iter().any(|e| matches!(e.body, EffectBody::RunStop(_))));
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_changes_conflict() {
        use theorem_workbench_core::completion::{
            CompletionPayload, ConflictSides, ScmChange, ScmStatus,
        };
        use theorem_workbench_core::{Completion, EffectBody, Outcome};
        assert_sweep_state(
            "changes_conflict",
            &|| {
                let (mut c, mut fx) = hold_core_with_fx();
                c.person_act("changes.open", None);
                fx.extend(c.step(AREA, CELL, Theme::plain()).effects);
                fx.extend(c.update(Msg::Tick));
                let status = fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::ScmStatus))
                    .unwrap();
                let mut done =
                    Completion::new(status.id, status.resource.clone(), Outcome::Accepted);
                done.payload = Some(CompletionPayload::Scm(ScmStatus {
                    branch: Some("main".into()),
                    head: Some("abc".into()),
                    changes: vec![ScmChange {
                        path: "src/conflict.rs".into(),
                        index: "U".into(),
                        worktree: "U".into(),
                        original_path: None,
                        conflict: true,
                    }],
                    state: None,
                }));
                c.update(Msg::Completion(done));
                c.update(Msg::Tick);
                let (_, mut open_fx) = c.person_act("changes.openConflict", None);
                open_fx.extend(c.update(Msg::Tick));
                let req = open_fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::ScmConflict(_)))
                    .expect("changes.openConflict emits ScmConflict");
                let mut c_done = Completion::new(req.id, req.resource.clone(), Outcome::Accepted);
                c_done.payload = Some(CompletionPayload::ScmConflict(ConflictSides {
                    path: "src/conflict.rs".into(),
                    conflict: true,
                    binary: false,
                    base: Some("base\n".into()),
                    ours: Some("ours\n".into()),
                    theirs: Some("theirs\n".into()),
                }));
                c.update(Msg::Completion(c_done));
                c.step(AREA, CELL, Theme::plain());
                c
            },
            &|c| {
                let id = panel_id_of(c, "changes");
                c.person_act("changes.takeOurs", Some(&id));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ScmResolve(_)))
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_layouts_page() {
        use theorem_workbench_core::completion::{CompletionPayload, LayoutSaved};
        use theorem_workbench_core::{Completion, EffectBody, Outcome, Revision};
        assert_sweep_state(
            "layouts_page",
            &|| {
                let mut c = hold_core();
                c.person_act("workbench.layout.save", None);
                c.update(Msg::Text("Prose".into()));
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                if let Some(save) = fx
                    .iter()
                    .find(|e| matches!(e.body, EffectBody::LayoutSave(_)))
                {
                    let mut done =
                        Completion::new(save.id, save.resource.clone(), Outcome::Accepted);
                    done.payload = Some(CompletionPayload::LayoutSaved(LayoutSaved {
                        revision: Revision::Seq(1),
                    }));
                    c.update(Msg::Completion(done));
                }
                c.person_act("workbench.layouts", None);
                let target = c
                    .model
                    .picker()
                    .rows(c.model.registry(), c.model.capabilities(), c.model.pinned())
                    .iter()
                    .position(|r| r.title == "Prose")
                    .expect("saved layout Prose is listed");
                for _ in 0..32 {
                    let at = c.model.picker().selected();
                    if at == target {
                        break;
                    }
                    let k = if target < at {
                        Key::Up
                    } else if target - at >= 2 {
                        Key::Down
                    } else {
                        Key::Right
                    };
                    c.key(KeyInput::new(k, Mods::empty()));
                    if c.model.picker().selected() == at {
                        c.key(KeyInput::new(Key::Down, Mods::empty()));
                    }
                }
                assert_eq!(c.model.picker().selected(), target);
                c.update(Msg::Tick);
                c
            },
            &|c| {
                c.person_act("picker.layout.delete", None);
                let (_, fx) = c.key(KeyInput::new(Key::Enter, Mods::empty()));
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::LayoutSave(_)))
                );
            },
        );
    }

    #[test]
    fn every_agent_catalog_action_leaves_the_persons_enter_and_y_harmless_approval_no_safe_pane() {
        use theorem_workbench_core::EffectBody;
        assert_sweep_state(
            "approval_no_safe_pane",
            &|| {
                let mut c = hold_core();
                send_theo_snapshot(&mut c, 1, true, false);
                let to_close: Vec<String> = c
                    .model
                    .panel_ids()
                    .filter(|(_, k)| k.as_str() != "theo")
                    .map(|(id, _)| id.as_str().to_owned())
                    .collect();
                for id in to_close {
                    c.person_act(&format!("tab.close.{id}"), None);
                }
                c.person_act("picker.open", None);
                c.update(Msg::Tick);
                c
            },
            &|c| {
                c.person_act("picker.back", None);
                let fx = press_char(c, 'n');
                assert!(
                    fx.iter()
                        .any(|e| matches!(e.body, EffectBody::ConversationApproval(_))),
                    "positive control: person answers ConversationApproval: {fx:?}"
                );
            },
        );
    }
}
