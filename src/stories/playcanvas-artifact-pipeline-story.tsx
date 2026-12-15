import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { PlayCanvasPipelineWorkbench } from './fixtures/playcanvas-pipeline-workbench'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'playcanvas-artifact-pipeline-intro',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Live PlayCanvas 2.24.3 retained 3D scene driven by @theorem/luma 10.0.0 WebGPU compute and presented through @theorem/ascii (textmode.js 0.18.2). Switch between the living procedural organism and the measured hydrodynamic network, or toggle Shaded, Raster ASCII, and Semantic Glyphs while keeping semantic picking intact.',
      },
    ],
  },
]

/** Full-workspace PlayCanvas Artifact Pipeline 1.0 dual-domain showcase & workbench story. */
export function PlayCanvasArtifactPipelineStory() {
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<PlayCanvasPipelineWorkbench />} />
    </AssistantRuntimeProvider>
  )
}
