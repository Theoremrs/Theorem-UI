//! Where linked work is drawn: one box for each thing, in columns that follow
//! each other as one thing leads to the next, and lines between them.
//!
//! All of it is worked out in cells of a canvas that the pane shows a part of.
//! It changes when other work is shown or somebody moves a box, and a box that
//! was moved leaves every other where it is.

use std::collections::{BTreeMap, BTreeSet};

use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Style;

/// A column and a row of boxes.
pub(super) type Slot = (usize, usize);

/// The cells of a box.
pub(super) const WIDE: u16 = 24;
pub(super) const HIGH: u16 = 4;
/// From one box to the one under it, with a free row between them.
const PITCH: i32 = HIGH as i32 + 1;
/// The most lines side by side between two columns.
const LANES: usize = 6;
/// How often the boxes of a column are ordered by what they are linked to.
const SWEEPS: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Way {
    Left,
    Right,
    Up,
    Down,
}

/// A straight part of a line.
#[derive(Clone, Copy, Debug)]
struct Run {
    from: (i32, i32),
    to: (i32, i32),
    link: usize,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Graph {
    /// Where each thing is, by its place in the answer.
    slots: Vec<Slot>,
    /// Every thing, column by column from the top, as if nothing was moved.
    order: Vec<usize>,
    /// What each column was made for.
    ranks: Vec<usize>,
    /// The left cell of each column's boxes.
    left: Vec<i32>,
    runs: Vec<Run>,
    /// The cell in front of a box a line leads to.
    heads: Vec<((i32, i32), char, usize)>,
    size: (i32, i32),
}

/// The lines between two columns. Those side by side never touch; lines from
/// one box share one.
#[derive(Default)]
struct Gutter {
    lanes: Vec<Vec<(usize, i32, i32)>>,
}

fn over(one: (i32, i32), other: (i32, i32)) -> bool {
    one.0 <= other.1 && other.0 <= one.1
}

fn sorted(one: i32, other: i32) -> (i32, i32) {
    (one.min(other), one.max(other))
}

impl Gutter {
    fn lane(&mut self, source: usize, (from, to): (i32, i32)) -> usize {
        let free = |lane: &Vec<(usize, i32, i32)>| {
            let mut others = lane.iter().filter(|it| it.0 != source);
            !others.any(|it| over((it.1, it.2), (from, to)))
        };
        let own = |lane: &Vec<(usize, i32, i32)>| lane.iter().any(|it| it.0 == source);
        let mine = self.lanes.iter().position(|lane| own(lane) && free(lane));
        let at = mine.or_else(|| self.lanes.iter().position(free));
        let at = at.unwrap_or_else(|| {
            if self.lanes.len() < LANES {
                self.lanes.push(vec![]);
            }
            self.lanes.len() - 1
        });
        self.lanes[at].push((source, from, to));
        at
    }

