// SOURCING: the real conversation's Thread and the real composer float, over the
// pendulum bench a person builds on. Nothing here is an inspector: the scene is
// the whole column, the transcript is behind it, and the only chrome is the
// dock's few controls and the composer.
//
// The "agent" is a scripted stand-in for a model turn: it reads the question,
// builds the pendulum through the SAME construction acts a person's buttons
// reach (`construction.create`), and answers in the conversation. It is not a
// model provider and does not pretend to be one — what the journey proves is the
// wiring: the question reaches the conversation, the scene stays, and the
// artifact is built through the one validated path.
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
  ROD_LENGTH,
  hangArm,
  planOf,
  startPendulum,
} from './fixtures/reference/pendulum-scene'

const OPENING: ThreadMessageLike = {
  id: 'journey-opening',
  role: 'assistant',
  status: { type: 'complete', reason: 'stop' },
  content: [
    {
      type: 'text',
      text: 'This bench is empty. Ask me for a pendulum, set its length with the controls, or add a bob yourself.',
    },
  ],
}

/** The length a question asks for, in metres, or the reference length. */
function lengthIn(text: string): number {
  const found = /(\d+(?:\.\d+)?)\s*m/.exec(text)
  const value = found ? Number(found[1]) : 1.6
  return Math.min(2.4, Math.max(0.6, value))
}

/**
 * The scripted turn: what a model would do with "build a pendulum". It reaches
 * the scene the way any other caller does — the construction acts, registered on
 * the construction — and says what it did.
 */
export async function build(
  construction: ReturnType<typeof startPendulum>['construction'],
  text: string,
): Promise<string> {
  const length = lengthIn(text)
  const held = planOf(construction).arms[0]
  if (held) {
    // A scene that already has one: the ask is a construction edit on its rod,
    // which is one undo and a new run — the same act the rod's own handle makes.
    const rod = construction.object(held.rod.id)!
    await construction.dispatch(ROD_LENGTH, {
      target: { id: rod.id, definition: rod.definition },
      args: { length },
      entry: 'agent',
    })
  } else
    // A pendulum is a support, a rod and a bob joined by what holds them: the
    // same one act a person's hand makes on the bench (`hangArm`).
    await hangArm({
      construction,
      id: 'pendulum',
      length,
      angle: 0.9,
      entry: 'agent',
    })
  return `A pendulum on a ${length.toFixed(2)} m rod, released from 0.9 rad. Its period is ${(2 * Math.PI * Math.sqrt(length / 9.81)).toFixed(2)} s — drag the bob and let go, or pick the rod to change its length. The gate measures the period as it crosses.`
}

/** The pendulum bench, with the real composer over it and no inspector. */
export function ImmersiveJourneyStory() {
  const scene = useMemo(() => startPendulum({ empty: true }), [])
  const [messages, setMessages] = useState<Array<ThreadMessageLike>>([OPENING])
  const [running, setRunning] = useState(false)

  const onNew = useCallback(
    async (message: ThreadMessageLike) => {
      const parts = message.content
      const text = Array.isArray(parts)
        ? parts.map((part) => (part.type === 'text' ? part.text : '')).join(' ')
        : String(parts)
      const asked: ThreadMessageLike = {
        ...message,
        role: 'user',
      }
      setMessages((held) => [...held, asked])
      setRunning(true)
      // The turn: the question reached the conversation; now the artifact is
      // built through the construction's own acts.
      const said = await build(scene.construction, text)
      setMessages((held) => [
        ...held,
        {
          id: `journey-answer-${String(held.length)}`,
          role: 'assistant',
          status: { type: 'complete', reason: 'stop' },
          content: [{ type: 'text', text: said }],
        },
      ])
      setRunning(false)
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
      <ArtifactWorkspace journey scene={<PendulumScene scene={scene} />} />
    </AssistantRuntimeProvider>
  )
}
