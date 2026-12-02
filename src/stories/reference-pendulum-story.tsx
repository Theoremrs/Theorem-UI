// SOURCING: the real Thread, the real composer float and the artifact
// workspace's own appearance (`artifact-workspace.tsx`) over the pendulum
// reference construction — the scene is the whole column, the transcript stays
// mounted and out of the way, and the composer is the shell's one element over
// the scene's foot.
//
// The turn is scripted, and it is about THE OBSERVATIONS the scene is holding:
// the swing it was released from, the rod it hangs on, and what the small-angle
// formula assumes. It is not a model provider and does not pretend to be one.
import { useCallback, useMemo, useState } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { PendulumScene } from './fixtures/reference-pendulum'
import {
  angleOf,
  periodOf,
  planOf,
  startPendulum,
} from './fixtures/reference/pendulum-scene'
import type { BobState } from './fixtures/reference/pendulum-scene'

const OPENING: ThreadMessageLike = {
  id: 'reference-pendulum-answer',
  role: 'assistant',
  status: { type: 'complete', reason: 'stop' },
  content: [
    {
      type: 'text',
      text: 'A pendulum hanging from a support: drag the bob and let it go, and the gate measures the period it crosses. Pick the rod to change its length. Ask me about the numbers.',
    },
  ],
}

/** What the scene holds, as a sentence: the swing, the rod and the formula. */
function observationsOf(scene: ReturnType<typeof startPendulum>): {
  angle: number
  length: number
  predicted: number
  small: boolean
} {
  const arm = planOf(scene.construction).arms[0]
  if (!arm) return { angle: 0, length: 0, predicted: 0, small: true }
  const state = scene.construction.object(arm.bob.id)?.state as
    BobState | undefined
  const angle = state
    ? Math.abs(angleOf(state.position, arm.length, arm.at))
    : 0
  return {
    angle,
    length: arm.length,
    predicted: periodOf(arm.length),
    small: angle <= 0.09,
  }
}

/** The answer to a question about what the scene holds and what it assumes. */
function answer(
  scene: ReturnType<typeof startPendulum>,
  asked: string,
): string {
  const { angle, length, predicted, small } = observationsOf(scene)
  const degrees = ((angle * 180) / Math.PI).toFixed(0)
  if (/damp|friction|drag|energy/i.test(asked))
    return `There is no damping in this world: nothing takes energy out, so the swing keeps its size. Adding it would be a construction change — a parameter on the rod the run reads — and I would say which one before making it.`
  if (/why|differ|longer|predict|assum|small/i.test(asked))
    return `The formula 2π√(L/g) = ${predicted.toFixed(2)} s is the SMALL-ANGLE answer: it is exact only as the swing approaches 0°. This one was released at ${degrees}°, and a wider swing takes longer — that is the whole discrepancy. Drag the bob to a small angle and let go: the measured period moves toward the prediction, because the assumption starts to hold.`
  return `The scene holds ${String(scene.construction.objects().length)} objects: a support, a rod ${length.toFixed(2)} m long and its bob, at ${degrees}° from straight down — ${small ? 'inside' : 'outside'} what the formula assumes. The gate's period is measured from two passes the same way; the prediction beside it assumes a small angle.`
}

/** The pendulum as the whole workspace, with the real glass composer. */
export function ReferencePendulumStory() {
  const scene = useMemo(() => startPendulum(), [])
  const [messages, setMessages] = useState<Array<ThreadMessageLike>>([OPENING])
  const [running, setRunning] = useState(false)

  const onNew = useCallback(
    async (message: ThreadMessageLike) => {
      const parts = message.content
      const text = Array.isArray(parts)
        ? parts.map((part) => (part.type === 'text' ? part.text : '')).join(' ')
        : String(parts)
      setMessages((held) => [...held, { ...message, role: 'user' }])
      setRunning(true)
      try {
        setMessages((held) => [
          ...held,
          {
            id: `reference-pendulum-${String(held.length)}`,
            role: 'assistant',
            status: { type: 'complete', reason: 'stop' },
            content: [{ type: 'text', text: answer(scene, text) }],
          },
        ])
      } finally {
        setRunning(false)
      }
    },
    [scene],
  )

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: running,
    onNew,
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<PendulumScene scene={scene} />} />
    </AssistantRuntimeProvider>
  )
}
