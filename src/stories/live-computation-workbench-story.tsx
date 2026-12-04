import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { LiveComputationWorkbenchScene } from './fixtures/live-computation-workbench'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'live-computation-1-0-intro',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Drag x₀ on f(x, y) = x² + 4y² or pull the −α∇f vector tip to adjust α. Step dispatches luma.gl 10.0.0 WebGPU compute shaders, streams telemetry into cables.gl, and supports live observer activation.',
      },
    ],
  },
]

/** Full-workspace Live Computation 1.0 workbench story (Scenery 3.0 + luma v10 + cables.gl). */
export function LiveComputationWorkbenchStory() {
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<LiveComputationWorkbenchScene />} />
    </AssistantRuntimeProvider>
  )
}
