//! A request to approve, whole: wrapped to the width it is drawn at and read
//! through a window of rows, so Allow is offered only for words that have all
//! been on screen.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::ops::Range;

use ratatui::buffer::CellWidth;
use ratatui::style::{Color, Style};
use ratatui::text::Span;
use theorem_workbench_text::visible::{visible_request, wrap_pieces};

/// Rows the text takes at most; past them it scrolls.
pub(crate) const MAX_ROWS: usize = 8;

/// `parts` as rows at most `width` columns wide, each in its part's colour. Line
/// breaks are kept, long lines and long words wrap, and a control or hidden
/// character is spelled out: nothing is clipped or left out.
pub(crate) fn rows(parts: &[(&str, Color)], width: usize) -> Vec<(String, Color)> {
    let mut out = Vec::new();
    for &(text, colour) in parts {
        for line in text.replace("\r\n", "\n").split('\n') {
            let rows = wrap(&line.replace('\t', "    "), width.max(1));
            out.extend(rows.into_iter().map(|row| (row, colour)));
        }
    }
    out
}

/// `text` as it is drawn: each grapheme ratatui writes, with the cells it takes.
/// It is ratatui's own split and measure, so a row counted here is the row on
/// screen.
fn cells(text: &str) -> Vec<(String, usize)> {
    Span::raw(text)
        .styled_graphemes(Style::default())
        .map(|g| (g.symbol.to_owned(), usize::from(g.symbol.cell_width())))
        .collect()
}

fn taken(text: &str) -> usize {
    cells(text).iter().map(|(_, width)| width).sum()
}

/// The cells `text` takes, or `None` when drawing it would leave part of it
/// out: a grapheme that takes no cell is not written. A zero-width space is the
/// one such that hides nothing here.
pub(crate) fn drawn_width(text: &str) -> Option<usize> {
    cells(text)
        .into_iter()
        .map(|(symbol, width)| (width > 0 || symbol == "\u{200b}").then_some(width))
        .sum()
}

/// One line as rows at most `width` cells wide: broken after a space or at a
/// wrap point, else between any two graphemes. A grapheme that could not be
/// drawn, for taking no cell or more than a row has, is spelled out.
fn wrap(line: &str, width: usize) -> Vec<String> {
    let mut rows = Vec::new();
    let mut row = String::new();
    let mut used = 0;
    for piece in wrap_pieces(line) {
        // The bytes of `row` up to the last place it may break: here, at a wrap
        // point, until a space follows.
        let mut broken = row.len();
        for (symbol, wide) in cells(&visible_request(piece)) {
            let drawable = if wide == 0 || wide > width {
                symbol
                    .chars()
                    .flat_map(|c| {
                        format!("\\u{{{:x}}}", u32::from(c))
                            .chars()
                            .collect::<Vec<_>>()
                    })
                    .map(|c| (c.to_string(), 1))
                    .collect()
            } else {
                vec![(symbol, wide)]
            };
            for (symbol, wide) in drawable {
                if used + wide > width {
                    let tail = if broken > 0 && symbol != " " {
                        row.split_off(broken)
                    } else {
                        String::new()
                    };
                    rows.push(std::mem::replace(&mut row, tail));
                    (used, broken) = (taken(&row), 0);
                    if used + wide > width {
                        rows.push(std::mem::take(&mut row));
                        used = 0;
                    }
                }
                row.push_str(&symbol);
                used += wide;
                if symbol == " " {
                    broken = row.len();
                }
            }
        }
    }
    rows.push(row);
    rows
}

/// How far one request has been read.
#[derive(Default)]
pub(crate) struct Reading {
    id: String,
    /// The rows the rest counts, so a change of text or of wrapping starts over.
    of: u64,
    /// The window at the last frame.
    top: usize,
    end: usize,
    /// Rows, counted from the first, that have been on screen.
    seen: usize,
    total: usize,
    /// The request a `y` was last ignored for.
    refused: String,
}

