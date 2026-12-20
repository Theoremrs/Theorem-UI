//! The workspace's bar, drawn as a row of the terminal: the way back to the conversation, the work
//! the workspace opened onto (its mark, its command, what kind of record it is) and its few
//! controls, on the workbench's ground with no band or rule under it (owner, 2026-12-16: the chrome is the
//! terminal's own). The page lays a semantic button over each control's cells.
use super::activity::{Bounds, Control, cells, control, mark};
use super::*;
use serde::Serialize;

#[derive(Deserialize)]
struct Tool {
    action: String,
    /// What the bar shows, without its brackets.
    text: String,
    /// The accessible name.
    label: String,
    #[serde(default)]
    pressed: Option<bool>,
    #[serde(default)]
    expanded: Option<bool>,
}

#[derive(Deserialize)]
struct Spec {
    back: Tool,
    /// The work's state as a mark (`activity::mark`); the page's accessible text carries the words.
    tone: String,
    title: String,
    /// What kind of record it is, quiet after the title: "live session", "exit 101", "read-only".
    #[serde(default)]
    detail: String,
    tools: Vec<Tool>,
}

#[derive(Serialize, Default)]
struct BarLayout {
    controls: Vec<Control>,
}

fn tool_control(tool: &Tool) -> Control {
    Control {
        pressed: tool.pressed,
        expanded: tool.expanded,
        ..control(&tool.action, &tool.label, "bar")
    }
}

/// Draws `spec` across the first row of `area` and returns its controls, placed for cells `cell`
/// CSS pixels wide and high.
fn paint(
    spec: &Spec,
    theme: &Palette,
    area: Rect,
    buf: &mut Buffer,
    cell: (f32, f32),
) -> Vec<Control> {
    // The workbench's own ground, the one its pane strips sit on, so the bar reads as its first row.
    let ground = Style::new().bg(theme.bg).fg(theme.ink);
    buf.set_style(area, ground);
    if area.is_empty() {
        return Vec::new();
    }
    let row = Rect::new(area.x, area.y, area.width, 1);
    let back = format!(" ‹ {} ", escaped(&spec.back.text));
    let tools: Vec<String> = spec
        .tools
        .iter()
        .map(|tool| format!(" [{}]", escaped(&tool.text)))
        .collect();
    let areas = Layout::horizontal(
        [
            Constraint::Length(cells(&back)),
            Constraint::Length(1),
            Constraint::Fill(1),
        ]
        .into_iter()
        .chain(tools.iter().map(|text| Constraint::Length(cells(text))))
        .chain([Constraint::Length(1)]),
    )
    .split(row);
    let mut controls = Vec::new();
    let mut place = |rect: Rect, text: &str, tool: &Tool, buf: &mut Buffer| {
        let ink = if tool.pressed == Some(true) {
            theme.accent
        } else {
            theme.ink
        };
        Paragraph::new(text.to_owned())
            .style(ground.fg(ink))
            .render(rect, buf);
        if !rect.is_empty() {
            controls.push(Control {
                bounds: Bounds::of(rect, cell),
                ..tool_control(tool)
            });
        }
    };
    place(areas[0], &back, &spec.back, buf);
    // The one rule in the bar: the separator the panes below are split by.
    Paragraph::new("│")
        .style(ground.fg(theme.line))
        .render(areas[1], buf);
    let mut title = vec![
        Span::raw(" "),
        mark(theme, &spec.tone),
        Span::styled(
            format!(" {}", escaped(&spec.title)),
            Style::new().fg(theme.bright).add_modifier(Modifier::BOLD),
        ),
    ];
    if !spec.detail.is_empty() {
        title.push(Span::styled(
            format!("  {}", escaped(&spec.detail)),
            Style::new().fg(theme.muted),
        ));
    }
    Paragraph::new(Line::from(title))
        .style(ground)
        .render(areas[2], buf);
    for ((tool, text), rect) in spec.tools.iter().zip(&tools).zip(areas.iter().skip(3)) {
        place(*rect, text, tool, buf);
    }
    controls
}

#[derive(Default)]
struct Bar {
    spec: Option<Spec>,
    last_frame: Option<(Rect, Palette)>,
    layout: BarLayout,
    layout_callback: Option<js_sys::Function>,
    published: String,
    cell: (f32, f32),
}

impl Drawn for Bar {
    fn set_cell(&mut self, cell: (f32, f32)) {
        if self.cell != cell {
            self.cell = cell;
            self.repaint();
        }
    }

    fn wants_frame(&mut self, area: Rect) -> bool {
        let frame = (area, palette());
        if self.last_frame == Some(frame) {
            return false;
        }
        self.last_frame = Some(frame);
        true
    }

    fn repaint(&mut self) {
        self.last_frame = None;
    }

