//! Layout, drawing and semantics.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Modifier, Style};
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::{DraftAttachmentState, Theme, file_icon, put_icon};
use theorem_workbench_editor::{EditorStyles, Paint};
use theorem_workbench_panels::caret::caret_text;
use theorem_workbench_text::visible::visible;
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

use crate::composer::{ALT_NEWLINE_HINT, Composer, PROMPT_WIDTH, Popup};
use crate::types::Policy;

/// A chip's name is cut to this many cells.
const CHIP_NAME: usize = 20;
const CHIP_STATE: usize = 28;

/// Display cells of `s`.
pub(crate) fn width(s: &str) -> usize {
    UnicodeWidthStr::width(s)
}

/// `s` cut to `max` cells, with an ellipsis when it was cut.
pub(crate) fn clip(s: &str, max: usize) -> String {
    if width(s) <= max {
        return s.to_owned();
    }
    if max == 0 {
        return String::new();
    }
    let mut out = String::new();
    let mut used = 0;
    for g in s.graphemes(true) {
        let w = width(g);
        if used + w + 1 > max {
            break;
        }
        out.push_str(g);
        used += w;
    }
    out.push('\u{2026}');
    out
}

/// `s` cut to `max` cells keeping its end: a path keeps its file name.
fn clip_start(s: &str, max: usize) -> String {
    if width(s) <= max {
        return s.to_owned();
    }
    if max == 0 {
        return String::new();
    }
    let mut kept: Vec<&str> = Vec::new();
    let mut used = 0;
    for g in s.graphemes(true).rev() {
        let w = width(g);
        if used + w + 1 > max {
            break;
        }
        kept.push(g);
        used += w;
    }
    kept.reverse();
    format!("\u{2026}{}", kept.concat())
}

/// Where each part of the composer sits in the area.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Layout {
    pub chips: Option<Rect>,
    /// The cells the text is drawn in, after the prompt column.
    pub text: Rect,
    pub popup: Option<Rect>,
    pub footer: Option<Rect>,
}

/// One chip as placed in the chip row.
pub(crate) struct ChipCell {
    pub index: usize,
    pub x: u16,
    pub width: u16,
    pub label: String,
}

/// The colour of a filled role with the fill taken off: the prompt glyph is
/// drawn in the focus colour on the surface, never on a block of it. A role
/// that is reverse video shows its foreground as the fill, so that is the
/// accent; otherwise the fill is the background.
fn accent(role: Style) -> Style {
    let reversed = role.add_modifier.contains(Modifier::REVERSED);
    let colour = if reversed {
        role.fg
    } else {
        role.bg.or(role.fg)
    };
    let mut style = Style::default().add_modifier(role.add_modifier - Modifier::REVERSED);
    style.sub_modifier = role.sub_modifier;
    if let Some(c) = colour {
        style = style.fg(c);
    }
    style
}

impl Composer {
    pub(crate) fn layout(&self, area: Rect) -> Layout {
        let mut rest = area.height.saturating_sub(1);
        let footer = rest >= 1;
        if footer {
            rest -= 1;
        }
        let chips = !self.attachments.is_empty() && rest >= 1;
        if chips {
            rest -= 1;
        }
        let popup = self.popup_height().min(rest);
        let text_h = area.height - u16::from(footer) - u16::from(chips) - popup;
        let mut y = area.y;
        let chips_r = chips.then(|| {
            let r = Rect::new(area.x, y, area.width, 1);
            y += 1;
            r
        });
        let text = Rect::new(
            area.x.saturating_add(PROMPT_WIDTH.min(area.width)),
            y,
            area.width.saturating_sub(PROMPT_WIDTH),
            text_h,
        );
        y += text_h;
        let popup_r = (popup > 0).then(|| {
            let r = Rect::new(area.x, y, area.width, popup);
            y += popup;
            r
        });
        let footer_r = footer.then(|| Rect::new(area.x, y, area.width, 1));
        Layout {
            chips: chips_r,
            text,
            popup: popup_r,
            footer: footer_r,
        }
    }