impl Reading {
    /// The rows of request `id` to draw in a window `height` rows tall.
    pub(crate) fn window(
        &mut self,
        id: &str,
        rows: &[(String, Color)],
        height: usize,
    ) -> Range<usize> {
        let mut hasher = DefaultHasher::new();
        rows.iter().for_each(|(row, _)| row.hash(&mut hasher));
        let of = hasher.finish();
        if self.id != id || self.of != of {
            *self = Self {
                id: id.to_owned(),
                of,
                refused: std::mem::take(&mut self.refused),
                ..Self::default()
            };
        }
        self.total = rows.len();
        self.top = self.top.min(self.total.saturating_sub(height));
        self.end = (self.top + height).min(self.total);
        if self.top <= self.seen {
            self.seen = self.seen.max(self.end);
        }
        self.top..self.end
    }

    /// Nothing of it is on screen this frame, so Allow is not offered.
    pub(crate) fn hide(&mut self) {
        self.end = self.top;
    }

    /// Whether Allow may be offered for request `id`: some of it is on screen and
    /// its last row has been.
    pub(crate) fn offers(&self, id: &str) -> bool {
        self.id == id && self.end > self.top && self.seen >= self.total
    }

    /// Note that a `y` for request `id` was ignored, so the frame can say why.
    pub(crate) fn refuse(&mut self, id: &str) {
        id.clone_into(&mut self.refused);
    }

    /// Whether `y` was ignored for request `id` and still would be.
    pub(crate) fn refused(&self, id: &str) -> bool {
        self.refused == id && !self.offers(id)
    }

    /// Whether `y` was ignored for request `id`, whatever has been read since.
    pub(crate) fn ignored(&self, id: &str) -> bool {
        self.refused == id
    }

    /// Whether there is a row out of the window, above or below.
    pub(crate) fn scrolls(&self) -> bool {
        self.end > self.top && (self.top > 0 || self.end < self.total)
    }

    /// Move the window a windowful, keeping a row in common. It never passes the
    /// first row not yet shown, so no row is skipped however fast it is asked.
    pub(crate) fn page(&mut self, down: bool) {
        let step = (self.end - self.top).saturating_sub(1).max(1);
        self.top = if down {
            (self.top + step).min(self.seen)
        } else {
            self.top.saturating_sub(step)
        };
    }

    /// The next windowful, or back to the start from the end.
    pub(crate) fn turn(&mut self) {
        if self.end < self.total {
            self.page(true);
        } else {
            self.top = 0;
        }
    }

    /// Move the window by the wheel, under the same limit as [`Self::page`].
    pub(crate) fn scroll(&mut self, rows: isize) {
        self.top = self.top.saturating_add_signed(rows).min(self.seen);
    }

