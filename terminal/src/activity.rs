//! Ratatui presentation for Activity. Layout also supplies the browser's semantic overlay.
use super::*;
use ratatui::widgets::Padding;
use serde::Serialize;

const MIN_SPLIT_COLUMNS: u16 = 80;

#[derive(Deserialize)]
struct ActivityRow {
    key: String,
    label: String,
    state: String,
    excerpt: Option<String>,
    selected: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Drawer {
    rows: Vec<ActivityRow>,
    selected: Option<Selected>,
    all_work: bool,
    right: bool,
    expanded: bool,
    side_allowed: bool,
    loading: bool,
    gaps: Vec<String>,
    notice: Option<String>,
    compact_summary: Option<String>,
    identity: Option<Identity>,
}

#[derive(Deserialize)]
struct Identity {
    name: String,
    label: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Selected {
    label: String,
    source: String,
    detail: Option<String>,
    message: Option<String>,
    can_move_up: bool,
    can_move_down: bool,
}

#[derive(Serialize, Default)]
struct Bounds {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Control {
    action: String,
    label: String,
    group: &'static str,
    row_key: Option<String>,
    pressed: Option<bool>,
    expanded: Option<bool>,
    disabled: bool,
    bounds: Bounds,
}

#[derive(Serialize, Default)]
struct ActivityLayout {
    index: Bounds,
    work: Bounds,
    controls: Vec<Control>,
    #[serde(rename = "compactHeight")]
    compact_height: Option<u16>,
}

struct Paint<'a, 'b> {
    frame: &'a mut Frame<'b>,
    cell: (f32, f32),
    theme: Palette,
    layout: ActivityLayout,
}

impl Paint<'_, '_> {
    fn bounds(&self, rect: Rect) -> Bounds {
        let (w, h) = self.cell;
        Bounds {
            x: f32::from(rect.x) * w,
            y: f32::from(rect.y) * h,
            width: f32::from(rect.width) * w,
            height: f32::from(rect.height) * h,
        }
    }

    fn text(&mut self, rect: Rect, text: &str, color: Color, bg: Color) {
        self.frame.render_widget(
            Paragraph::new(escaped(text)).style(Style::default().fg(color).bg(bg)),
            rect,
        );
    }

