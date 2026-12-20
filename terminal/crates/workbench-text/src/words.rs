//! Words and numbers as a narrow pane writes them.
//!
//! A panel that writes sentences wraps them, one that writes a row cuts it,
//! and what was cut says so. Everything is measured as Ratatui's own buffer
//! counts cells.

use unicode_segmentation::UnicodeSegmentation;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use crate::visible::visible;

/// Cells `text` takes.
pub fn width(text: &str) -> usize {
    UnicodeWidthStr::width(text)
}

/// `text` in `max` columns, with an ellipsis where it was cut: a number that
/// lost its end would read as another one.
pub fn fit(text: &str, max: usize) -> String {
    if width(text) <= max {
        return text.to_owned();
    }
    let mut left = max.saturating_sub(1);
    let mut out: String = text
        .chars()
        .take_while(|c| {
            let wide = UnicodeWidthChar::width(*c).unwrap_or(0);
            let fits = wide <= left;
            left = left.saturating_sub(wide);
            fits
        })
        .collect();
    if max > 0 {
        out.push('\u{2026}');
    }
    out
}

/// `text` over as many lines of `width` columns as it takes.
pub fn wrap(text: &str, width: u16) -> Vec<String> {
    textwrap::wrap(text, usize::from(width.max(1)))
        .into_iter()
        .map(std::borrow::Cow::into_owned)
        .collect()
}

/// The parts of `parts` that fit whole in `lines` lines of `max` columns, in
/// order, two spaces between them. The first always shows, cut if it must be.
pub fn pack(parts: &[String], max: usize, lines: usize) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for part in parts.iter().filter(|part| !part.is_empty()) {
        let full = out.len() == lines;
        match out.last_mut() {
            Some(line) if width(line) + 2 + width(part) <= max => {
                line.push_str("  ");
                line.push_str(part);
            }
            Some(_) if full => break,
            _ => out.push(fit(part, max)),
        }
    }
    out
}

/// As much of `parts` as one line takes.
pub fn whole(parts: &[String], max: usize) -> String {
    pack(parts, max, 1).pop().unwrap_or_default()
}

/// `count` of `thing`, with an `s` when there is not one.
pub fn count(count: u64, thing: &str) -> String {
    format!(
        "{} {thing}{}",
        grouped(count),
        if count == 1 { "" } else { "s" }
    )
}

/// A whole number with commas between its thousands.
pub fn grouped(number: u64) -> String {
    let digits = number.to_string();
    let mut out = String::new();
    for (at, digit) in digits.chars().enumerate() {
        if at > 0 && (digits.len() - at).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

/// The start of a revision: enough to see that two differ.
pub fn short(revision: &str) -> String {
    let bare = revision.rsplit(':').next().unwrap_or(revision);
    visible(&bare.chars().take(12).collect::<String>())
}

/// The moment `ms` after 1970 began, as a date and a time that is the same
/// wherever it is read.
pub fn stamp(ms: u64) -> String {
    let minutes = ms / 60_000;
    let (days, minute) = (minutes / 1_440, minutes % 1_440);
    // Counted from the first of March of the year 0, so that a leap day is
    // the last day of its year.
    let days = days + 719_468;
    let era = days / 146_097;
    let day = days % 146_097;
    let year = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let day = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = era * 400 + year + u64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02} UTC",
        minute / 60,
        minute % 60
    )
}

/// `text` in at most `lines` lines, the last of them cut when it goes on.
pub fn clip(text: &str, width: u16, lines: usize) -> Vec<String> {
    let mut out = wrap(text, width);
    if out.len() > lines {
        let rest = out.split_off(lines.saturating_sub(1)).join(" ");
        out.push(fit(&rest, usize::from(width)));
        out.truncate(lines);
    }
    out
}

/// Lines of text wrapped to a pane, each with a tone that the pane knows how
/// to draw.
#[derive(Clone, Debug)]
pub struct Lines<T> {
    width: u16,
    lines: Vec<(String, T)>,
}

impl<T: Copy> Lines<T> {
    pub fn new(width: u16) -> Self {
        Self {
            width,
            lines: vec![],
        }
    }

    /// The cells a line has.
    pub fn width(&self) -> u16 {
        self.width
    }

    pub fn is_empty(&self) -> bool {
        self.lines.is_empty()
    }

    /// `text`, whatever is in it, over as many lines as it takes.
    pub fn put(&mut self, tone: T, text: &str) {
        let lines = wrap(&visible(text), self.width);
        self.lines
            .extend(lines.into_iter().map(|line| (line, tone)));
    }

