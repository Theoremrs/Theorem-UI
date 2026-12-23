//! Untrusted text made safe to show and to put in a semantic node: what a
//! terminal or a screen reader would act on or hide is spelled out, so a
//! name, a reason or a report reads as what it is.
//!
//! `str::escape_debug` is not used. It does spell out controls, bidirectional
//! controls, zero-width and joiner marks, the soft hyphen, the BOM and
//! U+2028/2029, but it also rewrites printable text the panels must show as
//! it is (`"` and `\` get a backslash, a combining mark and U+00A0 are
//! escaped), and it writes `\n` and `\t` where the panels spell `\u{a}` and
//! `\u{9}`. The list below is the set it would have to be filtered down to.

/// A character a terminal or a reader would act on or hide, beyond the
/// control characters: everything Unicode calls default ignorable (the
/// bidirectional overrides and isolates, zero-width and joiner marks, soft
/// hyphen, BOM, variation selectors, fillers and tags among them), the line and
/// paragraph separators, the other invisible format marks and the blank braille
/// cell. The standard library has no test for these, so the ranges are listed.
/// A selector or joiner that shapes an emoji is kept: see [`shapes_emoji`].
pub fn hidden(c: char) -> bool {
    matches!(
        c,
        '\u{ad}'
            | '\u{34f}'
            | '\u{600}'..='\u{605}'
            | '\u{61c}'
            | '\u{6dd}'
            | '\u{70f}'
            | '\u{890}'..='\u{891}'
            | '\u{8e2}'
            | '\u{115f}'..='\u{1160}'
            | '\u{17b4}'..='\u{17b5}'
            | '\u{180b}'..='\u{180f}'
            | '\u{200b}'..='\u{200f}'
            | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{fe00}'..='\u{fe0f}'
            | '\u{feff}'
            | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffc}'
            | '\u{110bd}'
            | '\u{110cd}'
            | '\u{13430}'..='\u{1343f}'
            | '\u{1bca0}'..='\u{1bca3}'
            | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e0fff}'
    )
}

/// Unicode's Extended_Pictographic, by block: the standard library has no emoji
/// property. Flag letters and skin tones are not among them.
fn emoji(c: char) -> bool {
    matches!(
        c,
        '\u{a9}'
            | '\u{ae}'
            | '\u{203c}'
            | '\u{2049}'
            | '\u{2122}'
            | '\u{2139}'
            | '\u{2194}'..='\u{2199}'
            | '\u{21a9}'..='\u{21aa}'
            | '\u{231a}'..='\u{231b}'
            | '\u{2328}'
            | '\u{23cf}'
            | '\u{23e9}'..='\u{23f3}'
            | '\u{23f8}'..='\u{23fa}'
            | '\u{24c2}'
            | '\u{25aa}'..='\u{25ab}'
            | '\u{25b6}'
            | '\u{25c0}'
            | '\u{25fb}'..='\u{25fe}'
            | '\u{2600}'..='\u{27bf}'
            | '\u{2934}'..='\u{2935}'
            | '\u{2b05}'..='\u{2b07}'
            | '\u{2b1b}'..='\u{2b1c}'
            | '\u{2b50}'
            | '\u{2b55}'
            | '\u{3030}'
            | '\u{303d}'
            | '\u{3297}'
            | '\u{3299}'
            | '\u{1f000}'..='\u{1f1e5}'
            | '\u{1f200}'..='\u{1f3fa}'
            | '\u{1f400}'..='\u{1faff}'
            | '\u{1fc00}'..='\u{1fffd}'
    )
}

/// Whether the character at `i` is U+FE0F asking for the emoji form of what is
/// before it: an emoji, or the digit of a keycap.
pub fn selects_emoji(chars: &[char], i: usize) -> bool {
    chars[i] == '\u{fe0f}'
        && i > 0
        && (emoji(chars[i - 1])
            || (matches!(chars[i - 1], '0'..='9' | '#' | '*')
                && chars.get(i + 1) == Some(&'\u{20e3}')))
}

/// Whether the character at `i` is the joiner of an emoji sequence (a family,
/// a profession): U+200D with an emoji on both sides, the one before it perhaps
/// followed by its selector or skin tone. Beside anything else it is spelled
/// out, so that `.` U+200D `./` cannot read as `../`.
pub fn joins_emoji(chars: &[char], i: usize) -> bool {
    if chars[i] != '\u{200d}' || !chars.get(i + 1).is_some_and(|&c| emoji(c)) {
        return false;
    }
    let mut before = chars[..i].iter().rev();
    match before.next() {
        Some('\u{fe0f}' | '\u{1f3fb}'..='\u{1f3ff}') => before.next().is_some_and(|&c| emoji(c)),
        Some(&c) => emoji(c),
        None => false,
    }
}

