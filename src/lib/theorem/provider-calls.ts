// SOURCING: hand-roll — @theoremharness/sdk's assistant-ui projection keeps a
// stored tool part's `toolCallId` and drops its `providerCallId`, the id the
// model gave the call, which is the one a `tool_progress` part names. Every
// place that projects stored parts carries it onto the call with this.

/** Provider call ids, by the `toolCallId` the projection keeps. */
export type ProviderCalls = Map<string, string>

/** Remember what a stored or streamed part says about its call's two ids. */
export function noteProviderCall(calls: ProviderCalls, part: unknown): void {
  if (!part || typeof part !== 'object') return
  const { toolCallId, providerCallId } = part as Record<string, unknown>
  if (typeof toolCallId === 'string' && typeof providerCallId === 'string')
    calls.set(toolCallId, providerCallId)
}

/** `content` with each tool call also carrying its provider's id. */
export function withProviderCalls<TPart extends { type: string }>(
  content: ReadonlyArray<TPart>,
  calls: ReadonlyMap<string, string>,
): TPart[] {
  return content.map((part) => {
    const { toolCallId } = part as { toolCallId?: string }
    const providerCallId =
      part.type === 'tool-call' && toolCallId
        ? calls.get(toolCallId)
        : undefined
    return providerCallId ? { ...part, providerCallId } : part
  })
}
