// SOURCING: React createPortal (a runtime's subtree rendered by the host into
// an element the host made once), a native <dialog> kept open without
// showModal() as the stage (the page, its composer with it, keeps working:
// dialog guide Rule 2), ResizeObserver and requestAnimationFrame for placement,
// ui/button for the passive view's choices.
//
// AR-08 to AR-12. The host is mounted once in the signed-in shell. Each live
// runtime's subtree renders, by portal, into one element that the host makes
// and appends to its stage exactly once. That element is never moved again: a
// view does not contain the runtime, it marks a slot, and the host lays the
// runtime's element over the slot of the view that holds it, clipped to what
// of the slot can be seen. An iframe reloads when it is moved in the document,
// so moving the slot from the answer to the dock or the expanded view moves
// only geometry; the runtime's frame, its React state and its identity stay.
//
// What the guarantee rests on, and what a browser still has to show: the
// element's parent never changes (tested), and a frame whose ancestor is a
// dialog that never goes modal keeps its document, as the inline answer already
// relies on. Dockview's panels are never a runtime's parent, so how Dockview
// retains or hides them only changes whether a slot is visible.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { FC, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useWorkspaceSurface } from '@/components/shell/workspace-surface'
import { useAppearance } from '@/lib/appearance'
import type { Material } from '@/lib/appearance-policy'
import type { PresentationMode } from '@/lib/blocks/sandbox/protocol'
import { cn } from '@/lib/utils'
import type { TheoremArtifact } from './artifact-model'
import { useArtifactView } from './artifact-view'
import {
  expandedViewId,
  isInteractive,
  isWorkspaceStageOpen,
  runtimesOfArtifact,
  surfaceOf,
  useArtifactRuntimes,
} from './artifact-runtime'
import { RuntimeSurfaceContext } from './output-frame-context'
import type {
  RuntimeRecord,
  RuntimeSurface,
  UpdateNotice,
} from './artifact-runtime'
import {
  isDraftLifecycle,
  persistenceReceipts,
  revisionStatus,
} from './artifact-runtime-revisions'
import type { RevisionStatus, SourceDraft } from './artifact-runtime-revisions'
import { SavedReceipts } from './saved-receipts'
import { stageClearance } from './stage-clearance'

/**
 * What the composer is made of while a construction owns the workspace: glass,
 * borrowed for as long as the workspace is open and given back afterwards —
 * the same borrow-and-return over the appearance store that
 * `glass-compare.tsx` makes by hand.
 *
 * A scene under the composer is the reason the composer floats, and the plan's
 * WP1 measured the composer's own pixels moving with the scene behind it
 * (`data-material="glass"`, `data-liquid="live"`). What the person's appearance
 * chose (`calm`'s flat default among them) would otherwise put an opaque card
 * over the picture, in the one place this shell is meant to show it through.
 * A story that draws a workspace borrows it from here rather than keeping a
 * second copy of the rule.
 */
export function useWorkspaceComposerMaterial(open: boolean) {
  const before = useRef<Material | undefined>(undefined)
  useLayoutEffect(() => {
    if (!open) return
    const store = useAppearance.getState()
    before.current ??= store.appearance.materials.composer
    store.setOverrides({ materials: { composer: 'glass' } })
    return () => {
      useAppearance
        .getState()
        .setOverrides({ materials: { composer: before.current } })
      before.current = undefined
    }
  }, [open])
}

/** What a renderer that runs in the host supplies. */
export type HostedRenderer = {
  /**
   * The runtime itself, rendered once by the host for as long as it runs, with
   * where its holder shows it.
   */
  Runtime: FC<{
    runtime: RuntimeRecord
    /** The revision the runtime runs, as the view that started it showed it. */
    artifact: TheoremArtifact
    presentation?: RuntimePresentation
  }>
  /**
   * Present only for a renderer that implements several interactive views
   * over one runtime (AR-09): each view draws this in its own slot instead of
   * holding the runtime's element.
   */
  shared?: { View: FC<{ runtime: RuntimeRecord; viewId: string }> }
  /** Whether the renderer can checkpoint its running state (AR-11). */
  checkpoints?: boolean
}

const renderers = new Map<string, HostedRenderer>()

/** Registers the renderers whose live sessions the host runs. */
export function mountRuntimes(table: Record<string, HostedRenderer>) {
  for (const [id, entry] of Object.entries(table)) renderers.set(id, entry)
}

export const isHostedRenderer = (renderer: string | undefined) =>
  renderer !== undefined && renderers.has(renderer)

/**
 * Whether a runtime belongs to a conversation other than the one on screen
 * (AR-09): its own chat is known and is not this one, or the chat on screen
 * does not hold the artifact it runs.
 */
export function runtimeElsewhere(
  runtime: RuntimeRecord,
  onScreen: string | undefined,
  held: boolean,
): boolean {
  return runtime.conversation !== undefined
    ? onScreen !== runtime.conversation
    : !held
}

/**
 * The same question for a renderer the host draws, which has no conversation
 * context around it: what the runtime recorded when its view attached is what
 * it has, and the chat on screen is read from the view store.
 */
export function useRuntimeElsewhere(runtime: RuntimeRecord): boolean {
  const onScreen = useArtifactView((s) => s.threadId)
  return runtime.conversation !== undefined && onScreen !== runtime.conversation
}

/** Whether a runtime host is mounted, so live views attach instead of running in place. */
export function useRuntimeHostPresent(): boolean {
  return useArtifactRuntimes((s) => s.hosts > 0)
}

export { RuntimeSurfaceContext } from './output-frame-context'

