//! The card a waiting approval is read from, in the workbench's conversation and in the
//! drawer. The whole of what is asked is in it, with its line breaks, wrapped to the card's
//! width and scrolled inside it; the two answers stay under it whatever its length. A pane
//! too small for the card gets none, and then nothing offers Allow.

use std::fmt::Write;

use ratatui::{
    buffer::Buffer,
    layout::Rect,
    style::{Modifier, Style},
    text::{Line, Span},
    widgets::Widget,
};
use serde_json::Value;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use crate::palette;

/// The narrowest pane whose card holds both answers.
const MIN_WIDTH: u16 = 21;
/// The heading, one row of what is asked, and the answers.
const MIN_ROWS: u16 = 3;
/// The rows the transcript keeps while the pane has them to give.
const TRANSCRIPT_ROWS: u16 = 3;
/// Before a row that goes on from the one above, so it is not read as a line of its own.
const CONTINUED: &str = "\u{21aa} ";
/// How long a card has to have been on screen before it can be allowed, so a `y` meant for
/// the card it replaced does not answer it. Deny does not wait.
pub(crate) const SETTLE_MS: f64 = 500.0;

/// The approval whose card was last drawn with its answers, and since when.
#[derive(Clone, Debug, Default)]
pub(crate) struct Shown(Option<(String, f64)>);

impl Shown {
    /// The card for `key` has just been drawn. It keeps its time while the key stays.
    pub(crate) fn draw(&mut self, key: &str) {
        let now = clock();
        let kept = self
            .0
            .as_ref()
            .is_some_and(|(k, since)| k == key && *since <= now);
        if !kept {
            self.0 = Some((key.to_owned(), now));
        }
    }

    /// Whether the card for `key` is the one drawn.
    pub(crate) fn is(&self, key: &str) -> bool {
        self.0.as_ref().is_some_and(|(k, _)| k == key)
    }

    /// Whether it has been there long enough to be allowed.
    pub(crate) fn allows(&self, key: &str) -> bool {
        self.0
            .as_ref()
            .is_some_and(|(k, since)| k == key && clock() - since >= SETTLE_MS)
    }
}

#[cfg(not(test))]
fn clock() -> f64 {
    crate::now()
}

/// Tests keep their own time, so none of them waits or races the machine.
#[cfg(test)]
fn clock() -> f64 {
    TEST_CLOCK.get()
}

#[cfg(test)]
thread_local! {
    static TEST_CLOCK: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) };
}

/// Move the test's time on by `ms`.
#[cfg(test)]
pub(crate) fn wait(ms: f64) {
    TEST_CLOCK.set(TEST_CLOCK.get() + ms);
}

/// Characters with no space after which the server inserts a zero-width space wrap point.
const WRAP_AFTER: usize = 40;

/// An approval's summary without the server's own wrap points: a zero-width space after
/// exactly [`WRAP_AFTER`] characters with no space or line break, followed by a character
/// that is neither a space nor a line break (`\n`, `\r`). Any other zero-width space stays,
/// to be spelled out. For summaries only; wrap points appear nowhere else.
pub(crate) fn without_wrap_points(text: &str) -> String {
    if !text.contains('\u{200b}') {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut word = 0;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{200b}'
            && word == WRAP_AFTER
            && chars
                .peek()
                .is_some_and(|&next| !matches!(next, ' ' | '\n' | '\r'))
        {
            word = 0;
            continue;
        }
        out.push(c);
        word = if matches!(c, ' ' | '\n') { 0 } else { word + 1 };
    }
    out
}

