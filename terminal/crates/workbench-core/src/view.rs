//! `view`: draws the dock chrome and each visible panel's body. No I/O and no
//! state change; every color comes from the [`Theme`] it is given.

use ratatui::buffer::Buffer;
use ratatui::layout::{Direction, Rect};
use ratatui::style::Style;
use ratatui::widgets::{Clear, Widget};
use theorem_workbench_dock::{
    GroupFrame, PaneControl, Presentation, SolvedFrame, Suppressed, TabFrame,
};

use crate::icons::{PlacedIcon, take_icons};
use crate::ids::PanelInstanceId;
use crate::model::Model;
use crate::panel::{Panel, ViewCtx};
use crate::panels::PickerPanel;
use crate::theme::Theme;
use theorem_workbench_text::visible::{hidden, joins_emoji};

const CLOSE: &str = "\u{00d7}";
/// Tabs are scrolled out of the strip on this side.
const MORE_BEFORE: &str = "\u{2039}";
const MORE_AFTER: &str = "\u{203a}";
/// The group shown is maximized.
const MAXIMIZED: &str = "\u{25a3}";

/// Draws the whole frame and returns the icons it carries: the last thing it
/// does is the icon pass ([`take_icons`]), once everything that can cover an
/// icon has been drawn, so no icon sentinel is left in `buf`.
pub fn view(model: &Model, area: Rect, buf: &mut Buffer, theme: &Theme) -> Vec<PlacedIcon> {
    draw_frame(model, area, buf, theme);
    take_icons(buf)
}

fn draw_frame(model: &Model, area: Rect, buf: &mut Buffer, theme: &Theme) {
    let area = area.intersection(buf.area);
    buf.set_style(area, theme.bg);
    if model.surface_mode() == crate::model::SurfaceMode::SinglePanel {
        if let Some(id) = model.single_panel_id()
            && let Some(entry) = model.panels.get(id)
        {
            let panel_theme = model.pane_theme(id).unwrap_or(theme);
            if model.pane_theme(id).is_some() {
                buf.set_style(area, panel_theme.bg);
            }
            entry.panel.view(
                area,
                buf,
                &ViewCtx {
                    theme: panel_theme,
                    workspace: &model.workspace,
                    focused: model.focus().window,
                    panel: Some(id),
                    picker: None,
                    capabilities: &model.caps,
                },
            );
        }
        // The presentation chooser, over the panel's body: the picker's own
        // drawing, where its layout puts it, on a cleared ground.
        if let Some(picker) = model.picker_view() {
            Clear.render(area, buf);
            buf.set_style(area, theme.bg);
            PickerPanel.view(
                area,
                buf,
                &ViewCtx {
                    theme,
                    workspace: &model.workspace,
                    focused: model.focus().window,
                    panel: None,
                    picker: Some(&picker),
                    capabilities: &model.caps,
                },
            );
        }
        // What an operation did or refused, over the panel as over the dock.
        draw_notice(model, area, buf, theme);
        strip_unsafe(buf);
        return;
    }
    let Some(vp) = model.viewport() else {
        return;
    };
    let dock_area = model.dock_area_in(area);
    let solved;
    let frame = match model.frame() {
        Some(f) if f.area == dock_area => f,
        _ => {
            solved = model.dock().solve(dock_area, vp.metrics);
            &solved
        }
    };
    let picker = model.picker_view();
    let window = model.focus().window;

    // A drawer is drawn over the content, so it goes last.
    for overlay in [false, true] {
        for group in frame.groups.iter().filter(|g| g.overlay == overlay) {
            draw_group(model, frame, group, buf, theme, picker.as_ref(), window);
        }
    }
    draw_gutters(model, frame, buf, theme);
    draw_tab_drop(model, buf, theme);
    draw_notice(model, area, buf, theme);
    strip_unsafe(buf);
}

/// The last thing a frame does: no cell holds a control or hidden character
/// (a bidi override, a zero-width mark), whichever panel wrote it. `Buffer`
/// drops controls from a string itself, but a zero-width joiner or non-joiner
/// is appended to the previous cell's symbol, and `set_symbol` and `set_char`
/// take anything. What is left of a symbol keeps its combining marks and
/// variation selectors; a symbol with nothing left is a blank cell. The one
/// hidden character that stays is the joiner inside an emoji sequence: without
/// it a family or a flag would fall apart into several glyphs in one cell.
fn strip_unsafe(buf: &mut Buffer) {
    let unsafe_char = |c: char| c.is_control() || hidden(c);
    for cell in &mut buf.content {
        if cell.symbol().chars().any(unsafe_char) {
            let chars: Vec<char> = cell.symbol().chars().collect();
            let kept: String = (0..chars.len())
                .filter(|&i| !unsafe_char(chars[i]) || joins_emoji(&chars, i))
                .map(|i| chars[i])
                .collect();
            cell.set_symbol(if kept.is_empty() { " " } else { &kept });
        }
    }
}

