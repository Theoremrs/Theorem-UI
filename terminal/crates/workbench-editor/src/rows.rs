//! Words and buttons laid out in rows no wider than the pane they are in, the
//! same way under every panel over a document.

use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

/// `text` broken into rows of at most `width` cells, at spaces where it can.
pub fn wrap(text: &str, width: u16) -> Vec<String> {
    textwrap::wrap(text, usize::from(width.max(1)))
        .into_iter()
        .map(std::borrow::Cow::into_owned)
        .collect()
}

/// What a button is drawn as: `[Title Chord]`, or `[Title]` with no chord.
pub fn label(title: &str, chord: &str) -> String {
    if chord.is_empty() {
        format!("[{title}]")
    } else {
        format!("[{title} {chord}]")
    }
}

/// Buttons, each with its title and chord, laid out left to right and wrapped
/// onto as many rows as they need, each with the label to draw. When a label
/// is wider than the row the chord goes first, and only then is the title cut.
pub fn buttons<'a, B>(
    all: impl IntoIterator<Item = (B, &'a str, &'a str)>,
    width: u16,
) -> Vec<Vec<(B, String)>> {
    let width = usize::from(width.max(1));
    let mut rows: Vec<Vec<(B, String)>> = vec![];
    let mut used = 0;
    for (button, title, chord) in all {
        let mut text = label(title, chord);
        if text.width() > width {
            text = label(title, "");
        }
        if text.width() > width {
            text = format!("[{}\u{2026}]", take_cells(title, width.saturating_sub(3)));
        }
        let w = text.width();
        match rows.last_mut() {
            Some(row) if used + 1 + w <= width => {
                row.push((button, text));
                used += 1 + w;
            }
            _ => {
                rows.push(vec![(button, text)]);
                used = w;
            }
        }
    }
    rows
}

/// The first `cells` display cells of `text`.
pub(crate) fn take_cells(text: &str, cells: usize) -> String {
    let mut out = String::new();
    let mut n = 0;
    for c in text.chars() {
        let w = c.width().unwrap_or(0);
        if n + w > cells {
            break;
        }
        out.push(c);
        n += w;
    }
    out
}
