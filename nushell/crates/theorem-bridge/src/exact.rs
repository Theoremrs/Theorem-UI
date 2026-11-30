//! Loss-aware values between host JSON and the shell.
//!
//! The host answers JSON; a shell table must not quietly change what it said. The rules:
//!
//! - A JSON integer that fits `i64` becomes [`Exact::Int`]; one that does not is refused, never
//!   rounded through `f64`.
//! - A JSON float stays [`Exact::Float`] (the host already sent an `f64`).
//! - `null` becomes [`Exact::Nothing`]; a missing key stays missing (records keep only the keys sent).
//! - [`IntegerText`] stays text: the owner chose a string so that no consumer rounds it.
//! - Going back to the host, only these shapes are sent. Binary, dates, closures and custom
//!   values have no declared schema here and are refused by the caller before they reach this type.

use serde_json::{Map, Number, Value};

/// A value as the host sent it, with nothing approximated.
#[derive(Debug, Clone, PartialEq)]
pub enum Exact {
    /// JSON `null`.
    Nothing,
    /// JSON `true` / `false`.
    Bool(bool),
    /// A JSON integer within `i64`.
    Int(i64),
    /// A JSON number with a fraction or exponent.
    Float(f64),
    /// A JSON string, including any [`IntegerText`].
    String(String),
    /// A JSON array.
    List(Vec<Exact>),
    /// A JSON object, in the order the host sent it.
    Record(Vec<(String, Exact)>),
}

/// Why a value could not be carried exactly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InexactError {
    /// Where in the value, as a dotted path (`runs.3.exit_code`).
    pub path: String,
    /// What was wrong.
    pub why: String,
}

impl std::fmt::Display for InexactError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let at = if self.path.is_empty() {
            "the value"
        } else {
            self.path.as_str()
        };
        write!(f, "{at}: {}", self.why)
    }
}

impl std::error::Error for InexactError {}

impl Exact {
    /// Reads host JSON without loss.
    ///
    /// # Errors
    ///
    /// [`InexactError`] naming the first integer that does not fit `i64` or float that is not finite.
    pub fn from_json(value: &Value) -> Result<Self, InexactError> {
        Self::at(value, &mut Vec::new())
    }

    fn at(value: &Value, path: &mut Vec<String>) -> Result<Self, InexactError> {
        Ok(match value {
            Value::Null => Self::Nothing,
            Value::Bool(b) => Self::Bool(*b),
            Value::Number(n) => number(n).map_err(|why| InexactError {
                path: path.join("."),
                why,
            })?,
            Value::String(s) => Self::String(s.clone()),
            Value::Array(items) => {
                let mut out = Vec::with_capacity(items.len());
                for (i, item) in items.iter().enumerate() {
                    path.push(i.to_string());
                    out.push(Self::at(item, path)?);
                    path.pop();
                }
                Self::List(out)
            }
            Value::Object(fields) => {
                let mut out = Vec::with_capacity(fields.len());
                for (key, item) in fields {
                    path.push(key.clone());
                    out.push((key.clone(), Self::at(item, path)?));
                    path.pop();
                }
                Self::Record(out)
            }
        })
    }

    /// The JSON this value came from (or will be sent as).
    ///
    /// # Errors
    ///
    /// [`InexactError`] when a float is not finite, which JSON cannot carry.
    pub fn to_json(&self) -> Result<Value, InexactError> {
        Ok(match self {
            Self::Nothing => Value::Null,
            Self::Bool(b) => Value::Bool(*b),
            Self::Int(i) => Value::Number((*i).into()),
            Self::Float(f) => {
                Number::from_f64(*f)
                    .map(Value::Number)
                    .ok_or_else(|| InexactError {
                        path: String::new(),
                        why: format!("{f} is not a finite number"),
                    })?
            }
            Self::String(s) => Value::String(s.clone()),
            Self::List(items) => {
                Value::Array(items.iter().map(Self::to_json).collect::<Result<_, _>>()?)
            }
            Self::Record(fields) => {
                let mut map = Map::with_capacity(fields.len());
                for (k, v) in fields {
                    map.insert(k.clone(), v.to_json()?);
                }
                Value::Object(map)
            }
        })
    }

    /// The field named `key`, when this is a record that has it.
    #[must_use]
    pub fn field(&self, key: &str) -> Option<&Self> {
        match self {
            Self::Record(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    /// The text, when this is a string.
    #[must_use]
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(s) => Some(s),
            _ => None,
        }
    }
}

fn number(n: &Number) -> Result<Exact, String> {
    if let Some(i) = n.as_i64() {
        return Ok(Exact::Int(i));
    }
    if n.is_u64() {
        return Err(format!(
            "{n} does not fit a 64-bit signed integer; the bridge will not round it"
        ));
    }
    match n.as_f64() {
        Some(f) if f.is_finite() => Ok(Exact::Float(f)),
        _ => Err(format!("{n} is not a finite number")),
    }
}

/// A non-negative integer carried as decimal text (`/^(?:0|[1-9]\d*)$/`), the form Theorem uses
/// for sequences, byte counts and positions that may exceed what a float holds.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct IntegerText(String);

/// Why text is not [`IntegerText`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseIntegerTextError(String);

impl std::fmt::Display for ParseIntegerTextError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?} is not non-negative decimal integer text", self.0)
    }
}

impl std::error::Error for ParseIntegerTextError {}

impl std::str::FromStr for IntegerText {
    type Err = ParseIntegerTextError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let ok = match s.as_bytes() {
            [b'0'] => true,
            [first, rest @ ..] => {
                (b'1'..=b'9').contains(first) && rest.iter().all(u8::is_ascii_digit)
            }
            [] => false,
        };
        if ok {
            Ok(Self(s.to_owned()))
        } else {
            Err(ParseIntegerTextError(s.to_owned()))
        }
    }
}

impl IntegerText {
    /// The decimal text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for IntegerText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn integers_beyond_i64_are_refused_with_their_path() {
        let err = Exact::from_json(&json!({"runs": [{"bytes": 1}, {"bytes": u64::MAX}]}))
            .expect_err("u64::MAX does not fit");
        assert_eq!(err.path, "runs.1.bytes");
    }

    #[test]
    fn null_is_nothing_and_missing_keys_stay_missing() {
        let v = Exact::from_json(&json!({"exit_code": null})).expect("exact");
        assert_eq!(v.field("exit_code"), Some(&Exact::Nothing));
        assert_eq!(v.field("reason"), None);
    }

    #[test]
    fn key_order_and_integer_text_survive_a_round_trip() {
        let src = json!({"z": 1, "a": "18446744073709551616", "m": [1.5, true, null]});
        let v = Exact::from_json(&src).expect("exact");
        assert_eq!(
            v.field("a").and_then(Exact::as_str),
            Some("18446744073709551616")
        );
        let back = v.to_json().expect("finite");
        assert_eq!(
            serde_json::to_string(&back).expect("json"),
            serde_json::to_string(&src).expect("json")
        );
    }

    #[test]
    fn integer_text_matches_the_owner_form_exactly() {
        for good in ["0", "7", "10", "18446744073709551616"] {
            assert!(good.parse::<IntegerText>().is_ok(), "{good}");
        }
        for bad in ["", "-1", "-0", "01", "+1", " 1", "1.0", "1e3"] {
            assert!(bad.parse::<IntegerText>().is_err(), "{bad}");
        }
    }

    #[test]
    fn a_non_finite_float_cannot_be_sent() {
        assert!(Exact::Float(f64::NAN).to_json().is_err());
    }
}
