//! What is under a cell of the document as it was drawn last.
//!
//! `tui-markdown` draws a block without saying which character of the source
//! a cell came from, so the two are put side by side: the characters drawn
//! and the characters of the source differ only in the markup that is not
//! drawn and the little that is added, and a diff of the two pairs the rest.

use std::ops::Range;

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;
use ratatui::text::Text;
use ratatui::widgets::{Paragraph, Widget, Wrap};
use similar::{Algorithm, DiffTag, capture_diff_slices};
use theorem_workbench_text::coords::stand_in;
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

use crate::doc::MarkdownDoc;

/// The most cells a block is laid out in to find a place in it. In a longer
/// one a press goes to its start.
const MOST_CELLS: usize = 500_000;

/// A block where the last draw put it, in cells from the corner of the area
/// that was drawn.
#[derive(Clone, Debug)]
pub(crate) struct Place {
    /// Its place among the blocks; none for a block started past the last.
    pub index: Option<usize>,
    /// The text it was drawn from.
    pub source: String,
    pub rect: Rect,
    /// Rows of it above the first one drawn.
    pub skip: usize,
    /// It is the block being typed in, drawn as source.
    pub open: bool,
}

/// What is under a cell.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Spot {
    /// The block being typed in: see [`MarkdownDoc::open_rect`].
    Open,
    /// A block as it is read.
    Read {
        /// Its place among the blocks.
        block: usize,
        /// Where a caret put there goes, in bytes of the block's source.
        caret: usize,
        /// The character under the cell, in bytes of the document; none where
        /// the cell shows no text of it.
        on: Option<usize>,
    },
}

/// A character that was drawn, and where.
struct Glyph {
    c: char,
    row: usize,
    cells: Range<usize>,
}

fn glyphs(drawn: &Buffer) -> Vec<Glyph> {
    let area = drawn.area;
    let mut out = vec![];
    for y in 0..area.height {
        let mut x = 0;
        while x < area.width {
            let symbol = drawn[(x, y)].symbol();
            let width = (symbol.width() as u16).max(1);
            let cells = usize::from(x)..usize::from(x + width);
            let seen = symbol.chars().filter(|c| !c.is_whitespace());
            out.extend(seen.map(|c| Glyph {
                c,
                row: usize::from(y),
                cells: cells.clone(),
            }));
            x += width;
        }
    }
    out
}

/// The characters of `source` that take a cell, with the bytes they are.
fn letters(source: &str) -> Vec<(char, Range<usize>)> {
    let mut out = vec![];
    for (at, cluster) in source.grapheme_indices(true) {
        match stand_in(cluster) {
            Some(c) => out.push((c, at..at + cluster.len())),
            None => out.extend(
                cluster
                    .char_indices()
                    .filter(|(_, c)| !c.is_whitespace())
                    .map(|(i, c)| (c, at + i..at + i + c.len_utf8())),
            ),
        }
    }
    out
}

/// Which letter of the source each glyph was drawn from.
fn pairs(drawn: &[Glyph], source: &[(char, Range<usize>)]) -> Vec<Option<usize>> {
    let old: Vec<char> = drawn.iter().map(|g| g.c).collect();
    let new: Vec<char> = source.iter().map(|(c, _)| *c).collect();
    let mut of = vec![None; old.len()];
    for op in capture_diff_slices(Algorithm::Myers, &old, &new) {
        if op.tag() == DiffTag::Equal {
            for (o, n) in op.old_range().zip(op.new_range()) {
                of[o] = Some(n);
            }
        }
    }
    of
}

/// The addresses drawn after the labels of links, `label (address)`, as
/// ranges of glyphs. They are written elsewhere for a link by reference, and
/// once for a link that is its own address, so nothing of the source is
/// looked for in them.
fn addresses(text: &Text, link: Style, glyphs: usize) -> Vec<Range<usize>> {
    let letters = |s: &str| s.chars().filter(|c| !c.is_whitespace()).count();
    let mut out = vec![];
    let mut at = 0;
    for line in &text.lines {
        for (i, span) in line.spans.iter().enumerate() {
            let end = at + letters(&span.content);
            let before = i.checked_sub(1).map(|i| line.spans[i].content.as_ref());
            let after = line.spans.get(i + 1).map(|s| s.content.as_ref());
            if before == Some(" (") && after == Some(")") && span.style.patch(link) == span.style {
                out.push(at..end);
            }
            at = end;
        }
    }
    // A character that takes no cell leaves no glyph to count.
    if at != glyphs {
        out.clear();
    }
    out
}

