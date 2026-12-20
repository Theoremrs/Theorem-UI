//! Lines of text with a tone each, put into cells the same way by every pane
//! that writes sentences: a history, a table, linked work.

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use theorem_workbench_text::words::{self, count, width};

use crate::lineage::{LineageLine, LineageMark};
use crate::panel::ViewCtx;
use crate::theme::Tone;

pub type Lines = words::Lines<Tone>;

/// A heading with a blank line before it.
pub fn head(lines: &mut Lines, text: &str) {
    lines.apart(Tone::Plain);
    lines.put(Tone::Strong, text);
}

/// The lines two texts differ in, and how many more there are.
pub fn difference(lines: &mut Lines, shown: &[LineageLine], more: u32) {
    for line in shown {
        let (mark, tone) = match line.mark {
            LineageMark::Place => {
                lines.put(Tone::Quiet, &format!("Line {}", line.number));
                continue;
            }
            LineageMark::Same => ("  ", Tone::Plain),
            LineageMark::Added => ("+ ", Tone::Added),
            LineageMark::Removed => ("- ", Tone::Removed),
        };
        lines.quote(tone, mark, &line.text.replace('\t', "    "));
    }
    if more > 0 {
        let left = count(u64::from(more), "more line");
        lines.put(Tone::Quiet, &format!("{left}, not shown"));
    }
}

/// All of `lines` as one text.
#[must_use]
pub fn joined(lines: &[(String, Tone)]) -> String {
    let lines: Vec<&str> = lines.iter().map(|(line, _)| line.as_str()).collect();
    lines.join("\n")
}

/// `lines` from the top of `area`.
pub fn put<'a>(
    buf: &mut Buffer,
    area: Rect,
    lines: impl Iterator<Item = &'a String>,
    style: Style,
) {
    for (y, line) in (area.y..area.bottom()).zip(lines) {
        buf.set_stringn(area.x, y, line, usize::from(area.width), style);
    }
}

/// The same, each line with its own tone.
pub fn put_toned(area: Rect, lines: &[(String, Tone)], buf: &mut Buffer, cx: &ViewCtx) {
    for (y, (text, tone)) in (area.y..area.bottom()).zip(lines) {
        debug_assert!(width(text) <= usize::from(area.width) || area.width < 2);
        let wide = usize::from(area.width);
        buf.set_stringn(area.x, y, text, wide, cx.theme.tone(*tone));
    }
}
