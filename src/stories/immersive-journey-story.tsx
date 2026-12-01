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
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { CONSTRUCTION_ACTS } from '@/lib/blocks/sdk/construction-ops'
import { PendulumScene } from './fixtures/reference-pendulum'
import {
  BOB_DEFINITION,
  PENDULUM_ROD,
  releasedOn,
  rodLength,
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
  const rod = construction.object('pendulum/rod')
  if (!rod)
    await construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: 'pendulum/rod', definition: { id: PENDULUM_ROD, version: '1' } },
      args: { length },
      entry: 'agent',
    })
  else
    await construction.dispatch(rodLength.name, {
      target: { id: rod.id, definition: rod.definition },
      args: { length },
      entry: 'agent',
    })
  const start = releasedOn(length, 0.9)
  await construction.dispatch(CONSTRUCTION_ACTS.create, {
    target: {
      id: 'pendulum/bob/1',
      definition: { id: BOB_DEFINITION.id, version: BOB_DEFINITION.version },
    },
    args: { x: start.x, y: start.y },
    entry: 'agent',
  })
  return `A pendulum on a ${length.toFixed(2)} m rod, released from 0.9 rad. Its period is ${(2 * Math.PI * Math.sqrt(length / 9.81)).toFixed(2)} s — press Play, drag the bob, or set the length in Parameters.`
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
        status: { type: 'complete', reason: 'stop' },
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
      <div
        data-journey=""
        data-workspace-area=""
        className="relative flex h-dvh min-h-0 flex-col bg-canvas text-ink"
      >
        <div className="absolute inset-0 z-1">
          <PendulumScene scene={scene} />
        </div>
        <Thread concealed autoFocus={false} />
        <ComposerFloatHost />
      </div>
    </AssistantRuntimeProvider>
  )
}
