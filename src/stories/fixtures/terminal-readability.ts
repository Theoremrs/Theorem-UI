import { TERMINAL_STORIES } from '@/components/terminal/terminal-stories'
import type { Theorem } from '@/lib/theorem/client'
import type { ConversationSnapshot } from '@/lib/workbench/conversation/conversation'
import { transcriptOf } from '@/lib/workbench/conversation/transcript'

const reading = TERMINAL_STORIES.find(({ id }) => id === 'terminal-reading')!

export const TERMINAL_READABILITY_CONVERSATION: ConversationSnapshot = {
  ...transcriptOf(reading.messages, false),
  conversationId: 'thread-python-sdk',
  revision: 1,
  loading: false,
  queued: [],
}

/** The approved reading fixture, stored as conversation history for Activity. */
export function terminalReadabilityHistory(threadId: string, now: number) {
  return reading.messages.map((message, index): Theorem.Message => ({
    schema: 'theorem.chat.message.v1',
    messageId: message.id,
    tenantId: 'story',
    threadId,
    originBranchId: 'branch-main',
    role: message.role,
    runId: 'run-sdk',
    createdAtMs: now - 2000 + index * 1000,
    parts: message.content.flatMap((part, position): Theorem.StoredPart[] => {
      const id = `${message.id}-${position}`
      if (part.type === 'text')
        return [{ partId: id, type: 'text', payload: { text: part.text } }]
      if (part.type !== 'tool-call') return []
      const { toolCallId, toolName, argsText, result } = part
      return [
        { partId: id, type: 'tool_call', payload: { toolCallId, toolName, argumentsText: argsText } },
        { partId: `${id}-result`, type: 'tool_result', payload: { toolCallId, toolName, output: result } },
      ]
    }),
  }))
}