/// Characters spelled out in an approval request beyond [`theorem_workbench_text::visible::hidden`]:
/// the blank braille cell, non-ASCII spaces, format controls, Mongolian free variation selectors,
/// variation selectors, and Unicode noncharacters. Matches the web approval card's `UNSEEN` set
/// (`src/lib/theorem/visible-text.ts`) with these terminal differences: surrogates cannot exist
/// in Rust `&str`; multi-line bodies (`plain`) normalize `\r\n` to `\n`, expand `\t` to 4 spaces,
/// and strip trailing `\n`, while single-line `label` also spells out `\n` and `\t`; marks render
/// as `\u{xxxx}`; and terminal approvals have no visible-sequence exceptions (U+200D including
/// inside emoji, U+200C, variation selectors, and tags are all spelled out unconditionally).
pub(crate) fn hidden(c: char) -> bool {
    theorem_workbench_text::visible::hidden(c)
        || (c != ' ' && !c.is_control() && c.is_whitespace())
        || (u32::from(c) & 0xfffe) == 0xfffe
        || matches!(
            c,
            '\u{600}'..='\u{605}'
                | '\u{6dd}'
                | '\u{70f}'
                | '\u{890}'..='\u{891}'
                | '\u{8e2}'
                | '\u{180b}'..='\u{180d}'
                | '\u{180f}'
                | '\u{2800}'
                | '\u{fdd0}'..='\u{fdef}'
                | '\u{fe00}'..='\u{fe0f}'
                | '\u{110bd}'
                | '\u{110cd}'
                | '\u{13430}'..='\u{1343f}'
        )
}

fn spell(text: &str, keep_layout: bool) -> String {
    if !text.chars().any(|c| c.is_control() || hidden(c)) {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let keep = keep_layout && matches!(c, '\n' | '\t');
        if (c.is_control() || hidden(c)) && !keep {
            let _ = write!(out, "\\u{{{:x}}}", u32::from(c));
        } else {
            out.push(c);
        }
    }
    out
}

/// Single-line approval text (tool name, risk, argument key): every control and [`hidden`]
/// character spelled out.
pub(crate) fn label(text: &str) -> String {
    spell(text, false)
}

/// Collapse `\r\n` to `\n`, then runs of space, tab, and `\n` to one space with ends
/// trimmed, and spell out every remaining control (including bare `\r`) and [`hidden`]
/// character.
pub(crate) fn one_line(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n");
    let collapsed = normalized
        .split(|c: char| matches!(c, ' ' | '\t' | '\n'))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    label(&collapsed)
}

/// An approval summary as one line: server wrap points are dropped before collapsing
/// spaces, tabs, and line breaks, and every remaining control or [`hidden`] character
/// is spelled out.
pub(crate) fn summary_line(summary: &str) -> String {
    one_line(&without_wrap_points(summary))
}

/// One-line text for an answered approval receipt (drawn and semantic): the summary
/// without its wrap points when non-blank, else `name` and `args`.
pub(crate) fn receipt_text(summary: Option<&str>, name: &str, args: &str) -> String {
    match summary.filter(|s| {
        !s.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r'))
            .is_empty()
    }) {
        Some(summary) => summary_line(summary),
        None => one_line(&format!("{name} {args}")),
    }
}

/// `text` as the card shows it: control and [`hidden`] characters spelled out, line breaks
/// kept, tabs as spaces.
pub(crate) fn plain(text: &str) -> String {
    spell(&text.replace("\r\n", "\n"), true)
        .replace('\t', "    ")
        .trim_end_matches('\n')
        .to_owned()
}

/// The words of the call an approval asks about, from its arguments: the command or the
/// program first, as written, then every other argument under its name. Arguments that are
/// not JSON are shown as they came.
pub(crate) fn asked(args: &str) -> Option<String> {
    if args.trim().is_empty() {
        return None;
    }
    let Ok(read) = serde_json::from_str::<Value>(args) else {
        return Some(plain(args));
    };
    let mut out = Vec::new();
    match &read {
        Value::Object(map) if !map.is_empty() => {
            let command = ["command", "cmd"]
                .into_iter()
                .find_map(|key| map.get(key).and_then(command_line).map(|line| (key, line)));
            if let Some((_, line)) = &command {
                out.push(format!("$ {line}"));
            }
            let code = map.get("code").and_then(Value::as_str);
            out.extend(code.map(str::to_owned));
            let led = |key: &str| {
                command.as_ref().is_some_and(|(name, _)| *name == key)
                    || (key == "code" && code.is_some())
            };
            for (key, value) in map.iter().filter(|(key, _)| !led(key)) {
                match value {
                    // A change that names only its path reads as the path.
                    Value::String(path) if key == "path" && map.len() == 1 => {
                        out.push(path.clone())
                    }
                    _ => field(&mut out, "", &format!("{}:", label(key)), value),
                }
            }
        }
        Value::String(text) => out.push(text.clone()),
        other => out.push(other.to_string()),
    }
    Some(plain(&out.join("\n")))
}

