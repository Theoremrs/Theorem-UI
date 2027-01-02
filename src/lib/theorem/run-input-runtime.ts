import type { AssistantRuntime } from '@assistant-ui/react'
import {
  describeError,
  mutate,
  pendingSendText,
  TERMINAL_RUN_EVENTS,
  theorem,
} from './client'
import { createIncognitoAwareStorage, inputPrivacy } from './memory-session'
import { chosenAgentId, useChosenAgent } from './organization-agents'
import { createRunInputQueue, inputReceipt, runInputReceipt } from './run-input'
import { registerRunInputQueue, useRunInputs } from './run-input-store'

/** Sends words to a working run; the idempotency key makes a repeat the same input. */
export async function sendRunInput(runId: string, text: string, key: string) {
  const event = await mutate((headers) =>
    theorem().chat.runs.command(
      { runId, command: 'input', ...headers, 'Idempotency-Key': key },
      { additionalBodyParameters: { text } },
    ),
  )
  const receipt = runInputReceipt(event)
  if (!receipt) throw new Error('Theorem did not confirm this message')
  return receipt
}

/** Binds native input to one assistant-ui observer without replacing its stream. */
export function bindRunInput(
  runtime: Pick<AssistantRuntime, 'thread' | 'threads'>,
  {
    threadKey,
    threadId,
    liveRuns,
    subscribe,
  }: {
    threadKey: string
    threadId: () => string | undefined
    liveRuns: {
      getState: () => Partial<Record<string, string>>
      subscribe: (listener: () => void) => () => void
    }
    /** Notifies when the open chat may have received its durable id. */
    subscribe?: (listener: () => void) => () => void
  },
) {
  const visibleInputs = () =>
    runtime.thread.getState().messages.flatMap((message) =>
      message.content.flatMap((part) => {
        const receipt =
          part.type === 'data' && part.name === 'theorem-user_input'
            ? inputReceipt(part.data)
            : undefined
        return receipt ? [receipt] : []
      }),
    )
  const queue = createRunInputQueue({
    recipient() {
      const state = useChosenAgent.getState()
      return chosenAgentId(state, threadId() ?? threadKey) ?? chosenAgentId(state, threadKey)
    },
    snapshot() {
      const remoteId = threadId()
      const state = runtime.thread.getState()
      return {
        threadId: remoteId,
        runId: remoteId ? liveRuns.getState()[remoteId] : undefined,
        isRunning: state.isRunning,
        isLoading: state.isLoading,
        inputs: visibleInputs(),
        localUserTexts: state.messages.flatMap((message) =>
          message.role === 'user'
            ? message.content.flatMap((part) =>
                part.type === 'text' ? [part.text] : [],
              )
            : [],
        ),
      }
    },
    async refresh() {
      const remoteId = threadId()
      if (!remoteId)
        throw new Error('The conversation has not been created yet')
      const snapshot = await theorem().chat.threads.get({ threadId: remoteId })
      return {
        active: Boolean(
          snapshot.liveRun ||
          snapshot.thread.activeRunId ||
          snapshot.thread.pendingTurn,
        ),
        runId: snapshot.liveRun?.runId,
        inputs: snapshot.messages.flatMap((message) =>
          message.parts.flatMap((part) => {
            const receipt =
              part.type === 'user_input'
                ? inputReceipt(part.payload)
                : undefined
            return receipt ? [receipt] : []
          }),
        ),
        userTexts: snapshot.messages.flatMap((message) =>
          message.role === 'user'
            ? message.parts.flatMap((part) => {
                const text =
                  part.type === 'text' &&
                  part.payload &&
                  typeof part.payload === 'object' &&
                  'text' in part.payload
                    ? part.payload.text
                    : undefined
                return typeof text === 'string' ? [text] : []
              })
            : [],
        ),
      }
    },
    send: sendRunInput,
    async receipts(runId) {
      const receipts = new Map<
        string,
        NonNullable<ReturnType<typeof inputReceipt>>
      >()
      const events = await theorem().chat.runs.events(
        { runId, after_seq: 0 },
        { abortSignal: AbortSignal.timeout(10_000) },
      )
      let terminal = false
      for await (const event of events) {
        if (TERMINAL_RUN_EVENTS.has(event.sourceEventType)) terminal = true
        if (event.sourceEventType !== 'CHAT.MESSAGE.PART') continue
        const receipt = runInputReceipt(event)
        if (receipt)
          receipts.set(receipt.inputId, {
            ...receipt,
            requestKey:
              receipt.requestKey ?? receipts.get(receipt.inputId)?.requestKey,
          })
      }
      if (!terminal)
        throw new Error(
          'The response has not finished recording its input receipts',
        )
      return [...receipts.values()]
    },
    // A fallback belongs to its submitted text, not to references the person
    // may since have added to the next composer draft.
    append: (text) =>
      runtime.thread.append({
        role: 'user',
        content: [{ type: 'text', text }],
        runConfig: { custom: { theoremRunInput: true } },
      }),
    changed: (items) => useRunInputs.setState({ [threadKey]: items }),
    describeError,
    attemptId: threadKey,
    privacy: inputPrivacy(
      threadKey,
      threadId,
      () => runtime.thread.getState().messages.at(-1)?.id,
    ),
    savedSend: pendingSendText,
    storage: createIncognitoAwareStorage(
      threadKey,
      threadId,
      window.sessionStorage,
    ),
  })
  const unregister = registerRunInputQueue(threadKey, queue)
  const stopThread = runtime.thread.subscribe(queue.observe)
  const stopRuns = liveRuns.subscribe(queue.observe)
  const stopItem = runtime.threads.mainItem.subscribe(queue.observe)
  let knownThreadId = threadId()
  const stopIdentity = subscribe?.(() => {
    const next = threadId()
    if (next === knownThreadId) return
    knownThreadId = next
    queue.observe()
  })
  const timer = setInterval(() => {
    if (queue.getSnapshot().length) queue.observe()
  }, 2_000)
  queue.observe()
  return () => {
    clearInterval(timer)
    stopThread()
    stopRuns()
    stopItem()
    stopIdentity?.()
    unregister()
  }
}
