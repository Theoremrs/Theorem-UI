// SOURCING: none — the draft and idempotency rules one form submission follows (DATA-04, UX-02):
// a successful save clears only what it submitted, a refused or conflicting one keeps the whole
// draft, and the same intent sent again (a retry after a lost answer) carries the same key so the
// owner can answer it once. Stable JSON (sorted keys) decides "the same values".

/** JSON with object keys sorted, so two equal values compare equal however they were built. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, held: unknown) =>
    held !== null && typeof held === 'object' && !Array.isArray(held)
      ? Object.fromEntries(
          Object.entries(held as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : held,
  )
}

/**
 * The draft left after `submitted` was saved: a field still holding the value
 * that was sent is saved and goes; one edited again while the save was in
 * flight stays unsaved.
 */
export function afterSave<T extends Record<string, unknown>>(
  draft: T,
  submitted: Partial<T>,
): Partial<T> {
  const left: Partial<T> = {}
  for (const [key, value] of Object.entries(draft) as Array<[keyof T, unknown]>)
    if (!(key in submitted) || stableJson(submitted[key]) !== stableJson(value))
      left[key] = value as T[keyof T]
  return left
}

/** A text draft after a save of `submitted`: gone when unchanged since, kept when edited meanwhile. */
export const textAfterSave = (
  draft: string | undefined,
  submitted: string,
): string | undefined => (draft === submitted ? undefined : draft)

/**
 * One idempotency key per intended submission. Sending the same values again
 * before one is settled (a retry after a timeout or a lost answer) reuses the
 * key, so the owner deduplicates it; different values are a new intent and a
 * new key. `settle` ends the intent once the owner has answered.
 */
export function createIntent(mint: () => string = () => crypto.randomUUID()) {
  let held: { values: string; key: string } | undefined
  return {
    keyFor(values: unknown): string {
      const text = stableJson(values)
      if (held?.values !== text) held = { values: text, key: mint() }
      return held.key
    },
    settle() {
      held = undefined
    },
  }
}
export type Intent = ReturnType<typeof createIntent>