    fn control(&mut self, rect: Rect, text: &str, control: Control) {
        let theme = self.theme;
        let foreground = if control.disabled {
            theme.disabled
        } else if control.pressed == Some(true) {
            theme.accent
        } else {
            theme.ink
        };
        // One ground for the whole drawer: a control is told by its brackets and ink, not a band.
        self.text(rect, text, foreground, theme.bg);
        if rect.width > 0 && rect.height > 0 {
            self.layout.controls.push(Control {
                bounds: self.bounds(rect),
                ..control
            });
        }
    }
}

fn control(action: &str, label: &str, group: &'static str) -> Control {
    Control {
        action: action.into(),
        label: label.into(),
        group,
        row_key: None,
        pressed: None,
        expanded: None,
        disabled: false,
        bounds: Bounds::default(),
    }
}

fn draw_header(paint: &mut Paint<'_, '_>, rect: Rect, drawer: &Drawer) {
    let [top, scope] = Layout::vertical([Constraint::Length(1), Constraint::Length(1)]).areas(rect);
    let [title, dock, expand, close] = Layout::horizontal([
        Constraint::Fill(1),
        Constraint::Length(if drawer.expanded { 0 } else { 10 }),
        Constraint::Length(10),
        Constraint::Length(7),
    ])
    .areas(top);
    let theme = paint.theme;
    paint.text(title, " Agent activity", theme.heading, theme.bg);
    if !drawer.expanded {
        let label = if drawer.right {
            "Show at the bottom"
        } else if drawer.side_allowed {
            "Show on the right"
        } else {
            "Too narrow to show on the right"
        };
        paint.control(
            dock,
            if drawer.right {
                " [Bottom]"
            } else {
                " [Right]"
            },
            Control {
                disabled: !drawer.right && !drawer.side_allowed,
                ..control("placement", label, "header")
            },
        );
    }
    paint.control(
        expand,
        if drawer.expanded {
            " [Restore]"
        } else {
            " [Expand]"
        },
        control(
            "expand",
            if drawer.expanded {
                "Restore drawer"
            } else {
                "Expand to full workspace"
            },
            "header",
        ),
    );
    paint.control(
        close,
        " [×]",
        control("close", "Close agent activity", "header"),
    );
    let [project, all, remainder] = Layout::horizontal([
        Constraint::Length(14),
        Constraint::Length(10),
        Constraint::Fill(1),
    ])
    .areas(scope);
    paint.control(
        project,
        " This project ",
        Control {
            pressed: Some(!drawer.all_work),
            ..control("project", "This project", "header")
        },
    );
    paint.control(
        all,
        " All work ",
        Control {
            pressed: Some(drawer.all_work),
            ..control("all", "All work", "header")
        },
    );
    if let Some(identity) = &drawer.identity {
        paint.control(
            remainder,
            &format!(" [{}]", identity.name),
            control("profile", &identity.label, "header"),
        );
    } else {
        paint.text(remainder, "", theme.ink, theme.bg);
    }
}

fn draw_index(paint: &mut Paint<'_, '_>, rect: Rect, drawer: &Drawer, scroll: usize) -> usize {
    let theme = paint.theme;
    // No outline: the title row and a one-cell inset keep the inner area a border gave.
    let block = Block::new()
        .title(Line::styled(" Work ", Style::new().fg(theme.muted)))
        .padding(Padding::new(1, 1, 0, 1))
        .style(Style::new().bg(theme.bg));
    let area = block.inner(rect);
    paint.frame.render_widget(block, rect);
    if drawer.rows.is_empty() {
        paint.text(
            area,
            if drawer.loading {
                " Reading work…"
            } else {
                " Nothing working here now."
            },
            theme.muted,
            theme.bg,
        );
        return 0;
    }

    let capacity = (area.height as usize / 3).max(1);
    let scroll = scroll.min(drawer.rows.len().saturating_sub(capacity));
    for (index, row) in drawer.rows.iter().skip(scroll).take(capacity).enumerate() {
        let y = area.y.saturating_add(index as u16 * 3);
        let row_rect = Rect::new(
            area.x,
            y,
            area.width,
            3.min(area.bottom().saturating_sub(y)),
        );
        let [name, action] =
            Layout::horizontal([Constraint::Fill(1), Constraint::Length(area.width.min(10))])
                .areas(row_rect);
        // The selected row is told by its › and accent ink, on the same ground as the rest.
        let ground = theme.bg;
        let mut lines = vec![
            Line::styled(
                format!(
                    "{} {}",
                    if row.selected { "›" } else { " " },
                    escaped(&row.label)
                ),
                Style::new().fg(if row.selected {
                    theme.accent
                } else {
                    theme.ink
                }),
            ),
            Line::styled(
                format!("  {}", escaped(&row.state)),
                Style::new().fg(theme.muted),
            ),
        ];
        if let Some(excerpt) = &row.excerpt {
            lines.push(Line::styled(
                format!("  {}", escaped(excerpt)),
                Style::new().fg(theme.muted),
            ));
        }
        paint
            .frame
            .render_widget(Paragraph::new(lines).style(Style::new().bg(ground)), name);
        paint.control(
            action,
            " Open work ",
            control("open", &format!("Open work: {}", row.label), "index"),
        );
        if let Some(open) = paint
            .layout
            .controls
            .last_mut()
            .filter(|open| open.action == "open")
        {
            open.row_key = Some(row.key.clone());
        }
        paint.layout.controls.push(Control {
            bounds: paint.bounds(name),
            row_key: Some(row.key.clone()),
            pressed: Some(row.selected),
            ..control("select", &format!("{} {}", row.label, row.state), "index")
        });
    }
    scroll
}

fn draw_work(paint: &mut Paint<'_, '_>, rect: Rect, selected: Option<&Selected>) {
    let theme = paint.theme;
    let block = Block::new()
        .padding(Padding::uniform(1))
        .style(Style::new().bg(theme.bg));
    let area = block.inner(rect);
    paint.frame.render_widget(block, rect);
    let Some(selected) = selected else {
        paint.text(area, " Choose work from the list.", theme.muted, theme.bg);
        return;
    };
    let [title, source, detail, actions, work] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Length(u16::from(selected.detail.is_some())),
        Constraint::Length(1),
        Constraint::Fill(1),
    ])
    .areas(area);
    paint.text(
        title,
        &format!(" {}", selected.label),
        theme.heading,
        theme.bg,
    );
    paint.text(
        source,
        &format!(" {}", selected.source),
        theme.muted,
        theme.bg,
    );
    if let Some(label) = &selected.detail {
        paint.text(detail, &format!(" {label}"), theme.muted, theme.bg);
    }
    let [open, up, down, remove, rest] = Layout::horizontal([
        Constraint::Length(12),
        Constraint::Length(5),
        Constraint::Length(5),
        Constraint::Length(12),
        Constraint::Fill(1),
    ])
    .areas(actions);
    paint.control(
        open,
        " [Open work]",
        control("open-selected", "Open work", "work"),
    );
    paint.control(
        up,
        " [↑] ",
        Control {
            disabled: !selected.can_move_up,
            ..control("up", "Move up", "work")
        },
    );
    paint.control(
        down,
        " [↓] ",
        Control {
            disabled: !selected.can_move_down,
            ..control("down", "Move down", "work")
        },
    );
    paint.control(
        remove,
        " [Remove]",
        control("remove", "Remove from view", "work"),
    );
    paint.text(rest, "", theme.ink, theme.bg);
    paint.layout.work = paint.bounds(work);
    if let Some(message) = &selected.message {
        paint.text(work, &format!(" {message}"), theme.muted, theme.bg);
    }
}

fn draw_footer(paint: &mut Paint<'_, '_>, rect: Rect, drawer: &Drawer, expanded: bool) {
    let title = "What this view cannot see";
    let theme = paint.theme;
    let [notice, label, body] = Layout::vertical([
        Constraint::Length(u16::from(drawer.notice.is_some())),
        Constraint::Length(1),
        Constraint::Fill(1),
    ])
    .areas(rect);
    if let Some(message) = &drawer.notice {
        paint.text(notice, message, theme.warning, theme.bg);
    }
    paint.control(
        label,
        &format!(" {} {title}", if expanded { "▾" } else { "▸" }),
        Control {
            expanded: Some(expanded),
            ..control("visibility", title, "footer")
        },
    );
    if expanded {
        let lines = drawer
            .gaps
            .iter()
            .map(|gap| Line::raw(format!(" · {}", escaped(gap))))
            .collect::<Vec<_>>();
        paint.frame.render_widget(
            Paragraph::new(lines)
                .wrap(Wrap { trim: true })
                .style(Style::new().fg(theme.muted).bg(theme.bg)),
            body,
        );
    }
}

#[derive(Default)]
struct Activity {
    drawer: Option<Drawer>,
    last_frame: Option<(Rect, Palette)>,
    layout: ActivityLayout,
    layout_callback: Option<js_sys::Function>,
    published: String,
    cell: (f32, f32),
    scroll: usize,
    visibility: bool,
}

impl Drawn for Activity {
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
        let theme = palette();
        if let Some(drawer) = &self.drawer {
            // The page lifts the drawer with a shadow, so the outer edge is a one-cell inset
            // rather than a drawn outline. The inset keeps the same inner area a border did.
            let block = Block::new()
                .padding(Padding::uniform(1))
                .style(Style::new().bg(theme.bg).fg(theme.ink));
            let inner = block.inner(area);
            frame.render_widget(block, area);
            if let Some(summary) = &drawer.compact_summary {
                let notice_height = if drawer.notice.is_some() { 2 } else { 0 };
                let [header, index, notice] = Layout::vertical([
                    Constraint::Length(1),
                    Constraint::Fill(1),
                    Constraint::Length(notice_height),
                ])
                .areas(inner);
                let [toggle, show_all] =
                    Layout::horizontal([Constraint::Fill(1), Constraint::Length(12)]).areas(header);
                let mut paint = Paint {
                    frame,
                    cell: self.cell,
                    theme,
                    layout: ActivityLayout::default(),
                };
                paint.layout.compact_height = Some(
                    notice_height
                        + if self.visibility {
                            5 + 3 * drawer.rows.len().min(5) as u16
                        } else {
                            3
                        },
                );
                paint.control(
                    toggle,
                    &format!(" {} {summary}", if self.visibility { "▾" } else { "▸" }),
                    Control {
                        expanded: Some(self.visibility),
                        ..control("visibility", summary, "header")
                    },
                );
                paint.control(
                    show_all,
                    " [Show all]",
                    control("show-all", "Show all", "header"),
                );
                if self.visibility && index.height > 2 {
                    paint.layout.index = paint.bounds(index);
                    self.scroll = draw_index(&mut paint, index, drawer, self.scroll);
                }
                if let Some(message) = &drawer.notice {
                    paint.frame.render_widget(
                        Paragraph::new(escaped(message))
                            .wrap(Wrap { trim: true })
                            .style(Style::new().fg(theme.warning).bg(theme.bg)),
                        notice,
                    );
                }
                self.layout = paint.layout;
                return;
            }
            let footer_rows = if self.visibility {
                drawer
                    .gaps
                    .iter()
                    .map(|gap| {
                        let width = usize::from(inner.width).max(1);
                        (gap.chars().count() + 3).div_ceil(width)
                    })
                    .sum::<usize>()
                    .min(usize::from(inner.height) / 3) as u16
            } else {
                0
            };
            let [header, body, footer] = Layout::vertical([
                Constraint::Length(2),
                Constraint::Fill(1),
                Constraint::Length(1 + footer_rows + u16::from(drawer.notice.is_some())),
            ])
            .areas(inner);
            let stacked = drawer.right || area.width < MIN_SPLIT_COLUMNS;
            let [index, work] = if stacked {
                Layout::vertical([Constraint::Percentage(40), Constraint::Percentage(60)])
                    .areas(body)
            } else {
                Layout::horizontal([
                    Constraint::Length(39.min(body.width / 2)),
                    Constraint::Fill(1),
                ])
                .areas(body)
            };
            let mut paint = Paint {
                frame,
                cell: self.cell,
                theme,
                layout: ActivityLayout::default(),
            };
            paint.layout.index = paint.bounds(index);
            draw_header(&mut paint, header, drawer);
            self.scroll = draw_index(&mut paint, index, drawer, self.scroll);
            draw_work(&mut paint, work, drawer.selected.as_ref());
            draw_footer(&mut paint, footer, drawer, self.visibility);
            self.layout = paint.layout;
            return;
        }
    }