    fn draw(&mut self, frame: &mut Frame) {
        let area = frame.area();
        let Some(spec) = &self.spec else {
            return;
        };
        self.layout.controls = paint(spec, &palette(), area, frame.buffer_mut(), self.cell);
    }

    fn drawn(&mut self) {
        let Some(callback) = &self.layout_callback else {
            return;
        };
        if let Ok(json) = serde_json::to_string(&self.layout)
            && json != self.published
        {
            self.published = json;
            let _ = callback.call1(&JsValue::NULL, &JsValue::from_str(&self.published));
        }
    }
}

#[wasm_bindgen]
pub struct BarHandle {
    _frames: Rc<FrameLoop>,
    bar: Rc<RefCell<Bar>>,
}

#[wasm_bindgen]
impl BarHandle {
    pub fn set_bar(&self, json: &str) -> Result<(), JsValue> {
        let spec: Spec =
            serde_json::from_str(json).map_err(|error| JsValue::from_str(&error.to_string()))?;
        let mut bar = self.bar.borrow_mut();
        bar.spec = Some(spec);
        bar.repaint();
        Ok(())
    }

    pub fn on_layout(&self, callback: js_sys::Function) {
        let mut bar = self.bar.borrow_mut();
        bar.layout_callback = Some(callback);
        bar.published.clear();
        bar.repaint();
    }
}

#[wasm_bindgen]
pub fn mount_bar(parent_id: &str) -> Result<BarHandle, JsValue> {
    let screen = Screen::new(parent_id)?;
    let bar = Rc::new(RefCell::new(Bar::default()));
    Ok(BarHandle {
        _frames: run_frames(screen, bar.clone()),
        bar,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> Spec {
        serde_json::from_value(serde_json::json!({
            "back": {"action": "return", "text": "Conversation", "label": "Return to conversation"},
            "tone": "active",
            "title": "❯ bun test src/tiles",
            "detail": "live session",
            "tools": [
                {"action": "copy", "text": "Copy", "label": "Copy command and output"},
                {"action": "beside", "text": "Open beside", "label": "Open beside", "pressed": true},
                {"action": "find", "text": "Find work", "label": "Find work", "expanded": false},
            ],
        }))
        .unwrap()
    }

    fn row(buf: &Buffer) -> String {
        (0..buf.area.width).map(|x| buf[(x, 0)].symbol()).collect()
    }

    #[test]
    fn the_bar_is_one_row_of_the_workbench_ground_with_its_controls_in_brackets() {
        let theme = palette();
        let area = Rect::new(0, 0, 100, 1);
        let mut buf = Buffer::empty(area);
        let controls = paint(&spec(), &theme, area, &mut buf, (8.0, 18.0));
        let text = row(&buf);
        assert!(
            text.starts_with(" ‹ Conversation │ ● ❯ bun test src/tiles  live session"),
            "{text}"
        );
        assert!(
            text.ends_with(" [Copy] [Open beside] [Find work] "),
            "{text}"
        );
        // One ground: no cell carries a band of its own.
        assert!(buf.content().iter().all(|c| c.bg == theme.bg));
        // The state is a mark, sage when the work is live; the separator is the line colour.
        let dot = (0..100).find(|&x| buf[(x, 0)].symbol() == "●").unwrap();
        assert_eq!(buf[(dot, 0)].fg, theme.sage);
        let rule = (0..100).find(|&x| buf[(x, 0)].symbol() == "│").unwrap();
        assert_eq!(buf[(rule, 0)].fg, theme.line);
        // Every control is published where it is drawn, in pixels.
        let actions: Vec<&str> = controls.iter().map(|c| c.action.as_str()).collect();
        assert_eq!(actions, ["return", "copy", "beside", "find"]);
        assert_eq!(controls[0].bounds.x, 0.0);
        assert_eq!(controls[0].bounds.width, 8.0 * 16.0);
        assert_eq!(controls[0].bounds.height, 18.0);
        assert_eq!(controls[2].pressed, Some(true));
        assert_eq!(controls[3].expanded, Some(false));
        // A pressed control is told by its ink.
        let open = text
            .find("[Open")
            .map(|at| text[..at].chars().count())
            .unwrap();
        assert_eq!(buf[(u16::try_from(open).unwrap(), 0)].fg, theme.accent);
    }

    #[test]
    fn a_narrow_bar_cuts_the_title_and_keeps_every_control() {
        let area = Rect::new(0, 0, 60, 1);
        let mut buf = Buffer::empty(area);
        let controls = paint(&spec(), &palette(), area, &mut buf, (8.0, 18.0));
        let text = row(&buf);
        assert!(
            text.ends_with(" [Copy] [Open beside] [Find work] "),
            "{text}"
        );
        assert!(text.starts_with(" ‹ Conversation │ ● ❯ bun"), "{text}");
        assert_eq!(controls.len(), 4);
    }
}
