// SOURCING: ui/button for the actions; the frame is app-revision-frame's
// PinnedAppFrame (the existing HTML App sandbox). No library models an App's
// saved revision view.
//
// A saved revision opens as source. Running it explicitly mounts an isolated
// frame for that revision. Edits stay in the frame, and Ask references the pin.
import { createContext, useCallback, useContext, useState } from 'react'
import { askAbout } from '@/components/chat/composer-references'
import { Button } from '@/components/ui/button'
import type { AppSelection } from '@/lib/blocks/sandbox/protocol'
import { pinnedAppReference, says } from '@/lib/theorem/app-references'
import type { TheoremArtifact } from './artifact-model'
import { PinnedAppFrame } from './app-revision-frame'
import { useArtifactView } from './artifact-view'

/**
 * Who answers "Open latest" for a saved revision shown outside the artifact
 * panel. The panel's own revision state answers it by default; a surface
 * that holds its own revision (the artifact cabinet's original view)
 * provides its handler here, so the button changes what that surface shows.
 */
export const OpenLatestContext = createContext<
  ((artifactId: string) => void) | undefined
>(undefined)

/** What Open latest does for a saved revision: the surface's own handler, or the panel's. */
export function useOpenLatest(artifactId: string): () => void {
  const select = useArtifactView((s) => s.select)
  const owner = useContext(OpenLatestContext)
  return () => (owner ? owner(artifactId) : select(artifactId, undefined))
}

export function AppRevision({ artifact }: { artifact: TheoremArtifact }) {
  const [selection, setSelection] = useState<{
    made: AppSelection
    viewId?: string
  }>()
  // Stable: a new one would mount the frame again.
  const select = useCallback(
    (made: AppSelection, viewId?: string) => setSelection({ made, viewId }),
    [],
  )
  const [runningRevision, setRunningRevision] = useState<string>()
  const openLatest = useOpenLatest(artifact.artifactId)
  const position = String(artifact.documentPosition ?? artifact.revision)
  const revisionKey = JSON.stringify([artifact.artifactId, artifact.revision])
  const running = runningRevision === revisionKey
  // What is selected in the running copy, while it names something.
  const selected =
    running && selection && says(selection.made) ? selection : undefined
  return (
    <section
      aria-label={`${artifact.title}, revision ${position}`}
      data-revision={position}
      data-slot="app-revision"
      className="flex flex-col gap-3"
    >
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-lg border border-separator bg-raised px-3 py-2 text-sm"
      >
        <span className="min-w-0 flex-1 text-ink-muted">
          Saved revision {position}.
          {running && ' Changes you make here are not saved.'}
        </span>
        {artifact.documentId && artifact.content && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              askAbout(
                pinnedAppReference(
                  {
                    documentId: artifact.documentId!,
                    title: artifact.title,
                    position,
                  },
                  selected?.made,
                  selected?.viewId,
                ),
              )
            }
          >
            {selected ? 'Ask about selection' : 'Ask about this revision'}
          </Button>
        )}
        {artifact.content && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setSelection(undefined)
              setRunningRevision(running ? undefined : revisionKey)
            }}
          >
            {running ? 'Show source' : 'Run this revision'}
          </Button>
        )}
        <Button size="xs" variant="secondary" onClick={openLatest}>
          Open latest
        </Button>
      </div>
      {artifact.content ? (
        running ? (
          <PinnedAppFrame
            key={revisionKey}
            artifact={artifact}
            interactive
            onSelection={select}
          />
        ) : (
          <pre
            aria-label={`HTML source for revision ${position}`}
            tabIndex={0}
            className="max-h-[60dvh] overflow-auto rounded-lg border border-separator bg-raised p-3 text-xs text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            <code>{artifact.content}</code>
          </pre>
        )
      ) : (
        <p className="text-sm text-ink-muted">
          This revision's source isn't part of the conversation. Open the latest
          revision to see the App.
        </p>
      )}
    </section>
  )
}
