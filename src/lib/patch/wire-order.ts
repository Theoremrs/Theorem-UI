// SOURCING: none. The order wires are gathered in, the engine's own (theorem-patch
// `wires_into`: `order`, then the wire id compared as bytes), so the UI and the engine
// agree on which picture is the original when ids were written by an agent.

/** UTF-8 byte order of two strings: what Rust's `str::cmp` gives, which UTF-16 order does not. */
export function compareByBytes(a: string, b: string): number {
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const left = a.codePointAt(i)!
    const right = b.codePointAt(j)!
    if (left !== right) return left < right ? -1 : 1
    i += left > 0xffff ? 2 : 1
    j += right > 0xffff ? 2 : 1
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0
}

type Ordered = { id: string; order?: number }

/** Sorts wires into a node the way the engine gathers them. */
export const compareWires = (a: Ordered, b: Ordered): number =>
  (a.order ?? 0) - (b.order ?? 0) || compareByBytes(a.id, b.id)