    /// One cell to leave a box by, one for a line's head, and the lanes.
    fn width(&self) -> i32 {
        (count(self.lanes.len()) + 2).max(4)
    }
}

/// How a line goes, before it is known how wide the columns lie apart.
enum Path {
    /// Along the row of both.
    Straight,
    /// Up or down between two columns.
    Bent { gutter: usize, lane: usize },
    /// Between two rows past the columns in between.
    Around {
        out: (usize, usize),
        row: i32,
        into: (usize, usize),
    },
}

fn count(of: usize) -> i32 {
    i32::try_from(of).unwrap_or(i32::MAX / 64)
}

fn top_of(row: usize) -> i32 {
    count(row) * PITCH + 1
}

/// The row of a box that lines leave by, and enter by from the left.
fn middle(row: usize) -> i32 {
    top_of(row) + 1
}

/// The boxes of each column in the order that keeps what is linked together.
fn ordered(columns: &mut [Vec<usize>], at: &[usize], links: &[(usize, usize)]) {
    let mut near: Vec<Vec<usize>> = vec![vec![]; at.len()];
    for (from, to) in links {
        near[*from].push(*to);
        near[*to].push(*from);
    }
    let mut place = vec![0; at.len()];
    let number = |columns: &[Vec<usize>], place: &mut Vec<usize>| {
        for (at, node) in columns.iter().flat_map(|column| column.iter().enumerate()) {
            place[*node] = at;
        }
    };
    number(columns, &mut place);
    for sweep in 0..SWEEPS {
        // The first column is the order things were asked for in.
        let forward = sweep % 2 == 0;
        let last = columns.len();
        for step in 0..last {
            let column = if forward { step } else { last - 1 - step };
            let key = |node: usize| {
                let side = near[node].iter().filter(|other| {
                    let other = at[**other];
                    if forward {
                        other < column
                    } else {
                        other > column
                    }
                });
                let (mut sum, mut all) = (0, 0);
                for other in side {
                    sum += place[*other];
                    all += 1;
                }
                // Parts of a row are enough to tell two means apart.
                (sum * 1024).checked_div(all).unwrap_or(place[node] * 1024)
            };
            let mut keyed: Vec<(usize, usize)> =
                columns[column].iter().map(|it| (key(*it), *it)).collect();
            keyed.sort_by_key(|it| it.0);
            columns[column] = keyed.into_iter().map(|it| it.1).collect();
            number(columns, &mut place);
        }
    }
}

impl Graph {
    /// `ranks` says for each thing in which column it belongs, `links` which
    /// leads to which, and `moved` where somebody put it instead.
    pub fn new(ranks: &[usize], links: &[(usize, usize)], moved: &BTreeMap<usize, Slot>) -> Self {
        let kinds: BTreeSet<usize> = ranks.iter().copied().collect();
        let kinds: Vec<usize> = kinds.into_iter().collect();
        let at: Vec<usize> = ranks
            .iter()
            .map(|it| kinds.partition_point(|k| k < it))
            .collect();
        let mut columns: Vec<Vec<usize>> = vec![vec![]; kinds.len()];
        for (node, column) in at.iter().enumerate() {
            columns[*column].push(node);
        }
        ordered(&mut columns, &at, links);
        let mut graph = Self {
            slots: Self::rows(&columns, &at, links),
            order: columns.concat(),
            ranks: kinds,
            ..Self::default()
        };
        graph.put(moved);
        graph.connect(links);
        graph
    }

    /// Each box as near to the row of what leads to it as the ones above it
    /// allow.
    fn rows(columns: &[Vec<usize>], at: &[usize], links: &[(usize, usize)]) -> Vec<Slot> {
        let mut before: Vec<Vec<usize>> = vec![vec![]; at.len()];
        for (from, to) in links {
            if at[*from] < at[*to] {
                before[*to].push(*from);
            }
        }
        let mut slots: Vec<Slot> = at.iter().map(|column| (*column, 0)).collect();
        for column in columns {
            let mut next = 0;
            for node in column {
                let rows = before[*node].iter().map(|it| slots[*it].1);
                let wanted = rows.clone().sum::<usize>().checked_div(rows.count());
                let row = wanted.unwrap_or(0).max(next);
                slots[*node].1 = row;
                next = row + 1;
            }
        }
        slots
    }

    /// The boxes somebody moved go where they were put. One that is there by
    /// itself makes room.
    fn put(&mut self, moved: &BTreeMap<usize, Slot>) {
        let mut taken = BTreeSet::new();
        let mut put = BTreeSet::new();
        for (node, slot) in moved {
            if *node < self.slots.len() && taken.insert(*slot) {
                self.slots[*node] = *slot;
                put.insert(*node);
            }
        }
        for node in self.order.iter().filter(|node| !put.contains(*node)) {
            let (column, mut row) = self.slots[*node];
            while !taken.insert((column, row)) {
                row += 1;
            }
            self.slots[*node].1 = row;
        }
    }

    fn connect(&mut self, links: &[(usize, usize)]) {
        let wide = self.slots.iter().map(|it| it.0 + 1).max().unwrap_or(0);
        let high = self.slots.iter().map(|it| it.1 + 1).max().unwrap_or(0);
        let taken: BTreeSet<Slot> = self.slots.iter().copied().collect();
        let mut gutters: Vec<Gutter> = vec![];
        gutters.resize_with(wide, Gutter::default);
        // Who runs between which two rows, past which columns.
        let mut around: BTreeMap<i32, Vec<(usize, i32, i32)>> = BTreeMap::new();
        let mut paths = vec![];
        for (from, to) in links {
            paths.push(self.path((*from, *to), &taken, &mut gutters, &mut around));
        }
        let mut x = 0;
        self.left.clear();
        for (column, gutter) in gutters.iter().enumerate() {
            self.left.push(x);
            x += i32::from(WIDE);
            // Nothing follows the last one, unless a line turns back there.
            if column + 1 < wide || !gutter.lanes.is_empty() {
                x += gutter.width();
            }
        }
        self.size = (x, top_of(high));
        self.runs.clear();
        self.heads.clear();
        for (link, ((from, to), path)) in links.iter().zip(&paths).enumerate() {
            self.draw_path(link, (*from, *to), path);
        }
    }

