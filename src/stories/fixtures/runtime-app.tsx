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
import { appDocumentFixture } from '../../../test/blocks/app-documents'

const artifactId = 'runtime-counter'
export const RUNTIME_APP_DOCUMENT = 'app-document'

export async function runtimeAppDocument() {
  const store = await appDocumentFixture()
  await store.remote(`<!doctype html>
<button id="increment">Count 0</button>
<script>
  let count = 0;
  const button = document.querySelector('#increment');
  button.addEventListener('click', () => button.textContent = 'Count ' + ++count);
  document.documentElement.dataset.startup = crypto.getRandomValues(new Uint32Array(4)).join('-');
</script>`)
  return store.saved()
}

const messages: ThreadMessageLike[] = [
  {
    id: 'counter-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'data',
        name: 'theorem-artifact',
        data: {
          artifactId,
          artifactRevision: 'counter-v1',
          artifactKind: 'app',
          rendererId: 'theorem-app',
          lifecycle: 'ready',
          patchSequence: 1,
          payload: {
            documentId: RUNTIME_APP_DOCUMENT,
            title: 'Runtime counter',
          },
        },
      },
    ],
  },
]

function Answer() {
  return <MessagePrimitive.Parts />
}

export function RuntimeAppStory() {
  const [docked, setDocked] = useState(false)
  const [beside, setBeside] = useState(false)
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
      {/* The shell's column: a focused artifact takes the workspace, as it
          does in the app (D3). */}
      <div data-workspace-area="" className="relative min-h-dvh">
        <WorkspaceSurface />
        <div className="grid min-h-dvh grid-cols-2 gap-4 p-4">
          <section aria-label="Answer">
            <button type="button" onClick={() => setDocked(true)}>
              Open panel
            </button>
            <button type="button" onClick={() => setAnswerOpen(!answerOpen)}>
              {answerOpen ? 'Close answer' : 'Reopen answer'}
            </button>
            {answerOpen && (
              <ThreadPrimitive.Messages components={{ Message: Answer }} />
            )}
          </section>
          {docked && (
            <section aria-label="App panel" className="flex h-[75dvh] flex-col">
              <ArtifactPanel
                artifactId={artifactId}
                onClose={() => setDocked(false)}
                onOpenBeside={() => setBeside(true)}
              />
            </section>
          )}
          {beside && (
            <section
              aria-label="Second App panel"
              className="col-start-2 flex h-[75dvh] flex-col"
            >
              <ArtifactPanel
                artifactId={artifactId}
                viewId="counter-second-panel"
                onClose={() => setBeside(false)}
              />
            </section>
          )}
        </div>
      </div>
    </AssistantRuntimeProvider>
  )
}
