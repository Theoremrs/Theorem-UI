// SOURCING: none. Where a message came from when the person did not write it:
// delegates display-label cleaning, visible-text checking and name quoting to
// outside-origin.ts so every sender label uses one cleaner and one quote style.
import {
  cleanDisplayLabel,
  hasVisibleText,
  outsideSource,
  quoteSafeName,
} from './outside-origin'

/** Outgoing wire origin for a message a running App or a presented card sent. */
export interface MessageOrigin {
  kind: 'app' | 'card'
  name: string
}

/** Display origin read from a stored or in-session message (absent/null = person). */
export type DisplayOrigin =
  | { kind: 'app'; name?: string }
  | { kind: 'card'; name?: string }
  | { kind: 'other'; from?: string; github?: boolean; item?: string }

/** Where a user message's origin is put on its metadata. */
export const ORIGIN_METADATA = 'theoremOrigin'

const NAME_LIMIT = 200
const DISALLOWED_CONTROL = /(?!\t|\n|\r)\p{Cc}/u
const BIDI_OVERRIDE_OR_ISOLATE = /[\u202A-\u202E\u2066-\u2069]/
const TAG_CHAR = /[\u{E0000}-\u{E00FF}]/u

/** Cleans an origin display name using the shared grapheme-safe cleaner (<= 200 CP). */
export function cleanOriginName(raw: string | undefined): string {
  return cleanDisplayLabel(raw, NAME_LIMIT) ?? ''
}

/**
 * Validates message text from an App or card without altering it.
 * U+200E/U+200F, ZWJ (U+200D) and ZWNJ (U+200C) stay allowed.
 */
export function validateOriginMessageText(text: string): string | undefined {
  if (DISALLOWED_CONTROL.test(text))
    return 'This message contains unsupported control characters and cannot be sent.'
  if (BIDI_OVERRIDE_OR_ISOLATE.test(text))
    return 'This message contains unsupported text-direction characters and cannot be sent.'
  if (TAG_CHAR.test(text))
    return 'This message contains hidden tag characters and cannot be sent.'
  if (!hasVisibleText(text))
    return 'This message has no visible text and cannot be sent.'
  return undefined
}

export function messageOrigin(
  kind: MessageOrigin['kind'],
  name: string | undefined,
): MessageOrigin {
  const plain = cleanOriginName(name)
  return { kind, name: plain || (kind === 'app' ? 'App' : 'card') }
}

/** Breaks a display origin into prefix, optional isolated quoted name, suffix, and isolated item. */
export function originLabelParts(origin: DisplayOrigin): {
  prefix: string
  name?: string
  suffix?: string
  item?: string
} {
  if (origin.kind === 'app') {
    const name = cleanOriginName(origin.name)
    return name && name !== 'App'
      ? { prefix: 'From the App “', name: quoteSafeName(name), suffix: '”' }
      : { prefix: 'From an App' }
  }
  if (origin.kind === 'card') {
    const name = cleanOriginName(origin.name)
    return name && name !== 'card'
      ? { prefix: 'From the card “', name: quoteSafeName(name), suffix: '”' }
      : { prefix: 'From a card' }
  }
  const from = cleanOriginName(origin.from)
  const item = cleanOriginName(origin.item)
  if (origin.github) {
    return from
      ? {
          prefix: 'GitHub comment by “',
          name: quoteSafeName(from),
          suffix: '”',
          ...(item ? { item } : {}),
        }
      : { prefix: 'GitHub comment', ...(item ? { item } : {}) }
  }
  return from
    ? { prefix: 'From “', name: quoteSafeName(from), suffix: '”' }
    : { prefix: 'Not written by you' }
}

/** Outgoing wire origin derived from a stored/display origin (App and card only). */
export function outgoingOrigin(value: unknown): MessageOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { kind, name } = value as Record<string, unknown>
  if (kind !== 'app' && kind !== 'card') return undefined
  return messageOrigin(kind, typeof name === 'string' ? name : undefined)
}

/** Display reader for any stored/in-session origin (absent or null = person). */
export function readDisplayOrigin(value: unknown): DisplayOrigin | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value))
    return { kind: 'other' }
  const record = value as Record<string, unknown>
  if (record.kind === 'app' || record.kind === 'card') {
    const fallback = record.kind === 'app' ? 'App' : 'card'
    const name =
      typeof record.name === 'string' ? cleanOriginName(record.name) : ''
    return name && name !== fallback
      ? { kind: record.kind, name }
      : { kind: record.kind }
  }
  const parsed = outsideSource(record)
  const github = parsed.github || record.github === true
  const item =
    parsed.item ??
    (typeof record.item === 'string'
      ? cleanOriginName(record.item) || undefined
      : undefined)
  return {
    kind: 'other',
    ...(parsed.from ? { from: parsed.from } : {}),
    ...(github ? { github: true } : {}),
    ...(item ? { item } : {}),
  }
}
