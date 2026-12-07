//! Loss-aware values between host JSON and the shell.
//!
//! The host answers JSON; a shell table must not quietly change what it said. The rules:
//!
//! - A JSON integer that fits `i64` becomes [`Exact::Int`]; one that does not is refused, never
//!   rounded through `f64`. Numbers are read with their source text (`arbitrary_precision`), so an
//!   integer literal wider than `u64` is refused too instead of arriving as a float.
//! - A JSON float stays [`Exact::Float`] (the host already sent an `f64`).
//! - `null` becomes [`Exact::Nothing`]; a missing key stays missing (records keep only the keys sent).
//! - [`IntegerText`] stays text: the owner chose a string so that no consumer rounds it.
//! - Bytes use the explicit form `theorem.canonical-json/1` writes for a `Uint8Array`:
//!   `{"$bytes":"<lowercase hex>","type":"Uint8Array"}` becomes [`Exact::Bytes`] and back. The SDK
//!   specification names no host wire form for binary; this is the owner's own canonical encoding,
//!   never a stringification, and a live host's acceptance of it as an operation argument is not
//!   established here. A `$bytes` object of another `type` stays an ordinary record; a malformed
//!   `Uint8Array` one is refused.
//! - Going back to the host, only these shapes are sent. Dates, closures and custom values have no
//!   declared schema here and are refused by the caller before they reach this type.
//!
//! [`Exact::canonical_json`] and [`Exact::digest`] write the same canonical form and `sha256:`
//! digest as `src/lib/blocks/artifact-runtime/digest.ts`, for the values both sides can write
//! exactly; the shared vectors in `docs/plans/theorem-workbench-0.2/vectors/exact-integers.json`
//! pin the two together.

use serde_json::{Map, Number, Value};
use sha2::{Digest, Sha256};

/// The key of the canonical bytes encoding.
const BYTES_KEY: &str = "$bytes";
/// The key naming the bytes encoding's original type.
const TYPE_KEY: &str = "type";
/// The only type this bridge reads back as [`Exact::Bytes`].
const BYTES_TYPE: &str = "Uint8Array";
/// Object keys that `theorem.canonical-json/1` reserves for its explicit encodings.
const RESERVED_KEYS: [&str; 3] = ["$bigint", BYTES_KEY, "$date"];
/// The largest integer a JavaScript number holds exactly (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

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
    /// Binary data, carried as the canonical `{"$bytes","type":"Uint8Array"}` object.
    Bytes(Vec<u8>),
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

impl InexactError {
    fn here(why: impl Into<String>) -> Self {
        Self {
            path: String::new(),
            why: why.into(),
        }
    }
}

impl Exact {
    /// Reads host JSON without loss.
    ///
    /// # Errors
    ///
    /// [`InexactError`] naming the first integer that does not fit `i64`, float that is not
    /// finite, or malformed `Uint8Array` encoding.
    pub fn from_json(value: &Value) -> Result<Self, InexactError> {
        Self::at(value, &mut Vec::new())
    }

    fn at(value: &Value, path: &mut Vec<String>) -> Result<Self, InexactError> {
        let fail = |path: &[String], why: String| InexactError {
            path: path.join("."),
            why,
        };
        Ok(match value {
            Value::Null => Self::Nothing,
            Value::Bool(b) => Self::Bool(*b),
            Value::Number(n) => number(n).map_err(|why| fail(path, why))?,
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
                if let Some(bytes) = tagged_bytes(fields).map_err(|why| fail(path, why))? {
                    return Ok(Self::Bytes(bytes));
                }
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
            Self::Float(f) => Number::from_f64(*f)
                .map(Value::Number)
                .ok_or_else(|| InexactError::here(format!("{f} is not a finite number")))?,
            Self::String(s) => Value::String(s.clone()),
            Self::Bytes(bytes) => {
                let mut map = Map::with_capacity(2);
                map.insert(BYTES_KEY.to_owned(), Value::String(hex(bytes)));
                map.insert(TYPE_KEY.to_owned(), Value::String(BYTES_TYPE.to_owned()));
                Value::Object(map)
            }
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

    /// The value as `theorem.canonical-json/1`: keys sorted by UTF-16 code unit, no whitespace,
    /// strings as `JSON.stringify` writes them.
    ///
    /// # Errors
    ///
    /// [`InexactError`] for a value the form cannot write the way the TypeScript owner does: a
    /// float, an integer outside JavaScript's exact range (carry it as [`IntegerText`]), or a
    /// record using a key the form reserves for its own encodings.
    pub fn canonical_json(&self) -> Result<String, InexactError> {
        let mut out = String::new();
        self.write_canonical(&mut out)?;
        Ok(out)
    }

    fn write_canonical(&self, out: &mut String) -> Result<(), InexactError> {
        match self {
            Self::Nothing => out.push_str("null"),
            Self::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Self::Int(i) if i.unsigned_abs() <= MAX_SAFE_INTEGER.unsigned_abs() => {
                out.push_str(&i.to_string());
            }
            Self::Int(i) => {
                return Err(InexactError::here(format!(
                    "{i} is beyond JavaScript's exact integers; carry it as IntegerText"
                )));
            }
            Self::Float(f) => {
                return Err(InexactError::here(format!(
                    "{f}: a float has no canonical form here"
                )));
            }
            Self::String(s) => out.push_str(&json_string(s)),
            Self::Bytes(bytes) => {
                // Keys are already in canonical order ("$" sorts before letters).
                out.push_str("{\"");
                out.push_str(BYTES_KEY);
                out.push_str("\":\"");
                out.push_str(&hex(bytes));
                out.push_str("\",\"");
                out.push_str(TYPE_KEY);
                out.push_str("\":\"");
                out.push_str(BYTES_TYPE);
                out.push_str("\"}");
            }
            Self::List(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_canonical(out)?;
                }
                out.push(']');
            }
            Self::Record(fields) => {
                if let Some((key, _)) = fields
                    .iter()
                    .find(|(k, _)| RESERVED_KEYS.contains(&k.as_str()))
                {
                    return Err(InexactError::here(format!(
                        "a record with the reserved key {key} has no canonical form"
                    )));
                }
                let mut sorted: Vec<&(String, Exact)> = fields.iter().collect();
                sorted.sort_by_cached_key(|(k, _)| k.encode_utf16().collect::<Vec<u16>>());
                out.push('{');
                for (i, (key, item)) in sorted.into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&json_string(key));
                    out.push(':');
                    item.write_canonical(out)?;
                }
                out.push('}');
            }
        }
        Ok(())
    }