/**
 * The revisions of the artifact on screen, from the answer or the panel that
 * draws a view, so a view names a running revision as the person sees it.
 */
export const RuntimeVersionsContext = createContext<
  ReadonlyArray<TheoremArtifact> | undefined
>(undefined)

/** The inline view's id for an answer's part: stable, so its Expand can name it. */
export const inlineViewId = (partId: string) => `inline:${partId}`

// ---------------------------------------------------------------------------
// Slots and elements

type Slot = { element: HTMLElement; fill: boolean }
const slots = new Map<string, Slot>()
const elements = new Map<string, HTMLDivElement>()
const heights = new Map<string, number>()
const heightListeners = new Map<string, Set<() => void>>()
const presentations = new Map<string, RuntimePresentation>()
const presentationListeners = new Map<string, Set<() => void>>()

/** The element a runtime renders into, made once. */
function elementFor(runtimeId: string): HTMLDivElement {
  let element = elements.get(runtimeId)
  if (!element) {
    element = document.createElement('div')
    element.id = `artifact-runtime-${runtimeId}`
    element.dataset.slot = 'artifact-runtime'
    element.dataset.runtimeId = runtimeId
    element.className =
      'pointer-events-auto fixed top-0 left-0 invisible text-ink'
    elements.set(runtimeId, element)
  }
  return element
}

/** The element a runtime renders into, for tests and for revealing it. */
export const runtimeElement = (runtimeId: string) => elements.get(runtimeId)

function setHeight(runtimeId: string, height: number) {
  if (heights.get(runtimeId) === height) return
  heights.set(runtimeId, height)
  for (const listener of heightListeners.get(runtimeId) ?? []) listener()
}

function useRuntimeHeight(runtimeId: string | undefined): number | undefined {
  return useSyncExternalStore(
    useCallback(
      (listener) => {
        if (!runtimeId) return () => {}
        const set = heightListeners.get(runtimeId) ?? new Set()
        set.add(listener)
        heightListeners.set(runtimeId, set)
        return () => set.delete(listener)
      },
      [runtimeId],
    ),
    () => (runtimeId ? heights.get(runtimeId) : undefined),
  )
}

// ---------------------------------------------------------------------------
// Where the holder shows a runtime

/**
 * What the host tells a persistent runtime about where it is shown (D1): the
 * wire mode of its holder's surface, the element whose rectangle its frame
 * fills, and whether that rectangle is fixed.
 */
export type RuntimePresentation = {
  mode: PresentationMode
  /** The holder's slot; null while the holder has not registered one yet. */
  room: HTMLElement | null
  /** The slot allocates a fixed rectangle rather than following the content. */
  fill: boolean
}

/** The wire mode of each surface a view is drawn on. No other mapping exists. */
const PRESENTATION_MODES: Record<RuntimeSurface, PresentationMode> = {
  inline: 'inline',
  docked: 'panel',
  expanded: 'expanded',
  cabinet: 'inline',
}

export const presentationModeOf = (surface: RuntimeSurface): PresentationMode =>
  PRESENTATION_MODES[surface]

const samePresentation = (
  before: RuntimePresentation | undefined,
  next: RuntimePresentation | undefined,
) =>
  before === next ||
  (before !== undefined &&
    next !== undefined &&
    before.mode === next.mode &&
    before.room === next.room &&
    before.fill === next.fill)

function setPresentation(
  runtimeId: string,
  next: RuntimePresentation | undefined,
) {
  if (samePresentation(presentations.get(runtimeId), next)) return
  if (next) presentations.set(runtimeId, next)
  else presentations.delete(runtimeId)
  for (const listener of presentationListeners.get(runtimeId) ?? []) listener()
}

/** Where the active holder of `runtimeId` shows it, once it has one. */
export function useRuntimePresentation(
  runtimeId: string | undefined,
): RuntimePresentation | undefined {
  return useSyncExternalStore(
    useCallback(
      (listener) => {
        if (!runtimeId) return () => {}
        const set = presentationListeners.get(runtimeId) ?? new Set()
        set.add(listener)
        presentationListeners.set(runtimeId, set)
        return () => set.delete(listener)
      },
      [runtimeId],
    ),
    () => (runtimeId ? presentations.get(runtimeId) : undefined),
  )
}

// ---------------------------------------------------------------------------
// Placement

type Box = { left: number; top: number; right: number; bottom: number }

const intersect = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
})

const empty = (box: Box) => box.right <= box.left || box.bottom <= box.top

/** The slot's ancestors that clip what overflows them. */
function clippingAncestors(slot: HTMLElement): Array<HTMLElement> {
  const found: Array<HTMLElement> = []
  for (let node = slot.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (
      [style.overflowX, style.overflowY].some(
        (value) => value && value !== 'visible',
      )
    )
      found.push(node)
  }
  return found
}

function shown(slot: HTMLElement): boolean {
  if (!slot.isConnected) return false
  const check = (slot as { checkVisibility?: (options: object) => boolean })
    .checkVisibility
  return check
    ? check.call(slot, { checkOpacity: true, checkVisibilityCSS: true })
    : true
}

/**
 * What of a box at `area` the person can see in its slot: inside every
 * clipping ancestor and the window, and above what is marked as covering the
 * scrolling content (the conversation's composer, which sits over it).
 */
