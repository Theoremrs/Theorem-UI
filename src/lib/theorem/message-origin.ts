// SOURCING: none. Where a message came from when the person did not write it:
// the request field, stored display shapes, text validation and metadata are
// Theorem's own.

/**
 * Outgoing wire origin for a message a running App or a presented card sent.
 * Its words are the App's or the agent's, not the person's, so the request
 * says where they came from and the chat shows it.
 */
export interface MessageOrigin {
  kind: 'app' | 'card'
  name: string
}

/**
 * Display origin read from a stored or in-session message. Absent or null
 * means the person wrote it; any other value produces a visible label so a
 * message from another writer never looks like the person's.
 */
export type DisplayOrigin =
  | { kind: 'app'; name?: string }
  | { kind: 'card'; name?: string }
  | { kind: 'other'; from?: string }

/** Where a user message's origin is put on its metadata. */
export const ORIGIN_METADATA = 'theoremOrigin'

/** The longest name the server takes, in Unicode code points. */
const NAME_LIMIT = 200

const EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u
const EMOJI_MODIFIER = /\p{Emoji_Modifier}/u
const WHITESPACE_CHAR = /[\s\u0085]/u

function isControlCodePoint(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)
}

function isDisallowedMessageControlCodePoint(cp: number): boolean {
  return (
    isControlCodePoint(cp) &&
    cp !== 0x09 && // tab
    cp !== 0x0a && // newline
    cp !== 0x0d // carriage return
  )
}

function isBidiOverrideOrIsolateCodePoint(cp: number): boolean {
  return (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)
}

function isTagCodePoint(cp: number): boolean {
  return cp >= 0xe0000 && cp <= 0xe00ff
}

function isInvisibleFillerCodePoint(cp: number): boolean {
  return (
    cp === 0x00ad ||
    cp === 0x034f ||
    (cp >= 0x0600 && cp <= 0x0605) ||
    cp === 0x061c ||
    cp === 0x06dd ||
    cp === 0x070f ||
    cp === 0x0890 ||
    cp === 0x0891 ||
    cp === 0x08e2 ||
    cp === 0x115f ||
    cp === 0x1160 ||
    cp === 0x17b4 ||
    cp === 0x17b5 ||
    (cp >= 0x180b && cp <= 0x180f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2060 && cp <= 0x2065) ||
    (cp >= 0x206a && cp <= 0x206f) ||
    cp === 0x2800 ||
    cp === 0x3164 ||
    cp === 0xfeff ||
    cp === 0xffa0 ||
    (cp >= 0xfff0 && cp <= 0xfffc) ||
    cp === 0x110bd ||
    cp === 0x110cd ||
    (cp >= 0x13430 && cp <= 0x1343f) ||
    (cp >= 0x1bca0 && cp <= 0x1bca3) ||
    (cp >= 0x1d173 && cp <= 0x1d17a)
  )
}

function isNameStripCodePoint(cp: number): boolean {
  return (
    isControlCodePoint(cp) ||
    isBidiOverrideOrIsolateCodePoint(cp) ||
    isInvisibleFillerCodePoint(cp) ||
    isTagCodePoint(cp)
  )
}

function hasVisibleCharacter(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (WHITESPACE_CHAR.test(ch)) continue
    if (isInvisibleFillerCodePoint(cp)) continue
    if (cp >= 0xfe00 && cp <= 0xfe0f) continue // variation selectors
    if (cp >= 0xe0100 && cp <= 0xe01ef) continue // variation selectors supplement
    if (isTagCodePoint(cp) || isBidiOverrideOrIsolateCodePoint(cp)) continue
    return true
  }
  return false
}

/**
 * Cleans an origin display name: converts whitespace (including U+0085) to
 * spaces, removes control characters, bidi controls, invisible fillers and
 * tag characters while preserving ZWJ inside emoji sequences, collapses spaces,
 * and caps to the server's 200-code-point limit. Returns '' if nothing visible
 * remains.
 */
