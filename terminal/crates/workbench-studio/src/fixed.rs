//! Fixed-point numbers for the escape-time kernel.
//!
//! Every value is an `i64` holding `value * 2^40` (a Q24.40 number). Only integer
//! arithmetic is used, so a computation gives the same bits on a native target and
//! on wasm32; floating point is never involved.

/// Fractional bits.
pub const FRAC: u32 = 40;
/// One, as a fixed-point number.
pub const ONE: i64 = 1 << FRAC;

/// The ratio `num / den` as a fixed-point number, truncated toward zero.
pub const fn ratio(num: i64, den: i64) -> i64 {
    (((num as i128) << FRAC) / den as i128) as i64
}

/// The product of two fixed-point numbers, truncated toward negative infinity.
pub const fn mul(a: i64, b: i64) -> i64 {
    ((a as i128 * b as i128) >> FRAC) as i64
}

/// `value` as decimal text with six fractional digits (truncated, not rounded),
/// for the readout. Integer arithmetic only.
pub fn decimal(value: i64) -> String {
    let negative = value < 0;
    let magnitude = value.unsigned_abs();
    let whole = magnitude >> FRAC;
    let part = magnitude & (ONE as u64 - 1);
    let millionths = (u128::from(part) * 1_000_000) >> FRAC;
    format!("{}{whole}.{millionths:06}", if negative { "-" } else { "" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ratio_and_mul_are_exact_on_dyadic_values() {
        assert_eq!(ratio(1, 2), ONE / 2);
        assert_eq!(mul(ratio(3, 2), ratio(1, 2)), ratio(3, 4));
        assert_eq!(mul(-ONE, ONE), -ONE);
    }

    #[test]
    fn decimal_prints_sign_whole_and_millionths() {
        assert_eq!(decimal(0), "0.000000");
        assert_eq!(decimal(ratio(-1, 2)), "-0.500000");
        assert_eq!(decimal(ratio(3, 2)), "1.500000");
        assert_eq!(decimal(i64::MIN).chars().next(), Some('-'));
    }
}