/// Where in `source` the cell (`x`, `row`) of the block came from: the caret
/// for it, and the character under it. An address is under its link's label.
fn place_in(
    source: &str,
    drawn: &Buffer,
    addresses: impl FnOnce(usize) -> Vec<Range<usize>>,
    (x, row): (usize, usize),
) -> (usize, Option<usize>) {
    let shown = glyphs(drawn);
    let letters = letters(source);
    if shown.is_empty() || letters.is_empty() {
        return (0, None);
    }
    // The glyph the caret goes before: the first on the row that ends right
    // of the cell. Past the row's text it goes after the last one so far.
    let next = shown.partition_point(|g| (g.row, g.cells.end) <= (row, x));
    let of = pairs(&shown, &letters);
    let before = of[..next].iter().rev().find_map(|l| *l);
    let after = (next..shown.len())
        .take_while(|&i| shown[i].row == row)
        .find_map(|i| of[i]);
    let caret = after
        .map(|l| letters[l].1.start)
        .or_else(|| before.map(|l| letters[l].1.end))
        .unwrap_or(0);

    let here = shown.get(next).filter(|g| g.row == row);
    let on = match here {
        Some(g) if g.cells.contains(&x) => of[next].map(|l| letters[l].1.start),
        // A blank between two characters of the row, as the source has it.
        Some(_) if next > 0 && shown[next - 1].row == row => of[next - 1]
            .filter(|l| of[next] == Some(l + 1))
            .map(|l| letters[l].1.end),
        _ => None,
    };
    let address = (addresses(shown.len()).into_iter())
        .find(|a| a.contains(&next) && here.is_some_and(|g| g.cells.contains(&x)));
    let on = match address {
        // The label ends before the bracket.
        Some(a) => (a.start.checked_sub(2))
            .and_then(|last| of[last])
            .map(|l| letters[l].1.start),
        None => on,
    };
    (caret, on)
}

impl MarkdownDoc {
    /// What is under the cell (`x`, `y`) of the area the document was drawn in
    /// last. Below a block, and past the last one, it is the end of the one
    /// above. None where nothing was drawn (Source, and the source side of
    /// Split), and where the text is no longer the one that was drawn.
    pub fn spot(&mut self, x: u16, y: u16) -> Option<Spot> {
        let places = &self.cache.places;
        let across = |p: &&Place| x >= p.rect.x && x < p.rect.right();
        let place = (places.iter().filter(across))
            .take_while(|p| p.rect.y <= y)
            .last()
            .or_else(|| places.iter().find(across))?
            .clone();
        if place.open {
            return self.open.is_some().then_some(Spot::Open);
        }
        let block = place.index?;
        let range = self.parsed().blocks.get(block)?.range.clone();
        if self.session.text().get(range.clone()) != Some(place.source.as_str()) {
            return None;
        }
        let (text, rows, link) = self.cache.drawn(&place.source, place.rect.width)?;
        let cells = rows.saturating_mul(usize::from(place.rect.width));
        let Some(height) = u16::try_from(rows).ok().filter(|_| cells <= MOST_CELLS) else {
            return Some(Spot::Read {
                block,
                caret: 0,
                on: None,
            });
        };
        let below = y >= place.rect.bottom();
        let (cell, row) = match below {
            true => (usize::from(place.rect.width), rows.saturating_sub(1)),
            false => (
                usize::from(x - place.rect.x),
                place.skip + usize::from(y.saturating_sub(place.rect.y)),
            ),
        };
        let mut drawn = Buffer::empty(Rect::new(0, 0, place.rect.width, height));
        let addresses = |glyphs| addresses(&text, link, glyphs);
        Paragraph::new(text.clone())
            .wrap(Wrap { trim: false })
            .render(drawn.area, &mut drawn);
        let (caret, on) = place_in(&place.source, &drawn, addresses, (cell, row));
        Some(Spot::Read {
            block,
            caret,
            on: on.map(|at| range.start + at),
        })
    }

    /// The cells the text of the block being typed in was drawn in last, from
    /// the corner of the area that was drawn.
    pub fn open_rect(&self) -> Option<Rect> {
        self.open.as_ref()?;
        let place = self.cache.places.iter().find(|p| p.open)?;
        Some(crate::draw::beside_bar(place.rect))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MarkdownMode, MarkdownStyles};

    const WIDTH: u16 = 40;

    fn drawn(text: &str, mode: MarkdownMode, width: u16) -> (MarkdownDoc, Vec<String>) {
        let mut doc = MarkdownDoc::new(text, 1, "test");
        doc.set_mode(mode);
        // Where it is drawn does not matter: cells count from its corner.
        let area = Rect::new(3, 2, width, 24);
        let mut buf = Buffer::empty(Rect::new(0, 0, width + 6, 30));
        doc.draw(area, &mut buf, &MarkdownStyles::plain());
        let rows = (area.y..area.bottom())
            .map(|y| {
                (area.x..area.right())
                    .map(|x| buf[(x, y)].symbol())
                    .collect()
            })
            .collect();
        (doc, rows)
    }

