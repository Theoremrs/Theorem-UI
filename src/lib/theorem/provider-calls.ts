// SOURCING: hand-roll — @theoremharness/sdk's assistant-ui projection keeps a
// stored tool part's `toolCallId` and drops its `providerCallId`, the id the
// model gave the call, which is the one a `tool_progress` part names. Every
// place that projects stored parts carries it onto the call with this.

/** Preserve the progress slot before the SDK replaces repeated parts in place. */
export class ProviderCalls extends Map<
  string,
  { providerCallId?: string; progressPartId?: string }
> {
  readonly pending = new Map<string, Map<string, number>>()
}

export function noteProviderCall(calls: ProviderCalls, part: unknown): void {
  if (!part || typeof part !== 'object') return
  const {
    type,
    toolName,
    partId,
    callIndex,
    streaming,
    status,
    callId,
    toolCallId,
    providerCallId,
  } = part as Record<string, unknown>
  const app = toolName === 'write_app' || toolName === 'patch_app'
  if (
    type === 'tool_progress' &&
    app &&
    typeof partId === 'string' &&
    typeof callIndex === 'number' &&
    !callId &&
    streaming === false &&
    status !== 'incomplete'
  ) {
    const slots = calls.pending.get(toolName) ?? new Map<string, number>()
    slots.set(partId, callIndex)
    calls.pending.set(toolName, slots)
    return
  }
  if (typeof toolCallId !== 'string') return
  const details = calls.get(toolCallId) ?? {}
  if (typeof providerCallId === 'string')
    details.providerCallId = providerCallId
  if (type === 'tool_call' && app && !details.progressPartId) {
    const slots = calls.pending.get(toolName)
    if (slots?.size) {
      const [first] = [...slots].sort((a, b) => a[1] - b[1])
      if (first) {
        details.progressPartId = first[0]
        slots.delete(first[0])
      }
    }
  }
  if (details.providerCallId || details.progressPartId)
    calls.set(toolCallId, details)
}

export function withProviderCalls<TPart extends { type: string }>(
  content: ReadonlyArray<TPart>,
  calls: ProviderCalls,
): TPart[] {
  return content.map((part) => {
    const { toolCallId } = part as { toolCallId?: string }
    const details =
      part.type === 'tool-call' && toolCallId
        ? calls.get(toolCallId)
        : undefined
    return details ? { ...part, ...details } : part
  })
}
