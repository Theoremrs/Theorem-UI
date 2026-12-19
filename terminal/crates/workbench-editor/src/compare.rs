//! The file on disk beside the text in the editor, line by line, so a person
//! who has to choose between them sees what each would lose.
//!
//! Every panel over a document shows the same view: it takes the place of the
//! text while it is open, reads both texts and changes neither. A line only
//! one side has carries that side's sign, so the sides are told apart without
//! colour. Long stretches both sides share are counted, not shown.

use std::cell::RefCell;

use keybinds::{Key, KeyInput};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use similar::{ChangeTag, TextDiff};
use theorem_workbench_core::Theme;
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_text::visible::visible;

use crate::owner::{Disk, Withheld};
use crate::rows::wrap;

/// The most bytes and lines of one side that are compared: what the Changes
/// panel compares too.
pub const COMPARED_BYTES: usize = 256 * 1024;
pub const COMPARED_LINES: usize = 5_000;

/// The choice that shows it, in every panel over a document.
pub const TITLE: &str = "Compare with the file";
pub const CHORD: &str = "Alt+C";

/// What the panel says under it: what each of the two choices does.
pub const ASKS: &str = "Taking the file keeps your text so it can be copied. Keeping your text writes it over the file.";

/// Unchanged lines shown on each side of a change.
const CONTEXT: usize = 3;

/// The semantic node of the view.
const NODE: &str = "compare";

/// The two texts.
#[derive(Clone, Copy)]
pub struct Sides<'a> {
    pub disk: &'a str,
    pub mine: &'a str,
}

/// Why the file on disk cannot be compared with a text of `bytes` in `lines`.
pub fn refusal(disk: Option<&Disk>, (bytes, lines): (usize, usize)) -> Option<String> {
    let Some(disk) = disk else {
        return Some("The file on disk has not changed under the editor.".to_owned());
    };
    if disk.deleted {
        return Some("The file was deleted, so there is nothing on disk to compare.".to_owned());
    }
    let long = |bytes, lines| bytes > COMPARED_BYTES || lines > COMPARED_LINES;
    let text = disk.text.as_deref();
    if text.is_some_and(|t| long(t.len(), t.lines().count())) || long(bytes, lines) {
        return Some(format!(
            "Over {} KiB or {COMPARED_LINES} lines is not compared here.",
            COMPARED_BYTES / 1024
        ));
    }
    text.is_none()
        .then(|| "What the file on disk holds could not be read here.".to_owned())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Of {
    Both,
    Disk,
    Mine,
    /// What stands for lines that are not shown.
    Note,
}

impl Of {
    fn sign(self) -> &'static str {
        match self {
            Self::Both | Self::Note => "  ",
            Self::Disk => "- ",
            Self::Mine => "+ ",
        }
    }
}

/// The lines to show, and how many only one side has.
struct Lines {
    all: Vec<(Of, String)>,
    disk: usize,
    mine: usize,
}

impl Lines {
    fn of(sides: Sides) -> Self {
        let diff = TextDiff::from_lines(sides.disk, sides.mine);
        let mut lines = Self {
            all: vec![],
            disk: 0,
            mine: 0,
        };
        let mut after = 0;
        for group in diff.grouped_ops(CONTEXT) {
            let start = group.first().map_or(0, |op| op.old_range().start);
            lines.skipped(start - after);
            for op in &group {
                after = op.old_range().end;
                for change in diff.iter_changes(op) {
                    let of = match change.tag() {
                        ChangeTag::Equal => Of::Both,
                        ChangeTag::Delete => Of::Disk,
                        ChangeTag::Insert => Of::Mine,
                    };
                    lines.push(of, change.value());
                }
            }
        }
        if lines.all.is_empty() {
            lines.note("The two texts are the same.".to_owned());
        } else {
            lines.skipped(diff.old_len() - after);
        }
        lines
    }

    fn push(&mut self, of: Of, line: &str) {
        let body = line.strip_suffix('\n');
        // A difference in how a line ends is only seen when it is said.
        let text = match (of, body) {
            (Of::Both, _) => visible(&line.trim_end_matches(['\n', '\r']).replace('\t', "    ")),
            (_, Some(body)) => visible(&body.replace('\t', "    ")),
            (_, None) => format!(
                "{} (no line break at the end)",
                visible(&line.replace('\t', "    "))
            ),
        };
        self.disk += usize::from(of == Of::Disk);
        self.mine += usize::from(of == Of::Mine);
        self.all.push((of, text));
    }