    fn chip_label(&self, i: usize) -> String {
        let a = &self.attachments[i];
        let state = match a.state {
            DraftAttachmentState::Adding => "adding\u{2026}".to_owned(),
            DraftAttachmentState::Ready => "ready".to_owned(),
            DraftAttachmentState::Refused => {
                format!(
                    "refused: {}",
                    visible(a.reason.as_deref().unwrap_or("not accepted"))
                )
            }
        };
        let mark = if self.chip == Some(i) { "\u{25B8}" } else { "" };
        format!(
            "[{mark}{} {}]",
            clip(&visible(&a.name), CHIP_NAME),
            clip(&state, CHIP_STATE)
        )
    }

    /// The chips that fit `width` cells, scrolled so the chosen one shows.
    pub(crate) fn chip_cells(&self, width_cells: u16) -> Vec<ChipCell> {
        let labels: Vec<String> = (0..self.attachments.len())
            .map(|i| self.chip_label(i))
            .collect();
        let widths: Vec<usize> = labels.iter().map(|l| width(l)).collect();
        let max = usize::from(width_cells);
        let mut first = 0;
        if let Some(f) = self.chip {
            let f = f.min(labels.len().saturating_sub(1));
            first = f;
            let mut used = widths.get(f).copied().unwrap_or(0);
            while first > 0 && used + 1 + widths[first - 1] <= max {
                used += 1 + widths[first - 1];
                first -= 1;
            }
        }
        let mut out = Vec::new();
        let mut x = 0usize;
        for i in first..labels.len() {
            if x >= max {
                break;
            }
            let w = widths[i].min(max - x);
            out.push(ChipCell {
                index: i,
                x: x as u16,
                width: w as u16,
                label: clip(&labels[i], w),
            });
            x += w + 1;
        }
        out
    }

    /// What Enter and Esc do now, in words: the full wording first and shorter
    /// wordings after it, for narrow widths.
    pub(crate) fn footer_left_options(&self) -> Vec<String> {
        let v = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        if let Some(n) = &self.notice {
            return vec![visible(n)];
        }
        if self.preedit.is_some() {
            return v(&[
                "Composing; Enter commits the text, not the message",
                "Composing",
            ]);
        }
        if self.chip.is_some() {
            return v(&[
                "Left/Right choose, Backspace removes, Down returns to the text",
                "Backspace removes, Down returns",
                "Backspace removes",
            ]);
        }
        match &self.popup {
            Some(Popup::Models { .. }) => {
                return v(&["Up/Down move, Enter chooses, Esc closes", "Enter chooses"]);
            }
            Some(p @ Popup::Files { .. }) if p.len() > 0 => {
                return v(&[
                    "Up/Down move, Enter or Tab insert, Esc keeps the text",
                    "Enter or Tab insert, Esc closes",
                    "Enter inserts",
                ]);
            }
            _ => {}
        }
        if self.editing.is_some() {
            return v(&["Enter sends the edit, Esc cancels", "Enter sends the edit"]);
        }
        match &self.status.policy {
            Policy::Idle => vec![
                format!("Enter sends, {ALT_NEWLINE_HINT}"),
                "Enter sends, Shift+Enter new line".to_owned(),
                "Enter sends, Shift+Enter: line".to_owned(),
                "Enter sends".to_owned(),
            ],
            Policy::Running { can_steer: true } => v(&[
                "Enter steers the run, Esc stops",
                "Enter steers, Esc stops",
                "Enter steers",
            ]),
            Policy::Running { can_steer: false } => v(&["Run working, Esc stops", "Esc stops"]),
            Policy::Blocked { reason } => vec![reason.clone()],
        }
    }

    pub(crate) fn footer_left(&self) -> String {
        self.footer_left_options().remove(0)
    }