    fn path(
        &self,
        (from, to): (usize, usize),
        taken: &BTreeSet<Slot>,
        gutters: &mut [Gutter],
        around: &mut BTreeMap<i32, Vec<(usize, i32, i32)>>,
    ) -> Path {
        let ((one, above), (other, below)) = (self.slots[from], self.slots[to]);
        let (start, end) = (middle(above), self.entry(from, to).1);
        // Out on the side of the other, and round to the same side when both
        // are in one column.
        let out = if other < one { one - 1 } else { one };
        let into = if other > one { other - 1 } else { other };
        let clear = || (one + 1..other).all(|column| !taken.contains(&(column, above)));
        if other > one && above == below && clear() {
            return Path::Straight;
        }
        if out == into {
            let lane = gutters[out].lane(from, sorted(start, end));
            return Path::Bent { gutter: out, lane };
        }
        let past = sorted(count(out), count(into));
        let rows = [
            top_of(below),
            top_of(below + 1),
            top_of(above),
            top_of(above + 1),
        ];
        let rows = rows.map(|top| top - 1);
        let free = |row: &&i32| {
            let others = around.get(*row).into_iter().flatten();
            let mut others = others.filter(|it| it.0 != from);
            !others.any(|it| over((it.1, it.2), past))
        };
        let row = *rows.iter().find(free).unwrap_or(&rows[0]);
        around.entry(row).or_default().push((from, past.0, past.1));
        Path::Around {
            out: (out, gutters[out].lane(from, sorted(start, row))),
            row,
            into: (into, gutters[into].lane(from, sorted(row, end))),
        }
    }

    /// Whether a line comes in from the left, and by which row. One that comes
    /// in where others leave has a row of its own.
    fn entry(&self, from: usize, to: usize) -> (bool, i32) {
        let left = self.slots[from].0 < self.slots[to].0;
        let row = middle(self.slots[to].1);
        (left, if left { row } else { row + 1 })
    }

    fn draw_path(&mut self, link: usize, (from, to): (usize, usize), path: &Path) {
        let wide = i32::from(WIDE);
        let (one, other) = (self.slots[from], self.slots[to]);
        let start = middle(one.1);
        let (left, end) = self.entry(from, to);
        // Lines begin and end in the border of a box, which is drawn over them.
        let first = if other.0 < one.0 {
            self.left[one.0]
        } else {
            self.left[one.0] + wide - 1
        };
        let last = if left {
            self.left[other.0]
        } else {
            self.left[other.0] + wide - 1
        };
        let lane = |gutter: usize, lane: usize| self.left[gutter] + wide + 1 + count(lane);
        let corners = match path {
            Path::Straight => vec![(first, start), (last, end)],
            Path::Bent { gutter, lane: at } => {
                let x = lane(*gutter, *at);
                vec![(first, start), (x, start), (x, end), (last, end)]
            }
            Path::Around { out, row, into } => {
                let (there, back) = (lane(out.0, out.1), lane(into.0, into.1));
                vec![
                    (first, start),
                    (there, start),
                    (there, *row),
                    (back, *row),
                    (back, end),
                    (last, end),
                ]
            }
        };
        for pair in corners.windows(2) {
            if pair[0] != pair[1] {
                let (from, to) = (pair[0], pair[1]);
                self.runs.push(Run { from, to, link });
            }
        }
        let head = if left {
            ((last - 1, end), '\u{25b8}', link)
        } else {
            ((last + 1, end), '\u{25c2}', link)
        };
        self.heads.push(head);
    }

    // ---- what the pane asks of it ----

    pub const fn size(&self) -> (i32, i32) {
        self.size
    }

    /// Every thing, column by column from the top.
    pub fn order(&self) -> &[usize] {
        &self.order
    }

    pub fn slot(&self, node: usize) -> Option<Slot> {
        self.slots.get(node).copied()
    }

    /// Who is in `slot`.
    pub fn holder(&self, slot: Slot) -> Option<usize> {
        self.slots.iter().position(|it| *it == slot)
    }