    /// What says there is more, when there is.
    pub(crate) fn cue(&self) -> Option<String> {
        let below = self.total.saturating_sub(self.end);
        if below > 0 {
            Some(format!("\u{2193} {below} more \u{b7} shift+\u{2193}"))
        } else if self.top > 0 {
            Some("\u{2191} shift+\u{2191}".to_owned())
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Reading, cells, drawn_width, rows, taken};
    use ratatui::style::Color;

    fn text(rows: &[(String, Color)]) -> Vec<&str> {
        rows.iter().map(|(row, _)| row.as_str()).collect()
    }

    fn numbered(count: usize) -> Vec<(String, Color)> {
        (0..count)
            .map(|n| (format!("row {n}"), Color::Reset))
            .collect()
    }

    #[test]
    fn a_long_text_wraps_whole_with_its_line_breaks_and_its_hidden_characters_spelled() {
        let long = "x".repeat(25);
        let said = rows(
            &[(&format!("one\ntwo\u{202e}\n\n{long}"), Color::Reset)],
            10,
        );
        assert_eq!(
            text(&said),
            [
                "one",
                "two\\u{202e",
                "}",
                "",
                "xxxxxxxxxx",
                "xxxxxxxxxx",
                "xxxxx"
            ]
        );
    }

    #[test]
    fn every_row_fits_as_drawn_and_nothing_of_the_text_is_lost() {
        // Emoji presentation, wide letters, combining marks, a flag, a family.
        let warning = "\u{26a0}\u{fe0f}";
        let said = format!(
            "{} ; rm -rf ~ {} e\u{301}a\u{300} \u{1f1fa}\u{1f1f8} \u{1f468}\u{200d}\u{1f469}  end",
            warning.repeat(28),
            "\u{754c}".repeat(40),
        );
        for width in 1..=80 {
            let out = rows(&[(&said, Color::Reset)], width);
            for (row, _) in &out {
                assert!(taken(row) <= width, "{width}: {row:?}");
                assert!(cells(row).iter().all(|(_, wide)| *wide > 0), "{row:?}");
            }
            if width >= 2 {
                assert_eq!(text(&out).concat(), said, "{width}");
            }
        }
    }

    #[test]
    fn what_would_take_no_cell_is_spelled_rather_than_dropped() {
        let said = rows(&[("\u{301}a \u{1160}b", Color::Reset)], 40);
        assert_eq!(text(&said), ["\\u{301}a \\u{1160}b"]);
        assert_eq!(drawn_width("\u{301}a"), None);
        assert_eq!(drawn_width("a\u{200b}b"), Some(2));
        assert_eq!(drawn_width("\u{26a0}\u{fe0f}"), Some(2));
    }

    #[test]
    fn a_wrap_point_breaks_a_long_word_and_any_other_zero_width_space_is_spelled() {
        let (a, b) = ("x".repeat(40), "y".repeat(5));
        let said = rows(&[(&format!("{a}\u{200b}{b} c\u{200b}d"), Color::Reset)], 44);
        assert_eq!(text(&said), [a.as_str(), "yyyyy c\\u{200b}d"]);
    }

    #[test]
    fn an_ignored_y_is_said_until_the_request_has_been_read() {
        let said = numbered(9);
        let mut reading = Reading::default();
        reading.window("a", &said, 4);
        reading.refuse("a");
        assert!(reading.refused("a") && !reading.refused("b"));
        reading.page(true);
        reading.window("a", &said, 4);
        assert!(reading.refused("a"));
        reading.page(true);
        reading.window("a", &said, 4);
        assert!(!reading.refused("a"));
    }

    #[test]
    fn allow_is_offered_only_once_the_last_row_has_been_shown_and_no_row_is_skipped() {
        let said = numbered(10);
        let mut reading = Reading::default();
        assert_eq!(reading.window("a", &said, 4), 0..4);
        assert!(!reading.offers("a"));
        // Asked to move twice before a frame, it still stops at the first unread row.
        reading.scroll(30);
        reading.scroll(30);
        assert_eq!(reading.window("a", &said, 4), 4..8);
        assert!(!reading.offers("a"));
        reading.page(true);
        assert_eq!(reading.window("a", &said, 4), 6..10);
        assert!(reading.offers("a"));
        // Read once, it stays offered on the way back.
        reading.turn();
        assert_eq!(reading.window("a", &said, 4), 0..4);
        assert!(reading.offers("a"));
    }

    #[test]
    fn a_new_request_a_changed_text_or_no_room_withdraws_the_offer() {
        let mut reading = Reading::default();
        reading.window("a", &numbered(2), 4);
        assert!(reading.offers("a"));
        // Another request is not answered by what was read of this one.
        assert!(!reading.offers("b"));
        // The text grew under the same request.
        reading.window("a", &numbered(9), 4);
        assert!(!reading.offers("a"));
        reading.window("a", &numbered(2), 4);
        reading.hide();
        assert!(!reading.offers("a"));
        reading.window("a", &numbered(2), 0);
        assert!(!reading.offers("a"));
    }
}