    /// Model, effort and context use, when known.
    pub(crate) fn footer_right(&self) -> String {
        let s = &self.status;
        let mut parts: Vec<String> = Vec::new();
        parts.extend(s.model.clone());
        parts.extend(s.effort.clone());
        if let Some(p) = s.context_percent {
            parts.push(format!("{p}% context"));
        }
        parts.join(" \u{00B7} ")
    }

    // ---- drawing ----

    /// Draw into `area`. Colours come from `theme` only.
    pub fn draw(&self, area: Rect, buf: &mut Buffer, theme: &Theme) {
        self.area.set(area);
        let area = area.intersection(buf.area);
        if area.width == 0 || area.height == 0 {
            return;
        }
        buf.set_style(area, theme.text);
        let lay = self.layout(area);

        if let Some(r) = lay.chips {
            for c in self.chip_cells(r.width) {
                let a = &self.attachments[c.index];
                let style = if self.chip == Some(c.index) {
                    if self.focused {
                        theme.focus
                    } else {
                        theme.selected
                    }
                } else {
                    match a.state {
                        DraftAttachmentState::Ready => theme.control,
                        DraftAttachmentState::Adding => theme.control_disabled,
                        DraftAttachmentState::Refused => theme.error,
                    }
                };
                buf.set_stringn(
                    r.x + c.x,
                    r.y,
                    &c.label,
                    usize::from(c.width),
                    theme.text.patch(style),
                );
            }
        }

        self.draw_text(lay.text, area, buf, theme);

        if let Some(r) = lay.popup {
            self.draw_popup(r, buf, theme);
        }
        if let Some(r) = lay.footer {
            self.draw_footer(r, buf, theme);
        }
    }

    fn draw_text(&self, t: Rect, area: Rect, buf: &mut Buffer, theme: &Theme) {
        if t.height > 0 && area.width >= PROMPT_WIDTH {
            let style = if self.focused && self.chip.is_none() {
                theme.text.patch(accent(theme.field_focus))
            } else {
                theme.text.patch(theme.divider)
            };
            let glyph = format!("{} ", self.prompt);
            buf.set_stringn(area.x, t.y, &glyph, usize::from(PROMPT_WIDTH), style);
        }
        if t.width == 0 || t.height == 0 {
            return;
        }
        let mut styles = EditorStyles::from_theme(theme);
        // A chat box has no current-line band.
        styles.current_line = Style::default();
        let mut paint = Paint::new(&styles);
        paint.preedit = self.preedit.as_deref();
        self.view.draw(&self.session, t, buf, &paint);
        let preedit = self.preedit.as_deref().filter(|p| !p.is_empty());
        if self.session.is_empty() && preedit.is_none() {
            buf.set_stringn(
                t.x,
                t.y,
                &self.placeholder,
                usize::from(t.width),
                theme.text.patch(theme.muted),
            );
        }
    }

    fn draw_popup(&self, r: Rect, buf: &mut Buffer, theme: &Theme) {
        let Some(p) = &self.popup else { return };
        let rows = usize::from(r.height);
        let labels = p.labels();
        let first = self.popup_first(rows);
        // The list sits in rows of its own inside the box and covers nothing, so it needs no
        // surface: a row is plain text, the chosen one and the word that says a search is
        // running are told by the colour of their letters.
        let searching = Style {
            add_modifier: theme.focus.add_modifier - Modifier::BOLD,
            ..theme.focus
        };
        for i in 0..rows {
            let y = r.y + i as u16;
            let idx = first + i;
            let label = labels.get(idx);
            let chosen = label.is_some() && idx == p.selected();
            let (text, style) = match label {
                Some(l) if chosen => (l.clone(), theme.focus),
                Some(l) => (l.clone(), theme.text),
                None if i == 0 => match p {
                    Popup::Files { rows: None, .. } => ("Searching\u{2026}".to_owned(), searching),
                    _ => ("No matches".to_owned(), theme.muted),
                },
                None => continue,
            };
            // A file suggestion leads with its icon and a blank cell, anything else with two
            // blank cells; nothing marks the chosen row but the colour of its letters.
            let files = matches!(p, Popup::Files { .. });
            let lead = if files && label.is_some() { 3 } else { 2 };
            let room = usize::from(r.width).saturating_sub(lead);
            let shown = if files {
                clip_start(&text, room)
            } else {
                clip(&text, room)
            };
            buf.set_stringn(
                r.x,
                y,
                format!("{}{shown}", " ".repeat(lead)),
                usize::from(r.width),
                style,
            );
            if files && label.is_some() {
                put_icon(buf, r.x, y, r.right(), file_icon(&text), style);
            }
        }
    }

