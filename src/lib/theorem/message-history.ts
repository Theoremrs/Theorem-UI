// SDK 0.5 maps only thread.lastRun to status. Durable error parts also belong
// to older turns, so restore each message's status after the SDK maps its parts.
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { describeRunFailure } from './client'
import { ORIGIN_METADATA, readDisplayOrigin } from './message-origin'
import type { DisplayOrigin } from './message-origin'

export function hasTheoremError(content: ThreadMessageLike['content'], message?: string): boolean {
  return Array.isArray(content) && content.some((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-error') return false
    if (message === undefined) return true
    const data = part.data && typeof part.data === 'object' && !Array.isArray(part.data)
      ? part.data as Record<string, unknown> : {}
    return describeRunFailure(data) === message || data.message === message
  })
}

/**
 * Where a user message's stored context references are put on its metadata:
 * the references the turn was sent with, which a turn sent in this session
 * carries on its run config under the same name.
 */
export const CONTEXT_REFERENCES_METADATA = 'theoremContextReferences'

/** The located references each stored user message was sent with, by message id. */
function sentReferences(messages: Parameters<typeof toAssistantMessages>[0]) {
  const sent = new Map<string, Array<unknown>>()
  for (const message of messages) {
    // The SDK's message type predates the field; the record carries it as stored.
    const references = (message as { contextReferences?: unknown }).contextReferences
    if (message.role === 'user' && Array.isArray(references) && references.length)
      sent.set(message.messageId, references)
  }
  return sent
}

/** Where each stored user message not written by the person came from, by message id. */
function sentOrigins(messages: Parameters<typeof toAssistantMessages>[0]) {
  const sent = new Map<string, DisplayOrigin>()
  for (const message of messages) {
    if (message.role !== 'user') continue
    // Skip message-level SentBy only when every part renders its own OutsideInput box.
    const rendersOwnOrigin = (part: { type?: unknown; payload?: unknown }) => {
      const p = part.payload as { text?: unknown; origin?: unknown } | undefined
      return part.type === 'user_input' && typeof p?.text === 'string' && p.text.length > 0 && p.origin != null
    }
    if (message.parts.length > 0 && message.parts.every(rendersOwnOrigin))
      continue
    for (const part of message.parts) {
      // The stored payload keeps the mark; the SDK's mapping drops it.
      const payload = part.payload as { origin?: unknown } | undefined
      if (!payload || !Object.hasOwn(payload, 'origin')) continue
      const origin = readDisplayOrigin(payload.origin)
      if (origin) {
        sent.set(message.messageId, origin)
        break
      }
    }
  }
  return sent
}

export function toHistoryMessages(
  ...args: Parameters<typeof toAssistantMessages>
): ReturnType<typeof toAssistantMessages> {
  const sent = sentReferences(args[0])
  const origins = sentOrigins(args[0])
  return toAssistantMessages(...args).map((message) => {
    const user = message.role === 'user' && message.id ? message.id : undefined
    const references = user ? sent.get(user) : undefined
    const origin = user ? origins.get(user) : undefined
    if (references || origin)
      return {
        ...message,
        metadata: {
          ...message.metadata,
          custom: {
            ...message.metadata?.custom,
            ...(references && { [CONTEXT_REFERENCES_METADATA]: references }),
            ...(origin && { [ORIGIN_METADATA]: origin }),
          },
        },
      }
    if (message.role !== 'assistant' || !Array.isArray(message.content)) return message
    const failure = message.content.find(
      (part) => part.type === 'data' && part.name === 'theorem-error',
    )
    if (!failure || failure.type !== 'data') return message
    const data = failure.data && typeof failure.data === 'object' && !Array.isArray(failure.data)
      ? failure.data as Record<string, unknown> : {}
    // Preserve the SDK's authoritative cancellation/interrupt classification.
    if (message.status?.type === 'incomplete') return message
    return {
      ...message,
      status: {
        type: 'incomplete',
        reason: data.code === 'interrupted' ? 'other' : 'error',
        error: describeRunFailure(data),
      },
    }
  })
}
