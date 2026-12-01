// SOURCING: the real Thread and the real composer float over the trust toy — the
// scene is the whole column, the transcript stays mounted and out of the way, and
// the composer is the shell's one element over the scene's foot.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { TrustToyScene } from './fixtures/reference-trust-toy'
import { startTrustToy } from './fixtures/reference/trust-scene'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'reference-trust-toy-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Four knots strung with springs. Drag one, add another, copy one, or shift-click two and extract them into a definition.',
      },
    ],
  },
]

/** The spring network as the whole workspace, with the real glass composer. */
export function ReferenceTrustToyStory() {
  const scene = useMemo(() => startTrustToy(), [])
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
          <TrustToyScene scene={scene} />
        </div>
        <Thread concealed autoFocus={false} />
        <ComposerFloatHost />
      </div>
    </AssistantRuntimeProvider>
  )
}
