import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { ArtifactWorkspace } from './artifact-workspace'
import { SceneryGradientDescentScene } from './fixtures/scenery-gradient-descent'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'scenery-gradient-descent-intro',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Drag the iterate anywhere on the rotated quadratic bowl E(x, y) = ½u² + 1/16 v², or pull the golden −α∇E vector tip directly to adjust step size α. Compare smooth convergence at α=0.35 against steep-axis zig-zagging at α=1.6.',
      },
    ],
  },
]

/** Full-bleed SceneryStack 1.1 Gradient Descent reference story. */
export function SceneryGradientDescentStory() {
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace scene={<SceneryGradientDescentScene />} />
    </AssistantRuntimeProvider>
  )
}