    fn note(&mut self, text: String) {
        self.all.push((Of::Note, text));
    }

    fn skipped(&mut self, lines: usize) {
        match lines {
            0 => {}
            1 => self.note("\u{2026} 1 line is the same".to_owned()),
            n => self.note(format!("\u{2026} {n} lines are the same")),
        }
    }
}

/// The comparison as it was last laid out, with what it was laid out from.
struct Laid {
    disk: String,
    mine: String,
    width: u16,
    rows: Vec<(Of, String)>,
    counts: (usize, usize),
}

/// The view: where it is scrolled to, and what it last laid out.
#[derive(Default)]
pub struct Compare {
    scroll: usize,
    laid: RefCell<Option<Laid>>,
}

impl std::fmt::Debug for Compare {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let held = self.laid.borrow();
        let size = held.as_ref().map_or(0, |l| l.disk.len() + l.mine.len());
        f.debug_struct("Compare")
            .field("scroll", &self.scroll)
            .field("laid", &Withheld(size))
            .finish()
    }
}

/// The title and the key to the signs, above the lines when there is room.
fn heading(area: Rect) -> u16 {
    match area.height {
        0 | 1 => 0,
        2..=4 => 1,
        _ => 2,
    }
}

fn counted(lines: usize) -> String {
    match lines {
        1 => "1 line".to_owned(),
        n => format!("{n} lines"),
    }
}

fn legend((disk, mine): (usize, usize)) -> String {
    format!(
        "- only in the file: {}   + only in your text: {}",
        counted(disk),
        counted(mine)
    )
}

impl Compare {
    /// `show` with the rows at `width` and the counts, laid out again only
    /// when something they were made from changed.
    fn with_rows<T>(
        &self,
        sides: Sides,
        width: u16,
        show: impl FnOnce(&[(Of, String)], (usize, usize)) -> T,
    ) -> T {
        let mut held = self.laid.borrow_mut();
        let fresh = held
            .take()
            .filter(|l| l.width == width && l.disk == sides.disk && l.mine == sides.mine);
        let laid = held.insert(fresh.unwrap_or_else(|| {
            let lines = Lines::of(sides);
            let room = width.saturating_sub(2).max(1);
            let rows = lines
                .all
                .iter()
                .flat_map(|(of, text)| {
                    wrap(text, room)
                        .into_iter()
                        .enumerate()
                        .map(|(i, row)| match i {
                            0 => (*of, format!("{}{row}", of.sign())),
                            _ => (*of, format!("  {row}")),
                        })
                })
                .collect();
            Laid {
                disk: sides.disk.to_owned(),
                mine: sides.mine.to_owned(),
                width,
                rows,
                counts: (lines.disk, lines.mine),
            }
        }));
        show(&laid.rows, laid.counts)
    }

    fn last_scroll(&self, sides: Sides, area: Rect) -> usize {
        let shown = usize::from(area.height - heading(area));
        self.with_rows(sides, area.width, |rows, _| {
            rows.len().saturating_sub(shown)
        })
    }

    /// Move `by` rows, no further than the last one.
    pub fn scroll_by(&mut self, by: isize, sides: Sides, area: Rect) {
        let last = self.last_scroll(sides, area);
        self.scroll = self.scroll.min(last).saturating_add_signed(by).min(last);
    }

    /// The keys that move through it. The others are the panel's to refuse:
    /// nothing typed here may reach the text behind it.
    pub fn key(&mut self, key: &KeyInput, sides: Sides, area: Rect) {
        let page = isize::try_from(area.height.saturating_sub(heading(area) + 1)).unwrap_or(1);
        let by = match key.key() {
            Key::Up => -1,
            Key::Down => 1,
            Key::PageUp => -page.max(1),
            Key::PageDown => page.max(1),
            Key::Home => isize::MIN,
            Key::End => isize::MAX,
            _ => return,
        };
        self.scroll_by(by, sides, area);
    }

    pub fn draw(&self, name: &str, sides: Sides, area: Rect, buf: &mut Buffer, theme: &Theme) {
        buf.set_style(area, theme.bg);
        let top = heading(area);
        let width = usize::from(area.width);
        let scroll = self.scroll.min(self.last_scroll(sides, area));
        self.with_rows(sides, area.width, |rows, counts| {
            if top >= 1 {
                let row = Rect::new(area.x, area.y, area.width, 1);
                buf.set_style(row, theme.line);
                buf.set_stringn(row.x, row.y, title(name), width, theme.text);
            }
            if top >= 2 {
                buf.set_stringn(area.x, area.y + 1, legend(counts), width, theme.muted);
            }
            let room = usize::from(area.height - top);
            for (i, (of, row)) in rows.iter().skip(scroll).take(room).enumerate() {
                let y = area.y + top + i as u16;
                let style = match of {
                    Of::Both => theme.text,
                    Of::Disk => theme.removed_line,
                    Of::Mine => theme.added_line,
                    Of::Note => theme.muted,
                };
                buf.set_style(Rect::new(area.x, y, area.width, 1), style);
                buf.set_stringn(area.x, y, row, width, style);
            }
        });
    }

