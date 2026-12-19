import type { ThreadMessage } from '@assistant-ui/react'

/** The run id a message carries in its custom metadata, which is how a pending approval finds its run. */
export function runIdOf(message: ThreadMessage): string | undefined {
  const custom = message.metadata.custom
  if (custom === null || typeof custom !== 'object' || Array.isArray(custom))
    return undefined
  const id = (custom as Record<string, unknown>).theoremRunId
  return typeof id === 'string' && id.length > 0 ? id : undefined
}
