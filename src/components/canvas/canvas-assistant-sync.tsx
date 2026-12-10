// SOURCING: @assistant-ui/react thread state (the same reads spaces-assistant-panel
// makes). While a turn that was sent from a canvas works, and when it ends, the open
// canvas is brought up to date, so what the assistant adds, rewires or runs shows where
// the person is looking and can be undone there.
//
// The trigger is a step of the turn finishing, whatever the step was: the assistant can
// reach the canvas through more than one tool name, and a read that finds nothing new
// changes nothing.
import { useAuiState } from '@assistant-ui/react'
import { useEffect, useRef } from 'react'
import { useSpacesAssistantScope } from '@/lib/canvas/assistant-scope'
import { refreshOpenCanvas } from '@/lib/patch/open-canvas'

/** How many of a turn's steps have come back with a result. */
export function finishedSteps(content: unknown): number {
  if (!Array.isArray(content)) return 0
  return content.filter(
    (part: unknown) =>
      typeof part === 'object' &&
      part !== null &&
      (part as { type?: unknown }).type === 'tool-call' &&
      (part as { result?: unknown }).result !== undefined,
  ).length
}

/**
 * Whether the canvas should be read again: a step finished while the turn runs, or the
 * turn just ended. `previous` is what the last look saw.
 */
export function shouldRefresh(
  previous: { running: boolean; steps: number },
  now: { running: boolean; steps: number },
): boolean {
  if (now.running) return now.steps > previous.steps
  return previous.running
}

export function CanvasAssistantSync() {
  const running = useAuiState((s) => s.thread.isRunning)
  const threadId = useAuiState((s) => s.threadListItem.remoteId)
  const steps = useAuiState((s) => {
    const last = s.thread.messages.at(-1)
    return last?.role === 'assistant' ? finishedSteps(last.content) : 0
  })
  const canvasId = useSpacesAssistantScope((s) => {
    const target = (threadId ? s.latestByThread[threadId] : undefined) ?? s.pendingTarget
    return target?.mode === 'canvas' ? target.canvasId : undefined
  })
  const seen = useRef({ running: false, steps: 0 })
  useEffect(() => {
    const now = { running, steps }
    const refresh = shouldRefresh(seen.current, now)
    seen.current = now
    if (refresh && canvasId) void refreshOpenCanvas(canvasId)
  }, [running, steps, canvasId])
  return null
}
