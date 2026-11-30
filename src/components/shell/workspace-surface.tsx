// SOURCING: React (an external store over the one element, as
// artifact-runtime-host keeps its slots), a ResizeObserver and a
// MutationObserver over the composer the way workbench-dock.tsx measures what
// its drawer must keep clear of.
//
// D3: a focused artifact owns the application workspace. The shell is the one
// that knows where that workspace is and how far the composer stands above its
// foot, so the shell publishes it: the runtime host draws the scene there. The
// scene ends where the composer stands — the real composer keeps working while
// the scene is open, and it is not the scene's to cover.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react'
import type { RefObject } from 'react'

/** The composer's own card, wherever the shell draws one in the column. */
const COMPOSER = '[data-appearance-part="composer"]'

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
 * The workspace a focused artifact takes: the conversation's column, from its
 * top down to where the composer stands. Nothing is drawn here until a runtime
 * host draws a scene in it.
 */
export function WorkspaceSurface() {
  const ref = useRef<HTMLDivElement>(null)
  useComposerBand(ref)
  const attach = useCallback((element: HTMLDivElement | null) => {
    ref.current = element
    registered(element)
  }, [])
  return (
    <div
      ref={attach}
      data-workspace-surface=""
      className="pointer-events-none absolute inset-x-0 top-0 bottom-(--composer-band,0px) z-1"
    />
  )
}

/**
 * How far the composer stands above the column's foot, in CSS pixels, written
 * on the surface as `--composer-band`. It is measured from the column, not from
 * the surface, so the band the surface sets is not part of what is measured.
 */
function useComposerBand(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const element = ref.current
    const column = element?.parentElement
    if (!element || !column) return
    let composer: HTMLElement | null = null
    let pending = 0
    const measure = () => {
      pending = 0
      const foot = column.getBoundingClientRect().bottom
      const top = composer?.getBoundingClientRect().top
      const band = top === undefined ? 0 : Math.max(0, Math.round(foot - top))
      element.style.setProperty('--composer-band', `${band}px`)
    }
    const queue = () => {
      if (!pending) pending = requestAnimationFrame(measure)
    }
    const sizes =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(queue)
    // A composer can come and go with the conversation's own layout; the one
    // standing in this column is what the scene ends above.
    const watch = () => {
      const next = column.querySelector<HTMLElement>(COMPOSER)
      if (next !== composer) {
        if (composer) sizes?.unobserve(composer)
        composer = next
        if (composer) sizes?.observe(composer)
      }
      measure()
    }
    sizes?.observe(column)
    const arrived =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver((changes) => {
            const touches = changes.some((change) =>
              [...change.addedNodes, ...change.removedNodes].some(
                (node) =>
                  node instanceof Element &&
                  (node.matches(COMPOSER) ||
                    Boolean(node.querySelector(COMPOSER))),
              ),
            )
            if (touches) watch()
          })
    arrived?.observe(column, { subtree: true, childList: true })
    watch()
    return () => {
      cancelAnimationFrame(pending)
      sizes?.disconnect()
      arrived?.disconnect()
    }
  }, [ref])
}
