import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { SceneryWorkbenchScene } from './fixtures/scenery-workbench'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'scenery-workbench-intro',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'SceneryStack 1.1 acceptance workbench: switch fixtures in the top-right pills or via URL query params (?fixture=quadratic-point|constrained-pendulum|paint-field|editable-construction|primitives&views=scene,table).',
      },
    ],
  },
]

/** Full-bleed SceneryStack 1.1 Acceptance & Multi-View Live Workbench story. */
export function SceneryWorkbenchStory() {
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<SceneryWorkbenchScene />} />
    </AssistantRuntimeProvider>
  )
}
