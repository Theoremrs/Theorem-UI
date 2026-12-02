// SOURCING: the real artifact workspace and the real glass composer (through
// `artifact-workspace.tsx`) around the gradient-descent reference construction,
// with the scientific-Python artifact beside it (`fixtures/python-analysis-scene`).
// The computation is Theorem's own (`/api/compute/v1` through `app-compute.ts`):
// this story is the page that submits a real analysis and draws what came back,
// so its receipt is a receipt of the interface and not of a fake.
import { useMemo } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { Science } from '@/lib/blocks/sdk/science'
import { appCompute } from '@/lib/theorem/app-compute'
import { ArtifactWorkspace } from './artifact-workspace'
import { PythonAnalysisScene } from './fixtures/python-analysis-scene'
import { startDescent } from './fixtures/reference/descent-scene'

const MESSAGES: ThreadMessageLike[] = [
  {
    id: 'python-analysis-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'The bowl is the page. Run the analysis to check the model with NumPy and SciPy: the eigenvalues, the multipliers each step size keeps, and where the minimiser lands — drawn from the figure the job saved.',
      },
    ],
  },
]

/**
 * The scientific-Python artifact, as the workspace draws it: the figure the
 * computation saved is the whole stage, the numbers it answered are beside it,
 * and the composer floats over its foot.
 */
export function PythonAnalysisStory() {
  const scene = useMemo(() => startDescent(), [])
  const science = useMemo(() => new Science({ compute: appCompute() }), [])
  const runtime = useExternalStoreRuntime({
    messages: MESSAGES,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactWorkspace
        scene={<PythonAnalysisScene scene={scene} science={science} />}
      />
    </AssistantRuntimeProvider>
  )
}
