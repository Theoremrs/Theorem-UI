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
    #[serde(default)]
    tone: String,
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
    /// The page asked for the work finder beside or in place of the selected work.
    #[serde(default)]
    finder: bool,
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
    /// The state's mark (`mark`); the page's accessible name carries the words.
    #[serde(default)]
    tone: String,
    source: String,
    message: Option<String>,
    can_move_up: bool,
    can_move_down: bool,
}

#[derive(Serialize, Default)]
pub(super) struct Bounds {
    pub(super) x: f32,
    pub(super) y: f32,
    pub(super) width: f32,
    pub(super) height: f32,
}

impl Bounds {
    /// The CSS pixels `rect`'s cells cover, for cells `cell` wide and high.
    pub(super) fn of(rect: Rect, (w, h): (f32, f32)) -> Self {
        Bounds {
            x: f32::from(rect.x) * w,
            y: f32::from(rect.y) * h,
            width: f32::from(rect.width) * w,
            height: f32::from(rect.height) * h,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Control {
    pub(super) action: String,
    pub(super) label: String,
    pub(super) group: &'static str,
    pub(super) row_key: Option<String>,
    pub(super) pressed: Option<bool>,
    pub(super) expanded: Option<bool>,
    pub(super) disabled: bool,
    pub(super) bounds: Bounds,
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
        Bounds::of(rect, self.cell)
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
        self.text(rect, text, foreground, theme.canvas());
        if rect.width > 0 && rect.height > 0 {
            self.layout.controls.push(Control {
                bounds: self.bounds(rect),
                ..control
            });
        }
    }
}

pub(super) fn control(action: &str, label: &str, group: &'static str) -> Control {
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

/// A state's mark: shape and color both differ, so it reads without color (UI-01). The words
/// stay in the page's accessible names.
pub(super) fn mark(theme: &Palette, tone: &str) -> Span<'static> {
    let (glyph, color) = match tone {
        "active" => ("●", theme.sage),
        "waiting" => ("◐", theme.gold),
        "failed" => ("✕", theme.error),
        "done" => ("✓", theme.muted),
        _ => ("○", theme.muted),
    };
    Span::styled(glyph, Style::new().fg(color))
}

/// The cells a single-line label takes.
pub(super) fn cells(text: &str) -> u16 {
    u16::try_from(Line::raw(text).width()).unwrap_or(u16::MAX)
}

/// The drawer's few controls, as they read and act.
fn header_tools(drawer: &Drawer, finder: bool) -> Vec<(String, Control)> {
    let mut tools: Vec<(String, Control)> = Vec::new();
    if drawer.selected.is_some() && !finder {
        tools.push((
            " [Open]".into(),
            control("open-selected", "Open work", "header"),
        ));
    }
    let count = drawer.rows.len();
    tools.push((
        if count > 0 {
            format!(" [Find work {count}]")
        } else {
            " [Find work]".into()
        },
        Control {
            pressed: Some(finder),
            // With nothing selected the finder is the drawer's only content.
            disabled: drawer.selected.is_none(),
            ..control(
                "finder",
                if finder {
                    "Hide work finder"
                } else {
                    "Find work"
                },
                "header",
            )
        },
    ));
    if !drawer.expanded {
        let label = if drawer.right {
            "Show at the bottom"
        } else if drawer.side_allowed {
            "Show on the right"
        } else {
            "Too narrow to show on the right"
        };
        tools.push((
            if drawer.right {
                " [Bottom]".into()
            } else {
                " [Right]".into()
            },
            Control {
                disabled: !drawer.right && !drawer.side_allowed,
                ..control("placement", label, "header")
            },
        ));
    }
    tools.push((
        if drawer.expanded {
            " [Restore]".into()
        } else {
            " [Expand]".into()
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
    ));
    tools.push((
        " [×]".into(),
        control("close", "Close agent activity", "header"),
    ));
    tools
}

/// The selected work's mark, name and source; with nothing selected, what to do.
fn header_title(theme: &Palette, drawer: &Drawer) -> Line<'static> {
    match &drawer.selected {
        Some(selected) => Line::from(vec![
            Span::raw(" "),
            mark(theme, &selected.tone),
            Span::styled(
                format!(" {}", escaped(&selected.label)),
                Style::new().fg(theme.heading),
            ),
            Span::styled(
                format!("  · {}", escaped(&selected.source)),
                Style::new().fg(theme.muted),
            ),
        ]),
        None => Line::styled(
            if drawer.rows.is_empty() {
                " Work"
            } else {
                " Select work"
            },
            Style::new().fg(theme.heading),
        ),
    }
}

/// The header's rows: one, or two when the title and the controls do not fit beside each other
/// (a right drawer), so the work's name is never cut to make room for its controls.
fn header_rows(theme: &Palette, drawer: &Drawer, finder: bool, width: u16) -> u16 {
    let tools: u16 = header_tools(drawer, finder)
        .iter()
        .map(|(text, _)| cells(text))
        .sum();
    let title = u16::try_from(header_title(theme, drawer).width()).unwrap_or(u16::MAX);
    if title.saturating_add(tools) > width {
        2
    } else {
        1
    }
}

/// The selected work's name on the left, the drawer's few controls on the right, or below it when
/// they do not fit. No title of its own and no scope row: the work is the heading (DR-02).
fn draw_header(paint: &mut Paint<'_, '_>, rect: Rect, drawer: &Drawer, finder: bool) {
    let theme = paint.theme;
    let tools = header_tools(drawer, finder);
    let [title_row, tools_row] = if rect.height > 1 {
        Layout::vertical([Constraint::Length(1), Constraint::Length(1)]).areas(rect)
    } else {
        [rect, rect]
    };
    let areas = Layout::horizontal(
        std::iter::once(Constraint::Fill(1)).chain(
            tools
                .iter()
                .map(|(text, _)| Constraint::Length(cells(text))),
        ),
    )
    .split(tools_row);
    paint.frame.render_widget(
        Paragraph::new(header_title(&theme, drawer)).style(Style::new().bg(theme.canvas())),
        if rect.height > 1 { title_row } else { areas[0] },
    );
    for ((text, part), area) in tools.into_iter().zip(areas.iter().skip(1)) {
        paint.control(*area, &text, part);
    }
}

fn draw_index(paint: &mut Paint<'_, '_>, area: Rect, drawer: &Drawer, scroll: usize) -> usize {
    let theme = paint.theme;
    if drawer.rows.is_empty() {
        paint.text(
            area,
            if drawer.loading {
                " Reading work…"
            } else {
                " Nothing working here now."
            },
            theme.muted,
            theme.canvas(),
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
        let mut lines = vec![Line::from(vec![
            Span::raw(if row.selected { "› " } else { "  " }),
            mark(&theme, &row.tone),
            Span::styled(
                format!(" {}", escaped(&row.label)),
                Style::new().fg(if row.selected {
                    theme.accent
                } else {
                    theme.ink
                }),
            ),
        ])];
        if let Some(excerpt) = &row.excerpt {
            lines.push(Line::styled(
                format!("    {}", escaped(excerpt)),
                Style::new().fg(theme.muted),
            ));
        }
        // The selected row is told by its › and accent ink, on the same ground as the rest.
        paint.frame.render_widget(
            Paragraph::new(lines).style(Style::new().bg(theme.canvas())),
            name,
        );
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

/// The selected work owns its area: the page mounts the owner's surface over these cells.
fn draw_work(paint: &mut Paint<'_, '_>, rect: Rect, selected: &Selected) {
    let theme = paint.theme;
    paint.layout.work = paint.bounds(rect);
    if let Some(message) = &selected.message {
        paint.text(rect, &format!(" {message}"), theme.muted, theme.canvas());
    }
}

/// Rows the coverage notes take, wrapped to `width`.
fn gap_rows(drawer: &Drawer, width: u16, open: bool) -> u16 {
    if !open {
        return 0;
    }
    let width = usize::from(width).max(1);
    drawer
        .gaps
        .iter()
        .map(|gap| (gap.chars().count() + 3).div_ceil(width))
        .sum::<usize>()
        .try_into()
        .unwrap_or(u16::MAX)
}

/// The work finder, shown only when asked for or when nothing is selected: scope, the work index,
/// ordering, and what the inventory cannot see (DR-02, WS-01, BRIEF §4 rules 5 and 6).
fn draw_finder(
    paint: &mut Paint<'_, '_>,
    rect: Rect,
    drawer: &Drawer,
    scroll: usize,
    gaps_open: bool,
) -> usize {
    let theme = paint.theme;
    let selected = drawer.selected.as_ref();
    let has_gaps = !drawer.gaps.is_empty();
    let notice = u16::from(drawer.notice.is_some());
    let gaps = gap_rows(drawer, rect.width, gaps_open && has_gaps).min(rect.height / 3);
    let [tools, _, index, footer] = Layout::vertical([
        Constraint::Length(1 + u16::from(selected.is_some())),
        Constraint::Length(1),
        Constraint::Fill(1),
        Constraint::Length(notice + u16::from(has_gaps) + gaps),
    ])
    .areas(rect);
    let [scope, actions] =
        Layout::vertical([Constraint::Length(1), Constraint::Fill(1)]).areas(tools);
    let identity = drawer
        .identity
        .as_ref()
        .map(|identity| (format!(" [{}]", identity.name), identity.label.as_str()));
    let [project, all, _, profile] = Layout::horizontal([
        Constraint::Length(14),
        Constraint::Length(10),
        Constraint::Fill(1),
        Constraint::Length(identity.as_ref().map_or(0, |(text, _)| cells(text))),
    ])
    .areas(scope);
    paint.control(
        project,
        " This project ",
        Control {
            pressed: Some(!drawer.all_work),
            ..control("project", "This project", "finder")
        },
    );
    paint.control(
        all,
        " All work ",
        Control {
            pressed: Some(drawer.all_work),
            ..control("all", "All work", "finder")
        },
    );
    if let Some((text, label)) = &identity {
        paint.control(profile, text, control("profile", label, "finder"));
    }
    if let Some(selected) = selected {
        let [up, down, remove, _, done] = Layout::horizontal([
            Constraint::Length(5),
            Constraint::Length(5),
            Constraint::Length(10),
            Constraint::Fill(1),
            Constraint::Length(8),
        ])
        .areas(actions);
        paint.control(
            up,
            " [↑] ",
            Control {
                disabled: !selected.can_move_up,
                ..control("up", "Move up", "finder")
            },
        );
        paint.control(
            down,
            " [↓] ",
            Control {
                disabled: !selected.can_move_down,
                ..control("down", "Move down", "finder")
            },
        );
        paint.control(
            remove,
            " [Remove]",
            control("remove", "Remove from view", "finder"),
        );
        paint.control(
            done,
            " [Done]",
            control("done", "Close work finder", "finder"),
        );
    }
    paint.layout.index = paint.bounds(index);
    let scroll = draw_index(paint, index, drawer, scroll);

    let [notice_row, label, body] = Layout::vertical([
        Constraint::Length(notice),
        Constraint::Length(u16::from(has_gaps)),
        Constraint::Fill(1),
    ])
    .areas(footer);
    if let Some(message) = &drawer.notice {
        paint.text(notice_row, message, theme.warning, theme.canvas());
    }
    if has_gaps {
        let title = "What this view cannot see";
        paint.control(
            label,
            &format!(" {} {title}", if gaps_open { "▾" } else { "▸" }),
            Control {
                expanded: Some(gaps_open),
                ..control("visibility", title, "footer")
            },
        );
    }
    if gaps_open && has_gaps {
        let lines = drawer
            .gaps
            .iter()
            .map(|gap| Line::raw(format!(" · {}", escaped(gap))))
            .collect::<Vec<_>>();
        paint.frame.render_widget(
            Paragraph::new(lines)
                .wrap(Wrap { trim: true })
                .style(Style::new().fg(theme.muted).bg(theme.canvas())),
            body,
        );
    }
    scroll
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
        let Some(drawer) = &self.drawer else {
            return;
        };
        // One ground for the whole drawer: the terminal's background for the theme, with no
        // outlines or bands. The page lifts it with a shadow; a one-cell inset keeps text off
        // its rounded edge.
        let block = Block::new()
            .padding(Padding::uniform(1))
            .style(Style::new().bg(theme.canvas()).fg(theme.ink));
        let inner = block.inner(area);
        frame.render_widget(block, area);
        let mut paint = Paint {
            frame,
            cell: self.cell,
            theme,
            layout: ActivityLayout::default(),
        };
        if let Some(summary) = &drawer.compact_summary {
            let notice_height = if drawer.notice.is_some() { 2 } else { 0 };
            let [header, _, index, notice] = Layout::vertical([
                Constraint::Length(1),
                Constraint::Length(1),
                Constraint::Fill(1),
                Constraint::Length(notice_height),
            ])
            .areas(inner);
            let [toggle, show_all] =
                Layout::horizontal([Constraint::Fill(1), Constraint::Length(12)]).areas(header);
            paint.layout.compact_height = Some(
                notice_height
                    + if self.visibility {
                        4 + 3 * drawer.rows.len().min(5) as u16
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
                        .style(Style::new().fg(theme.warning).bg(theme.canvas())),
                    notice,
                );
            }
            self.layout = paint.layout;
            return;
        }
        // The selected work owns the drawer (BRIEF §4 rule 1, DR-02). The finder shows when
        // asked for, or when nothing is selected yet.
        let finder = drawer.finder || drawer.selected.is_none();
        let notice_rows = u16::from(drawer.notice.is_some() && !finder);
        let [header, _, notice, body] = Layout::vertical([
            Constraint::Length(header_rows(&theme, drawer, finder, inner.width)),
            Constraint::Length(1),
            Constraint::Length(notice_rows),
            Constraint::Fill(1),
        ])
        .areas(inner);
        draw_header(&mut paint, header, drawer, finder);
        if let (Some(message), true) = (&drawer.notice, notice_rows > 0) {
            paint.text(notice, message, theme.warning, theme.canvas());
        }
        match (&drawer.selected, finder) {
            (Some(selected), false) => draw_work(&mut paint, body, selected),
            (Some(selected), true) if !drawer.right && area.width >= MIN_SPLIT_COLUMNS => {
                // The finder sits beside the work, which keeps running in its own area.
                let [work, _, list] = Layout::horizontal([
                    Constraint::Fill(1),
                    Constraint::Length(2),
                    Constraint::Length(42.min(body.width / 2)),
                ])
                .areas(body);
                draw_work(&mut paint, work, selected);
                self.scroll = draw_finder(&mut paint, list, drawer, self.scroll, self.visibility);
            }
            _ => {
                self.scroll = draw_finder(&mut paint, body, drawer, self.scroll, self.visibility);
            }
        }
        self.layout = paint.layout;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn drawer(selected: bool, finder: bool, right: bool) -> Drawer {
        let json = serde_json::json!({
            "rows": [
                { "key": "a", "label": "Fix the parser", "state": "Working", "tone": "active", "excerpt": "Terminal", "selected": selected },
                { "key": "b", "label": "Write the notes", "state": "Finished", "tone": "done", "excerpt": "Thread", "selected": false },
            ],
            "selected": selected.then(|| serde_json::json!({
                "label": "Fix the parser",
                "state": "Working",
                "tone": "active",
                "source": "Terminal",
                "message": null,
                "canMoveUp": false,
                "canMoveDown": true,
            })),
            "allWork": false,
            "right": right,
            "expanded": false,
            "sideAllowed": true,
            "loading": false,
            "gaps": ["Runs on other devices"],
            "notice": null,
            "compactSummary": null,
            "identity": { "name": "Theo", "label": "Theo's profile" },
            "finder": finder,
        });
        serde_json::from_value(json).unwrap()
    }

    fn draw(drawer: Drawer, width: u16, height: u16) -> (Activity, Buffer) {
        let mut activity = Activity {
            drawer: Some(drawer),
            cell: (1.0, 1.0),
            ..Activity::default()
        };
        let mut terminal =
            ratatui::Terminal::new(ratatui::backend::TestBackend::new(width, height)).unwrap();
        terminal.draw(|frame| activity.draw(frame)).unwrap();
        let buffer = terminal.backend().buffer().clone();
        (activity, buffer)
    }

    fn text(buffer: &Buffer) -> String {
        (0..buffer.area.height)
            .map(|y| {
                (0..buffer.area.width)
                    .map(|x| buffer[(x, y)].symbol())
                    .collect::<String>()
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn actions(activity: &Activity) -> Vec<&str> {
        activity
            .layout
            .controls
            .iter()
            .map(|control| control.action.as_str())
            .collect()
    }

    #[test]
    fn the_selected_work_owns_the_drawer_without_a_management_shell() {
        let (activity, buffer) = draw(drawer(true, false, false), 120, 20);
        let drawn = text(&buffer);
        assert!(drawn.contains("● Fix the parser  · Terminal"), "{drawn}");
        assert!(drawn.contains("[Find work 2]"), "{drawn}");
        for absent in [
            "Agent activity",
            "This project",
            "All work",
            "What this view cannot see",
            "Open work",
        ] {
            assert!(!drawn.contains(absent), "{absent} in\n{drawn}");
        }
        assert_eq!(
            actions(&activity),
            ["open-selected", "finder", "placement", "expand", "close"]
        );
        // The work fills the body: below the header and its gap, inside the one-cell inset.
        let work = &activity.layout.work;
        assert_eq!(
            (work.x, work.y, work.width, work.height),
            (1.0, 3.0, 118.0, 16.0)
        );
    }

    #[test]
    fn state_is_a_mark_not_words() {
        let (_, buffer) = draw(drawer(true, true, false), 120, 20);
        let drawn = text(&buffer);
        for words in ["Working", "Finished"] {
            assert!(!drawn.contains(words), "{words} in\n{drawn}");
        }
        assert!(drawn.contains("› ● Fix the parser"), "{drawn}");
        assert!(drawn.contains("✓ Write the notes"), "{drawn}");
        let theme = palette();
        let working = buffer
            .content()
            .iter()
            .find(|cell| cell.symbol() == "●")
            .unwrap();
        assert_eq!(working.fg, theme.sage);
        for (tone, glyph, color) in [
            ("waiting", "◐", theme.gold),
            ("failed", "✕", theme.error),
            ("paused", "○", theme.muted),
        ] {
            let span = mark(&theme, tone);
            assert_eq!((span.content.as_ref(), span.style.fg), (glyph, Some(color)));
        }
    }

    #[test]
    fn a_narrow_header_puts_its_controls_under_the_whole_name() {
        let (activity, buffer) = draw(drawer(true, false, true), 50, 24);
        let rows: Vec<String> = text(&buffer).lines().map(str::to_owned).collect();
        assert!(
            rows[1].contains("● Fix the parser  · Terminal"),
            "{rows:#?}"
        );
        assert!(rows[2].contains("[Find work 2]"), "{rows:#?}");
        // The work starts below both header rows and their gap.
        assert_eq!(activity.layout.work.y, 4.0);
        // Wide enough, everything is one row.
        let (activity, _) = draw(drawer(true, false, false), 120, 20);
        assert_eq!(activity.layout.work.y, 3.0);
    }

    #[test]
    fn the_drawer_is_one_ground_with_no_outlines() {
        for (selected, finder) in [(true, false), (true, true), (false, false)] {
            let (_, buffer) = draw(drawer(selected, finder, false), 120, 20);
            let ground = palette().canvas();
            for cell in buffer.content() {
                assert_eq!(cell.bg, ground, "a band at {:?}", cell.symbol());
                assert!(
                    !"│─┌┐└┘├┤".contains(cell.symbol()),
                    "an outline: {:?}",
                    cell.symbol()
                );
            }
        }
    }

    #[test]
    fn with_nothing_selected_the_finder_is_the_drawer() {
        let (activity, buffer) = draw(drawer(false, false, false), 120, 20);
        let drawn = text(&buffer);
        assert!(drawn.contains("Select work"), "{drawn}");
        assert!(drawn.contains("This project"), "{drawn}");
        assert!(drawn.contains("Write the notes"), "{drawn}");
        let finder = activity
            .layout
            .controls
            .iter()
            .find(|control| control.action == "finder")
            .unwrap();
        assert!(finder.disabled);
        assert_eq!(activity.layout.work.height, 0.0);
        assert!(!actions(&activity).contains(&"done"));
    }

    #[test]
    fn the_finder_sits_beside_the_work_and_closes_with_done() {
        let (activity, buffer) = draw(drawer(true, true, false), 120, 20);
        let drawn = text(&buffer);
        assert!(drawn.contains("[Done]"), "{drawn}");
        assert!(drawn.contains("What this view cannot see"), "{drawn}");
        assert!(!actions(&activity).contains(&"open-selected"));
        let work = &activity.layout.work;
        let index = &activity.layout.index;
        assert!(work.width > 0.0 && index.width > 0.0);
        assert!(
            work.x + work.width < index.x,
            "the finder overlaps the work"
        );
    }

    #[test]
    fn a_narrow_or_side_drawer_shows_the_finder_in_place_of_the_work() {
        for (width, right) in [(60, false), (120, true)] {
            let (activity, _) = draw(drawer(true, true, right), width, 24);
            assert_eq!(activity.layout.work.height, 0.0);
            assert!(activity.layout.index.height > 0.0);
        }
    }
}