    /// The cell `needle` starts in. Every symbol drawn here is one cell.
    fn cell(rows: &[String], needle: &str) -> (u16, u16) {
        let found = rows.iter().enumerate().find_map(|(y, row)| {
            let x = row.find(needle)?;
            Some((row[..x].chars().count() as u16, y as u16))
        });
        found.unwrap_or_else(|| panic!("{needle} is not in {rows:#?}"))
    }

    fn read(doc: &mut MarkdownDoc, at: (u16, u16)) -> (usize, usize, Option<usize>) {
        match doc.spot(at.0, at.1) {
            Some(Spot::Read { block, caret, on }) => (block, caret, on),
            other => panic!("{at:?}: {other:?}"),
        }
    }

    const TEXT: &str = "# The **orbit** note\n\nWe ask the [solver task](theorem://local/task/a?plan=b) and [the viewer][v] about it.\n\n[v]: work/view.md\n\n- [ ] first thing\n- [x] second `code` thing\n\n```rust\nfn main() {\n    let x = 1;\n}\n```\n\n| run | peri |\n| --- | ---- |\n| O-04 | 0.46 |\n";

    #[test]
    fn a_cell_is_the_character_of_the_source_it_was_drawn_from() {
        let (mut doc, rows) = drawn(TEXT, MarkdownMode::Preview, WIDTH);
        for needle in [
            "orbit", "note", "ask", "viewer", "about", "first", "second", "code", "main", "let",
            "O-04", "0.46",
        ] {
            let (block, caret, on) = read(&mut doc, cell(&rows, needle));
            let start = doc.blocks()[block].range.start;
            let at = TEXT.find(needle).unwrap();
            assert_eq!(on, Some(at), "{needle}\n{}", rows.join("\n"));
            assert_eq!(start + caret, at, "{needle}");
        }
    }

    #[test]
    fn every_cell_of_a_link_is_in_the_link() {
        let (mut doc, rows) = drawn(TEXT, MarkdownMode::Preview, 120);
        let links = [
            (
                "solver task",
                "[solver task](theorem://local/task/a?plan=b)",
            ),
            (
                "theorem://local/task/a?plan=b",
                "[solver task](theorem://local/task/a?plan=b)",
            ),
            ("the viewer", "[the viewer][v]"),
        ];
        for (shown, written) in links {
            let (x, y) = cell(&rows, shown);
            let at = TEXT.find(written).unwrap();
            for x in x..x + shown.len() as u16 {
                let (_, _, on) = read(&mut doc, (x, y));
                let inside = on.is_some_and(|on| (at..at + written.len()).contains(&on));
                assert!(inside, "{shown} at {x}: {on:?}\n{}", rows.join("\n"));
            }
        }
        // What is beside them is not.
        for beside in [" [the", "about"] {
            let (_, _, on) = read(&mut doc, cell(&rows, beside));
            let inside = links.iter().any(|(_, written)| {
                let at = TEXT.find(written).unwrap();
                on.is_some_and(|on| (at..at + written.len()).contains(&on))
            });
            assert!(!inside, "{beside:?} {on:?}");
        }
    }

    #[test]
    fn an_address_drawn_where_the_source_has_none_is_its_links() {
        // The definition is in the same block, so the address is drawn.
        let quoted = "> see [it][v] and <https://a.example/b>.\n>\n> [v]: work/view.md\n";
        let (mut doc, rows) = drawn(quoted, MarkdownMode::Preview, 120);
        let (_, _, on) = read(&mut doc, cell(&rows, "work/view.md"));
        let at = quoted.find("[it]").unwrap();
        assert!((at..at + "[it][v]".len()).contains(&on.unwrap()), "{on:?}");
        // This one is drawn as its label and again as its address.
        let at = quoted.find("<https").unwrap();
        let (x, y) = cell(&rows, "https://");
        let twice = "https://a.example/b (https://a.example/b)".len() as u16;
        for x in x..x + twice {
            let (_, _, on) = read(&mut doc, (x, y));
            let inside = on.is_none_or(|on| (at..at + 21).contains(&on));
            assert!(inside, "at {x}: {on:?}\n{}", rows.join("\n"));
        }
        for shown in ["https://a", "(https"] {
            let (x, y) = cell(&rows, shown);
            assert!(read(&mut doc, (x + 3, y)).2.is_some(), "{shown}");
        }
    }