    fn draw_footer(&self, r: Rect, buf: &mut Buffer, theme: &Theme) {
        let blocked = matches!(self.status.policy, Policy::Blocked { .. }) && self.notice.is_none();
        let left_style = if blocked || self.notice.is_some() {
            theme.text.patch(theme.warning)
        } else {
            theme.text.patch(theme.muted)
        };
        let w = usize::from(r.width);
        let options = self.footer_left_options();
        let right = self.footer_right();
        // The policy is what the footer is for: prefer the fullest wording that
        // fits alongside the right-hand status (allowing the extended idle
        // alternate-newline hint to step down to the standard idle wording
        // before dropping the right side), then drop the right side first, then
        // shorten the left side, and only then cut.
        let pair_limit = if matches!(self.status.policy, Policy::Idle)
            && self.notice.is_none()
            && self.preedit.is_none()
            && self.chip.is_none()
            && self.editing.is_none()
            && !matches!(&self.popup, Some(Popup::Models { .. }))
            && !matches!(&self.popup, Some(p @ Popup::Files { .. }) if p.len() > 0)
        {
            2
        } else {
            1
        };
        let paired = (!right.is_empty())
            .then(|| {
                options
                    .iter()
                    .take(pair_limit)
                    .find(|o| width(o) + 2 + width(&right) <= w)
                    .cloned()
            })
            .flatten();
        let (left, both) = match paired {
            Some(l) => (l, true),
            None => (
                options
                    .iter()
                    .find(|o| width(o) <= w)
                    .cloned()
                    .unwrap_or_else(|| clip(&options[options.len() - 1], w)),
                false,
            ),
        };
        buf.set_stringn(r.x, r.y, &left, w, left_style);
        if both {
            let x = r.x + (w - width(&right)) as u16;
            buf.set_stringn(x, r.y, &right, w, theme.text.patch(theme.muted));
        }
    }

    // ---- semantics ----