/// Where a carried tab would land: the cells it would take, tinted with the
/// selection's ground so the text under them stays readable.
fn draw_tab_drop(model: &Model, buf: &mut Buffer, theme: &Theme) {
    let Some((_, rect)) = model.tab_drop() else {
        return;
    };
    let ground = theme.selection.bg.or(theme.focus.bg).or(theme.focus.fg);
    if let Some(bg) = ground {
        buf.set_style(
            rect.intersection(buf.area),
            ratatui::style::Style::default().bg(bg),
        );
    }
}

/// The notice line: the persistent row under the dock, or a transient notice
/// over the right end of the bottom row, which the next frame redraws under.
fn draw_notice(model: &Model, area: Rect, buf: &mut Buffer, theme: &Theme) {
    let (Some(rect), Some(line)) = (model.notice_rect(area), model.notice_line()) else {
        return;
    };
    let style = line.severity.style(theme);
    buf.set_style(rect, style);
    let mut text = format!(" {} ", line.text);
    let room = usize::from(rect.width);
    if text.chars().count() > room {
        text = text.chars().take(room.saturating_sub(2)).collect();
        text.push('\u{2026}');
        text.push(' ');
    }
    buf.set_stringn(rect.x, rect.y, text, room, style);
}

fn draw_group(
    model: &Model,
    frame: &SolvedFrame,
    group: &GroupFrame,
    buf: &mut Buffer,
    theme: &Theme,
    picker: Option<&crate::panel::PickerView>,
    window: bool,
) {
    // A pane with an appearance of its own is drawn in it, strip and body;
    // the gutters around it take their ground from the cells it drew.
    let theme = group
        .active
        .as_ref()
        .and_then(|p| model.pane_theme(&PanelInstanceId::new(p.0.clone())))
        .unwrap_or(theme);
    if model.pane_theme_is_set(group) {
        buf.set_style(group.tab_strip.union(group.body), theme.bg);
    }
    let tabs = model
        .dock()
        .group(group.id)
        .map(|g| g.tabs())
        .unwrap_or(&[]);
    for tab in &group.tabs {
        let registered = tabs
            .iter()
            .find(|t| t.panel == tab.panel)
            .map_or("", |t| t.title.as_str());
        let label = model.tab_label(&PanelInstanceId::new(tab.panel.0.clone()), registered);
        draw_tab(tab, &label, group.focused && window, buf, theme);
    }
    draw_strip_marks(group, frame, buf, theme);
    draw_controls(group, frame, buf, theme, group.focused && window);

    let active = group
        .active
        .as_ref()
        .map(|p| PanelInstanceId::new(p.0.clone()))
        .and_then(|id| model.panels.get(&id).map(|entry| (id, entry)));
    match active {
        Some((id, entry)) => entry.panel.view(
            group.body,
            buf,
            &ViewCtx {
                theme,
                workspace: &model.workspace,
                focused: group.focused && window,
                panel: Some(&id),
                picker,
                capabilities: &model.caps,
            },
        ),
        None if !group.body.is_empty() => {
            buf.set_stringn(
                group.body.x,
                group.body.y,
                "No panels",
                usize::from(group.body.width),
                theme.muted,
            );
        }
        None => {}
    }
}

