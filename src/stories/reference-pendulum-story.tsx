// SOURCING: the real Thread and the real composer float over the pendulum
// reference construction — the same arrangement the gradient-descent reference
// uses: the scene is the whole column, the transcript stays mounted and out of
// the way, and the composer is the shell's one element over the scene's foot.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { PendulumScene } from './fixtures/reference-pendulum'
import { startPendulum } from './fixtures/reference/pendulum-scene'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'reference-pendulum-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'A pendulum in a Rapier world: play it, drag the bob to let go from somewhere else, and take a checkpoint before you change the rod.',
      },
    ],
  },
]

/** The pendulum as the whole workspace, with the real glass composer. */
export function ReferencePendulumStory() {
  const scene = useMemo(() => startPendulum(), [])
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <div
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