/// A command given as one string, or as its words, with a word that has a space in it
/// quoted so it reads as one.
fn command_line(value: &Value) -> Option<String> {
    match value {
        Value::String(line) => Some(line.clone()),
        Value::Array(words) if !words.is_empty() => words
            .iter()
            .map(|word| {
                word.as_str().map(|word| {
                    if word.is_empty() || word.contains(char::is_whitespace) {
                        format!("\"{word}\"")
                    } else {
                        word.to_owned()
                    }
                })
            })
            .collect::<Option<Vec<_>>>()
            .map(|words| words.join(" ")),
        _ => None,
    }
}

/// One argument under its name; what is inside it is indented under it.
fn field(out: &mut Vec<String>, pad: &str, label: &str, value: &Value) {
    let deeper = format!("{pad}  ");
    match value {
        Value::String(text) if text.contains('\n') => {
            out.push(format!("{pad}{label}"));
            out.extend(text.split('\n').map(|line| format!("{deeper}{line}")));
        }
        Value::String(text) => out.push(format!("{pad}{label} {text}")),
        Value::Object(map) if !map.is_empty() => {
            out.push(format!("{pad}{label}"));
            for (key, value) in map {
                field(out, &deeper, &format!("{}:", self::label(key)), value);
            }
        }
        Value::Array(items) if !items.is_empty() => {
            out.push(format!("{pad}{label}"));
            for item in items {
                field(out, &deeper, "-", item);
            }
        }
        other => out.push(format!("{pad}{label} {other}")),
    }
}

/// The columns a character takes, never fewer than it is drawn in.
fn columns(c: char) -> usize {
    // A variation selector can widen the character before it: the emoji presentation one
    // does, and so does the first one after a quotation mark.
    if ('\u{fe00}'..='\u{fe0f}').contains(&c) {
        1
    } else {
        UnicodeWidthChar::width(c).unwrap_or(0)
    }
}

/// `text` as rows of at most `width` columns with no character left out: a line breaks
/// where it breaks, and one longer than the card goes on in the next row, after its last
/// space when it has one. The second of each pair says the row goes on from the one above.
fn wrap(text: &str, width: usize) -> Vec<(String, bool)> {
    let width = width.max(4);
    let mut rows = Vec::new();
    for line in text.split('\n') {
        let mut rest = line;
        let mut continued = false;
        loop {
            let room = if continued { width - 2 } else { width };
            let (mut used, mut end, mut space) = (0, rest.len(), None);
            for (at, c) in rest.char_indices() {
                let wide = columns(c);
                if wide > 0 && at > 0 && used + wide > room {
                    end = at;
                    break;
                }
                used += wide;
                if c == ' ' {
                    space = Some(at + 1);
                }
            }
            if end < rest.len()
                && let Some(after) = space
                && !rest[..after].trim().is_empty()
            {
                end = after;
            }
            rows.push((rest[..end].to_owned(), continued));
            rest = &rest[end..];
            if rest.is_empty() {
                break;
            }
            continued = true;
        }
    }
    rows
}

/// The rows the card takes of `spare`, the rows it may use in a pane `pane` high and
/// `width` wide: all it needs up to half the pane while the transcript keeps its own, at
/// least [`MIN_ROWS`] even when the transcript must give them up, and none when the pane
/// cannot hold that.
pub(crate) fn rows(wanted: u16, spare: u16, pane: u16, width: u16) -> u16 {
    if wanted == 0 || width < MIN_WIDTH || spare < MIN_ROWS {
        return 0;
    }
    let cap = spare
        .saturating_sub(TRANSCRIPT_ROWS)
        .min((pane / 2).max(6))
        .max(MIN_ROWS);
    wanted.min(cap)
}

struct Row {
    text: String,
    continued: bool,
    style: Style,
}

/// One approval, wrapped for a card `width` wide.
pub(crate) struct Card {
    heading: Line<'static>,
    body: Vec<Row>,
}

/// What a drawn card left for its caller.
pub(crate) struct Drawn {
    /// The last row, inside the edge, for the answers.
    pub(crate) answers: Rect,
    /// The first row of the text on show, and the furthest it can go.
    pub(crate) scroll: usize,
    pub(crate) max_scroll: usize,
    /// How many rows of the text show at once.
    pub(crate) page: usize,
    heading_row: u16,
}