    /// The `sha256:<hex>` digest of [`Exact::canonical_json`], as the TypeScript `digestOf` writes it.
    ///
    /// # Errors
    ///
    /// The same as [`Exact::canonical_json`].
    pub fn digest(&self) -> Result<String, InexactError> {
        Ok(digest_of_text(&self.canonical_json()?))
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

/// The `sha256:<hex>` digest of `text`'s UTF-8 bytes.
#[must_use]
pub fn digest_of_text(text: &str) -> String {
    format!("sha256:{}", hex(&Sha256::digest(text.as_bytes())))
}

/// The canonical form of an arbitrary-size non-negative integer written as the TypeScript owner
/// writes a bigint: `{"$bigint":"<decimal>"}`.
#[must_use]
pub fn canonical_bigint(value: &IntegerText) -> String {
    format!("{{\"$bigint\":\"{value}\"}}")
}

fn json_string(s: &str) -> String {
    // serde_json's escaping of a string is the one `JSON.stringify` writes: short escapes for
    // the control characters that have one, lowercase `\u00xx` for the rest, nothing else.
    Value::String(s.to_owned()).to_string()
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut out, b| {
        // Writing to a String cannot fail.
        let _ = write!(out, "{b:02x}");
        out
    })
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    let digit = |b: u8| match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        _ => None,
    };
    text.as_bytes()
        .chunks_exact(2)
        .map(|pair| Some(digit(pair[0])? << 4 | digit(pair[1])?))
        .collect()
}

/// `Some(bytes)` for exactly the `Uint8Array` encoding, `None` for any other object, and an
/// error for an object that claims the encoding but is malformed.
fn tagged_bytes(fields: &Map<String, Value>) -> Result<Option<Vec<u8>>, String> {
    if fields.len() != 2 || fields.get(TYPE_KEY).and_then(Value::as_str) != Some(BYTES_TYPE) {
        return Ok(None);
    }
    let Some(encoded) = fields.get(BYTES_KEY) else {
        return Ok(None);
    };
    encoded
        .as_str()
        .and_then(unhex)
        .map(Some)
        .ok_or_else(|| format!("{BYTES_KEY} is not even-length lowercase hex"))
}

