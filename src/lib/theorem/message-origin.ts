// SOURCING: none. Where a message came from when the person did not write it:
// the request field and the message metadata that say so are Theorem's own.

/**
 * A message a running App or a presented card sent. Its words are the App's or
 * the agent's, not the person's, so the request says where they came from and
 * the chat shows it.
 */
export interface MessageOrigin {
  kind: 'app' | 'card'
  name: string
}

/** Where a user message's origin is put on its metadata. */
export const ORIGIN_METADATA = 'theoremOrigin'

/** The longest name the server takes, in characters. */
const NAME_LIMIT = 200

export function messageOrigin(
  kind: MessageOrigin['kind'],
  name: string | undefined,
): MessageOrigin {
  const plain = [...(name ?? '').replace(/\s+/g, ' ').trim()]
    .slice(0, NAME_LIMIT)
    .join('')
    .trim()
  return { kind, name: plain || (kind === 'app' ? 'App' : 'card') }
}

/** What the chat says above a message with an origin. */
export function originLabel({ kind, name }: MessageOrigin): string {
  if (kind === 'app') return `From the App ${name}`
  return name === 'card' ? 'From a card' : `From the card ${name}`
}

/** The origin a stored part or a message's metadata names, if it names one. */
export function readOrigin(value: unknown): MessageOrigin | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { kind, name } = value as Record<string, unknown>
  return (kind === 'app' || kind === 'card') && typeof name === 'string'
    ? { kind, name }
    : undefined
}