impl Card {
    /// `tool` and `risk` as the run named them, `summary` its own words and `asked` the
    /// call's, both [`plain`].
    pub(crate) fn new(
        tool: &str,
        risk: &str,
        summary: &str,
        asked: Option<&str>,
        width: u16,
    ) -> Self {
        let p = palette();
        let width = usize::from(width.saturating_sub(3));
        let tool = label(tool);
        let risk = label(risk);
        let mut title = format!("{tool} needs your approval");
        let mut heading = vec![
            Span::styled(
                "? ",
                Style::new().fg(p.approval).add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                title.clone(),
                Style::new().fg(p.bright).add_modifier(Modifier::BOLD),
            ),
        ];
        if !risk.is_empty() && risk != "unknown" {
            let said = format!("  \u{b7} {risk} risk");
            title.push_str(&said);
            heading.push(Span::styled(said, Style::new().fg(p.warning)));
        }
        let mut body = Vec::new();
        let mut add = |text: &str, style: Style| {
            body.extend(wrap(text, width).into_iter().map(|(text, continued)| Row {
                text,
                continued,
                style,
            }));
        };
        // A heading cut at the pane's edge is said again in full, inside the card.
        if UnicodeWidthStr::width(title.as_str()) + 2 > width {
            add(&title, Style::new().fg(p.bright));
        }
        if !summary.is_empty() {
            add(summary, Style::new().fg(p.ink));
        }
        if let Some(asked) = asked {
            add(asked, Style::new().fg(p.sage));
        }
        Self {
            heading: Line::from(heading),
            body,
        }
    }

    /// The rows that show all of it.
    pub(crate) fn height(&self) -> u16 {
        u16::try_from(self.body.len()).map_or(u16::MAX, |rows| rows.saturating_add(2))
    }

    /// The edge, the heading and the text from row `scroll` on, in `area`, which is at
    /// least [`MIN_ROWS`] high.
    pub(crate) fn draw(&self, buf: &mut Buffer, area: Rect, scroll: usize) -> Drawn {
        let p = palette();
        for y in area.y..area.bottom() {
            buf.set_stringn(area.x, y, "\u{258E}", 1, Style::new().fg(p.approval));
        }
        let inner = Rect::new(
            area.x + 2,
            area.y,
            area.width.saturating_sub(3),
            area.height,
        );
        (&self.heading).render(Rect::new(inner.x, inner.y, inner.width, 1), buf);
        let page = usize::from(inner.height.saturating_sub(2));
        let max_scroll = self.body.len().saturating_sub(page);
        let scroll = scroll.min(max_scroll);
        for (at, row) in self.body.iter().skip(scroll).take(page).enumerate() {
            let y = inner.y + 1 + at as u16;
            let mut x = inner.x;
            if row.continued {
                buf.set_stringn(x, y, CONTINUED, 2, Style::new().fg(p.muted));
                x += 2;
            }
            buf.set_stringn(
                x,
                y,
                &row.text,
                usize::from(inner.right().saturating_sub(x)),
                row.style,
            );
        }
        let shown = self.body.len().min(page) as u16;
        Drawn {
            answers: Rect::new(inner.x, inner.y + 1 + shown, inner.width, 1),
            scroll,
            max_scroll,
            page,
            heading_row: inner.y,
        }
    }
}