export function cleanOriginName(raw: string | undefined): string {
  if (typeof raw !== 'string') return ''
  const chars = [...raw]
  const filtered: string[] = []
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!
    if (WHITESPACE_CHAR.test(ch)) {
      filtered.push(' ')
      continue
    }
    if (ch === '\u200D') {
      // Preserve ZWJ only when it joins emoji sequences (e.g. 👨‍👩‍👧‍👦, 👩‍💻, 🏳️‍🌈).
      let prevIdx = filtered.length - 1
      while (
        prevIdx >= 0 &&
        (filtered[prevIdx] === '\uFE0F' ||
          EMOJI_MODIFIER.test(filtered[prevIdx]!))
      ) {
        prevIdx--
      }
      const prev = prevIdx >= 0 ? filtered[prevIdx]! : ''
      const next = chars[i + 1] ?? ''
      if (
        EXTENDED_PICTOGRAPHIC.test(prev) &&
        EXTENDED_PICTOGRAPHIC.test(next)
      ) {
        filtered.push(ch)
      }
      continue
    }
    if (isNameStripCodePoint(ch.codePointAt(0)!)) continue
    filtered.push(ch)
  }
  const collapsed = filtered.join('').replace(/\s+/g, ' ').trim()
  const capped = [...collapsed].slice(0, NAME_LIMIT)
  while (capped.length > 0 && capped.at(-1) === '\u200D') capped.pop()
  const result = capped.join('').trim()
  if (!hasVisibleCharacter(result)) return ''
  return result
}

/**
 * Validates message text from an App or card without altering it.
 * Returns a plain error message when the text contains disallowed control,
 * bidi override/embedding/isolate, or tag characters, or has no visible text.
 * U+200E/U+200F, ZWJ (U+200D) and ZWNJ (U+200C) stay allowed.
 */
export function validateOriginMessageText(text: string): string | undefined {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (isDisallowedMessageControlCodePoint(cp))
      return 'This message contains unsupported control characters and cannot be sent.'
    if (isBidiOverrideOrIsolateCodePoint(cp))
      return 'This message contains unsupported text-direction characters and cannot be sent.'
    if (isTagCodePoint(cp))
      return 'This message contains hidden tag characters and cannot be sent.'
  }
  if (!hasVisibleCharacter(text))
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

/**
 * Breaks a display origin into prefix and optional isolated name (so callers
 * can wrap the name in `<bdi>`).
 */
export function originLabelParts(origin: DisplayOrigin): {
  prefix: string
  name?: string
} {
  if (origin.kind === 'app') {
    const name = cleanOriginName(origin.name)
    return name && name !== 'App'
      ? { prefix: 'From the App ', name }
      : { prefix: 'From an App' }
  }
  if (origin.kind === 'card') {
    const name = cleanOriginName(origin.name)
    return name && name !== 'card'
      ? { prefix: 'From the card ', name }
      : { prefix: 'From a card' }
  }
  const from = cleanOriginName(origin.from)
  return from
    ? { prefix: 'From ', name: from }
    : { prefix: 'Not written by you' }
}

/** What the chat says above a message with an origin, as plain text. */
export function originLabel(origin: DisplayOrigin): string {
  const { prefix, name } = originLabelParts(origin)
  return name ? `${prefix}${name}` : prefix
}

/**
 * Strict reader for an outgoing App/card origin (`{ kind: 'app' | 'card', name }`).
 * Use `readDisplayOrigin` for displaying stored messages.
 */
export function readOrigin(value: unknown): MessageOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { kind, name } = value as Record<string, unknown>
  if ((kind !== 'app' && kind !== 'card') || typeof name !== 'string')
    return undefined
  const cleaned = cleanOriginName(name)
  return cleaned ? { kind, name: cleaned } : undefined
}

/**
 * Outgoing wire origin derived from a message's stored or display origin.
 * Only App and card origins may be sent on a turn; other stored origins
 * return undefined.
 */
export function outgoingOrigin(value: unknown): MessageOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { kind, name } = value as Record<string, unknown>
  if (kind !== 'app' && kind !== 'card') return undefined
  return messageOrigin(kind, typeof name === 'string' ? name : undefined)
}

/**
 * Display reader for any stored or in-session origin value.
 * Absent or null means the person wrote the message (returns undefined).
 * Any other value produces a `DisplayOrigin` so a non-person message never
 * appears unlabelled.
 */
export function readDisplayOrigin(value: unknown): DisplayOrigin | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value))
    return { kind: 'other' }
  const record = value as Record<string, unknown>
  if (record.kind === 'app') {
    const name =
      typeof record.name === 'string' ? cleanOriginName(record.name) : ''
    return name && name !== 'App' ? { kind: 'app', name } : { kind: 'app' }
  }
  if (record.kind === 'card') {
    const name =
      typeof record.name === 'string' ? cleanOriginName(record.name) : ''
    return name && name !== 'card' ? { kind: 'card', name } : { kind: 'card' }
  }
  const from =
    typeof record.from === 'string' ? cleanOriginName(record.from) : ''
  return from ? { kind: 'other', from } : { kind: 'other' }
}