/// Whether the hidden character at `i` only shapes the emoji it stands next to,
/// and so is neither spelled out nor dropped.
pub fn shapes_emoji(chars: &[char], i: usize) -> bool {
    selects_emoji(chars, i) || joins_emoji(chars, i)
}

/// `text` with every control or hidden character spelled out as `\u{..}`;
/// everything else, quotes and backslashes included, is left as it is, and so
/// are the joiner and selector of an emoji ([`shapes_emoji`]).
pub fn visible(text: &str) -> String {
    if !text.chars().any(|c| c.is_control() || hidden(c)) {
        return text.to_owned();
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        if (c.is_control() || hidden(c)) && !shapes_emoji(&chars, i) {
            out.push_str(&format!("\\u{{{:x}}}", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

/// What shows as nothing or as a blank in a request a person is asked to
/// approve: [`hidden`] and every space but the plain one. Panels that take
/// typing keep those spaces.
pub fn unseen(c: char) -> bool {
    hidden(c) || (c != ' ' && !c.is_control() && c.is_whitespace())
}

/// [`visible`] for a request to approve: every control and [`unseen`]
/// character spelled out, but for what [`shapes_emoji`].
pub fn visible_request(text: &str) -> String {
    spell_request(text, false)
}

/// [`visible_request`], with line breaks and tabs kept.
pub fn escaped_request(text: &str) -> String {
    spell_request(text, true)
}

fn spell_request(text: &str, layout: bool) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        let kept = !(c.is_control() || unseen(c))
            || (layout && matches!(c, '\n' | '\t'))
            || shapes_emoji(&chars, i);
        if kept {
            out.push(c);
        } else {
            out.push_str(&format!("\\u{{{:x}}}", u32::from(c)));
        }
    }
    out
}

/// Characters with no space after which a zero-width space is a wrap point.
const WRAP_AFTER: usize = 40;

/// `text` cut at its wrap points: a zero-width space after exactly 40
/// characters with no space or line break, where a long word may break. The
/// cut drops it. Any other zero-width space stays in its piece, to be spelled
/// out like the rest of [`visible`]'s set.
pub fn wrap_pieces(text: &str) -> Vec<&str> {
    let mut pieces = Vec::new();
    let (mut start, mut word) = (0, 0);
    for (at, c) in text.char_indices() {
        let after = at + c.len_utf8();
        let wraps = c == '\u{200b}'
            && word == WRAP_AFTER
            && text[after..].chars().next().is_some_and(|next| next != ' ');
        if wraps {
            pieces.push(&text[start..at]);
            (start, word) = (after, 0);
        } else if c == ' ' || c == '\n' {
            word = 0;
        } else {
            word += 1;
        }
    }
    pieces.push(&text[start..]);
    pieces
}

#[cfg(test)]
mod tests {
    use super::{escaped_request, hidden, visible, visible_request, wrap_pieces};

    #[test]
    fn only_a_zero_width_space_after_forty_characters_is_a_wrap_point() {
        let (a, b) = ("x".repeat(40), "y".repeat(40));
        let wrapped = format!("{a}\u{200b}{b}\u{200b}z");
        assert_eq!(wrap_pieces(&wrapped), [a.as_str(), b.as_str(), "z"]);
        for kept in [
            format!("{}\u{200b}z", "x".repeat(39)),
            format!("{}\u{200b}z", "x".repeat(41)),
            format!("{a}\u{200b}"),
            format!("{a}\u{200b} z"),
            format!("{a} \u{200b}z"),
            "a\u{200b}b".to_owned(),
        ] {
            assert_eq!(wrap_pieces(&kept), [kept.as_str()]);
        }
    }

    #[test]
    fn plain_text_is_unchanged_including_what_escape_debug_would_change() {
        for plain in [
            "https://a.example/é",
            "say \"hi\" \\ there",
            "e\u{301}",
            "a\u{a0}b",
            "日本語",
        ] {
            assert_eq!(visible(plain), plain);
        }
    }

    #[test]
    fn the_joiner_inside_an_emoji_sequence_stays_and_any_other_joiner_is_spelled_out() {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
        let flag = "\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}";
        assert_eq!(visible(family), family);
        assert_eq!(visible(&format!("{flag}\u{7}")), format!("{flag}\\u{{7}}"));
        assert_eq!(visible("a\u{200d}b"), "a\\u{200d}b");
        assert_eq!(visible("\u{200d}\u{1F467}"), "\\u{200d}\u{1F467}");
        assert_eq!(visible("\u{1F467}\u{200d}"), "\u{1F467}\\u{200d}");
        assert_eq!(
            visible("\u{1F468}\u{200d}\u{202e}\u{1F467}"),
            "\u{1F468}\\u{200d}\\u{202e}\u{1F467}"
        );
    }

    #[test]
    fn a_selector_or_joiner_stays_only_where_it_shapes_an_emoji() {
        for kept in [
            "\u{2764}\u{fe0f}",
            "1\u{fe0f}\u{20e3}",
            "\u{1f468}\u{200d}\u{1f469}",
            "\u{1f469}\u{1f3fd}\u{200d}\u{1f4bb}",
        ] {
            assert_eq!(visible(kept), kept);
            assert_eq!(visible_request(kept), kept);
        }
        // `.`, a joiner and `./` must not read as `../`; nor a dot leader beside one.
        assert_eq!(visible_request(".\u{200d}./"), ".\\u{200d}./");
        assert_eq!(visible_request("\u{2024}\u{200d}./"), "\u{2024}\\u{200d}./");
        assert_eq!(visible("a\u{fe0f} 1\u{fe0f}"), "a\\u{fe0f} 1\\u{fe0f}");
    }

    #[test]
    fn a_request_spells_every_character_that_draws_nothing() {
        for c in [
            '\u{34f}',
            '\u{a0}',
            '\u{115f}',
            '\u{180b}',
            '\u{2800}',
            '\u{3000}',
            '\u{3164}',
            '\u{fe00}',
            '\u{fe0f}',
            '\u{ffa0}',
            '\u{fffc}',
            '\u{1d173}',
            '\u{e0000}',
            '\u{e0041}',
            '\u{e007f}',
            '\u{e0100}',
            '\u{e01ef}',
        ] {
            let text = format!("a{c}b");
            let spelled = format!("a\\u{{{:x}}}b", u32::from(c));
            assert_eq!(visible_request(&text), spelled);
            assert_eq!(escaped_request(&text), spelled);
        }
        assert_eq!(escaped_request("a\n\tb c"), "a\n\tb c");
        assert_eq!(visible_request("a\nb"), "a\\u{a}b");
        let family = "\u{1f468}\u{200d}\u{1f469}";
        assert_eq!(visible_request(family), family);
        assert_eq!(visible_request("-\u{200d}-"), "-\\u{200d}-");
        assert_eq!(
            visible_request("\u{1f468}\u{e0041}\u{200d}\u{1f469}"),
            "\u{1f468}\\u{e0041}\\u{200d}\u{1f469}"
        );
    }

    #[test]
    fn controls_and_hidden_characters_are_spelled_out() {
        assert_eq!(visible("a\u{1b}[31mb"), "a\\u{1b}[31mb");
        assert_eq!(visible("x\u{202e}y\n"), "x\\u{202e}y\\u{a}");
        assert_eq!(visible("\u{85}\u{7f}\t"), "\\u{85}\\u{7f}\\u{9}");
    }

    #[test]
    fn every_hidden_range_is_spelled_out_at_both_ends() {
        for c in [
            '\u{ad}', '\u{61c}', '\u{180e}', '\u{200b}', '\u{200f}', '\u{2028}', '\u{2029}',
            '\u{202a}', '\u{202e}', '\u{2060}', '\u{2066}', '\u{2069}', '\u{206f}', '\u{feff}',
            '\u{fff9}', '\u{fffb}',
        ] {
            assert!(hidden(c), "{c:?}");
            assert_eq!(
                visible(&c.to_string()),
                format!("\\u{{{:x}}}", u32::from(c))
            );
        }
        for c in [
            '\u{34f}',
            '\u{3164}',
            '\u{fe01}',
            '\u{fe0f}',
            '\u{2800}',
            '\u{e0041}',
        ] {
            assert!(hidden(c), "{c:?}");
        }
        assert!(!hidden('a') && !hidden('\u{2070}') && !hidden('\u{a0}'));
    }
}
