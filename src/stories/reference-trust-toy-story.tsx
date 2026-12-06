// SOURCING: the real Thread and the real composer float (`artifact-workspace.tsx`,
// which also puts the workspace's glass on the composer) over the trust toy — the
// scene is the whole column, the transcript stays mounted and out of the way, and
// the composer is the shell's one element over the scene's foot.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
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
      <ArtifactWorkspace scene={<TrustToyScene scene={scene} />} />
    </AssistantRuntimeProvider>
  )
}
