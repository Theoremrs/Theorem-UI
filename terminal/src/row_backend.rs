//! Run-length-encoded DOM backend for Ratatui in WebAssembly.
//!
//! Ratzilla's stock `DomBackend` allocates one `<span>` per terminal cell
//! (4,000–10,000 DOM nodes) and updates cells via `set_inner_html` +
//! `set_attribute("style", ...)` on every change. In Firefox/Gecko, that DOM
//! size and HTML/CSS re-parsing stalls keystrokes on full-screen TUIs and
//! amplifies style recalculations across the whole page.
//!
//! `RowDomBackend` keeps the exact `<div id="..._ratzilla_grid"><pre><span>`
//! DOM contract and cell measurement, while coalescing contiguous ASCII cells
//! that share a style into a single cell-locked `<span>` (`width: Nch`),
//! patching only dirty rows on `flush()`, mutating text nodes in place via
//! `Node::set_node_value` (zero HTML parser), and skipping `style` writes when
//! a run's style and width have not changed.

use std::{
    cell::RefCell,
    fmt::Write as _,
    io::{Error as IoError, Result as IoResult},
    rc::Rc,
};

use ratatui::{
    backend::{Backend, ClearType, WindowSize},
    buffer::Cell,
    layout::{Position, Size},
    style::{Color, Modifier},
};
use ratzilla::backend::cell_sized::CellSized;
use unicode_width::UnicodeWidthStr;
use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use web_sys::{Document, Element, Node, Window, window};

