import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { SceneryHopfieldScene } from './fixtures/scenery-hopfield'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'scenery-hopfield-intro',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Paint directly on the 8×8 Hopfield grid or pick a stored memory below. Step and Retrieve descend the Hebbian energy landscape E = −½ sᵀWs; Keep Baseline captures an outcome to compare against a perturbed cue.',
      },
    ],
  },
]

/** Full-bleed SceneryStack Hopfield associative memory reference story. */
export function SceneryHopfieldStory() {
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<SceneryHopfieldScene />} />
    </AssistantRuntimeProvider>
  )
}
