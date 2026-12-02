// SOURCING: the versioned appearance store (lib/appearance, the materials the
// settings write and `glass-compare.tsx` already switches by hand), the real
// `Thread` (its `concealed` arrangement is what floats the composer) and the real
// composer float (`composer-float.tsx`).
//
// A reference story is an artifact workspace and nothing else: the scene is the
// whole column, the transcript stays behind it, and the shell's one composer
// element floats over the scene's foot. Every story that draws one lays it out
// the same way, and the composer's material is the workspace's, not the story's
// — a scene under glass is the reason the composer floats, so it is set here
// once rather than left to each story (and to the `calm` preset's opaque flat
// default, which is what the reference scenes wore before this was shared).
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Thread } from '@/components/assistant-ui/elements/thread.aui'
import { ComposerFloatHost } from '@/components/shell/composer-float'
import { useAppearance } from '@/lib/appearance'
import type { Material } from '@/lib/appearance-policy'

/**
 * What a workspace's composer is made of: the app's glass, so the scene behind
 * it shows through, and the liquid-glass renderer (`useLiquidGlass`, which the
 * composer asks for whenever its material is glass or liquid) draws it.
 */
export const ARTIFACT_COMPOSER_MATERIAL: Material = 'glass'

/**
 * Puts the composer's material on while the workspace is open, and puts back
 * what the person had when it closes — the same borrow-and-return
 * `glass-compare.tsx` does, over the same store.
 */
function useArtifactComposerMaterial() {
  useEffect(() => {
    const store = useAppearance.getState()
    const before = store.appearance.materials.composer
    store.setOverrides({ materials: { composer: ARTIFACT_COMPOSER_MATERIAL } })
    return () => {
      useAppearance.getState().setOverrides({ materials: { composer: before } })
    }
  }, [])
}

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
  useArtifactComposerMaterial()
  return (
    <div
      data-workspace-area=""
      data-journey={journey ? '' : undefined}
      className="relative flex h-dvh min-h-0 flex-col bg-canvas text-ink"
    >
      {/* The scene is the column, edge to edge, above the conversation it took
          the workspace from (z-1, under the composer float's z-31). */}
      <div className="absolute inset-0 z-1">{scene}</div>
      <Thread concealed autoFocus={false} />
      <ComposerFloatHost />
    </div>
  )
}
