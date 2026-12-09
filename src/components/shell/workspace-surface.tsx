// SOURCING: React (an external store over the one element, as
// artifact-runtime-host keeps its slots).
//
// D3: a focused artifact owns the application workspace. The shell is the one
// that knows where that workspace is, so the shell publishes it: the runtime
// host draws the scene there. The scene is the whole sheet — the navigation card
// floats over its start (panel-float.tsx) and the real composer
// floats over its foot in its own layer above the stage (composer-float.tsx),
// so the scene is not cut short for it.
import { useCallback, useSyncExternalStore } from 'react'

let surface: HTMLElement | null = null
const listeners = new Set<() => void>()

function registered(element: HTMLElement | null) {
  if (surface === element) return
  surface = element
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Where a focused artifact is drawn, once the shell has drawn the workspace. */
export function useWorkspaceSurface(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => surface,
    () => null,
  )
}

/**
 * The workspace a focused artifact takes: the whole sheet, edge
 * to edge, to its foot. Nothing is drawn here until a runtime host draws a
 * scene in it.
 */
export function WorkspaceSurface() {
  const attach = useCallback((element: HTMLDivElement | null) => {
    registered(element)
  }, [])
  return (
    <div
      ref={attach}
      data-workspace-surface=""
      className="pointer-events-none absolute inset-0 z-1"
    />
  )
}


