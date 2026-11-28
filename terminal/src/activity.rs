//! The compact activity preview draws observations on the shared terminal screen.
use super::*;

#[derive(Deserialize)]
struct ActivityRow {
    label: String,
    state: String,
    excerpt: Option<String>,
    selected: bool,
}

#[derive(Default)]
struct Activity {
    rows: Vec<ActivityRow>,
    last_frame: Option<(Rect, Palette)>,
}

impl Drawn for Activity {
    fn set_cell(&mut self, _: (f32, f32)) {}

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
        let colors = palette();
        for (index, row) in self.rows.iter().enumerate() {
            let start = area.height as usize * index / self.rows.len();
            let end = area.height as usize * (index + 1) / self.rows.len();
            let rect = Rect::new(
                area.x,
                area.y + start as u16,
                area.width,
                (end - start) as u16,
            );
            let mut lines = vec![
                Line::styled(
                    escaped(&row.label),
                    Style::default().fg(colors.ink).add_modifier(Modifier::BOLD),
                ),
                Line::styled(escaped(&row.state), Style::default().fg(colors.muted)),
            ];
            if let Some(excerpt) = &row.excerpt {
                lines.push(Line::styled(
                    escaped(excerpt),
                    Style::default().fg(colors.muted),
                ));
            }
            let text = Paragraph::new(lines).style(Style::default().bg(if row.selected {
                colors.raised
            } else {
                colors.bg
            }));
            frame.render_widget(text, rect);
        }
    }
}

/// Observational preview. It has no input, program, or terminal-session binding.
#[wasm_bindgen]
pub struct ActivityHandle {
    _frames: Rc<FrameLoop>,
    activity: Rc<RefCell<Activity>>,
}

#[wasm_bindgen]
impl ActivityHandle {
    pub fn set_rows(&self, json: &str) -> Result<(), JsValue> {
        let rows =
            serde_json::from_str(json).map_err(|error| JsValue::from_str(&error.to_string()))?;
        let mut activity = self.activity.borrow_mut();
        activity.rows = rows;
        activity.repaint();
        Ok(())
    }
}

#[wasm_bindgen]
pub fn mount_activity(parent_id: &str) -> Result<ActivityHandle, JsValue> {
    let screen = Screen::new(parent_id)?;
    let activity = Rc::new(RefCell::new(Activity::default()));
    Ok(ActivityHandle {
        _frames: run_frames(screen, activity.clone()),
        activity,
    })
}
