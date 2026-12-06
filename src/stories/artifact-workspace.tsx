// SOURCING: the workspace's own composer material (`useWorkspaceComposerMaterial`
// in artifacts/artifact-runtime-host.tsx — the rule belongs to whichever surface
// a focused construction owns, and a story borrows it rather than keeping a
// second copy), the real `Thread` (its `concealed` arrangement is what floats the
// composer) and the real composer float (`composer-float.tsx`).
//
// A reference story is an artifact workspace and nothing else: the scene is the
// whole column, the transcript stays behind it, and the shell's one composer
// element floats over the scene's foot. Every story that draws one lays it out
// the same way, so the arrangement is here once rather than repeated — and the
// composer it draws is made of glass, which is what a scene under the writing
// surface needs (the `calm` preset's default is an opaque flat card).
import type { ReactNode } from 'react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { useWorkspaceComposerMaterial } from '@/components/artifacts/artifact-runtime-host'
import { ComposerFloatHost } from '@/components/shell/composer-float'

/**
 * One artifact workspace: the scene as the whole column, the real conversation
 * behind it, and the real composer floating over its foot. `journey` marks the
 * one a script or a test drives through a construction.
 */
export function ArtifactWorkspace({
  scene,
  journey = false,
}: {
  /** What the workspace is about, edge to edge and under everything. */
  scene: ReactNode
  /** Whether this is the bench a person builds on (marks it `data-journey`). */
  journey?: boolean
}) {
  // A workspace is open for as long as this story draws one: the composer it
  // floats is glass, and the renderer the composer asks for draws it.
  useWorkspaceComposerMaterial(true)
  return (
    <div
      data-workspace-area=""
      data-journey={journey ? '' : undefined}
      className="relative flex h-dvh min-h-0 flex-col bg-canvas text-ink"
    >
      {/* The scene is the column, edge to edge, above the conversation it took
          the workspace from (z-1, under the composer float's z-31). The
          concealed thread sits inside its own isolated stacking context so
          sticky rails or markers never bleed over the live stage. */}
      <div className="absolute inset-0 z-1">{scene}</div>
      <div className="isolate z-0 h-full min-h-0">
        <Thread concealed autoFocus={false} />
      </div>
      <ComposerFloatHost />
    </div>
  )
}