export function visibleArea(
  slot: HTMLElement,
  area: Box,
  ancestors: ReadonlyArray<HTMLElement>,
): Box {
  let visible = intersect(area, {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  })
  for (const ancestor of ancestors) {
    const rect = ancestor.getBoundingClientRect()
    visible = intersect(visible, rect)
  }
  // A focused workspace owns the entire surface and floats its exclusions above
  // the scene (N-07); conversation scroll occluders only clip inline views.
  if (!slot.closest('[data-slot="artifact-runtime-focused"]')) {
    for (const cover of document.querySelectorAll<HTMLElement>(
      '[data-runtime-occluder]',
    )) {
      if (cover.contains(slot)) continue
      if (cover.closest('[inert], [hidden]')) continue
      // Only what covers the same scrolling content counts.
      if (!ancestors.some((ancestor) => ancestor.contains(cover))) continue
      const rect = cover.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.right <= visible.left || rect.left >= visible.right) continue
      if (rect.top < visible.bottom && rect.bottom >= visible.bottom)
        visible = { ...visible, bottom: Math.max(visible.top, rect.top) }
      else if (rect.bottom > visible.top && rect.top <= visible.top)
        visible = { ...visible, top: Math.min(visible.bottom, rect.bottom) }
    }
  }
  return visible
}

type Placed = {
  slot?: HTMLElement
  ancestors: Array<HTMLElement>
  age: number
  style: string
}

const CHROME_INLINE_SIZE = '--artifact-host-chrome-inline-size'

/**
 * The workspace's stage is full bleed, and an App that asks where the host's
 * overlays are keeps its own controls clear of them (N-07). One that has never
 * asked cannot, so it is given what they leave uncovered: beside a floating
 * sidebar, below the control that shows the conversation, above the composer.
 * A change of size only: the frame is never moved or made again.
 */
function holdClear(
  view: HTMLElement | null,
  runtime: HTMLElement,
  stage: HTMLElement | null,
) {
  const unread =
    view &&
    [...runtime.querySelectorAll('iframe[data-host-geometry="unread"]')].some(
      // A revision still loading behind the one in use does not speak for it.
      (frame) =>
        !frame.closest(
          '[data-slot-state="standby"], [data-slot-state="retiring"]',
        ),
    )
  let padding = ''
  if (unread) {
    const area = view.getBoundingClientRect()
    const { start, bottom } = stageClearance(area, runtime)
    // The control's own row: an update's notice wrapping under it resizes nothing.
    const control = stage?.querySelector(
      '[data-slot="artifact-runtime-chrome"] > [data-runtime-exclusion]',
    )
    const top = control
      ? Math.max(
          0,
          Math.round(control.getBoundingClientRect().bottom - area.top),
        )
      : 0
    padding = `${top}px 0px ${bottom}px ${start}px`
  }
  if (view && view.style.padding !== padding) view.style.padding = padding
  // An App stood clear of the host's control leaves no room for it a second time.
  if (unread) {
    if (runtime.style.getPropertyValue(CHROME_INLINE_SIZE) !== '0px')
      runtime.style.setProperty(CHROME_INLINE_SIZE, '0px')
  } else if (runtime.style.getPropertyValue(CHROME_INLINE_SIZE))
    runtime.style.removeProperty(CHROME_INLINE_SIZE)
}

