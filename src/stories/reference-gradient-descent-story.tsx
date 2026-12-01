// SOURCING: the real conversation's Thread and the real composer float (WP1's
// `composer-float.tsx`) over the reference construction. The scene is the whole
// workspace column, `Thread` is told the workspace covers it (so the transcript
// stays mounted and out of the way and the composer — the same element — floats
// over the scene's foot), and nothing else is drawn: no card, no panel, no
// second shell.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { GradientDescentScene } from './fixtures/reference-gradient-descent'
import { startDescent } from './fixtures/reference/descent-scene'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'reference-gradient-descent-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'The bowl is the page. Play the run, drag the iterate somewhere else, or open Parameters to change the step size.',
      },
    ],
  },
]

/** The loss landscape as the whole workspace, with the real glass composer. */
export function ReferenceGradientDescentStory() {
  const scene = useMemo(() => startDescent(), [])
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
        {/* The scene is the column, edge to edge, above the conversation it
            took the workspace from (z-1, under the composer float's z-31). */}
        <div className="absolute inset-0 z-1">
          <GradientDescentScene scene={scene} />
        </div>
        <Thread concealed autoFocus={false} />
        <ComposerFloatHost />
      </div>
    </AssistantRuntimeProvider>
  )
}