const DEFAULT_CELL_SIZE: (f64, f64) = (10.0, 20.0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct RunStyle {
    fg: Color,
    bg: Color,
    modifier: Modifier,
    braille: bool,
}

impl Default for RunStyle {
    fn default() -> Self {
        Self {
            fg: Color::Reset,
            bg: Color::Reset,
            modifier: Modifier::empty(),
            braille: false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct StoredCell {
    symbol: String,
    style: RunStyle,
    /// Display width in terminal columns (1 for ASCII/normal, 2 for wide glyphs).
    width: u16,
    /// True when this cell can be safely merged into a multi-cell ASCII run.
    mergeable: bool,
}

impl Default for StoredCell {
    fn default() -> Self {
        Self {
            symbol: " ".to_owned(),
            style: RunStyle::default(),
            width: 1,
            mergeable: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RowRun {
    text: String,
    style: RunStyle,
    width_ch: u16,
}

struct SpanSlot {
    elem: Element,
    text_node: Option<Node>,
    cached_text: String,
    cached_style: RunStyle,
    cached_width: u16,
}

struct RowDom {
    pre: Element,
    slots: Vec<SpanSlot>,
}

pub(crate) struct RowDomBackend {
    initialized: Rc<RefCell<bool>>,
    grid_id: String,
    grid: Element,
    grid_parent: Element,
    document: Document,
    window: Window,
    size: Size,
    cell_size: (f64, f64),
    cells: Vec<StoredCell>,
    dirty_rows: Vec<bool>,
    rows: Vec<RowDom>,
    cursor_position: Option<Position>,
    _on_resize: Closure<dyn FnMut(web_sys::Event)>,
}

impl RowDomBackend {
    pub(crate) fn new_by_id(parent_id: &str) -> Result<Self, JsValue> {
        let win = window().ok_or_else(|| JsValue::from_str("no window"))?;
        let document = win.document().ok_or_else(|| JsValue::from_str("no document"))?;
        let grid_parent = document
            .get_element_by_id(parent_id)
            .ok_or_else(|| JsValue::from_str("no terminal element"))?;
        let cell_size = Self::measure_cell_size(&document, &grid_parent).unwrap_or(DEFAULT_CELL_SIZE);
        let size = Self::calculate_size(&win, &grid_parent, cell_size);
        let grid_id = format!("{parent_id}_ratzilla_grid");
        let initialized = Rc::new(RefCell::new(false));
        let init_flag = initialized.clone();
        let on_resize = Closure::<dyn FnMut(web_sys::Event)>::new(move |_| {
            init_flag.replace(false);
        });
        win.add_event_listener_with_callback("resize", on_resize.as_ref().unchecked_ref())?;

        let grid = document.create_element("div")?;
        grid.set_attribute("id", &grid_id)?;

        Ok(Self {
            initialized,
            grid_id,
            grid,
            grid_parent,
            document,
            window: win,
            size,
            cell_size,
            cells: Vec::new(),
            dirty_rows: Vec::new(),
            rows: Vec::new(),
            cursor_position: None,
            _on_resize: on_resize,
        })
    }

    fn measure_cell_size(document: &Document, parent: &Element) -> Result<(f64, f64), JsValue> {
        let pre = document.create_element("pre")?;
        pre.set_attribute(
            "style",
            "margin: 0; padding: 0; border: 0; line-height: normal;",
        )?;
        let span = document.create_element("span")?;
        span.set_text_content(Some("\u{2588}"));
        span.set_attribute("style", "display: inline-block; width: 1ch;")?;
        pre.append_child(&span)?;
        parent.append_child(&pre)?;

        let rect = span.get_bounding_client_rect();
        let width = rect.width();
        let height = rect.height();
        let _ = parent.remove_child(&pre);

        if width > 0.0 && height > 0.0 {
            Ok((width, height))
        } else {
            Ok(DEFAULT_CELL_SIZE)
        }
    }

    fn calculate_size(win: &Window, parent: &Element, cell_size: (f64, f64)) -> Size {
        let rect = parent.get_bounding_client_rect();
        let (parent_w, parent_h) = (rect.width(), rect.height());
        let (w, h) = if parent_w > 0.0 && parent_h > 0.0 {
            (parent_w, parent_h)
        } else {
            let ww = win
                .inner_width()
                .ok()
                .and_then(|v| v.as_f64())
                .unwrap_or(800.0);
            let wh = win
                .inner_height()
                .ok()
                .and_then(|v| v.as_f64())
                .unwrap_or(600.0);
            (ww, wh)
        };
        Size::new((w / cell_size.0) as u16, (h / cell_size.1) as u16)
    }

    fn rebuild(&mut self) -> Result<(), JsValue> {
        self.grid_parent.set_text_content(Some(""));
        self.cell_size =
            Self::measure_cell_size(&self.document, &self.grid_parent).unwrap_or(DEFAULT_CELL_SIZE);
        self.size = Self::calculate_size(&self.window, &self.grid_parent, self.cell_size);

        let grid = self.document.create_element("div")?;
        grid.set_attribute("id", &self.grid_id)?;
        let width = usize::from(self.size.width);
        let height = usize::from(self.size.height);

        self.cells = vec![StoredCell::default(); width * height];
        self.dirty_rows = vec![false; height];
        self.rows.clear();
        self.rows.reserve(height);

        let pre_style = format!("height: {}px;", self.cell_size.1);
        let blank_text = " ".repeat(width);
        let blank_style = RunStyle::default();
        let blank_css = format_run_css(blank_style, self.size.width);

        for _ in 0..height {
            let pre = self.document.create_element("pre")?;
            pre.set_attribute("style", &pre_style)?;
            let mut slots = Vec::with_capacity(2);
            if self.size.width > 0 {
                let slot = create_slot(
                    &self.document,
                    &blank_text,
                    blank_style,
                    self.size.width,
                    &blank_css,
                )?;
                pre.append_child(&slot.elem)?;
                slots.push(slot);
            }
            grid.append_child(&pre)?;
            self.rows.push(RowDom { pre, slots });
        }

        self.grid_parent.append_child(&grid)?;
        self.grid = grid;
        Ok(())
    }

    fn flush_row(&mut self, y: usize) -> Result<(), JsValue> {
        let width = usize::from(self.size.width);
        if y >= self.rows.len() || width == 0 {
            return Ok(());
        }
        let start = y * width;
        let runs = coalesce_row(&self.cells[start..start + width]);
        let row = &mut self.rows[y];

        for (idx, run) in runs.iter().enumerate() {
            if let Some(slot) = row.slots.get_mut(idx) {
                if slot.cached_text != run.text {
                    if let Some(node) = &slot.text_node {
                        node.set_node_value(Some(&run.text));
                    } else {
                        slot.elem.set_text_content(Some(&run.text));
                        slot.text_node = slot.elem.first_child();
                    }
                    slot.cached_text.clear();
                    slot.cached_text.push_str(&run.text);
                }
                if slot.cached_style != run.style || slot.cached_width != run.width_ch {
                    let css = format_run_css(run.style, run.width_ch);
                    slot.elem.set_attribute("style", &css)?;
                    slot.cached_style = run.style;
                    slot.cached_width = run.width_ch;
                }
            } else {
                let css = format_run_css(run.style, run.width_ch);
                let slot = create_slot(&self.document, &run.text, run.style, run.width_ch, &css)?;
                row.pre.append_child(&slot.elem)?;
                row.slots.push(slot);
            }
        }

        while row.slots.len() > runs.len() {
            if let Some(extra) = row.slots.pop() {
                let _ = row.pre.remove_child(&extra.elem);
            }
        }
        Ok(())
    }
}

impl Drop for RowDomBackend {
    fn drop(&mut self) {
        let _ = self
            .window
            .remove_event_listener_with_callback("resize", self._on_resize.as_ref().unchecked_ref());
    }
}

impl CellSized for RowDomBackend {
    fn cell_size_px(&self) -> (f32, f32) {
        let dpr = self.window.device_pixel_ratio() as f32;
        (self.cell_size.0 as f32 * dpr, self.cell_size.1 as f32 * dpr)
    }

    fn cell_size_css_px(&self) -> (f32, f32) {
        (self.cell_size.0 as f32, self.cell_size.1 as f32)
    }
}

impl Backend for RowDomBackend {
    type Error = IoError;

    fn draw<'a, I>(&mut self, content: I) -> IoResult<()>
    where
        I: Iterator<Item = (u16, u16, &'a Cell)>,
    {
        if !*self.initialized.borrow() {
            self.initialized.replace(true);
            self.cursor_position = None;
            self.rebuild().map_err(js_io_error)?;
        }

        let width = usize::from(self.size.width);
        let height = usize::from(self.size.height);
        if width == 0 || height == 0 {
            return Ok(());
        }

        for (x, y, cell) in content {
            let ux = usize::from(x);
            let uy = usize::from(y);
            if ux >= width || uy >= height {
                continue;
            }
            let pos = uy * width + ux;
            let sym = cell.symbol();
            let raw_w = sym.width();
            let cell_w = u16::try_from(raw_w).unwrap_or(1);
            let braille = contains_braille(sym);
            let mergeable = is_mergeable_ascii(sym);
            let style = RunStyle {
                fg: cell.fg,
                bg: cell.bg,
                modifier: cell.modifier,
                braille,
            };

            let slot = &mut self.cells[pos];
            if slot.symbol != sym
                || slot.style != style
                || slot.width != cell_w
                || slot.mergeable != mergeable
            {
                slot.symbol.clear();
                slot.symbol.push_str(sym);
                slot.style = style;
                slot.width = cell_w;
                slot.mergeable = mergeable;
                self.dirty_rows[uy] = true;
            }

            // Mirror ratzilla's wide-glyph rule: suppress the trailing cell.
            if sym.len() > 1 && raw_w == 2 && ux + 1 < width {
                let next = &mut self.cells[pos + 1];
                if !next.symbol.is_empty() || next.width != 0 || next.mergeable {
                    next.symbol.clear();
                    next.style = RunStyle::default();
                    next.width = 0;
                    next.mergeable = false;
                    self.dirty_rows[uy] = true;
                }
            }
        }

        Ok(())
    }

    fn flush(&mut self) -> IoResult<()> {
        for y in 0..self.dirty_rows.len() {
            if self.dirty_rows[y] {
                self.dirty_rows[y] = false;
                self.flush_row(y).map_err(js_io_error)?;
            }
        }
        Ok(())
    }

    fn hide_cursor(&mut self) -> IoResult<()> {
        Ok(())
    }

    fn show_cursor(&mut self) -> IoResult<()> {
        Ok(())
    }

    fn get_cursor_position(&mut self) -> IoResult<Position> {
        Ok(self.cursor_position.unwrap_or_default())
    }

    fn set_cursor_position<P: Into<Position>>(&mut self, position: P) -> IoResult<()> {
        self.cursor_position = Some(position.into());
        Ok(())
    }

    fn clear(&mut self) -> IoResult<()> {
        for cell in &mut self.cells {
            *cell = StoredCell::default();
        }
        for dirty in &mut self.dirty_rows {
            *dirty = true;
        }
        Ok(())
    }

    fn clear_region(&mut self, clear_type: ClearType) -> IoResult<()> {
        let width = usize::from(self.size.width);
        let height = usize::from(self.size.height);
        if width == 0 || height == 0 || self.cells.is_empty() {
            return Ok(());
        }
        let cursor = self.cursor_position.unwrap_or_default();
        let cx = usize::from(cursor.x).min(width);
        let cy = usize::from(cursor.y).min(height);
        let clear_range = |cells: &mut [StoredCell], dirty: &mut [bool], start: usize, end: usize| {
            let end = end.min(cells.len());
            if start >= end {
                return;
            }
            for cell in &mut cells[start..end] {
                *cell = StoredCell::default();
            }
            let first_row = start / width;
            let last_row = (end - 1) / width;
            for row in first_row..=last_row.min(dirty.len().saturating_sub(1)) {
                dirty[row] = true;
            }
        };
        match clear_type {
            ClearType::All => self.clear(),
            ClearType::AfterCursor => {
                let start = cy.saturating_mul(width).saturating_add(cx);
                let len = self.cells.len();
                clear_range(&mut self.cells, &mut self.dirty_rows, start, len);
                Ok(())
            }
            ClearType::BeforeCursor => {
                let end = cy
                    .saturating_mul(width)
                    .saturating_add(cx)
                    .saturating_add(1);
                clear_range(&mut self.cells, &mut self.dirty_rows, 0, end);
                Ok(())
            }
            ClearType::CurrentLine => {
                if cy < height {
                    let start = cy * width;
                    clear_range(&mut self.cells, &mut self.dirty_rows, start, start + width);
                }
                Ok(())
            }
            ClearType::UntilNewLine => {
                if cy < height {
                    let start = cy * width + cx;
                    let end = (cy + 1) * width;
                    clear_range(&mut self.cells, &mut self.dirty_rows, start, end);
                }
                Ok(())
            }
        }
    }

    fn size(&self) -> IoResult<Size> {
        Ok(self.size)
    }

    fn window_size(&mut self) -> IoResult<WindowSize> {
        Ok(WindowSize {
            columns_rows: self.size,
            pixels: Size::new(
                (f64::from(self.size.width) * self.cell_size.0) as u16,
                (f64::from(self.size.height) * self.cell_size.1) as u16,
            ),
        })
    }
}

fn create_slot(
    document: &Document,
    text: &str,
    style: RunStyle,
    width_ch: u16,
    css: &str,
) -> Result<SpanSlot, JsValue> {
    let elem = document.create_element("span")?;
    elem.set_text_content(Some(text));
    let text_node = elem.first_child();
    elem.set_attribute("style", css)?;
    Ok(SpanSlot {
        elem,
        text_node,
        cached_text: text.to_owned(),
        cached_style: style,
        cached_width: width_ch,
    })
}

fn is_mergeable_ascii(sym: &str) -> bool {
    let bytes = sym.as_bytes();
    bytes.len() == 1 && (0x20..=0x7E).contains(&bytes[0])
}

fn contains_braille(sym: &str) -> bool {
    sym.chars().any(|c| ('\u{2800}'..='\u{28FF}').contains(&c))
}

fn coalesce_row(cells: &[StoredCell]) -> Vec<RowRun> {
    let mut runs: Vec<RowRun> = Vec::with_capacity(8);
    let mut i = 0;
    while i < cells.len() {
        let cell = &cells[i];
        if cell.symbol.is_empty() && cell.width == 0 {
            i += 1;
            continue;
        }
        if cell.mergeable {
            let style = cell.style;
            let mut text = String::with_capacity(16);
            let mut cols: u16 = 0;
            while i < cells.len() && cells[i].mergeable && cells[i].style == style {
                text.push_str(&cells[i].symbol);
                cols = cols.saturating_add(1);
                i += 1;
            }
            runs.push(RowRun {
                text,
                style,
                width_ch: cols,
            });
        } else {
            let skip_next = cell.symbol.len() > 1 && cell.width == 2;
            runs.push(RowRun {
                text: cell.symbol.clone(),
                style: cell.style,
                width_ch: cell.width,
            });
            i += if skip_next { 2 } else { 1 };
        }
    }
    runs
}

fn format_run_css(style: RunStyle, width_ch: u16) -> String {
    let mut fg = ansi_to_rgb(style.fg);
    let mut bg = ansi_to_rgb(style.bg);
    if style.modifier.contains(Modifier::REVERSED) {
        std::mem::swap(&mut fg, &mut bg);
    }

    let mut out = String::with_capacity(96);
    match fg {
        Some((r, g, b)) => {
            let _ = write!(out, "color:rgb({r},{g},{b});");
        }
        None => out.push_str("color:rgb(255,255,255);"),
    }
    match bg {
        Some((r, g, b)) => {
            let _ = write!(out, "background-color:rgb({r},{g},{b});");
        }
        None => {
            if style.modifier.contains(Modifier::REVERSED) {
                out.push_str("background-color:rgb(255,255,255);");
            } else {
                out.push_str("background-color:transparent;");
            }
        }
    }
    // Emit workbench typography weights directly (matching cell-grid.css) so
    // Gecko Stylo does not need to substring-scan `style*='...'` rules.
    if style.modifier.contains(Modifier::BOLD) {
        out.push_str("font-weight:600;");
    } else if style.modifier.contains(Modifier::DIM) {
        out.push_str("font-weight:400;");
    }
    if style.modifier.contains(Modifier::ITALIC) {
        out.push_str("font-style:italic;");
    }
    if style.modifier.contains(Modifier::UNDERLINED) {
        out.push_str("text-decoration:underline;");
    }
    if style.modifier.contains(Modifier::HIDDEN) {
        out.push_str("visibility:hidden;");
    }
    if style.modifier.contains(Modifier::CROSSED_OUT) {
        out.push_str("text-decoration:line-through;");
    }
    if style.braille {
        out.push_str("font-variant-numeric:tabular-nums;");
    }
    let _ = write!(out, "display:inline-block;width:{width_ch}ch;");
    out
}

fn ansi_to_rgb(color: Color) -> Option<(u8, u8, u8)> {
    let rgb: u32 = match color {
        Color::Reset => return None,
        Color::Rgb(r, g, b) => return Some((r, g, b)),
        Color::Black => 0x000000,
        Color::Red => 0x800000,
        Color::Green => 0x008000,
        Color::Yellow => 0x808000,
        Color::Blue => 0x000080,
        Color::Magenta => 0x800080,
        Color::Cyan => 0x008080,
        Color::Gray => 0xc0c0c0,
        Color::DarkGray => 0x808080,
        Color::LightRed => 0xFF0000,
        Color::LightGreen => 0x00FF00,
        Color::LightYellow => 0xFFFF00,
        Color::LightBlue => 0x0000FF,
        Color::LightMagenta => 0xFF00FF,
        Color::LightCyan => 0x00FFFF,
        Color::White => 0xFFFFFF,
        Color::Indexed(index) => match index {
            0 => 0x000000,
            1 => 0xCD0000,
            2 => 0x00CD00,
            3 => 0xCDCD00,
            4 => 0x0000EE,
            5 => 0xCD00CD,
            6 => 0x00CDCD,
            7 => 0xE5E5E5,
            8 => 0x7F7F7F,
            9 => 0xFF0000,
            10 => 0x00FF00,
            11 => 0xFFFF00,
            12 => 0x5C5CFF,
            13 => 0xFF00FF,
            14 => 0x00FFFF,
            15 => 0xFFFFFF,
            16..=231 => {
                let c = index - 16;
                let r = c / 36;
                let g = (c % 36) / 6;
                let b = c % 6;
                let to_v = |n: u8| if n == 0 { 0u32 } else { 55 + 40 * u32::from(n) };
                (to_v(r) << 16) | (to_v(g) << 8) | to_v(b)
            }
            232..=255 => {
                let gray = 8 + u32::from(index - 232) * 10;
                (gray << 16) | (gray << 8) | gray
            }
        },
    };
    Some((((rgb >> 16) & 0xFF) as u8, ((rgb >> 8) & 0xFF) as u8, (rgb & 0xFF) as u8))
}

fn js_io_error(err: JsValue) -> IoError {
    IoError::other(err.as_string().unwrap_or_else(|| format!("{err:?}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ascii_cell(ch: char, fg: Color) -> StoredCell {
        StoredCell {
            symbol: ch.to_string(),
            style: RunStyle {
                fg,
                ..RunStyle::default()
            },
            width: 1,
            mergeable: true,
        }
    }

    #[test]
    fn coalesces_contiguous_ascii_with_matching_style_into_one_run() {
        let cells: Vec<StoredCell> = "hello world"
            .chars()
            .map(|c| ascii_cell(c, Color::White))
            .collect();
        let runs = coalesce_row(&cells);
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].text, "hello world");
        assert_eq!(runs[0].width_ch, 11);
    }

    #[test]
    fn splits_runs_on_style_change_and_keeps_wide_glyphs_cell_locked() {
        let cells = vec![
            ascii_cell('a', Color::White),
            ascii_cell('b', Color::White),
            StoredCell {
                symbol: "日".to_owned(),
                style: RunStyle {
                    fg: Color::White,
                    ..RunStyle::default()
                },
                width: 2,
                mergeable: false,
            },
            StoredCell {
                symbol: String::new(),
                style: RunStyle::default(),
                width: 0,
                mergeable: false,
            },
            ascii_cell('c', Color::Red),
        ];
        let runs = coalesce_row(&cells);
        assert_eq!(runs.len(), 3);
        assert_eq!((runs[0].text.as_str(), runs[0].width_ch), ("ab", 2));
        assert_eq!((runs[1].text.as_str(), runs[1].width_ch), ("日", 2));
        assert_eq!((runs[2].text.as_str(), runs[2].width_ch), ("c", 1));
    }

    #[test]
    fn css_emits_direct_weights_without_opacity_or_bold_keyword() {
        let bold = format_run_css(
            RunStyle {
                fg: Color::Rgb(10, 20, 30),
                modifier: Modifier::BOLD,
                ..RunStyle::default()
            },
            5,
        );
        assert!(bold.contains("font-weight:600;"));
        assert!(!bold.contains("font-weight: bold"));
        assert!(bold.contains("width:5ch;"));

        let dim = format_run_css(
            RunStyle {
                fg: Color::Rgb(10, 20, 30),
                modifier: Modifier::DIM,
                ..RunStyle::default()
            },
            3,
        );
        assert!(dim.contains("font-weight:400;"));
        assert!(!dim.contains("opacity: 0.5"));
    }
}
