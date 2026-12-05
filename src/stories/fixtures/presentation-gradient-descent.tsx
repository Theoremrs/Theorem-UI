// The gradient-descent exemplar in a finished reply, inside the real runtime
// host: the inline answer, the panel, and the shell's own workspace surface a
// focused artifact takes (workspace-surface.tsx). No fake host here — this is
// the story path scripts/e2e/presentation.mjs drives for geometry and state.
import { useState } from 'react'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { ArtifactPanel } from '@/components/artifacts/artifact-panel'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import { GRADIENT_DESCENT_KIT } from './gradient-descent-kit'

const artifactId = 'gradient-descent'
export const GRADIENT_DESCENT_DOCUMENT = 'doc_gradient_descent'

const messages: ThreadMessageLike[] = [
  {
    id: 'gradient-descent-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'text',
        text: 'Here it is playing out: the bowl is the page, and the path is crossing the valley every step.',
      },
      {
        type: 'data',
        name: 'theorem-artifact',
        data: {
          artifactId,
          artifactRevision: 'gradient-v1',
          artifactKind: 'app',
          rendererId: 'theorem-app',
          contractVersion: 'theorem-artifact-v1',
          lifecycle: 'ready',
          patchSequence: 1,
          fallbackText: 'Why gradient descent zig-zags',
          payload: {
            documentId: GRADIENT_DESCENT_DOCUMENT,
            revision: { position: 1 },
            title: 'Why gradient descent zig-zags',
            content: GRADIENT_DESCENT_KIT,
            language: 'html',
          },
        },
      },
    ],
  },
]

function Answer() {
  return <MessagePrimitive.Parts />
}

export function GradientDescentStory() {
  const [docked, setDocked] = useState(false)
  const [answerOpen, setAnswerOpen] = useState(true)
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ArtifactRuntimeHost />
      <div className="grid min-h-dvh grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        {/* The shell's conversation column: the workspace surface, the
            messages, and where the real composer would stand. */}
        <div data-workspace-area="" className="relative flex min-h-0 flex-col">
          <WorkspaceSurface />
          <div className="mx-auto w-full max-w-[46rem] overflow-auto">
            <button type="button" onClick={() => setAnswerOpen(!answerOpen)}>
              {answerOpen ? 'Close answer' : 'Reopen answer'}
            </button>
            {answerOpen && (
              <ThreadPrimitive.Messages components={{ Message: Answer }} />
            )}
          </div>
          <div className="mt-auto h-16 rounded-xl border border-border bg-surface" />
        </div>
        <section aria-label="App panel" className="flex min-h-0 flex-col">
          <button type="button" onClick={() => setDocked(true)}>
            Open panel
          </button>
          {docked && (
            <div className="flex min-h-0 flex-1 flex-col">
              <ArtifactPanel
                artifactId={artifactId}
                onClose={() => setDocked(false)}
              />
            </div>
          )}
        </section>
      </div>
    </AssistantRuntimeProvider>
  )
}