/// What the strip says besides its tabs: that tabs are scrolled out of it on
/// either side, and that the group is shown alone (maximized, or the only one
/// the window has room for). The left mark replaces the first tab's leading
/// space; the right marks sit in the free cells after the last tab and its own
/// trailing space, in the longest form that fits, so they never cover a title
/// or a close control.
fn draw_strip_marks(group: &GroupFrame, frame: &SolvedFrame, buf: &mut Buffer, theme: &Theme) {
    let strip = group.tab_strip;
    if strip.is_empty() || group.overlay {
        return;
    }
    if group.tabs_before > 0
        && let Some(cell) = buf.cell_mut((strip.x, strip.y))
    {
        cell.set_symbol(MORE_BEFORE);
    }

    let hidden = frame
        .suppressed
        .iter()
        .filter(|(_, why)| *why == Suppressed::Collapsed)
        .count();
    // Longest first; the last of each is as short as it gets.
    let presentation: Vec<String> = match frame.presentation {
        Presentation::Tiled => vec![],
        Presentation::Maximized => vec!["maximized".into(), "max".into(), MAXIMIZED.into()],
        Presentation::Principal => vec![format!("{hidden} more"), format!("+{hidden}")],
    };
    let overflow: Vec<String> = if group.tabs_after > 0 {
        vec![
            format!("{MORE_AFTER}{}", group.tabs_after),
            MORE_AFTER.to_owned(),
        ]
    } else {
        vec![]
    };
    if presentation.is_empty() && overflow.is_empty() {
        return;
    }
    // The strip's end before its pane controls, if it has them.
    let end = group
        .controls
        .first()
        .map_or(strip.right(), |c| c.rect.x.saturating_sub(1));
    // The cells after the last tab, plus that tab's trailing space.
    let used = group.tabs.last().map_or(strip.x, |t| t.rect.right());
    let room = usize::from(end.saturating_sub(used)) + usize::from(!group.tabs.is_empty());
    let width = |s: &String| s.chars().count();
    let pick = |list: &[String], level: usize| -> String {
        list.get(level.min(list.len().saturating_sub(1)))
            .cloned()
            .unwrap_or_default()
    };
    let levels = presentation.len().max(overflow.len());
    let mut chosen = None;
    for level in 0..levels {
        let (p, o) = (pick(&presentation, level), pick(&overflow, level));
        let gap = usize::from(!p.is_empty() && !o.is_empty());
        if width(&p) + gap + width(&o) <= room {
            chosen = Some((p, o, gap));
            break;
        }
    }
    // Too narrow for both: the overflow mark, else the presentation's shortest.
    let (p, o, gap) = chosen.unwrap_or_else(|| match overflow.last() {
        Some(o) if width(o) <= room => (String::new(), o.clone(), 0),
        _ => (pick(&presentation, usize::MAX), String::new(), 0),
    });
    let total = width(&p) + gap + width(&o);
    let Some(start) = (usize::from(end)).checked_sub(total) else {
        return;
    };
    let mut x = u16::try_from(start).unwrap_or(strip.x).max(strip.x);
    if !o.is_empty() {
        buf.set_stringn(x, strip.y, &o, width(&o), theme.muted);
        x += u16::try_from(width(&o) + gap).unwrap_or(0);
    }
    if !p.is_empty() {
        buf.set_stringn(x, strip.y, &p, width(&p), theme.selected);
    }
}

/// The pane controls at the end of a strip: split right, split down, and
/// maximize (restore while this group is the maximized one). Quiet until their
/// group has the keyboard.
fn draw_controls(
    group: &GroupFrame,
    frame: &SolvedFrame,
    buf: &mut Buffer,
    theme: &Theme,
    focused: bool,
) {
    let style = if focused { theme.text } else { theme.muted };
    for c in &group.controls {
        let glyph = match c.control {
            PaneControl::SplitRight => SPLIT_RIGHT,
            PaneControl::SplitDown => SPLIT_DOWN,
            PaneControl::Maximize if frame.presentation == Presentation::Maximized => RESTORE,
            PaneControl::Maximize => MAXIMIZE,
        };
        buf.set_stringn(c.rect.x, c.rect.y, glyph, 1, style);
    }
}

/// A square cut by a vertical line: a pane beside this one.
const SPLIT_RIGHT: &str = "\u{25eb}";
/// A square cut by a horizontal line: a pane under this one.
const SPLIT_DOWN: &str = "\u{229f}";
/// Arrows out to the corners: take the whole workspace.
const MAXIMIZE: &str = "\u{2922}";
/// Arrows in from the corners: back among the others.
const RESTORE: &str = "\u{2921}";

fn draw_tab(
    tab: &TabFrame,
    label: &crate::panel::TabLabel,
    group_focused: bool,
    buf: &mut Buffer,
    theme: &Theme,
) {
    if tab.rect.is_empty() {
        return;
    }
    let style = match (tab.unavailable, tab.active, group_focused) {
        (true, _, _) => theme.muted,
        (false, true, true) => theme.focus,
        (false, true, false) => theme.selected,
        (false, false, _) => theme.text,
    };
    let close = u16::from(!tab.close.is_empty());
    // The mark takes the tab's leading space, so a title that fits the width
    // the dock measured still fits with it.
    let lead = if label.modified { MODIFIED } else { " " };
    let label = format!("{lead}{}", label.title);
    buf.set_style(tab.rect, style);
    buf.set_stringn(
        tab.rect.x,
        tab.rect.y,
        label,
        usize::from(tab.rect.width.saturating_sub(close)),
        style,
    );
    if close == 1 {
        buf.set_stringn(tab.close.x, tab.close.y, CLOSE, 1, style);
    }
}

/// Stands where a modified tab's leading space is.
const MODIFIED: &str = "\u{25cf}";

