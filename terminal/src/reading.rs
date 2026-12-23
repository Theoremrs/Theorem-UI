//! A request to approve, whole: wrapped to the width it is drawn at and read
//! through a window of rows, so Allow is offered only for words that have all
//! been on screen.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::ops::Range;

use ratatui::style::Color;
use theorem_workbench_text::visible::visible;

/// Rows the text takes at most; past them it scrolls.
pub(crate) const MAX_ROWS: usize = 8;

/// `parts` as rows at most `width` columns wide, each in its part's colour. Line
/// breaks are kept, long lines and long words wrap, and a control or hidden
/// character is spelled out: nothing is clipped or left out.
pub(crate) fn rows(parts: &[(&str, Color)], width: usize) -> Vec<(String, Color)> {
    let mut out = Vec::new();
    for &(text, colour) in parts {
        for line in text.replace("\r\n", "\n").split('\n') {
            let line = visible(&line.replace('\t', "    "));
            out.extend(
                textwrap::wrap(&line, width.max(1))
                    .into_iter()
                    .map(|row| (row.into_owned(), colour)),
            );
        }
    }
    out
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
    use super::{Reading, rows};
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
