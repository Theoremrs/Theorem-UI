// SOURCING: the saved-artifact host Notes and the conversation already draw a
// document-opened App through -- `useDocumentArtifact` (lib/theorem/apps: the
// one App document owner, read over the generated Documents v2 client) and
// `ArtifactView` (artifact-renderers' mounted renderer table) -- plus the
// block's declared source. Nothing here reads the artifact's source itself, so
// there is no second read, no second cache and no execution of the target's
// source: the artifact's own host does the work, as it does in a note panel.
//
// Three properties are deliberate (TR-U06):
//
// - **Interaction writes nothing here.** The block is a read-only placement, so
//   running the artifact, pressing its controls or typing into it saves through
//   the artifact's own document, never the note that places it.
// - **The fallback is attributable.** What is shown when the artifact cannot be
//   read is the block's own immutable source (the artifact document it names)
//   and why, never text a writer may have derived from the target: the
//   declaration's derived `body` is not shown because this surface cannot tell
//   a description from the artifact's source.
// - **A cached artifact outlives the read.** The owner keeps the last snapshot
//   it read, so a view that is reopened, or whose refresh fails, still draws the
//   artifact it had while it says why it could not refresh.
import { kindLabel } from '@/components/artifacts/artifact-model'
import { fillsPanel } from '@/components/artifacts/artifact-registry'
import { ArtifactView } from '@/components/artifacts/artifact-renderers'
import { useDocumentArtifact } from '@/components/artifacts/saved-artifact'
import { Icon } from '@/components/icons'
import { cn } from '@/lib/utils'
import type { ProjectionRendererProps } from './projection-renderers'

/**
 * A saved artifact placed in a note, drawn by the runtime that already owns it.
 *
 * The block's `source` is the artifact's document id; the artifact owner reads
 * that document's head and the mounted renderer for its form draws it at the
 * interactive distance, exactly as a note panel or a reply does.
 */
export function ArtifactProjection({ reference }: ProjectionRendererProps) {
  const { artifact, error } = useDocumentArtifact(reference.id)
  if (artifact === undefined)
    return <ArtifactFallback documentId={reference.id} reason={error} />
  const fills = fillsPanel(artifact, 'interactive')
  return (
    <div
      data-saved-artifact={artifact.documentId}
      data-revision={artifact.revision}
      className={cn(
        'note-artifact flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-separator',
        fills ? 'h-112' : 'max-h-160 overflow-y-auto',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5 border-b border-separator px-3 py-2 text-sm">
        <Icon.Artifact className="size-4 shrink-0 text-ink-muted" />
        <span className="truncate font-medium text-ink">{artifact.title}</span>
        <span className="truncate text-xs text-ink-muted">
          {kindLabel(artifact)} · revision {artifact.revision}
        </span>
      </div>
      {error !== undefined && (
        <p role="status" className="px-3 py-1 text-xs text-ink-muted">
          {error}
        </p>
      )}
      <div
        className={cn(
          'min-h-0',
          fills ? 'flex flex-1 flex-col' : 'overflow-y-auto',
        )}
      >
        <ArtifactView artifact={artifact} distance="interactive" latest />
      </div>
    </div>
  )
}

/**
 * What a placement shows while its artifact is not readable: the document it
 * names, and why. No title and no derived text, since neither is attributable
 * without a read the owner did not complete.
 */
function ArtifactFallback({
  documentId,
  reason,
}: {
  documentId: string
  reason: string | undefined
}) {
  return (
    <div
      data-projection-fallback="artifact"
      data-artifact={documentId}
      className="note-artifact note-artifact--unread flex w-full min-w-0 items-center gap-2.5 rounded-lg border border-separator px-3 py-2 text-sm"
    >
      <Icon.Artifact className="size-4 shrink-0 text-ink-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-ink">Artifact</span>
        <span className="truncate font-mono text-xs text-ink-muted">
          {documentId}
        </span>
      </span>
      <span role="status" className="max-w-1/2 truncate text-xs text-ink-muted">
        {reason ?? 'Opening…'}
      </span>
    </div>
  )
}
