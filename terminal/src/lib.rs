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
    rc::Rc,
};

use ratatui::{
    Frame, Terminal, TerminalOptions, Viewport,
    backend::Backend,
    buffer::Buffer,
    layout::{Constraint, Layout, Position, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Borders, Paragraph, Tabs, Wrap},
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
use theorem_workbench_core::icons::take_icons;
use theorem_workbench_text::visible::visible;
use wasm_bindgen::prelude::*;

mod activity;
mod cabinet;
mod cabinet_panel;
mod cells;
mod command;
pub mod preview;
mod row_backend;
mod workbench;

pub use activity::{ActivityHandle, mount_activity};
pub use cabinet::{CabinetHandle, mount_cabinet};
pub use workbench::{WorkbenchHandle, mount_workbench};

pub(crate) use theorem_workbench_host::palette::Palette;
use theorem_workbench_host::theo::{
    self, Action, BLINK_MS, Open, PROMPT, Session, Token, now, palette, spinner, with_palette,
};

/// Sets every terminal's colours: JSON with terminal-theme.ts's
/// `TerminalTheme` keys, each a `#rrggbb` colour. Each terminal redraws in
/// them at its next frame.
#[wasm_bindgen]
pub fn set_palette(json: &str) -> Result<(), JsValue> {
    let palette =
        serde_json::from_str(json).map_err(|error| JsValue::from_str(&error.to_string()))?;
    theo::set_palette(palette);
    Ok(())
}

/// Columns at the right of the header bar left clear for the page's close button.
const CLOSE_COLUMNS: u16 = 4;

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

/// A key as a session reads it.
fn session_key(event: KeyEvent) -> theo::KeyEvent {
    theo::KeyEvent {
        code: match event.code {
            KeyCode::Char(c) => theo::KeyCode::Char(c),
            KeyCode::Enter => theo::KeyCode::Enter,
            KeyCode::Backspace => theo::KeyCode::Backspace,
            KeyCode::Delete => theo::KeyCode::Delete,
            KeyCode::Left => theo::KeyCode::Left,
            KeyCode::Right => theo::KeyCode::Right,
            KeyCode::Up => theo::KeyCode::Up,
            KeyCode::Down => theo::KeyCode::Down,
            KeyCode::Home => theo::KeyCode::Home,
            KeyCode::End => theo::KeyCode::End,
            KeyCode::PageUp => theo::KeyCode::PageUp,
            KeyCode::PageDown => theo::KeyCode::PageDown,
            KeyCode::Tab => theo::KeyCode::Tab,
            KeyCode::Esc => theo::KeyCode::Esc,
            _ => theo::KeyCode::Other,
        },
        ctrl: event.ctrl,
        alt: event.alt,
        shift: event.shift,
    }
}

/// The terminal's tabs, one session each, and what spans them: focus, the
/// tab bar's click targets and the prompt cursor. A single-session terminal
/// has one tab and draws its header in place of the bar.
struct App {
    tabbed: bool,
    read_only: bool,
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
                None => {
                    let mut session = Session::new(entry.id, visible(&entry.title), tabbed);
                    session.arrows = true;
                    session
                }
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
            .is_some_and(Session::has_references);
        let [header, body, status, references, prompt] = Layout::vertical([
            Constraint::Length(2),
            Constraint::Fill(1),
            Constraint::Length(1),
            Constraint::Length(u16::from(referenced)),
            Constraint::Length(if self.read_only { 0 } else { 3 }),
        ])
        .areas(area);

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

        self.cursor = None;
        self.prompt = prompt;
        let Some(session) = self.sessions.get_mut(self.active) else {
            return;
        };
        session.draw_body(frame.buffer_mut(), body);
        session.draw_status(frame.buffer_mut(), status);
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
                if session.awaits_approval() {
                    spans.push(Span::styled("? ", Style::new().fg(palette().approval)));
                } else if session.is_running() {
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
        let (handled, action) = session.key(session_key(event));
        (handled, action.map(|action| (action, session.id.clone())))
    }

    /// A Command chord, which is only ever the active session's prompt's.
    fn command(&mut self, event: KeyEvent) -> (bool, Option<(Action, String)>) {
        let active = self.active;
        let Some(session) = self.sessions.get_mut(active) else {
            return (false, None);
        };
        let event = session_key(event);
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
            session.scroll(lines);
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
    fn the_classic_terminal_sits_on_the_canvas_and_on_the_panel_ground_without_one() {
        assert_eq!(ground(), palette().bg);
        let mut laddered = palette();
        laddered.canvas = Some(Color::Rgb(0x10, 0x18, 0x20));
        theo::set_palette(laddered);
        assert_eq!(ground(), Color::Rgb(0x10, 0x18, 0x20));
    }
}
