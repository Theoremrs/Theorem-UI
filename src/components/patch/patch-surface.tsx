// SOURCING: @tanstack/react-query (the canvas list), @tanstack/react-router (Spaces
// search), the patch store over the native `patch` tool. What Spaces shows for a canvas
// (`?patch=<id>`), and what it opens on when nothing is chosen. The canvas's name and
// the things done to the whole canvas are in the sidebar's context header
// (canvas-context.tsx), which reaches this canvas through open-canvas.
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { createPatch, patchKeys, usePatchWrite } from '@/lib/patch/api'
import type { PatchTransport } from '@/lib/patch/api'
import { loadSavedAssets } from '@/lib/patch/assets'
import { announceCanvas } from '@/lib/patch/open-canvas'
import { useStore } from 'zustand'
import { createPatchStore } from '@/lib/patch/store'
import { useChromeLayout } from '@/lib/studio/chrome'
import { useStudioPart } from '@/lib/studio/settings'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { GroundGrid } from './ground-grid'
import './network.css'
import { PatchCanvas } from './patch-canvas'
import type { PatchCanvasHandle } from './patch-canvas'

/** Loaded when a person has a panel of their own beside their canvases. */
const PatchPanel = lazy(() => import('./patch-panel'))

/** One open canvas. Owns its store for as long as it is open. */
export function PatchSurface({
  patchId,
  send,
}: {
  patchId: string
  send?: PatchTransport
}) {
  // One store per mounted canvas; Spaces mounts a new surface for each canvas id.
  const store = useMemo(() => createPatchStore(send ? { send } : {}), [send])
  const loading = useStore(store, (state) => state.loading)
  const loaded = useStore(store, (state) => state.view !== undefined)
  const error = useStore(store, (state) => state.error)
  const canvas = useRef<PatchCanvasHandle>(null)
  const arranged = useStudioPart('graph')
  const panel = useChromeLayout((layout) => layout.patch) && arranged
  useEffect(() => {
    void store.getState().load(patchId)
    void store.getState().loadCatalog()
    // Only against a real server: a canvas handed its own transport has no library.
    if (!send) void loadSavedAssets()
    // The chat box sends from the open canvas and brings back what the assistant did;
    // the sidebar's header adds nodes to it.
    const closed = announceCanvas(store, {
      openNodeList: () => canvas.current?.openNodeList(),
    })
    return () => {
      closed()
      store.getState().dispose()
    }
  }, [store, patchId, send])
  return (
    <div
      data-slot="patch-surface"
      className="patch-network relative flex h-full w-full max-md:flex-col"
    >
      {/* The canvas keeps its place in here, so opening a panel beside it draws it no
          second time: what is chosen, half wired or running is as it was. */}
      <div className="relative min-h-0 min-w-0 flex-1">
        {loaded ? (
          <PatchCanvas store={store} handle={canvas} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-ink-muted">
            {loading
              ? 'Opening canvas…'
              : (error ?? 'This canvas could not be opened')}
          </div>
        )}
      </div>
      {loaded && panel && (
        <Suspense fallback={null}>
          <PatchPanel store={store} />
        </Suspense>
      )}
    </div>
  )
}

/** Make a canvas, optionally in a Space, and open it. */
export function useNewCanvas() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return usePatchWrite(
    ({ projectId }: { projectId?: string }, send) =>
      createPatch(
        {
          title: 'Untitled canvas',
          ...(projectId ? { space_id: spaceIdFor(projectId) } : {}),
        },
        send,
      ),
    (view, { projectId }) => {
      void client.invalidateQueries({ queryKey: patchKeys.list() })
      void navigate({
        to: '/spaces',
        search: {
          patch: view.patch.id,
          ...(projectId ? { space: projectId } : {}),
        },
      })
    },
  )
}

/** What Spaces opens on with no canvas chosen. */
export function PatchHome({ projectId }: { projectId?: string }) {
  const newCanvas = useNewCanvas()
  // The start screen stands on the same ruled ground a canvas does.
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  return (
    <div
      ref={setBox}
      data-slot="patch-home"
      className="patch-network relative isolate flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <GroundGrid anchor={box} />
      <p className="max-w-sm text-sm text-ink-muted">
        Pick a canvas from the sidebar, or start a new one. Drop in anything and
        connect it to see what it makes.
      </p>
      <Button
        disabled={newCanvas.isPending}
        onClick={() => newCanvas.mutate({ projectId })}
      >
        {newCanvas.isPending ? 'Starting…' : 'New canvas'}
      </Button>
      {newCanvas.error && (
        <p className="text-xs text-destructive">{newCanvas.error.message}</p>
      )}
    </div>
  )
}
