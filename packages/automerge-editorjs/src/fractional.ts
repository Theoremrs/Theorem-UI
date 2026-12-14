// SOURCING: a line-for-line port of `loro_fractional_index` 1.18.0 (MIT, Copyright (c) 2024 Loro,
// https://github.com/loro-dev/loro), the crate `theorem-doc-session::page` uses for `orderKey`. Only the
// unjittered path is ported because that is the only one the Rust page calls (`FractionalIndex::new`).
// A port and not a dependency: the npm `loro-crdt` build does not export the index, and keys must be
// byte-identical across runtimes so a block placed in the browser and one placed by an agent in Rust
// sort the same way. `test/page.test.ts` checks it against keys the Rust page wrote (`test/fixtures/rust-order-keys.json`).
//
// Keys are canonical upper-case hex, so comparing the strings compares the bytes.

const TERMINATOR = 128

function newBefore(bytes: readonly number[]): number[] {
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] as number
    if (byte > TERMINATOR) return bytes.slice(0, i)
    if (byte > 0) {
      const ans = bytes.slice(0, i + 1)
      ans[i] = byte - 1
      return ans
    }
  }
  throw new Error('fractional index: no key sorts before an all-zero key')
}

function newAfter(bytes: readonly number[]): number[] {
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] as number
    if (byte < TERMINATOR) return bytes.slice(0, i)
    if (byte < 255) {
      const ans = bytes.slice(0, i + 1)
      ans[i] = byte + 1
      return ans
    }
  }
  return bytes.slice()
}

/** `left` and `right` share their first `i` bytes and `left[i] < right[i]`. */
function newBetweenAt(
  left: readonly number[],
  right: readonly number[],
  i: number,
): number[] {
  const leftByte = left[i] as number
  const rightByte = right[i] as number
  if (rightByte - leftByte > 1) {
    const ans = left.slice(0, i + 1)
    ans[i] = leftByte + Math.floor((rightByte - leftByte) / 2)
    return ans
  }
  return [...left.slice(0, i + 1), ...newAfter(left.slice(i + 1))]
}

function newBetween(
  left: readonly number[],
  right: readonly number[],
): number[] | undefined {
  const shorterLen = Math.min(left.length, right.length) - 1
  for (let i = 0; i < shorterLen; i += 1) {
    const diff = (right[i] as number) - (left[i] as number)
    if (diff > 0) return newBetweenAt(left, right, i)
    if (diff < 0) return undefined
  }
  const i = shorterLen
  const l = left[i] as number
  const r = right[i] as number
  if (left.length < right.length) {
    if (r < l) return undefined
    const prefix = right.slice(0, shorterLen + 1)
    const suffix = right.slice(shorterLen + 1)
    if (suffix.every((byte) => byte === 0)) {
      return l < r ? newBetweenAt(left, right, i) : undefined
    }
    return [...prefix, ...newBefore(suffix)]
  }
  if (left.length === right.length) {
    return l < r ? newBetweenAt(left, right, i) : undefined
  }
  if (l >= r) return undefined
  const prefix = left.slice(0, shorterLen + 1)
  return [...prefix, ...newAfter(left.slice(shorterLen + 1))]
}

function fromHex(hex: string): number[] {
  const bytes: number[] = []
  for (let i = 0; i + 1 < hex.length; i += 2) {
    bytes.push(Number.parseInt(hex.slice(i, i + 2), 16))
  }
  return bytes
}

function toHex(bytes: readonly number[]): string {
  return bytes
    .map((byte) => byte.toString(16).toUpperCase().padStart(2, '0'))
    .join('')
}

/** Whether a string is a key the Rust page accepts: non-empty, even-length, upper-case hex. */
export function isOrderKey(hex: string): boolean {
  return hex.length > 0 && hex.length % 2 === 0 && /^[0-9A-F]+$/.test(hex)
}

/**
 * The key between two neighbours (`FractionalIndex::new`): either may be absent. Undefined when no key
 * sorts strictly between them (equal or inverted neighbours).
 */
export function orderKeyBetween(
  lower: string | undefined,
  upper: string | undefined,
): string | undefined {
  const terminated = (bytes: number[]) => toHex([...bytes, TERMINATOR])
  if (lower !== undefined && upper !== undefined) {
    const between = newBetween(fromHex(lower), fromHex(upper))
    return between === undefined ? undefined : terminated(between)
  }
  if (lower !== undefined) return terminated(newAfter(fromHex(lower)))
  if (upper !== undefined) return terminated(newBefore(fromHex(upper)))
  return toHex([TERMINATOR])
}
