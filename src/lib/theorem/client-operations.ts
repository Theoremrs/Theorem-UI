// SOURCING: none; the request part (`theorem-client_operation`) and its receipt
// command are the engine's. Serves one named operation the agent may ask the
// page to do during a live chat turn.
import type { ThreadMessage } from '@assistant-ui/react'
import { useEffect } from 'react'
import { mutate, theorem } from './client'

export interface ClientOperationRequest {
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly args: Record<string, unknown>
  readonly expectedRevision: number
}

export interface ClientOperationAnswer {
  readonly outcome: 'applied' | 'rejected' | 'failed'
  readonly code?: string
  readonly reason?: string
  readonly result?: Record<string, unknown>
}

export interface ThreadSource {
  readonly thread: {
    getState: () => {
      readonly messages: readonly ThreadMessage[]
      readonly isRunning: boolean
    }
    subscribe: (callback: () => void) => () => void
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** The requests for `operation` still waiting in the turn that is running. */
export function pendingClientOperations(
  { messages, isRunning }: ReturnType<ThreadSource['thread']['getState']>,
  operation: string,
): ClientOperationRequest[] {
  const last = messages.at(-1)
  if (!isRunning || last?.role !== 'assistant') return []
  const runId = record(last.metadata.custom).theoremRunId
  if (typeof runId !== 'string') return []
  return last.content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-client_operation')
      return []
    const data = record(part.data)
    const { requestRef, expectedRevision } = data
    if (
      (data.state ?? 'pending') !== 'pending' ||
      typeof requestRef !== 'string' ||
      data.operation !== operation
    )
      return []
    return {
      runId,
      requestRef,
      operation,
      args: record(data.args),
      expectedRevision:
        typeof expectedRevision === 'number' ? expectedRevision : 0,
    }
  })
}

/** Requests already taken, so a second mounted surface never answers one twice. */
const served = new Set<string>()

/** Answers each request for `operation` once and sends its receipt back. */
export function useClientOperation(
  runtime: ThreadSource,
  operation: string,
  answer: (request: ClientOperationRequest) => Promise<ClientOperationAnswer>,
) {
  useEffect(() => {
    const check = () => {
      for (const request of pendingClientOperations(
        runtime.thread.getState(),
        operation,
      )) {
        const { runId, requestRef, expectedRevision } = request
        if (served.has(requestRef)) continue
        served.add(requestRef)
        void answer(request).then((receipt) =>
          mutate((headers) =>
            theorem().chat.runs.command({
              runId,
              command: 'client-operation-receipt',
              requestRef,
              receipt: { ...receipt, revision: expectedRevision },
              ...headers,
            }),
          ).catch(() => {}),
        )
      }
    }
    check()
    return runtime.thread.subscribe(check)
  }, [runtime, operation, answer])
}