    /// What it says to a screen reader: the counts, then every line with its
    /// sign.
    pub fn node(&self, name: &str, sides: Sides, area: Rect, focused: bool) -> Node {
        let mut node = Node::new(NODE, Role::Document, &title(name), area);
        node.state.focused = focused;
        self.with_rows(sides, area.width, |rows, counts| {
            node.state.description = Some(legend(counts));
            let text: Vec<&str> = rows.iter().map(|(_, row)| row.as_str()).collect();
            node.with_text(&text.join("\n"))
        })
    }
}

fn title(name: &str) -> String {
    format!("{}: the file on disk and your text", visible(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Rect = Rect::new(0, 0, 40, 10);

    fn lines(disk: &str, mine: &str) -> Vec<String> {
        Compare::default().with_rows(Sides { disk, mine }, 40, |rows, _| {
            rows.iter().map(|(_, row)| row.clone()).collect()
        })
    }

    #[test]
    fn each_line_only_one_side_has_carries_that_sides_sign() {
        assert_eq!(
            lines("# Theirs\n\nAt 3 PM.\n", "# Mine\n\nAt 3 PM.\n"),
            ["- # Theirs", "+ # Mine", "  ", "  At 3 PM."]
        );
        assert_eq!(lines("a\n", "a\n"), ["  The two texts are the same."]);
    }

    #[test]
    fn what_both_sides_share_far_from_a_change_is_counted() {
        let shared: String = (1..=20).map(|n| format!("{n}\n")).collect();
        let (disk, mine) = (
            format!("{shared}x\n{shared}"),
            format!("{shared}y\n{shared}"),
        );
        let shown = lines(&disk, &mine);
        assert_eq!(shown.first().unwrap(), "  \u{2026} 17 lines are the same");
        assert_eq!(shown.last().unwrap(), "  \u{2026} 17 lines are the same");
        assert_eq!(shown.len(), 2 + 2 * CONTEXT + 2);
    }

    #[test]
    fn a_difference_in_how_a_line_ends_is_said() {
        assert_eq!(
            lines("a\r\n", "a"),
            ["- a\\u{d}", "+ a (no line break at the end)"]
        );
    }

    #[test]
    fn it_scrolls_to_the_last_line_and_back() {
        let disk: String = (0..30).map(|n| format!("old {n}\n")).collect();
        let sides = Sides {
            disk: &disk,
            mine: "new\n",
        };
        let mut view = Compare::default();
        view.scroll_by(isize::MAX, sides, AREA);
        assert_eq!(view.scroll, 31 - 8);
        view.scroll_by(-1, sides, AREA);
        assert_eq!(view.scroll, 31 - 9);
        view.scroll_by(isize::MIN, sides, AREA);
        assert_eq!(view.scroll, 0);
        // No room at all is drawn as nothing, not a panic.
        for height in 0..3 {
            let area = Rect::new(0, 0, 3, height);
            let mut buf = Buffer::empty(area);
            view.draw("a.md", sides, area, &mut buf, &Theme::default());
        }
    }

    #[test]
    fn a_text_that_cannot_be_compared_says_why() {
        let disk = |text: Option<String>, deleted| Disk {
            revision: 1,
            deleted,
            text,
        };
        let small = (1, 1);
        assert!(refusal(None, small).is_some());
        assert!(refusal(Some(&disk(None, true)), small).is_some_and(|r| r.contains("deleted")));
        assert!(
            refusal(Some(&disk(None, false)), small).is_some_and(|r| r.contains("not be read"))
        );
        let long = "x\n".repeat(COMPARED_LINES + 1);
        assert!(refusal(Some(&disk(Some(long), false)), small).is_some_and(|r| r.contains("5000")));
        let here = disk(Some("x\n".to_owned()), false);
        assert!(refusal(Some(&here), (COMPARED_BYTES + 1, 1)).is_some());
        assert_eq!(refusal(Some(&here), small), None);
    }
}
