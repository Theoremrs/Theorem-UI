// SOURCING: none: the size and immutability helpers every immersive contract
// in this folder shares. A bound is measured in UTF-8 bytes of the value's
// JSON text, the form it crosses a MessagePort, storage or the wire in.

const utf8 = new TextEncoder()

/** The UTF-8 size of a value's JSON text, or null when it has none (a cycle, a BigInt, `undefined`). */
export function jsonBytes(value: unknown): number | null {
  try {
    // Undefined for `undefined`, a function or a symbol, whatever the lib type says.
    const text = JSON.stringify(value) as string | undefined
    return text === undefined ? null : utf8.encode(text).length
  } catch {
    return null
  }
}

/** The UTF-8 size of a string. */
export function textBytes(text: string): number {
  return utf8.encode(text).length
}

/** A plain object: not null, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Freezes a value and everything reachable from it. An object that is already
 * frozen is trusted to be deep-frozen, so a new state that shares unchanged
 * parts with a frozen previous state costs only its new parts.
 */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value))
    return value
  Object.freeze(value)
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze((value as Record<PropertyKey, unknown>)[key])
  }
  return value
}

/** Zod issues as short `path: message` lines, at most eight. */
export function issueLines(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): Array<string> {
  return issues.slice(0, 8).map((issue) => {
    const path = issue.path.map(String).join('.')
    return path ? `${path}: ${issue.message}` : issue.message
  })
}