    /// The left cell of each column, and what it was made for.
    pub fn columns(&self) -> impl Iterator<Item = (i32, usize)> + '_ {
        let left = self.left.iter().copied();
        left.zip(self.ranks.iter().copied())
    }

    /// The top left cell of a box.
    pub fn corner(&self, node: usize) -> Option<(i32, i32)> {
        self.corner_of(self.slot(node)?)
    }

    /// The top left cell of a slot, whether or not a box is in it.
    pub fn corner_of(&self, (column, row): Slot) -> Option<(i32, i32)> {
        Some((*self.left.get(column)?, top_of(row)))
    }

    /// The slot that is nearest to a cell.
    pub fn slot_at(&self, x: i32, y: i32) -> Option<Slot> {
        let far = |left: i32| (left + i32::from(WIDE) / 2 - x).abs();
        let column = (0..self.left.len()).min_by_key(|at| far(self.left[*at]))?;
        let row = usize::try_from((y - 1).max(0) / PITCH).ok()?;
        Some((column, row))
    }

    /// The box under a cell.
    pub fn under(&self, x: i32, y: i32) -> Option<usize> {
        let inside = |node: &usize| {
            self.corner(*node).is_some_and(|(left, top)| {
                (left..left + i32::from(WIDE)).contains(&x)
                    && (top..top + i32::from(HIGH)).contains(&y)
            })
        };
        (0..self.slots.len()).find(inside)
    }

    /// The box somebody means by an arrow: in the next column that has any, what
    /// `from` is linked to before anything else, and then the nearest.
    pub fn toward(
        &self,
        from: usize,
        way: Way,
        links: &[(usize, usize)],
        shows: &dyn Fn(usize) -> bool,
    ) -> Option<usize> {
        let (column, row) = self.slot(from)?;
        let linked = |other: usize| {
            let pairs = [(from, other), (other, from)];
            links.iter().any(|link| pairs.contains(link))
        };
        let others = self.slots.iter().enumerate();
        let others = others.filter(|(node, _)| *node != from && shows(*node));
        let far = |(node, (to, at)): (usize, &Slot)| {
            let away = match way {
                Way::Left => column.checked_sub(*to),
                Way::Right => to.checked_sub(column),
                Way::Up if *to == column => row.checked_sub(*at),
                Way::Down if *to == column => at.checked_sub(row),
                Way::Up | Way::Down => None,
            };
            let away = away.filter(|away| *away > 0)?;
            let beside = matches!(way, Way::Left | Way::Right);
            Some((away, beside && !linked(node), at.abs_diff(row), node))
        };
        others.filter_map(far).min().map(|it| it.3)
    }

    /// The lines in `area`, whose top left cell is the cell `at` of the canvas.
    /// Those `lit` says so of are drawn over the others, and heavier.
    pub fn draw_lines(
        &self,
        area: Rect,
        at: (i32, i32),
        buf: &mut Buffer,
        (plain, strong): (Style, Style),
        lit: &dyn Fn(usize) -> bool,
    ) {
        let (wide, high) = (i32::from(area.width), i32::from(area.height));
        let cells = usize::from(area.width) * usize::from(area.height);
        let mut marks = [vec![0u8; cells], vec![0u8; cells]];
        let mut mark = |x: i32, y: i32, bits: u8, lit: bool| {
            let (x, y) = (x - at.0, y - at.1);
            if (0..wide).contains(&x)
                && (0..high).contains(&y)
                && let Ok(cell) = usize::try_from(y * wide + x)
            {
                marks[usize::from(lit)][cell] |= bits;
            }
        };
        for run in &self.runs {
            let lit = lit(run.link);
            let ((x0, x1), (y0, y1)) = (sorted(run.from.0, run.to.0), sorted(run.from.1, run.to.1));
            if y0 == y1 {
                // Only what shows is gone through.
                for x in x0.max(at.0)..=x1.min(at.0 + wide - 1) {
                    let bits = if x > x0 { LEFT } else { 0 } | if x < x1 { RIGHT } else { 0 };
                    mark(x, y0, bits, lit);
                }
            } else {
                for y in y0.max(at.1)..=y1.min(at.1 + high - 1) {
                    let bits = if y > y0 { UP } else { 0 } | if y < y1 { DOWN } else { 0 };
                    mark(x0, y, bits, lit);
                }
            }
        }
        let place = |cell: usize| {
            let (x, y) = (
                cell % usize::from(area.width),
                cell / usize::from(area.width),
            );
            let cell = |of: usize| u16::try_from(of).unwrap_or(0);
            (area.x + cell(x), area.y + cell(y))
        };
        for (marks, glyphs, style) in [(&marks[0], LIGHT, plain), (&marks[1], HEAVY, strong)] {
            let marked = marks.iter().enumerate().filter(|(_, bits)| **bits != 0);
            for (cell, bits) in marked {
                let glyph = glyphs[usize::from(*bits)];
                buf[place(cell)].set_char(glyph).set_style(style);
            }
        }
        for strong_ones in [false, true] {
            for ((x, y), glyph, link) in &self.heads {
                let (x, y) = (x - at.0, y - at.1);
                let seen = (0..wide).contains(&x) && (0..high).contains(&y);
                if !seen || lit(*link) != strong_ones {
                    continue;
                }
                if let Ok(cell) = usize::try_from(y * wide + x) {
                    let style = if strong_ones { strong } else { plain };
                    buf[place(cell)].set_char(*glyph).set_style(style);
                }
            }
        }
    }
}

