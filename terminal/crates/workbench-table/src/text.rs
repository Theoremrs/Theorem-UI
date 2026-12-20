//! What somebody types about numbers, and what two of them are apart.

use theorem_workbench_text::visible::visible;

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
