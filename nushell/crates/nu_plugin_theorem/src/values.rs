//! [`Exact`] to and from Nushell values, refusing what cannot be carried without loss.

use nu_protocol::{LabeledError, Record, Span, Value};
use theorem_bridge::exact::Exact;

/// A host value as a Nushell value. Nothing is approximated: [`Exact`] already refused what would be.
pub fn to_value(v: &Exact, s: Span) -> Value {
    match v {
        Exact::Nothing => Value::nothing(s),
        Exact::Bool(b) => Value::bool(*b, s),
        Exact::Int(i) => Value::int(*i, s),
        Exact::Float(f) => Value::float(*f, s),
        Exact::String(t) => Value::string(t, s),
        Exact::Bytes(b) => Value::binary(b.clone(), s),
        Exact::List(items) => Value::list(items.iter().map(|i| to_value(i, s)).collect(), s),
        Exact::Record(_) => Value::record(to_record(v, s), s),
    }
}

/// A host record's fields, in the order sent; a non-record yields an empty record.
pub fn to_record(v: &Exact, s: Span) -> Record {
    let mut r = Record::new();
    if let Exact::Record(fields) = v {
        for (k, item) in fields {
            r.push(k.clone(), to_value(item, s));
        }
    }
    r
}

/// A shell argument as a host value. Binary becomes the explicit `$bytes` encoding (never text).
/// Dates, durations, file sizes, ranges, closures and
/// custom values are refused: no host schema here declares them.
///
/// # Errors
///
/// A labelled `theorem::invalid_args` error naming the refused type.
pub fn to_exact(v: &Value) -> Result<Exact, LabeledError> {
    Ok(match v {
        Value::Nothing { .. } => Exact::Nothing,
        Value::Bool { val, .. } => Exact::Bool(*val),
        Value::Int { val, .. } => Exact::Int(*val),
        Value::Float { val, .. } => Exact::Float(*val),
        Value::String { val, .. } => Exact::String(val.clone()),
        Value::Binary { val, .. } => Exact::Bytes(val.to_vec()),
        Value::List { vals, .. } => {
            Exact::List(vals.iter().map(to_exact).collect::<Result<_, _>>()?)
        }
        Value::Record { val, .. } => Exact::Record(
            val.iter()
                .map(|(k, v)| Ok((k.clone(), to_exact(v)?)))
                .collect::<Result<_, LabeledError>>()?,
        ),
        other => {
            return Err(LabeledError::new(format!(
                "a {} cannot be sent to the host: no schema declares it",
                other.get_type()
            ))
            .with_code("theorem::invalid_args")
            .with_label("not sendable", other.span()));
        }
    })
}