const UP: u8 = 1;
const RIGHT: u8 = 2;
const DOWN: u8 = 4;
const LEFT: u8 = 8;

/// The character that leads to each side its bits name.
const LIGHT: [char; 16] = [
    ' ', '│', '─', '└', '│', '│', '┌', '├', '─', '┘', '─', '┴', '┐', '┤', '┬', '┼',
];
const HEAVY: [char; 16] = [
    ' ', '┃', '━', '┗', '┃', '┃', '┏', '┣', '━', '┛', '━', '┻', '┓', '┫', '┳', '╋',
];

#[cfg(test)]
mod tests {
    use super::*;

    /// The canvas as it is drawn, with each box as its number.
    fn drawn(graph: &Graph, nodes: usize) -> Vec<String> {
        let (wide, high) = graph.size();
        let area = Rect::new(
            0,
            0,
            u16::try_from(wide).unwrap(),
            u16::try_from(high).unwrap(),
        );
        let mut buf = Buffer::empty(area);
        let style = (Style::default(), Style::default());
        graph.draw_lines(area, (0, 0), &mut buf, style, &|_| false);
        for node in 0..nodes {
            let (x, y) = graph.corner(node).unwrap();
            for y in y..y + i32::from(HIGH) {
                for x in x..x + i32::from(WIDE) {
                    let at = (u16::try_from(x).unwrap(), u16::try_from(y).unwrap());
                    let glyph = char::from_digit(u32::try_from(node).unwrap(), 10).unwrap();
                    assert!(
                        !buf[at].symbol().chars().all(|c| c.is_ascii_digit()),
                        "two boxes at {at:?}"
                    );
                    buf[at].set_char(glyph);
                }
            }
        }
        (0..high)
            .map(|y| {
                let row = (0..wide).map(|x| {
                    let at = (u16::try_from(x).unwrap(), u16::try_from(y).unwrap());
                    buf[at].symbol().to_owned()
                });
                row.collect::<String>().trim_end().to_owned()
            })
            .collect()
    }

    /// Follow a line from where it leaves a box, and say where it ends.
    fn leads(graph: &Graph, link: usize) -> Vec<(i32, i32)> {
        let runs = graph.runs.iter().filter(|run| run.link == link);
        runs.flat_map(|run| [run.from, run.to]).collect()
    }

    const NONE: BTreeMap<usize, Slot> = BTreeMap::new();

    #[test]
    fn what_is_linked_is_in_one_row_and_its_line_is_straight() {
        // Two requirements, each with a task, whose order is crossed.
        let ranks = [0, 0, 1, 1, 2];
        let links = [(0, 3), (1, 2), (3, 4)];
        let graph = Graph::new(&ranks, &links, &NONE);
        for (from, to) in links {
            let (one, other) = (graph.slots[from], graph.slots[to]);
            assert_eq!(one.1, other.1, "{from} to {to}");
        }
        let text = drawn(&graph, 5).join("\n");
        let straight = "\u{2500}\u{2500}\u{2500}\u{25b8}";
        assert_eq!(text.matches(straight).count(), 3, "{text}");
        assert_eq!(graph.order().len(), 5);
    }