    /// One textbox for the draft, one node per chip, the popup as a menu, and
    /// the footer as a status. The first node is the root; ids sit under the
    /// prefix given to [`Composer::new`].
    pub fn semantics(&self, area: Rect) -> Vec<Node> {
        let lay = self.layout(area);
        let p = &self.prefix;
        let mut root = Node::new(p, Role::Group, &self.label, area);
        let mut out: Vec<Node> = Vec::new();
        let mut kids = Vec::new();

        if let Some(r) = lay.chips {
            let mut group = Node::new(&format!("{p}:attachments"), Role::Group, "Attachments", r);
            let mut chips = Vec::new();
            let total = self.attachments.len();
            let cells = self.chip_cells(r.width);
            for (i, a) in self.attachments.iter().enumerate() {
                let rect = cells
                    .iter()
                    .find(|c| c.index == i)
                    .map_or(Rect::new(r.x, r.y, 0, 1), |c| {
                        Rect::new(r.x + c.x, r.y, c.width, 1)
                    });
                let mut n = Node::new(
                    &format!("{p}:chip:{}", a.id),
                    Role::Button,
                    &visible(&a.name),
                    rect,
                );
                n.state.selected = self.chip == Some(i);
                n.state.focused = self.focused && self.window_focused && self.chip == Some(i);
                n.state.busy = a.state == DraftAttachmentState::Adding;
                n.state.disabled = a.state == DraftAttachmentState::Refused;
                n.state.description = Some(match a.state {
                    DraftAttachmentState::Adding => "adding".to_owned(),
                    DraftAttachmentState::Ready => "ready".to_owned(),
                    DraftAttachmentState::Refused => visible(&format!(
                        "refused: {}",
                        a.reason.as_deref().unwrap_or("not accepted")
                    )),
                });
                n.pos_in_set = u16::try_from(i + 1).ok();
                n.set_size = u16::try_from(total).ok();
                chips.push(n);
            }
            group.children = chips.iter().map(|n| n.id.clone()).collect();
            kids.push(group.id.clone());
            out.push(group);
            out.extend(chips);
        }

        let mut text = Node::new(&format!("{p}:text"), Role::TextBox, &self.label, lay.text);
        let value = self.session.text();
        let shown = caret_text(&value, self.session.anchor(), self.session.cursor());
        let windowed = shown.windowed();
        let (cut_from, cut_lines) = (shown.lines_before + 1, shown.text.matches('\n').count());
        shown.put(&mut text);
        text.state.focused = self.focused && self.window_focused && self.chip.is_none();
        text.state.busy = self.preedit.is_some();
        text.state.description = Some(if value.is_empty() {
            self.placeholder.clone()
        } else {
            let coords = self.session.coords();
            let c = self.session.cursor();
            let mut d = format!(
                "caret at character {} on line {}",
                coords.grapheme_index(c),
                coords.line_of(c) + 1
            );
            if let Some((a, b)) = self.session.selection() {
                d.push_str(&format!(
                    "; characters {} to {} selected",
                    coords.grapheme_index(a),
                    coords.grapheme_index(b)
                ));
            }
            if windowed {
                d.push_str(&format!(
                    "; the text node holds only lines {} to {} of {}, around the caret",
                    cut_from,
                    cut_from + cut_lines,
                    coords.line_count()
                ));
            }
            d
        });
        text.shortcut = Some("Enter".to_owned());
        kids.push(text.id.clone());
        out.push(text);

        if let (Some(r), Some(pop)) = (lay.popup, &self.popup) {
            let mut menu = Node::new(&format!("{p}:popup"), Role::Menu, pop.title(), r);
            let labels = pop.labels();
            let n = labels.len();
            // Each item sits where the popup draws it; one scrolled out of the popup is not
            // drawn and has no height.
            let rows = usize::from(r.height);
            let first = self.popup_first(rows);
            let items: Vec<Node> = labels
                .iter()
                .enumerate()
                .take(100)
                .map(|(i, l)| {
                    let rect = if (first..first + rows).contains(&i) {
                        Rect::new(r.x, r.y + (i - first) as u16, r.width, 1)
                    } else {
                        Rect::new(r.x, r.y, r.width, 0)
                    };
                    let mut item = Node::new(&format!("{p}:popup:{i}"), Role::MenuItem, l, rect);
                    item.state.selected = i == pop.selected();
                    item.pos_in_set = u16::try_from(i + 1).ok();
                    item.set_size = u16::try_from(n).ok();
                    item
                })
                .collect();
            menu.children = items.iter().map(|n| n.id.clone()).collect();
            kids.push(menu.id.clone());
            out.push(menu);
            out.extend(items);
        }

        if let Some(r) = lay.footer {
            let right = self.footer_right();
            let name = if right.is_empty() {
                self.footer_left()
            } else {
                format!("{}  {}", self.footer_left(), right)
            };
            // A notice is why Enter did nothing: a refusal, which needs attention. The
            // hints and the model line are a passing status.
            let role = if self.notice.is_some() {
                Role::Alert
            } else {
                Role::Status
            };
            let n = Node::new(&format!("{p}:footer"), role, &name, r);
            kids.push(n.id.clone());
            out.push(n);
        }

        root.children = kids;
        let mut all = vec![root];
        all.extend(out);
        all
    }
}