    #[test]
    fn a_link_that_wraps_is_one_link_on_every_row() {
        let (mut doc, rows) = drawn(TEXT, MarkdownMode::Preview, 24);
        let written = "[solver task](theorem://local/task/a?plan=b)";
        let at = TEXT.find(written).unwrap();
        for part in ["solver", "theorem:", "plan=b"] {
            let (_, _, on) = read(&mut doc, cell(&rows, part));
            let inside = on.is_some_and(|on| (at..at + written.len()).contains(&on));
            assert!(inside, "{part}: {on:?}\n{}", rows.join("\n"));
        }
    }

    #[test]
    fn past_the_text_of_a_row_and_below_a_block_the_caret_goes_after_it() {
        let (mut doc, rows) = drawn(TEXT, MarkdownMode::Preview, WIDTH);
        let heading = cell(&rows, "note");
        let end = "# The **orbit** note".len();
        assert_eq!(read(&mut doc, (WIDTH - 1, heading.1)), (0, end, None));
        assert_eq!(read(&mut doc, (0, heading.1 + 1)), (0, end, None));
        // A row in the middle of a block ends where that row ends.
        let first = cell(&rows, "first thing");
        let (block, caret, _) = read(&mut doc, (WIDTH - 1, first.1));
        assert_eq!(caret, "- [ ] first thing".len());
        // Below everything it is the end of the last block.
        let (last, caret, on) = read(&mut doc, (5, 23));
        let blocks = doc.blocks();
        assert!(last == blocks.len() - 1 && last > block);
        assert_eq!(caret, blocks[last].range.len() - " |".len());
        assert_eq!(on, None);
    }

    #[test]
    fn wide_hidden_and_joined_characters_keep_their_places() {
        let text = "日本語 **軌道** e\u{301}t\u{7}é 👩‍🚀 end";
        let (mut doc, _) = drawn(text, MarkdownMode::Preview, WIDTH);
        // 日本語 is six cells, then a blank.
        for (x, want) in [(0, "日"), (1, "日"), (2, "本"), (7, "軌"), (10, "道")] {
            let (_, caret, on) = read(&mut doc, (x, 0));
            let at = text.find(want).unwrap();
            assert_eq!((caret, on), (at, Some(at)), "{want} at {x}");
        }
        for (x, want) in [(12, "e\u{301}"), (13, "t"), (14, "\u{7}"), (15, "é")] {
            let (_, caret, _) = read(&mut doc, (x, 0));
            assert_eq!(caret, text.find(want).unwrap(), "{want:?} at {x}");
        }
    }

    #[test]
    fn the_split_reading_side_answers_and_the_source_side_does_not() {
        let (mut doc, _) = drawn("# One\n\ntwo three\n", MarkdownMode::Split, 41);
        assert_eq!(doc.spot(3, 0), None);
        assert_eq!(doc.spot(20, 0), None, "the divider");
        let (block, caret, _) = read(&mut doc, (21 + 4, 2));
        assert_eq!((block, caret), (1, 4));
        let (mut doc, _) = drawn("# One\n", MarkdownMode::Source, 41);
        assert_eq!(doc.spot(3, 0), None);
    }

    #[test]
    fn the_open_block_is_its_own_and_moved_text_answers_nothing() {
        let (mut doc, rows) = drawn("one\n\ntwo\n\nthree\n", MarkdownMode::Visual, WIDTH);
        assert_eq!(doc.spot(1, 0), Some(Spot::Open));
        assert_eq!(doc.open_rect(), Some(Rect::new(1, 0, WIDTH - 1, 1)));
        let at = cell(&rows, "three");
        assert_eq!(read(&mut doc, at), (2, 0, Some(10)));
        // The text changed and was not drawn since.
        doc.apply_local(|s| {
            s.set_selection(5, 5);
            s.insert_text("new ").unwrap();
        });
        assert_eq!(doc.spot(1, 2), None);
        assert_eq!(read(&mut doc, at), (2, 0, Some(14)), "this one only moved");
    }

    #[test]
    fn a_long_block_is_found_in_by_the_part_around_the_cell() {
        let mut text = String::from("```\n");
        for n in 0..2_000 {
            text.push_str(&format!("line {n} of a long listing\n"));
        }
        text.push_str("```\n");
        let (mut doc, _) = drawn(&text, MarkdownMode::Preview, WIDTH);
        let mut view = doc.view_state();
        view.anchor.row = 1_500;
        doc.restore_view(&view);
        let area = Rect::new(0, 0, WIDTH, 20);
        let mut buf = Buffer::empty(area);
        doc.draw(area, &mut buf, &MarkdownStyles::plain());
        let row: String = (0..WIDTH).map(|x| buf[(x, 5)].symbol()).collect();
        let (_, caret, _) = read(&mut doc, (5, 5));
        let at = text.find(row.trim_end()).expect("the row is a line of it") + 5;
        assert_eq!(caret, at, "{row}");
    }
}