    /// A line of a file behind `mark`, with the spaces it begins with. What does
    /// not fit goes on under it, from a space where there is one.
    pub fn quote(&mut self, tone: T, mark: &str, text: &str) {
        let text = visible(text);
        let under = " ".repeat(width(mark));
        let room = usize::from(self.width).saturating_sub(width(mark)).max(1);
        let (mut mark, mut rest) = (mark, text.as_str());
        loop {
            let mut cells = 0;
            let mut end = rest.len();
            for (at, cluster) in rest.grapheme_indices(true) {
                cells += width(cluster);
                if cells > room && at > 0 {
                    end = at;
                    break;
                }
            }
            if rest[end..].starts_with(' ') {
                end += 1;
            } else if end < rest.len() {
                let begin = rest.len() - rest.trim_start().len();
                let space = rest[..end].rfind(' ').filter(|space| *space > begin);
                end = space.map_or(end, |space| space + 1);
            }
            let line = format!("{mark}{}", &rest[..end]);
            self.line(tone, line.trim_end().to_owned());
            rest = &rest[end..];
            mark = &under;
            if rest.is_empty() {
                return;
            }
        }
    }

    /// One line as it is: a caller that lines things up, or keeps the spaces a
    /// text begins with, has made it fit and shown what is in it.
    pub fn line(&mut self, tone: T, line: String) {
        self.lines.push((line, tone));
    }

    /// A blank line, unless it would be the first.
    pub fn apart(&mut self, tone: T) {
        if !self.is_empty() {
            self.line(tone, String::new());
        }
    }

    pub fn done(self) -> Vec<(String, T)> {
        self.lines
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_cut_says_so() {
        assert_eq!(fit("365.25", 6), "365.25");
        assert_eq!(fit("365.25", 4), "365\u{2026}");
        assert_eq!(fit("\u{6708}\u{6708}", 3), "\u{6708}\u{2026}");
        let parts = ["orbits.csv".to_owned(), String::new(), "5 rows".to_owned()];
        assert_eq!(whole(&parts, 18), "orbits.csv  5 rows");
        assert_eq!(whole(&parts, 17), "orbits.csv");
        assert_eq!(pack(&parts, 17, 2), ["orbits.csv", "5 rows"]);
        assert_eq!(grouped(1_234_567), "1,234,567");
        assert_eq!(count(1, "row"), "1 row");
    }

    #[test]
    fn a_moment_is_the_same_everywhere() {
        assert_eq!(stamp(0), "1970-01-01 00:00 UTC");
        assert_eq!(stamp(951_827_696_000), "2000-02-29 12:34 UTC");
        assert_eq!(stamp(1_797_638_400_000), "2026-12-19 00:00 UTC");
    }

    #[test]
    fn a_sentence_takes_no_more_lines_than_it_is_given() {
        let told = "the file was written since and is read again";
        assert_eq!(clip(told, 44, 2), [told]);
        assert_eq!(
            clip(told, 16, 2),
            ["the file was", "written since a\u{2026}"]
        );
        assert_eq!(clip(told, 16, 1), ["the file was wr\u{2026}"]);
    }

    #[test]
    fn a_line_of_a_file_keeps_its_spaces_and_goes_on_under_itself() {
        let quoted = |text: &str| {
            let mut lines = Lines::new(12);
            lines.quote((), "+ ", text);
            let lines = lines.done().into_iter().map(|it| it.0);
            lines.collect::<Vec<_>>()
        };
        assert_eq!(quoted("    a: 1,"), ["+     a: 1,"]);
        assert_eq!(quoted(""), ["+"]);
        // No space to break at: cut where the pane ends, not before it begins.
        assert_eq!(quoted("  {\"from\":\"a\"}"), ["+   {\"from\":", "  \"a\"}"]);
        assert_eq!(quoted("five runs of one"), ["+ five runs", "  of one"]);
        assert_eq!(quoted("five runss of"), ["+ five runss", "  of"]);
        assert_eq!(
            quoted("\u{6708}\u{6708}\u{6708}\u{6708}\u{6708}\u{6708}").len(),
            2
        );
        // A pane too narrow for anything still ends.
        let mut lines = Lines::new(1);
        lines.quote((), "+ ", "ab");
        assert_eq!(lines.done().len(), 2);
    }

    #[test]
    fn lines_show_what_is_in_a_text_and_keep_their_tone() {
        let mut lines = Lines::new(12);
        lines.apart('-');
        lines.put('a', "a bell \u{7} here");
        lines.apart('-');
        lines.line('b', "  as it is".to_owned());
        let done = lines.done();
        assert!(done.iter().all(|(line, _)| !line.contains('\u{7}')));
        assert_eq!(done.last(), Some(&("  as it is".to_owned(), 'b')));
        assert_eq!(done.iter().filter(|(line, _)| line.is_empty()).count(), 1);
    }
}
