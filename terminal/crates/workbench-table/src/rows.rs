//! The rows a pane holds: a few pages of the order and filter it asked for,
//! however many rows the table has.

use theorem_workbench_core::table::{TablePick, TableRow};

/// Rows asked for at a time. Offsets are multiples of it, so pages meet.
pub(crate) const PAGE: u32 = 200;
/// The most pages held. The farthest from the cursor goes first.
const PAGES: usize = 4;

#[derive(Debug, Default)]
pub(crate) struct Rows {
    pages: Vec<(u64, Vec<TableRow>)>,
    /// Rows the filter leaves, and rows there are.
    pub matched: u64,
    pub total: u64,
}

impl Rows {
    pub fn take(&mut self, offset: u64, rows: Vec<TableRow>, near: u64) {
        self.pages.retain(|(at, _)| *at != offset);
        if !rows.is_empty() {
            self.pages.push((offset, rows));
        }
        while self.pages.len() > PAGES {
            let apart = |(offset, _): &(u64, Vec<TableRow>)| offset.abs_diff(page_of(near));
            let farthest = (0..self.pages.len()).max_by_key(|at| apart(&self.pages[*at]));
            self.pages.remove(farthest.unwrap_or(0));
        }
    }

    pub fn at(&self, place: u64) -> Option<&TableRow> {
        self.pages.iter().find_map(|(offset, rows)| {
            let at = usize::try_from(place.checked_sub(*offset)?).ok()?;
            rows.get(at)
        })
    }

    /// The row that was picked, when it is held, and its place.
    pub fn find(&self, pick: &TablePick, revision: &str) -> Option<(u64, &TableRow)> {
        self.pages.iter().find_map(|(offset, rows)| {
            let at = rows.iter().position(|row| is(pick, row, revision))?;
            Some((offset + at as u64, &rows[at]))
        })
    }

    /// The page to ask for next, for the rows from `from` up to `to`.
    pub fn missing(&self, from: u64, to: u64) -> Option<u64> {
        let place = (from..to.min(self.matched)).find(|place| self.at(*place).is_none())?;
        Some(page_of(place))
    }

    pub fn held(&self) -> usize {
        self.pages.iter().map(|(_, rows)| rows.len()).sum()
    }
}

/// The offset of the page the row at `place` is on.
pub(crate) fn page_of(place: u64) -> u64 {
    place - place % u64::from(PAGE)
}

pub(crate) fn is(pick: &TablePick, row: &TableRow, revision: &str) -> bool {
    match pick {
        TablePick::Key { key } => row.key.as_ref() == Some(key),
        TablePick::Place {
            row: place,
            revision: seen,
        } => *place == row.row && seen == revision,
    }
}

/// How `row` is followed from now on: by its key, when the table has one.
pub(crate) fn pick(row: &TableRow, revision: &str) -> TablePick {
    match &row.key {
        Some(key) => TablePick::Key { key: key.clone() },
        None => TablePick::Place {
            row: row.row,
            revision: revision.to_owned(),
        },
    }
}