    #[test]
    fn a_line_goes_around_what_is_between_and_back_to_its_own_column() {
        // 0 leads past 1 to 2; 3 is under 0 and waits for it.
        let ranks = [0, 1, 2, 0];
        let links = [(0, 1), (1, 2), (0, 2), (3, 0)];
        let graph = Graph::new(&ranks, &links, &NONE);
        let rows = drawn(&graph, 4);
        for (link, (from, to)) in links.into_iter().enumerate() {
            let cells = leads(&graph, link);
            let touches =
                |node: usize, cell: &(i32, i32)| graph.under(cell.0, cell.1) == Some(node);
            assert!(touches(from, cells.first().unwrap()), "{link} {rows:#?}");
            assert!(touches(to, cells.last().unwrap()), "{link} {rows:#?}");
            // No line passes through a box it has nothing to do with.
            for run in graph.runs.iter().filter(|run| run.link == link) {
                let ((x0, x1), (y0, y1)) =
                    (sorted(run.from.0, run.to.0), sorted(run.from.1, run.to.1));
                for (x, y) in (x0..=x1).flat_map(|x| (y0..=y1).map(move |y| (x, y))) {
                    let under = graph.under(x, y);
                    assert!(
                        under.is_none_or(|node| node == from || node == to),
                        "{link} at {x},{y} {rows:#?}"
                    );
                }
            }
        }
        let text = rows.join("\n");
        assert_eq!(text.matches('\u{25c2}').count(), 1, "{text}");
        // The two that lead to the last one come in together.
        assert_eq!(text.matches('\u{25b8}').count(), 2, "{text}");
    }

    #[test]
    fn a_box_that_is_moved_leaves_the_others_where_they_are() {
        let ranks = [0, 0, 0, 1];
        let links = [(0, 3)];
        let before = Graph::new(&ranks, &links, &NONE);
        let moved = BTreeMap::from([(0, (1, 2))]);
        let after = Graph::new(&ranks, &links, &moved);
        assert_eq!(after.slot(0), Some((1, 2)));
        for node in 1..4 {
            assert_eq!(before.slot(node), after.slot(node));
        }
        assert_eq!(before.order(), after.order());
        // Somebody put it where another is by itself: that one makes room.
        let onto = Graph::new(&ranks, &links, &BTreeMap::from([(0, (0, 1))]));
        assert_eq!(onto.slot(0), Some((0, 1)));
        assert_eq!(onto.slot(1), Some((0, 2)));
        assert_eq!(onto.slot(2), Some((0, 3)));
        // Two of them in one place: the second has a row of its own.
        let both = BTreeMap::from([(0, (0, 1)), (1, (0, 1))]);
        let both = Graph::new(&ranks, &links, &both);
        let slots: BTreeSet<Slot> = (0..4).filter_map(|node| both.slot(node)).collect();
        assert_eq!(slots.len(), 4);
    }

    #[test]
    fn an_arrow_goes_to_what_is_linked_in_the_next_column() {
        let ranks = [0, 1, 1, 1, 2];
        let links = [(0, 3)];
        let graph = Graph::new(&ranks, &links, &NONE);
        let go = |from, way| graph.toward(from, way, &links, &|_| true);
        assert_eq!(go(0, Way::Right), Some(3));
        assert_eq!(go(3, Way::Left), Some(0));
        assert_eq!(go(0, Way::Left), None);
        assert_eq!(go(0, Way::Up), None);
        // What is hidden by a filter is passed over.
        let some = graph.toward(0, Way::Right, &links, &|node| node == 4);
        assert_eq!(some, Some(4));
        let corner = graph.corner(3).unwrap();
        assert_eq!(graph.under(corner.0, corner.1), Some(3));
        assert_eq!(graph.under(corner.0, corner.1 - 1), None);
    }

    #[test]
    fn nothing_and_very_much_have_a_place() {
        let none = Graph::new(&[], &[], &NONE);
        assert_eq!(none.size(), (0, 1));
        assert_eq!(none.toward(0, Way::Down, &[], &|_| true), None);
        // Everything leads to everything: more lines than there are lanes.
        let ranks: Vec<usize> = (0..60).map(|node| node / 20).collect();
        let links: Vec<(usize, usize)> = (0..60)
            .flat_map(|from| (from + 1..60).map(move |to| (from, to)))
            .collect();
        let graph = Graph::new(&ranks, &links, &NONE);
        let slots: BTreeSet<Slot> = (0..60).filter_map(|node| graph.slot(node)).collect();
        assert_eq!(slots.len(), 60);
        assert!(graph.size().0 < 3 * (24 + 8) + 1);
    }
}
