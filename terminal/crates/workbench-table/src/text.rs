//! Cells and numbers as the pane writes them.

use theorem_workbench_text::visible::visible;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

pub(crate) fn width(text: &str) -> usize {
    UnicodeWidthStr::width(text)
}

/// `text` in `max` columns, with an ellipsis where it was cut: a number that
/// lost its end would read as another one.
pub(crate) fn fit(text: &str, max: usize) -> String {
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
pub(crate) fn wrap(text: &str, width: u16) -> Vec<String> {
    textwrap::wrap(text, usize::from(width.max(1)))
        .into_iter()
        .map(std::borrow::Cow::into_owned)
        .collect()
}

/// The parts of `parts` that fit whole in `lines` lines of `max` columns, in
/// order, two spaces between them. The first always shows, cut if it must be.
pub(crate) fn pack(parts: &[String], max: usize, lines: usize) -> Vec<String> {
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
pub(crate) fn whole(parts: &[String], max: usize) -> String {
    pack(parts, max, 1).pop().unwrap_or_default()
}

/// The second number less the first, when both are numbers. Twelve digits hide
/// the bits a subtraction is off by.
pub(crate) fn difference(one: &str, other: &str) -> Option<String> {
    let number = |text: &str| text.trim().parse::<f64>().ok().filter(|n| n.is_finite());
    let apart = number(other)? - number(one)?;
    let twelve: f64 = format!("{apart:.11e}").parse().ok()?;
    Some(if twelve == 0.0 {
        "the same".to_owned()
    } else {
        format!("{twelve:+}")
    })
}

/// `count` of `thing`, with an `s` when there is not one.
pub(crate) fn count(count: u64, thing: &str) -> String {
    format!(
        "{} {thing}{}",
        grouped(count),
        if count == 1 { "" } else { "s" }
    )
}

/// A whole number with commas between its thousands.
pub(crate) fn grouped(number: u64) -> String {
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
pub(crate) fn short(revision: &str) -> String {
    let bare = revision.rsplit(':').next().unwrap_or(revision);
    visible(&bare.chars().take(12).collect::<String>())
}

/// The moment `ms` after 1970 began, as a date and a time that is the same
/// wherever it is read.
pub(crate) fn stamp(ms: u64) -> String {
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

/// `name = number` pairs with commas between them.
pub(crate) fn pairs(text: &str) -> Result<Vec<(String, f64)>, String> {
    text.split(',')
        .filter(|part| !part.trim().is_empty())
        .map(|part| {
            let (name, number) = part.split_once('=').ok_or_else(|| {
                format!(
                    "Write it as a name and a number: {} = 0.5",
                    visible(part.trim())
                )
            })?;
            let name = name.trim().trim_start_matches('$').to_owned();
            match number.trim().parse::<f64>() {
                Ok(number) if number.is_finite() && !name.is_empty() => Ok((name, number)),
                _ if name.is_empty() => Err("Give the number a name: limit = 0.5".to_owned()),
                _ => Err(format!("{} is not a number.", visible(number.trim()))),
            }
        })
        .collect()
}

/// The `$names` an expression uses, outside its quoted text.
pub(crate) fn parameters(expression: &str) -> Vec<String> {
    let mut names: Vec<String> = vec![];
    let mut quote = None;
    let mut rest = expression.chars().peekable();
    while let Some(c) = rest.next() {
        match quote {
            Some(open) if c == open => quote = None,
            Some(_) => {}
            None if matches!(c, '\'' | '"' | '`') => quote = Some(c),
            None if c == '$' => {
                let mut name = String::new();
                while let Some(next) = rest.next_if(|c| c.is_alphanumeric() || *c == '_') {
                    name.push(next);
                }
                if !name.is_empty() && !names.contains(&name) {
                    names.push(name);
                }
            }
            None => {}
        }
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_difference_is_of_numbers_and_has_no_stray_digits() {
        assert_eq!(difference("0.82", "0.64").as_deref(), Some("-0.18"));
        assert_eq!(difference("1", "1.0").as_deref(), Some("the same"));
        assert_eq!(difference("teal", "1"), None);
        assert_eq!(difference("NaN", "1"), None);
    }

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
    fn the_values_a_filter_wants_are_found_outside_its_quotes() {
        assert_eq!(
            parameters("a < $limit and b = '$not' or `$nor` > $limit + $more"),
            ["limit", "more"]
        );
        assert_eq!(
            pairs("limit = 0.5, $more=2").unwrap(),
            [("limit".to_owned(), 0.5), ("more".to_owned(), 2.0)]
        );
        assert!(pairs("limit").unwrap_err().contains("limit = 0.5"));
        assert!(pairs("limit = half").unwrap_err().contains("half"));
        assert!(pairs("limit = inf").is_err());
    }
}
