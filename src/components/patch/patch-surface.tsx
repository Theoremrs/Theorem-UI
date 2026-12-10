// SOURCING: @tanstack/react-query (the canvas list), @tanstack/react-router (Spaces
// search), the patch store over the native `patch` tool. What Spaces shows for a canvas
// (`?patch=<id>`), and what it opens on when nothing is chosen.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { createPatch, patchKeys } from '@/lib/patch/api'
import type { PatchTransport } from '@/lib/patch/api'
import { loadSavedAssets } from '@/lib/patch/assets'
import { announceCanvas } from '@/lib/patch/open-canvas'
import { useStore } from 'zustand'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { GroundGrid } from './ground-grid'
import './network.css'
import { PatchCanvas } from './patch-canvas'
import type { PatchCanvasHandle } from './patch-canvas'

function TitleField({ store }: { store: PatchStore }) {
  const title = useStore(store, (state) => state.view?.patch.title ?? '')
  // While editing, the field holds its own draft; otherwise it shows the canvas name.
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    const trimmed = draft?.trim()
    if (trimmed && trimmed !== title)
      store.getState().edit([{ edit: 'set_title', title: trimmed }])
    setDraft(undefined)
  }
  return (
    <input
      aria-label="Canvas name"
      value={draft ?? title}
      placeholder="Untitled canvas"
      onFocus={() => setDraft(title)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setDraft(title)
          event.currentTarget.blur()
        }
      }}
      className="w-56 rounded-[1px] border border-separator bg-raised px-2 py-1 font-mono text-xs font-medium text-ink outline-none placeholder:text-ink-faint hover:border-ink-faint focus-visible:border-focus"
    />
  )
}

/** Offer this canvas as a single node that other canvases can use. */
function ShareToggle({ store }: { store: PatchStore }) {
  const shared = useStore(store, (state) => state.view?.published === true)
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="xs"
      variant={shared ? 'secondary' : 'ghost'}
      aria-pressed={shared}
      disabled={busy}
      title={
        shared
          ? 'This canvas is in the node list. Click to take it out.'
          : 'Add this canvas to the node list, so other canvases can use it as one node. Canvas input and Canvas output nodes choose what goes in and what comes out.'
      }
      onClick={() => {
        setBusy(true)
        void store
          .getState()
          .share(!shared)
          .finally(() => setBusy(false))
      }}
    >
      {shared ? 'In the node list' : 'Use as a node'}
    </Button>
  )
}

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
  useEffect(() => {
    void store.getState().load(patchId)
    void store.getState().loadCatalog()
    // Only against a real server: a canvas handed its own transport has no library.
    if (!send) void loadSavedAssets()
    // The chat box sends from the open canvas and brings back what the assistant did.
    const closed = announceCanvas(store)
    return () => {
      closed()
      store.getState().dispose()
    }
  }, [store, patchId, send])
  return (
    <div
      data-slot="patch-surface"
      className="patch-network relative h-full w-full"
    >
      {loaded ? (
        <>
          <PatchCanvas store={store} handle={canvas} />
          {/* Clear of the shell's controls when they stand over the canvas
              (--canvas-inset-start, set by the shell with the navigation closed). */}
          <div className="pointer-events-auto absolute start-[calc(var(--canvas-inset-start,0px)+0.75rem)] top-3.5 z-30 flex items-center gap-2">
            <TitleField store={store} />
            <Button
              size="xs"
              variant="ghost"
              title="Add a node. You can also press / on the canvas."
              onClick={() => canvas.current?.openNodeList()}
            >
              Add
            </Button>
            <ShareToggle store={store} />
            {/* Out of sight until the keyboard reaches it: the canvas as a plain list. */}
            <Button
              size="xs"
              variant="ghost"
              className="sr-only focus-visible:not-sr-only"
              onClick={() => canvas.current?.toggleOutline()}
            >
              Show as a list
            </Button>
          </div>
        </>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-ink-muted">
          {loading
            ? 'Opening canvas…'
            : (error ?? 'This canvas could not be opened')}
        </div>
      )}
    </div>
  )
}

/** Make a canvas, optionally in a Space, and open it. */
export function useNewCanvas() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: ({ projectId }: { projectId?: string }) =>
      createPatch({
        title: 'Untitled canvas',
        ...(projectId ? { space_id: spaceIdFor(projectId) } : {}),
      }),
    onSuccess: (view, { projectId }) => {
      void client.invalidateQueries({ queryKey: patchKeys.list() })
      void navigate({
        to: '/spaces',
        search: {
          patch: view.patch.id,
          ...(projectId ? { space: projectId } : {}),
        },
      })
    },
  })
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