/// The style most of `rect` is drawn on: its commonest background, over the
/// frame's ground.
fn ground(buf: &Buffer, rect: Rect, theme: &Theme) -> Style {
    let rect = rect.intersection(buf.area);
    let mut counts: Vec<(ratatui::style::Color, usize)> = Vec::new();
    for y in rect.top()..rect.bottom() {
        for x in rect.left()..rect.right() {
            if let Some(cell) = buf.cell((x, y)) {
                match counts.iter_mut().find(|(c, _)| *c == cell.bg) {
                    Some((_, n)) => *n += 1,
                    None => counts.push((cell.bg, 1)),
                }
            }
        }
    }
    counts
        .into_iter()
        .max_by_key(|(_, n)| *n)
        .map_or(theme.bg, |(bg, _)| theme.bg.bg(bg))
}

fn draw_gutters(model: &Model, frame: &SolvedFrame, buf: &mut Buffer, theme: &Theme) {
    if model.immersive {
        draw_margins(frame, buf, theme);
    }
    // Panes are split by one cell of rule, drawn in the terminal like everything else in it
    // (owner, 2026-12-16): no frame around a pane and no seam the page draws. Where a column
    // rule meets a row rule they join.
    let mut rules: Vec<(u16, u16, bool, Style)> = Vec::new();
    for splitter in &frame.splitters {
        let dragging = model.drag.as_ref().is_some_and(|d| d.path == splitter.path);
        let style = if dragging { theme.focus } else { theme.line };
        let upright = splitter.direction == Direction::Horizontal;
        for y in splitter.rect.top()..splitter.rect.bottom() {
            for x in splitter.rect.left()..splitter.rect.right() {
                rules.push((x, y, upright, style));
            }
        }
    }
    let ruled = |x: Option<u16>, y: Option<u16>| {
        x.zip(y)
            .is_some_and(|(x, y)| rules.iter().any(|&(rx, ry, ..)| (rx, ry) == (x, y)))
    };
    for &(x, y, upright, style) in &rules {
        let up = ruled(Some(x), y.checked_sub(1));
        let down = ruled(Some(x), y.checked_add(1));
        let left = ruled(x.checked_sub(1), Some(y));
        let right = ruled(x.checked_add(1), Some(y));
        let glyph = junction(upright, up, down, left, right);
        if let Some(cell) = buf.cell_mut((x, y)) {
            cell.set_symbol(glyph).set_style(style);
        }
    }
}

/// The rule a splitter cell draws: a straight line, or a joint where rules of the other way meet it.
fn junction(upright: bool, up: bool, down: bool, left: bool, right: bool) -> &'static str {
    // A rule runs on along its own way; the cells beside it say where another meets it.
    let (up, down, left, right) = if upright {
        (true, true, left, right)
    } else {
        (up, down, true, true)
    };
    match (up, down, left, right) {
        (true, true, true, true) => "\u{253c}",
        (true, true, true, false) => "\u{2524}",
        (true, true, false, true) => "\u{251c}",
        (false, true, true, true) => "\u{252c}",
        (true, false, true, true) => "\u{2534}",
        (true, true, false, false) => "\u{2502}",
        _ => "\u{2500}",
    }
}

/// The immersive workspace's margin columns: room at either side of the dock, on the ground of
/// the pane at that edge (the colour most of its strip, or its body, is drawn on), so a cursor or a
/// selected row at the pane's edge stays inside the pane.
fn draw_margins(frame: &SolvedFrame, buf: &mut Buffer, theme: &Theme) {
    let grounds: Vec<(Rect, Rect, Style, Style)> = frame
        .groups
        .iter()
        .filter(|g| !g.overlay)
        .map(|g| {
            (
                g.rect,
                g.tab_strip,
                ground(buf, g.tab_strip, theme),
                ground(buf, g.body, theme),
            )
        })
        .collect();
    let ground_at = |x: Option<u16>, y: u16| -> Style {
        x.and_then(|x| {
            grounds.iter().find(|(rect, ..)| {
                x >= rect.left() && x < rect.right() && y >= rect.top() && y < rect.bottom()
            })
        })
        .map_or(theme.bg, |(_, strip, strip_ground, body_ground)| {
            if y >= strip.top() && y < strip.bottom() {
                *strip_ground
            } else {
                *body_ground
            }
        })
    };
    let area = frame.area;
    let margin = crate::notice::IMMERSIVE_MARGIN_COLS;
    for y in area.top()..area.bottom() {
        let left = ground_at(Some(area.left()), y);
        let right = ground_at(area.right().checked_sub(1), y);
        for x in area.left().saturating_sub(margin)..area.left() {
            if let Some(cell) = buf.cell_mut((x, y)) {
                cell.set_symbol(" ").set_style(left);
            }
        }
        for x in area.right()..area.right().saturating_add(margin) {
            if let Some(cell) = buf.cell_mut((x, y)) {
                cell.set_symbol(" ").set_style(right);
            }
        }
    }
}
