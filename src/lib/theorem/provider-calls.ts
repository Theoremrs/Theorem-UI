// SOURCING: hand-roll — @theoremharness/sdk's assistant-ui projection keeps a
// stored tool part's `toolCallId` and drops its `providerCallId`, the id the
// model gave the call, which is the one a `tool_progress` part names. Every
// place that projects stored parts carries it onto the call with this.

type Details = { providerCallId?: string; progressPartId?: string | null }
type Slot = { partId: string; toolName: string }

/** The engine numbers calls across tools. Stored progress replaces a prior
 * part in place at the same (prose segment, callIndex). */
export class ProviderCalls extends Map<string, Details> {
  stored = false

  readonly previous = new Map<number, Slot>()
  readonly pending = new Map<number, Slot>()
  readonly seen = new Set<string>()
  readonly gaps = new Map<Details, string>()
  position = 0
  last = -1
  uncertain = false
  prose = false

  beginBatch() {
    if (this.prose) this.previous.clear()
    this.prose = false
    this.pending.clear()
    this.gaps.clear()
    this.position = 0
    this.last = -1
    this.uncertain = false
  }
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
    step,
  } = part as Record<string, unknown>
  const app = toolName === 'write_app' || toolName === 'patch_app'
  if (type === 'text') {
    calls.prose = true
    calls.previous.clear()
    calls.gaps.clear()
    return
  }
  if (
    type === 'tool_progress' &&
    app &&
    typeof partId === 'string' &&
    typeof callIndex === 'number' &&
    Number.isSafeInteger(callIndex) &&
    callIndex >= 0
  ) {
    if (calls.position) calls.beginBatch()
    if (
      step ||
      (calls.previous.has(callIndex) &&
        calls.previous.get(callIndex)?.partId !== partId)
    )
      calls.previous.clear()
    if (callId || status === 'incomplete') {
      calls.previous.delete(callIndex)
      calls.pending.delete(callIndex)
      return
    }
    if (streaming !== false) return
    const prior = calls.pending.get(callIndex)
    if (prior && prior.partId !== partId) calls.uncertain = true
    calls.pending.set(callIndex, { partId, toolName })
    calls.last = Math.max(calls.last, callIndex)
    return
  }

  const id = typeof toolCallId === 'string' ? toolCallId : undefined
  const details = (id && calls.get(id)) || {}
  if (id && typeof providerCallId === 'string') {
    details.providerCallId = providerCallId
    calls.set(id, details)
  }
  if (type !== 'tool_call' && type !== 'host_call') return
  // Pending and settled host records share a part id.
  const key = type === 'host_call' ? partId : id
  if (typeof key !== 'string') {
    calls.uncertain = true
    return
  }
  if (calls.seen.has(key)) return
  calls.seen.add(key)
  const index = calls.position++
  const slot = calls.pending.get(index)
  if (slot && slot.toolName !== toolName) calls.uncertain = true
  if (!app || !id || calls.last < 0 || (index > calls.last && !calls.uncertain))
    return
  calls.set(id, details)
  // null also prevents directCalls from spending a waiting draft by order.
  details.progressPartId = null
  if (calls.uncertain) return
  if (!slot) {
    // An explicit repeat identifies a lone retry even in streams which
    // retain its original index and omit the other calls.
    const only = calls.pending.get(calls.last)
    if (
      index === 0 &&
      calls.pending.size === 1 &&
      only?.toolName === toolName &&
      calls.previous.get(calls.last)?.partId === only.partId
    ) {
      details.progressPartId = only.partId
      return
    }
    // Only a later surviving slot at its expected position confirms a gap.
    const prior = calls.previous.get(index)
    if (calls.stored && prior?.toolName === toolName)
      calls.gaps.set(details, prior.partId)
    return
  }
  details.progressPartId = slot.partId
  calls.previous.set(index, slot)
  for (const [retry, owner] of calls.gaps) retry.progressPartId = owner
  calls.gaps.clear()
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