    fn drawn(&mut self) {
        let Some(callback) = &self.layout_callback else {
            return;
        };
        if let Ok(json) = serde_json::to_string(&self.layout) {
            if json != self.published {
                self.published = json;
                let _ = callback.call1(&JsValue::NULL, &JsValue::from_str(&self.published));
            }
        }
    }
}

#[wasm_bindgen]
pub struct ActivityHandle {
    _frames: Rc<FrameLoop>,
    activity: Rc<RefCell<Activity>>,
}

#[wasm_bindgen]
impl ActivityHandle {
    pub fn set_drawer(&self, json: &str) -> Result<(), JsValue> {
        let drawer: Drawer =
            serde_json::from_str(json).map_err(|error| JsValue::from_str(&error.to_string()))?;
        let mut activity = self.activity.borrow_mut();
        if activity
            .drawer
            .as_ref()
            .is_some_and(|before| before.all_work != drawer.all_work)
        {
            activity.scroll = 0;
        }
        activity.drawer = Some(drawer);
        activity.repaint();
        Ok(())
    }

    pub fn on_layout(&self, callback: js_sys::Function) {
        let mut activity = self.activity.borrow_mut();
        activity.layout_callback = Some(callback);
        activity.published.clear();
        activity.repaint();
    }

    pub fn scroll_index(&self, rows: i32) {
        let mut activity = self.activity.borrow_mut();
        let current = activity.scroll;
        activity.scroll = current.saturating_add_signed(rows as isize);
        activity.repaint();
    }

    pub fn toggle_visibility(&self) {
        let mut activity = self.activity.borrow_mut();
        activity.visibility = !activity.visibility;
        activity.repaint();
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