impl Drawn {
    /// Say how much is out of sight, after the answers, which end before column `from`.
    /// A row with no room for it gives it the end of the heading's row.
    pub(crate) fn more(&self, buf: &mut Buffer, from: u16) {
        if self.max_scroll == 0 {
            return;
        }
        let (above, below) = (self.scroll, self.max_scroll - self.scroll);
        let mut counts = Vec::new();
        if above > 0 {
            counts.push(format!("\u{2191}{above}"));
        }
        if below > 0 {
            counts.push(format!("\u{2193}{below}"));
        }
        let short = counts.join(" ");
        let long = format!("{short} more \u{b7} alt+\u{2191}\u{2193}");
        let right = self.answers.right();
        let room = usize::from(right.saturating_sub(from + 2));
        let style = Style::new().fg(palette().warning);
        for said in [&long, &short] {
            let wide = UnicodeWidthStr::width(said.as_str());
            if wide <= room {
                buf.set_stringn(right - wide as u16, self.answers.y, said, wide, style);
                return;
            }
        }
        let said = format!(" {short}");
        let wide = UnicodeWidthStr::width(said.as_str()).min(usize::from(self.answers.width));
        buf.set_stringn(right - wide as u16, self.heading_row, said, wide, style);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_is_read_as_written_with_its_line_breaks() {
        let args = serde_json::json!({
            "code": "import os\nfor name in os.listdir('.'):\n\tos.remove(name)",
            "timeout": 30,
        })
        .to_string();
        assert_eq!(
            asked(&args).unwrap(),
            "import os\nfor name in os.listdir('.'):\n    os.remove(name)\ntimeout: 30"
        );
    }

    #[test]
    fn every_argument_of_a_call_is_in_what_is_asked() {
        assert_eq!(
            asked(r#"{"command":["bash","-lc","cd a && rm -r b"],"cwd":"/w"}"#).unwrap(),
            "$ bash -lc \"cd a && rm -r b\"\ncwd: /w"
        );
        assert_eq!(asked(r#"{"path":"src/a.rs"}"#).unwrap(), "src/a.rs");
        assert_eq!(
            asked(r#"{"path":"a","content":"one\ntwo"}"#).unwrap(),
            "content:\n  one\n  two\npath: a"
        );
        assert_eq!(
            asked(r#"{"action":"x","args":{"ids":[1,"b"]}}"#).unwrap(),
            "action: x\nargs:\n  ids:\n    - 1\n    - b"
        );
        assert_eq!(asked("not { json\nat all").unwrap(), "not { json\nat all");
        assert_eq!(asked("  "), None);
        // A command that is not words is shown as the argument it is, not dropped.
        assert_eq!(asked(r#"{"command":[1]}"#).unwrap(), "command:\n  - 1");
    }

    #[test]
    fn hidden_characters_in_an_argument_are_spelled_out() {
        let args = serde_json::json!({"command": "rm \u{202e}x\u{1b}[2J", "a\nb": 1}).to_string();
        assert_eq!(
            asked(&args).unwrap(),
            "$ rm \\u{202e}x\\u{1b}[2J\na\\u{a}b: 1"
        );
    }

    #[test]
    fn a_variation_selector_takes_the_column_it_may_be_drawn_in() {
        // Drawn two cells wide after a quotation mark, so it counts as two.
        for selector in ['\u{fe00}', '\u{fe01}', '\u{fe0e}', '\u{fe0f}'] {
            let text = format!("\u{2018}{selector}").repeat(12);
            let rows = wrap(&text, 10);
            for (row, continued) in &rows {
                let pairs = row.chars().filter(|c| *c == '\u{2018}').count();
                assert!(pairs * 2 + usize::from(*continued) * 2 <= 10, "{rows:?}");
            }
            let back: String = rows.iter().map(|(row, _)| row.as_str()).collect();
            assert_eq!(back, text);
        }
    }

    #[test]
    fn wrapping_loses_nothing_and_marks_the_rows_that_go_on() {
        let text = "alpha beta gamma\n    indented\n界界界界界界\nunbrokenunbrokenunbroken";
        for width in 4..30 {
            let rows = wrap(text, width);
            assert!(
                rows.iter().all(|(row, continued)| {
                    UnicodeWidthStr::width(row.as_str()) + usize::from(*continued) * 2 <= width
                }),
                "{width}: {rows:?}"
            );
            let mut back = String::new();
            for (at, (row, continued)) in rows.iter().enumerate() {
                if at > 0 && !continued {
                    back.push('\n');
                }
                back.push_str(row);
            }
            assert_eq!(back, text, "{width}");
        }
    }

    #[test]
    fn the_card_takes_what_it_needs_and_none_where_it_cannot_be_read() {
        // All it needs, while it is under half the pane.
        assert_eq!(rows(5, 40, 50, 80), 5);
        // Half the pane at most, and the transcript keeps its rows.
        assert_eq!(rows(100, 40, 50, 80), 25);
        assert_eq!(rows(100, 8, 16, 80), 5);
        // A short pane's transcript gives its rows up for the least a card can be.
        assert_eq!(rows(100, 3, 8, 80), MIN_ROWS);
        assert_eq!(rows(100, 2, 7, 80), 0);
        assert_eq!(rows(100, 40, 50, MIN_WIDTH - 1), 0);
        assert_eq!(rows(0, 40, 50, 80), 0);
    }

    #[test]
    fn only_a_zero_width_space_after_forty_characters_is_a_wrap_point() {
        let (a, b) = ("x".repeat(40), "y".repeat(40));
        assert_eq!(
            without_wrap_points(&format!("{a}\u{200b}{b}\u{200b}z")),
            format!("{a}{b}z")
        );
        assert_eq!(
            without_wrap_points(&format!("ok {a}\u{200b}z\n{b}\u{200b}w")),
            format!("ok {a}z\n{b}w")
        );
        // A doubled zero-width space drops only the wrap point; the second stays.
        assert_eq!(
            without_wrap_points(&format!("{a}\u{200b}\u{200b}z")),
            format!("{a}\u{200b}z")
        );
        for kept in [
            format!("{}\u{200b}z", "x".repeat(39)),
            format!("{}\u{200b}z", "x".repeat(41)),
            format!("{a}\u{200b}"),
            format!("{a}\u{200b} z"),
            format!("{a}\u{200b}\nz"),
            format!("{a}\u{200b}\r\nz"),
            format!("{a} \u{200b}z"),
            "a\u{200b}b".to_owned(),
        ] {
            assert_eq!(without_wrap_points(&kept), kept);
        }
    }

    #[test]
    fn wrap_points_in_call_arguments_stay_spelled_out() {
        let long = format!("{}\u{200b}rest", "a".repeat(40));
        let args = serde_json::json!({ "command": long }).to_string();
        assert_eq!(
            asked(&args).unwrap(),
            format!("$ {}\\u{{200b}}rest", "a".repeat(40))
        );
    }

    #[test]
    fn approval_hidden_spells_strict_characters_and_keeps_ordinary_text() {
        for strict in [
            '\u{a0}',
            '\u{600}',
            '\u{605}',
            '\u{6dd}',
            '\u{70f}',
            '\u{890}',
            '\u{891}',
            '\u{8e2}',
            '\u{1680}',
            '\u{180b}',
            '\u{180d}',
            '\u{180f}',
            '\u{2000}',
            '\u{200a}',
            '\u{202f}',
            '\u{205f}',
            '\u{2800}',
            '\u{3000}',
            '\u{fdd0}',
            '\u{fdef}',
            '\u{fe00}',
            '\u{fe0f}',
            '\u{fffe}',
            '\u{ffff}',
            '\u{110bd}',
            '\u{110cd}',
            '\u{13430}',
            '\u{1343f}',
            '\u{1fffe}',
            '\u{10ffff}',
        ] {
            assert!(hidden(strict), "{strict:?}");
            let expected = format!("a\\u{{{:x}}}b", u32::from(strict));
            assert_eq!(label(&format!("a{strict}b")), expected);
            assert_eq!(plain(&format!("a{strict}b")), expected);
        }
        // Positive controls: visible braille, Arabic/Mongolian letters, and U+FFFC stay.
        let ok = "ok \u{28ff} \u{627} \u{1820} \u{fffc}";
        assert_eq!(plain(ok), ok);
        assert_eq!(label(ok), ok);
    }

    #[test]
    fn zero_width_joiner_is_always_spelled_out_in_approvals() {
        for (raw, expected) in [
            (".\u{200d}./", ".\\u{200d}./"),
            ("/\u{200d}/", "/\\u{200d}/"),
            ("-\u{200d}-", "-\\u{200d}-"),
            (" \u{200d} ", " \\u{200d} "),
            ("\u{fffc}\u{200d}\u{fffc}", "\u{fffc}\\u{200d}\u{fffc}"),
            ("a\u{301}\u{200d}\u{301}b", "a\u{301}\\u{200d}\u{301}b"),
            ("\u{1F468}\u{200D}\u{1F469}", "\u{1F468}\\u{200d}\u{1F469}"),
        ] {
            assert_eq!(plain(raw), expected, "{raw:?}");
            assert_eq!(label(raw), expected, "{raw:?}");
        }
        let args = serde_json::json!({"command": "rm -rf /tmp/a/\u{200d}/b"}).to_string();
        assert_eq!(asked(&args).unwrap(), "$ rm -rf /tmp/a/\\u{200d}/b");
    }
}