fn number(n: &Number) -> Result<Exact, String> {
    if let Some(i) = n.as_i64() {
        return Ok(Exact::Int(i));
    }
    // With `arbitrary_precision` the number keeps its source text, so an integer literal of any
    // width is recognised as one rather than being read as a float.
    if !n.to_string().contains(['.', 'e', 'E']) {
        return Err(format!(
            "{n} does not fit a 64-bit signed integer; the bridge will not round it \
             (counters beyond that travel as IntegerText strings)"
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

    const VECTORS: &str =
        include_str!("../../../../docs/plans/theorem-workbench-0.2/vectors/exact-integers.json");

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).expect("the shared vector file is JSON")
    }

    fn texts<'a>(v: &'a Value, key: &str) -> Vec<&'a str> {
        v[key]
            .as_array()
            .unwrap_or_else(|| panic!("{key} is a list"))
            .iter()
            .map(|t| t.as_str().expect("text"))
            .collect()
    }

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

    #[test]
    fn bytes_round_trip_as_the_explicit_encoding_never_as_text() {
        let wire = json!({"$bytes": "00ff10", "type": "Uint8Array"});
        let v = Exact::from_json(&wire).expect("exact");
        assert_eq!(v, Exact::Bytes(vec![0x00, 0xff, 0x10]));
        assert_eq!(v.to_json().expect("json"), wire);
        assert_eq!(
            Exact::from_json(&json!({"$bytes": "", "type": "Uint8Array"})).expect("empty"),
            Exact::Bytes(vec![])
        );
    }

    #[test]
    fn a_malformed_or_foreign_bytes_object_is_not_guessed_at() {
        for bad in ["0", "FF", "zz"] {
            let err = Exact::from_json(&json!({"v": {"$bytes": bad, "type": "Uint8Array"}}))
                .expect_err(bad);
            assert_eq!(err.path, "v", "{bad}");
        }
        // Another type is not bytes this bridge can reproduce: it stays a record, losslessly.
        let other = json!({"$bytes": "0000", "type": "Float64Array"});
        let v = Exact::from_json(&other).expect("record");
        assert!(matches!(v, Exact::Record(_)));
        assert_eq!(v.to_json().expect("json"), other);
    }

    #[test]
    fn raw_numbers_beyond_i64_are_refused_not_rounded_to_floats() {
        let vectors = vectors();
        for source in texts(&vectors["refused_raw_json_numbers"], "sources") {
            let parsed: Value = serde_json::from_str(source).expect("a JSON number");
            let err = Exact::from_json(&parsed).expect_err(source);
            assert!(err.why.contains("IntegerText"), "{source}: {err}");
        }
        // Floats written as floats are still floats.
        assert_eq!(
            Exact::from_json(&serde_json::from_str::<Value>("1.5").expect("json")),
            Ok(Exact::Float(1.5))
        );
    }

    #[test]
    fn shared_vectors_integer_text_forms() {
        let vectors = vectors();
        let ints = &vectors["integer_text"];
        for good in texts(ints, "valid") {
            let parsed: IntegerText = good.parse().expect(good);
            assert_eq!(parsed.as_str(), good);
            // As a string it crosses the bridge untouched, however large.
            let v = Exact::from_json(&Value::String(good.to_owned())).expect("exact");
            assert_eq!(v.as_str(), Some(good));
            assert_eq!(v.to_json().expect("json"), Value::String(good.to_owned()));
        }
        for bad in texts(ints, "invalid") {
            assert!(bad.parse::<IntegerText>().is_err(), "{bad:?}");
        }
    }

    #[test]
    fn shared_vectors_canonical_forms_and_digests_match_typescript() {
        let vectors = vectors();
        assert_eq!(vectors["canonical_form"], "theorem.canonical-json/1");
        for case in vectors["digests"].as_array().expect("digests") {
            let name = case["name"].as_str().expect("name");
            let value = Exact::from_json(&case["value"]).expect(name);
            assert_eq!(
                value.canonical_json().expect(name),
                case["canonical"].as_str().expect("canonical"),
                "{name}"
            );
            assert_eq!(
                value.digest().expect(name),
                case["digest"].as_str().expect("digest"),
                "{name}"
            );
        }
        for case in vectors["bigints"].as_array().expect("bigints") {
            let decimal: IntegerText = case["decimal"]
                .as_str()
                .expect("decimal")
                .parse()
                .expect("text");
            let canonical = canonical_bigint(&decimal);
            assert_eq!(canonical, case["canonical"].as_str().expect("canonical"));
            assert_eq!(
                digest_of_text(&canonical),
                case["digest"].as_str().expect("digest")
            );
        }
        for case in vectors["bytes"].as_array().expect("bytes") {
            let hex_text = case["hex"].as_str().expect("hex");
            let value = Exact::Bytes(unhex(hex_text).expect("hex"));
            assert_eq!(
                value.canonical_json().expect("bytes"),
                case["canonical"].as_str().expect("canonical")
            );
            assert_eq!(
                value.digest().expect("bytes"),
                case["digest"].as_str().expect("digest")
            );
        }
    }

    #[test]
    fn the_canonical_form_refuses_what_typescript_cannot_write_the_same() {
        assert!(Exact::Float(1.5).canonical_json().is_err());
        assert!(Exact::Int(MAX_SAFE_INTEGER + 1).canonical_json().is_err());
        assert!(Exact::Int(-MAX_SAFE_INTEGER).canonical_json().is_ok());
        let reserved = Exact::Record(vec![("$bigint".into(), Exact::String("1".into()))]);
        assert!(reserved.canonical_json().is_err());
    }
}