/** Lays each runtime's element over its holder's slot, every frame while any runs. */
function usePlacement(stage: React.RefObject<HTMLDialogElement | null>) {
  const count = useArtifactRuntimes((s) => Object.keys(s.runtimes).length)
  useEffect(() => {
    if (!count) return
    const placed = new Map<string, Placed>()
    let frame = 0
    const place = () => {
      const { runtimes, expanded } = useArtifactRuntimes.getState()
      for (const record of Object.values(runtimes)) {
        const element = elements.get(record.id)
        if (!element) continue
        const holder = record.shared ? undefined : record.holder
        const slot = holder ? slots.get(holder) : undefined
        holdClear(
          expanded === record.id ? (slot?.element.parentElement ?? null) : null,
          element,
          stage.current,
        )
        // What the holder shows the runtime as (D1): its surface's wire mode
        // and the slot whose rectangle the frame fills.
        const surface = holder ? surfaceOf(record, holder) : undefined
        setPresentation(
          record.id,
          surface && {
            mode: presentationModeOf(surface),
            room: slot?.element ?? null,
            fill: slot?.fill ?? surface !== 'inline',
          },
        )
        const before = placed.get(record.id)
        const state: Placed =
          before && before.slot === slot?.element && before.age < 60
            ? { ...before, age: before.age + 1 }
            : {
                slot: slot?.element,
                ancestors: slot ? clippingAncestors(slot.element) : [],
                age: 0,
                style: before?.style ?? '',
              }
        let style = 'hidden'
        // While one runtime is expanded it is the scene: the others are covered
        // by it rather than shown under it.
        const covered = expanded !== undefined && expanded !== record.id
        if (slot && !covered && shown(slot.element)) {
          const rect = slot.element.getBoundingClientRect()
          const height = slot.fill ? rect.height : element.offsetHeight
          const area = {
            left: rect.left,
            top: rect.top,
            right: rect.left + rect.width,
            bottom: rect.top + height,
          }
          const visible = visibleArea(slot.element, area, state.ancestors)
          if (rect.width > 0 && !empty(visible))
            style = [
              rect.left,
              rect.top,
              rect.width,
              slot.fill ? rect.height : -1,
              visible.top - area.top,
              area.right - visible.right,
              area.bottom - visible.bottom,
              visible.left - area.left,
              slot.element.closest('[inert]') ? 1 : 0,
            ].join(',')
        }
        if (style !== state.style) {
          state.style = style
          apply(element, style)
        }
        placed.set(record.id, state)
      }
      for (const id of placed.keys()) if (!runtimes[id]) placed.delete(id)
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [count, stage])
}

function apply(element: HTMLDivElement, style: string) {
  if (style === 'hidden') {
    // Hidden, not removed: the runtime keeps working while the browser may
    // throttle its rendering (AR-12).
    element.classList.add('invisible')
    element.dataset.visible = 'false'
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
    return
  }
  const [
    left,
    top,
    width,
    height,
    clipTop,
    clipRight,
    clipBottom,
    clipLeft,
    inert,
  ] = style.split(',').map(Number)
  element.classList.remove('invisible')
  element.dataset.visible = 'true'
  element.removeAttribute('aria-hidden')
  element.inert = inert === 1
  element.style.transform = `translate(${left}px, ${top}px)`
  element.style.width = `${width}px`
  element.style.height = height === -1 ? '' : `${height}px`
  // A slot with a fixed rectangle shows one scroll owner: the frame inside it.
  element.style.overflow = height === -1 ? '' : 'hidden'
  element.style.clipPath =
    clipTop || clipRight || clipBottom || clipLeft
      ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)`
      : ''
}

// ---------------------------------------------------------------------------
// Keyboard order: the runtime's element sits at the end of the document, so
// Tab reaches it from its slot and leaves it back to what follows the slot.

const TABBABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]'

function tabbables(scope: ParentNode): Array<HTMLElement> {
  return [...scope.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (element) =>
      !element.closest('[inert]') &&
      !element.closest('[hidden]') &&
      !element.closest('[data-slot="artifact-runtime"]') &&
      element.dataset.runtimeGuard === undefined,
  )
}

function inside(element: HTMLElement): Array<HTMLElement> {
  return [...element.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (one) => one.dataset.runtimeGuard === undefined && !one.closest('[inert]'),
  )
}

function neighbour(
  slot: HTMLElement,
  forward: boolean,
): HTMLElement | undefined {
  const all = tabbables(document).filter(
    (one) => one !== slot && !slot.contains(one),
  )
  const after = all.filter(
    (one) =>
      slot.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING,
  )
  const before = all.filter(
    (one) =>
      slot.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_PRECEDING,
  )
  return forward ? after[0] : before.at(-1)
}

function RuntimeGuards({
  runtime,
  children,
}: {
  runtime: RuntimeRecord
  children: ReactNode
}) {
  const content = useRef<HTMLDivElement>(null)
  const leave = (forward: boolean, from: EventTarget | null) => {
    const holder = runtime.holder ? slots.get(runtime.holder) : undefined
    const within = from instanceof Node && content.current?.contains(from)
    if (within && holder) {
      neighbour(holder.element, forward)?.focus()
      return
    }
    const targets = content.current ? inside(content.current) : []
    ;(forward ? targets[0] : targets.at(-1))?.focus()
  }
  return (
    <>
      <span
        tabIndex={0}
        data-runtime-guard=""
        aria-hidden
        className="sr-only"
        onFocus={(event) => leave(false, event.relatedTarget)}
      />
      {/* No box of its own: the runtime's root must resolve its height against
          the element the host sizes (D2), not against a wrapper whose height
          is its content. A hosted notebook's surface asked for the room and
          got its own content instead, so a filling view scrolled inside a
          frame taller than the room. */}
      <div ref={content} className="contents">
        {children}
      </div>
      <span
        tabIndex={0}
        data-runtime-guard=""
        aria-hidden
        className="sr-only"
        onFocus={(event) => leave(true, event.relatedTarget)}
      />
    </>
  )
}

// ---------------------------------------------------------------------------
// The host

/**
 * Mounted once in the signed-in shell, inside the conversation's runtime
 * provider. It owns every live artifact runtime and the expanded view.
 */
export function ArtifactRuntimeHost() {
  useEffect(() => {
    const unmounted = useArtifactRuntimes.getState().hostMounted()
    return () => {
      unmounted()
      // Signed out, or the shell went: its runtimes ended with it. A remount
      // in the same task (React's development double effects) keeps them.
      setTimeout(() => {
        if (useArtifactRuntimes.getState().hosts > 0) return
        for (const element of elements.values()) element.remove()
        elements.clear()
        heights.clear()
        presentations.clear()
        useArtifactRuntimes.getState().reset()
      })
    }
  }, [])
  const runtimes = useArtifactRuntimes((s) => s.runtimes)
  const expanded = useArtifactRuntimes((s) => s.expanded)
  // One borrower for the workspace, a runtime's or a draft's, so handing it
  // over never returns the composer's material in between.
  useWorkspaceComposerMaterial(useArtifactRuntimes(isWorkspaceStageOpen))
  const update = useArtifactRuntimes((s) => s.update)
  const stage = useRef<HTMLDialogElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const chrome = useRef<HTMLDivElement>(null)
  const restoreButton = useRef<HTMLButtonElement>(null)
  /** What the open workspace took focus from, to give it back. */
  const opener = useRef<HTMLElement | null>(null)
  const tookFocus = useRef(false)
  /** The workspace the shell keeps for a focused artifact (D3). */
  const workspace = useWorkspaceSurface()

  // Each runtime's element joins the stage once, and leaves only when the
  // runtime ends. React never places it, so a re-render never moves it.
  useLayoutEffect(() => {
    const parent = layer.current
    if (!parent) return
    for (const id of Object.keys(runtimes)) {
      const element = elementFor(id)
      if (element.parentNode !== parent) parent.append(element)
    }
    for (const [id, element] of elements)
      if (!runtimes[id]) {
        element.remove()
        elements.delete(id)
        heights.delete(id)
        setPresentation(id, undefined)
      }
  }, [runtimes])

  // Content-sized views reserve the runtime's own height in their layout.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const element = entry.target as HTMLDivElement
        const id = element.dataset.runtimeId
        if (id) setHeight(id, element.offsetHeight)
      }
    })
    for (const id of Object.keys(runtimes)) observer.observe(elementFor(id))
    return () => observer.disconnect()
  }, [runtimes])

  usePlacement(stage)

  // The stage is a non-modal overlay for as long as the host is mounted: what a
  // view shows is laid over the page, and the page — its composer with it —
  // keeps working (dialog guide, Rule 2). Nothing here takes the top layer or
  // makes the page inert.
  useLayoutEffect(() => {
    const node = stage.current
    if (node && !node.open) node.setAttribute('open', '')
  }, [])

  // Opening the workspace takes focus only from what it covers (WCAG 2.4.11):
  // the answer it was opened from, never the composer, which stands clear of
  // the scene and keeps the person where they are writing.
  useLayoutEffect(() => {
    if (expanded === undefined || !workspace) return
    const covered =
      workspace.closest<HTMLElement>('[data-workspace-area]') ?? workspace
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || active === document.body) return
    if (!covered.contains(active)) return
    if (active.closest('[data-runtime-exclusion]')) return
    opener.current = active
    tookFocus.current = true
    restoreButton.current?.focus()
  }, [expanded, workspace])

  // Showing the conversation again puts the person back where they were — but
  // only if the workspace still holds their focus. Someone who moved to the
  // composer to write about what they were looking at keeps writing there
  // (AC-05): the page never took their place, so it does not take it back.
  useLayoutEffect(() => {
    if (expanded !== undefined || !tookFocus.current) return
    tookFocus.current = false
    const back = opener.current
    opener.current = null
    const active = document.activeElement
    const held =
      active === null ||
      active === document.body ||
      Boolean(stage.current?.contains(active))
    if (!held) return
    if (back?.isConnected && !back.closest('[inert]'))
      back.focus({ preventScroll: true })
  }, [expanded])

  // The workspace's own control floats at its top corner, over the runtime's
  // element, so the scene keeps its whole rectangle and the frame is told to
  // keep clear of the control instead (D3). The width the control takes is
  // published on the stage, which every runtime element inside it inherits: an
  // App's own chrome over the same scene starts after it (document-app, D2), so
  // the two cannot cover each other however wide that chrome gets.
  useLayoutEffect(() => {
    const node = chrome.current
    const stageNode = stage.current
    if (!node || !workspace || !stageNode) return
    let frame = 0
    const place = () => {
      const rect = workspace.getBoundingClientRect()
      // Offset "Show conversation" clear of any full-height floating navigation
      // sidebar or drawer overlaying the full-bleed stage's start edge (N-07).
      const leftClear = stageClearance(rect, node).start
      const nextTransform = `translate(${rect.left + leftClear}px, ${rect.top}px)`
      if (node.style.transform !== nextTransform) {
        node.style.transform = nextTransform
      }
      const nextInline = `${leftClear + node.getBoundingClientRect().width}px`
      if (
        stageNode.style.getPropertyValue('--artifact-host-chrome-inline-size') !==
        nextInline
      ) {
        stageNode.style.setProperty(
          '--artifact-host-chrome-inline-size',
          nextInline,
        )
      }
    }
    const queue = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        place()
      })
    }
    place()
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(place)
    observer?.observe(workspace)
    observer?.observe(node)
    for (const nav of document.querySelectorAll<HTMLElement>(
      '[data-appearance-part="navigation"], [data-appearance-part="drawer"]',
    )) {
      observer?.observe(nav)
    }
    const mut =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver((records) => {
            if (records.some((rec) => !stageNode.contains(rec.target))) {
              queue()
            }
          })
    mut?.observe(document.body, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-active', 'hidden', 'inert'],
      childList: true,
      subtree: true,
    })
    window.addEventListener('resize', place)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect()
      mut?.disconnect()
      window.removeEventListener('resize', place)
      stageNode.style.removeProperty('--artifact-host-chrome-inline-size')
    }
  }, [expanded, workspace])

  // Escape is the host's policy, not a modal dialog's default (D3): a panel or
  // a menu the scene opened closes first, and marks the event handled; with
  // nothing of its own open, Escape leaves the workspace. Read on the window,
  // so every panel's own handler has already run.
  useEffect(() => {
    if (expanded === undefined) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Escape that ends an IME's composition cancels the composition, not the
      // workspace.
      if (event.isComposing) return
      useArtifactRuntimes.getState().restore()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [expanded])

  const shownExpanded = expanded ? runtimes[expanded] : undefined
  return createPortal(
    <dialog
      ref={stage}
      data-runtime-stage=""
      data-appearance-part="runtime-stage"
      aria-label="Running artifacts"
      className="pointer-events-none fixed inset-0 z-30 m-0 block size-full max-h-none max-w-none border-0 bg-transparent p-0 text-ink"
    >
      <div ref={layer} data-slot="artifact-runtime-layer" />
      <UpdateAnnouncer
        update={
          update && update.documentId === shownExpanded?.documentId
            ? update
            : undefined
        }
      />
      {/* The focused workspace's one standing control: over the scene, so the
          stage is edge to edge, and marked as an overlay so the frame keeps
          what it draws out of it. */}
      {shownExpanded && (
        <div
          ref={chrome}
          data-slot="artifact-runtime-chrome"
          className="pointer-events-none absolute top-0 left-0 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-2 p-2"
        >
          <div data-runtime-exclusion="" className="pointer-events-auto">
            <Button
              ref={restoreButton}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                useArtifactRuntimes.getState().restore(shownExpanded.id)
              }
              className="text-ink-muted hover:text-ink pointer-coarse:h-11"
            >
              <Icon.ChevronLeft aria-hidden className="size-4" />
              Show conversation
            </Button>
          </div>
          {update && update.documentId === shownExpanded.documentId && (
            <UpdatePill update={update} />
          )}
        </div>
      )}
      {shownExpanded &&
        workspace &&
        createPortal(<FocusedWorkspace runtime={shownExpanded} />, workspace)}
      {Object.values(runtimes).map((record) => {
        const entry = renderers.get(record.renderer)
        if (!entry) return null
        return createPortal(
          <RuntimeGuards runtime={record}>
            <RuntimeEntry entry={entry} runtime={record} />
          </RuntimeGuards>,
          elementFor(record.id),
          record.id,
        )
      })}
    </dialog>,
    document.body,
  )
}

const UPDATES: Record<UpdateNotice['state'], string> = {
  writing: 'Updating · you can keep using this',
  checking: 'Checking the update · you can keep using this',
  refused: 'Update not applied · still the previous version',
  interrupted: 'Update stopped · still the previous version',
  unsaved: 'No update saved · still the previous version',
  unknown: 'Connection lost · update not confirmed',
}

/** The notice's words. After another revision, the App is not the previous one. */
const updateWords = ({ state, revised }: UpdateNotice) =>
  revised
    ? UPDATES[state].replace(' · still the previous version', '')
    : UPDATES[state]

/**
 * Says an update's changes of state to a screen reader: the conversation, and
 * whatever it announces, is inert while the App holds the workspace. Only an
 * update that was watched happening has its ending said.
 */
function UpdateAnnouncer({ update }: { update: UpdateNotice | undefined }) {
  const region = useRef<HTMLSpanElement>(null)
  const watched = useRef<string | undefined>(undefined)
  const state = update?.state
  const documentId = update?.documentId
  const words = update && updateWords(update)
  useEffect(() => {
    const open = state === 'writing' || state === 'checking'
    if (open) watched.current = documentId
    const say = state && (open || watched.current === documentId)
    if (region.current) region.current.textContent = say ? (words ?? '') : ''
  }, [state, documentId, words])
  return (
    <span
      ref={region}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-slot="artifact-update-announcer"
      className="sr-only"
    />
  )
}

/**
 * What is happening to the App while it runs, under the workspace's own
 * control. It is out of that control's flow, so the width the App is told to
 * keep clear of does not change with it, and it takes no input.
 */
function UpdatePill({ update }: { update: UpdateNotice }) {
  const failed = update.state !== 'writing' && update.state !== 'checking'
  return (
    <div
      data-slot="artifact-update-notice"
      data-state={update.state}
      className={cn(
        'pointer-events-none absolute top-full left-2 w-max max-w-[calc(100vw-1rem)] truncate rounded-artifact border border-separator bg-raised px-2.5 py-1.5 text-xs text-ink-muted',
        failed && 'text-error-ink',
      )}
    >
      {update.named ? updateWords(update) : 'An app update is being written'}
    </div>
  )
}

/**
 * One runtime, rendered with the environment its holder publishes. It is its
 * own component so that a change of holder re-renders the runtime and nothing
 * else in the stage.
 */
function RuntimeEntry({
  entry,
  runtime,
}: {
  entry: HostedRenderer
  runtime: RuntimeRecord
}) {
  const presentation = useRuntimePresentation(runtime.id)
  return (
    <entry.Runtime
      runtime={runtime}
      artifact={runtime.artifact}
      presentation={presentation}
    />
  )
}

function FocusedWorkspace({ runtime }: { runtime: RuntimeRecord }) {
  const viewId = expandedViewId(runtime.id)
  // What the runtime has to report is said here too (D4): the view it was
  // opened from is behind the scene, which marks the covered transcript inert,
  // so a build that failed, a revision still arriving or a saved one waiting
  // for a restart would be invisible while the person works.
  const { lifecycle, documentPosition } = runtime.artifact
  const draft = isDraftLifecycle(lifecycle)
    ? {
        ...(documentPosition !== undefined && {
          position: String(documentPosition),
        }),
      }
    : undefined
  return (
    <section
      aria-label={runtime.title}
      data-slot="artifact-runtime-focused"
      className="pointer-events-auto absolute inset-0 flex min-h-0 flex-col bg-artifact"
    >
      {/* No title bar, and nothing at all while the runtime is quiet: the
          scene is the whole rectangle (D3, D4). */}
      <RuntimeSlot runtime={runtime} viewId={viewId} fill />
      <NamesContext value={focusedRevision}>
        <DraftContext value={draft}>
          <WorkspaceStatus runtime={runtime} />
        </DraftContext>
      </NamesContext>
    </section>
  )
}

/**
 * What the focused workspace has to say about the runtime it shows: the same
 * row a view in place draws, floating over the scene's foot so the scene keeps
 * its whole rectangle (D3, D4). A quiet runtime says nothing at all — no band,
 * and no overlay the frame is told to keep clear of (D5): what the frame is
 * told about is only ever something that is on screen.
 */
function WorkspaceStatus({ runtime }: { runtime: RuntimeRecord }) {
  const draft = useContext(DraftContext)
  const name = useContext(NamesContext)
  if (!statusOf(runtime, draft, name)) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-2 flex p-2">
      <div
        data-runtime-exclusion=""
        className="pointer-events-auto rounded-artifact border border-separator bg-raised px-2.5 py-1.5"
      >
        <RuntimeStatus runtime={runtime} surface="expanded" />
      </div>
    </div>
  )
}

/**
 * How the focused workspace names a revision: by the App document's own
 * position, which is what a runtime reports. The answer and the panel name it
 * with the thread's version numbers; the shell's workspace cannot see those.
 */
const focusedRevision = (position: string) => `revision ${position}`

// ---------------------------------------------------------------------------
// Views

/** Where the runtime shows in this view: the host lays its element here. */
function RuntimeSlot({
  runtime,
  viewId,
  fill,
}: {
  runtime: RuntimeRecord
  viewId: string
  fill: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    slots.set(viewId, { element, fill })
    return () => {
      if (slots.get(viewId)?.element === element) slots.delete(viewId)
    }
  }, [viewId, fill])
  const height = useRuntimeHeight(fill ? undefined : runtime.id)
  const elementId = `artifact-runtime-${runtime.id}`
  return (
    <div
      ref={ref}
      tabIndex={0}
      data-slot="artifact-runtime-slot"
      data-runtime-id={runtime.id}
      data-view-id={viewId}
      aria-label={runtime.title}
      // The runtime's element is read here, where it is shown.
      aria-owns={elementId}
      className={cn('w-full outline-none', fill && 'min-h-0 flex-1')}
      style={fill ? undefined : { height: height ?? 0 }}
      onFocus={(event) => {
        if (event.target !== event.currentTarget) return
        const element = elements.get(runtime.id)
        if (!element) return
        const from = event.relatedTarget
        const backward =
          from instanceof Node &&
          event.currentTarget.compareDocumentPosition(from) &
            Node.DOCUMENT_POSITION_FOLLOWING
        const targets = inside(element)
        ;(backward ? targets.at(-1) : targets[0])?.focus()
      }}
    />
  )
}

const WHERE: Record<RuntimeSurface, string> = {
  inline: 'in its answer',
  docked: 'in a panel',
  expanded: 'in the expanded view',
  cabinet: 'in the cabinet',
}

/** A view of a runtime this build names by thread versions where it can. */
export function versionName(
  versions: ReadonlyArray<TheoremArtifact> | undefined,
) {
  return (position: string) => {
    const index = versions
      ? versions.findLastIndex(
          (one) =>
            one.documentPosition !== undefined &&
            String(one.documentPosition) === position,
        )
      : -1
    return index >= 0 ? `v${index + 1}` : `saved version ${position}`
  }
}

const NamesContext = createContext<(position: string) => string | undefined>(
  versionName(undefined),
)
const DraftContext = createContext<SourceDraft | undefined>(undefined)

/**
 * A view shows a status row only when the runtime has something to say (D4):
 * quiet and healthy, the row is not there at all, and what it would have said
 * is in the App's own menu. Lineage and a restart are news even when quiet.
 */
function statusNeeded(runtime: RuntimeRecord, status: RevisionStatus): boolean {
  return (
    status.tone !== 'quiet' ||
    runtime.lineage !== undefined ||
    runtime.restartedAfterRelease
  )
}

/**
 * What a runtime has to say, or nothing at all: the one gate a view draws a
 * status row by, whether it holds the runtime in place or over a filled frame.
 */
function statusOf(
  runtime: RuntimeRecord,
  draft: SourceDraft | undefined,
  name: (position: string) => string | undefined,
): RevisionStatus | undefined {
  const status = revisionStatus(runtime.revisions, draft, name)
  return statusNeeded(runtime, status) ? status : undefined
}

function RuntimeStatus({
  runtime,
  surface,
}: {
  runtime: RuntimeRecord
  surface: RuntimeSurface
}) {
  const name = useContext(NamesContext)
  const draft = useContext(DraftContext)
  const [open, setOpen] = useState(false)
  const status = statusOf(runtime, draft, name)
  const receipts = persistenceReceipts(
    runtime.revisions,
    surface,
    name,
    renderers.get(runtime.renderer)?.checkpoints,
  )
  const lineage = runtime.lineage
  const source = lineage
    ? useArtifactRuntimes.getState().runtimes[lineage.from]
    : undefined
  const id = useId()
  if (!status) return null
  return (
    <div
      data-slot="artifact-runtime-status"
      className="flex flex-col gap-1 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          role="status"
          data-tone={status.tone}
          data-restart={status.restartNeeded || undefined}
          className={cn(
            'min-w-0 truncate text-ink-muted',
            status.tone === 'negative' && 'text-error-ink',
          )}
        >
          {status.text}
        </span>
        {lineage && (
          <span className="text-ink-faint">
            Separate copy, started from{' '}
            {lineage.revision ? name(lineage.revision) : 'the original'}
            {source ? '' : ' (the original has ended)'}
          </span>
        )}
        {runtime.restartedAfterRelease && (
          <span className="text-ink-faint">
            Started again: it was stopped to free memory while no view showed
            it.
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          aria-controls={id}
          className="ml-auto text-ink-muted"
          onClick={() => setOpen((value) => !value)}
        >
          What’s saved
        </Button>
      </div>
      {open && <SavedReceipts id={id} receipts={receipts} />}
    </div>
  )
}

/** A view that does not hold the runtime: it says where it runs and offers the three choices. */
function PassiveRuntime({
  runtime,
  viewId,
}: {
  runtime: RuntimeRecord
  viewId: string
}) {
  const all = useArtifactRuntimes((s) => s.runtimes)
  const name = useContext(NamesContext)
  const holderSurface = surfaceOf(runtime, runtime.holder) ?? 'docked'
  const others = runtimesOfArtifact(all, runtime.artifactId).filter(
    (one) => one.id !== runtime.id,
  )
  const actions = useArtifactRuntimes.getState()
  const reveal = () => {
    // A panel behind another tab comes forward first.
    const holder = runtime.holder ? slots.get(runtime.holder) : undefined
    if (holderSurface === 'docked') {
      const panel = holder?.element.closest<HTMLElement>(
        '[data-artifact-panel-view]',
      )
      const viewId = panel?.dataset.artifactPanelView
      const views = useArtifactView.getState()
      if (viewId) views.dock?.open(viewId)
      else views.open(runtime.artifactId)
    }
    holder?.element.scrollIntoView({ block: 'center' })
    holder?.element.focus({ preventScroll: true })
  }
  return (
    <section
      data-slot="artifact-runtime-passive"
      data-runtime-id={runtime.id}
      aria-label={`${runtime.title} runs ${WHERE[holderSurface]}`}
      className="flex flex-col items-start gap-3 rounded-artifact border border-separator bg-raised p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="truncate font-heading text-sm font-semibold">
          {runtime.title}
        </h3>
        <p className="text-xs text-ink-muted">
          Running {WHERE[holderSurface]}. One view uses it at a time, so its
          state stays in one place. A separate copy starts the App again with
          state of its own.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => actions.moveHere(viewId)}
        >
          Move here
        </Button>
        {holderSurface !== 'expanded' && (
          <Button size="sm" variant="ghost" onClick={reveal}>
            Show where it runs
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => actions.startCopy(viewId)}
        >
          Start a separate copy
        </Button>
      </div>
      {others.length > 0 && (
        <ul className="flex w-full flex-col divide-y divide-separator border-t border-separator text-xs">
          {others.map((other) => (
            <li key={other.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate text-ink-muted">
                {other.primary
                  ? 'The original'
                  : `A separate copy, started from ${other.lineage?.revision ? name(other.lineage.revision) : 'the original'}`}
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => actions.showHere(viewId, other.id)}
              >
                Show here
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * A view of a live artifact through the host: attaches on mount, detaches on
 * unmount (never stopping the runtime), and shows either the runtime itself,
 * when it holds it, or the passive view with its choices.
 */
export function HostedArtifact({
  artifact,
  documentId,
  renderer,
  conversation,
}: {
  artifact: TheoremArtifact
  documentId: string
  renderer: string
  /** The conversation the artifact came from, when it is not the one on screen. */
  conversation?: string
}) {
  const surface = useContext(RuntimeSurfaceContext)
  const versions = useContext(RuntimeVersionsContext)
  const generated = useId()
  const viewId =
    surface === 'inline'
      ? inlineViewId(artifact.partId)
      : `${surface}:${generated}`
  const entry = renderers.get(renderer)
  const { artifactId, title, documentPosition, partId, revision, lifecycle } =
    artifact
  const patchSequence = artifact.patchSequence
  // The part that carries an artifact builds it again, with the same values,
  // every time the reply around it draws (`readArtifact`), and a streaming
  // reply draws it on every token. What a runtime is told changes only when the
  // revision its view shows does (AR-10): the part, its revision, its patches,
  // whether it is still a draft, and where the document had it. So the view
  // hands the store the artifact it has now, and tells it again when one of
  // those changes — not on every draw of the same one.
  const shown = useRef(artifact)
  useLayoutEffect(() => {
    shown.current = artifact
  })
  useLayoutEffect(() => {
    useArtifactRuntimes.getState().attach({
      viewId,
      surface,
      artifactId,
      documentId,
      artifact: shown.current,
      renderer,
      title,
      shared: Boolean(entry?.shared),
      conversation,
      pinnedPosition: documentPosition,
    })
  }, [
    viewId,
    surface,
    artifactId,
    documentId,
    partId,
    revision,
    patchSequence,
    lifecycle,
    renderer,
    title,
    entry,
    conversation,
    documentPosition,
  ])
  useLayoutEffect(
    () => () => useArtifactRuntimes.getState().detach(viewId),
    [viewId],
  )
  const runtime = useArtifactRuntimes((s) => {
    const id = s.views[viewId]
    return id ? s.runtimes[id] : undefined
  })
  const draft = isDraftLifecycle(artifact.lifecycle)
    ? {
        ...(documentPosition !== undefined && {
          position: String(documentPosition),
        }),
      }
    : undefined
  if (!runtime) return null
  const interactive = isInteractive(runtime, viewId)
  const fill = surface !== 'inline'
  return (
    <NamesContext value={versionName(versions)}>
      <DraftContext value={draft}>
        <div
          data-slot="artifact-runtime-view"
          data-view-id={viewId}
          data-runtime-id={runtime.id}
          data-interactive={interactive || undefined}
          className={cn('flex w-full flex-col gap-2', fill && 'min-h-0 flex-1')}
        >
          <RuntimeStatus runtime={runtime} surface={surface} />
          {interactive && runtime.shared && entry?.shared ? (
            <entry.shared.View runtime={runtime} viewId={viewId} />
          ) : interactive ? (
            <RuntimeSlot runtime={runtime} viewId={viewId} fill={fill} />
          ) : (
            <PassiveRuntime runtime={runtime} viewId={viewId} />
          )}
        </div>
      </DraftContext>
    </NamesContext>
  )
}
