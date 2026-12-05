// The notebook exemplar in a finished reply, inside the real runtime host: the
// inline answer, the panel, and the shell's own workspace surface a focused
// artifact takes (workspace-surface.tsx). The counterpart of
// presentation-gradient-descent for the notebook forms (contract §7, AP-11):
// scripts/e2e/presentation-notebook.mjs drives it at the story boundary, and the
// same notebook is what the real stack's scripted agent writes.
//
// Two stories, one shape: the Observable exemplar (a `theorem.stage` cell, a
// `views.param` control, outputs below) and a marimo notebook whose outputs are
// a recording (cpu-gpu-model), so the static export's own limits are read where
// they are written.
import { useState } from 'react'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { readArtifact } from '@/components/artifacts/artifact-model'
import { ArtifactPanel } from '@/components/artifacts/artifact-panel'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import { NOTEBOOK_DOCUMENTS, notebookPart } from './notebook-parts'
import { ZIGZAG_DOCUMENT } from './notebook-zigzag'

function Answer() {
  return <MessagePrimitive.Parts />
}

/** One notebook answer, its panel, and the workspace a focused runtime takes. */
function NotebookStory({
  documentId,
  sourceRevision,
}: {
  documentId: string
  sourceRevision?: string
}) {
  const [docked, setDocked] = useState(false)
  const { notebook } = NOTEBOOK_DOCUMENTS[documentId]!
  const part = notebookPart(documentId, notebook, { sourceRevision })
  const artifact = readArtifact(part)!
  const messages: Array<ThreadMessageLike> = [
    {
      id: `${documentId}-answer`,
      role: 'assistant',
      status: { type: 'complete', reason: 'stop' },
      content: [
        {
          type: 'text',
          text: 'Here it is, drawn: the stage is the picture, and the outputs below it are still there to read.',
        },
        { type: 'data', name: 'theorem-artifact', data: part },
      ],
    },
  ]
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
        <div data-workspace-area="" className="relative flex min-h-0 flex-col">
          <WorkspaceSurface />
          <div className="mx-auto w-full max-w-[46rem] overflow-auto">
            <ThreadPrimitive.Messages components={{ Message: Answer }} />
          </div>
          <div className="mt-auto h-16 rounded-xl border border-border bg-surface" />
        </div>
        {/* A definite height, as the shell's panel has: a hosted runtime fills
            the room its holder gives it, and a room of no height shows nothing. */}
        <section
          aria-label="Notebook panel"
          className="flex h-[70dvh] min-h-0 flex-col"
        >
          <button type="button" onClick={() => setDocked(!docked)}>
            {docked ? 'Close panel' : 'Open panel'}
          </button>
          {docked && (
            <div className="flex min-h-0 flex-1 flex-col">
              <ArtifactPanel
                artifactId={artifact.artifactId}
                onClose={() => setDocked(false)}
              />
            </div>
          )}
        </section>
      </div>
    </AssistantRuntimeProvider>
  )
}

/** The Observable exemplar: a stage-nominating cell and a named control. */
export function ZigzagNotebookStory() {
  return <NotebookStory documentId={ZIGZAG_DOCUMENT} />
}

/** The marimo exemplar: outputs from a recorded run, said to be a picture. */
export function MarimoNotebookStory() {
  const { sourceRevision } = NOTEBOOK_DOCUMENTS['cpu-gpu-model']!
  return (
    <NotebookStory documentId="cpu-gpu-model" sourceRevision={sourceRevision} />
  )
}
