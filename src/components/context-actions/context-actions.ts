// SOURCING: zustand (the open request and the installed actions, as blocks/registry keeps blocks); the canvas composer's sources (lib/theorem/canvas-agent) as the scoped context a Theorem action sends. Design amendment 1.2 §5 (W06): one owner for right-click, the context-menu key and Shift+F10 on every surface, generalised from the canvas's composer request; a surface says what was under the pointer, the registry says what can be done with it.
import type { ComponentType, KeyboardEvent, MouseEvent } from 'react'
import type { SelectionTarget } from 'editorjs-cn/controller'
import { create } from 'zustand'
import type { CanvasSource, RecordSource } from '@/lib/theorem/canvas-agent'
import type { ObjectEntry } from '@/lib/objects/library'

/**
 * What a menu was opened on, by stable identity: the documents and records
 * a Theorem action may read (never more than these), and what a local
 * action needs to act on the same thing.
 */
export type ContextTarget = {
  /** Where it was opened: `page` text, a `collection` record in a page, a `library` record, a `canvas` card or the canvas itself, or a `surface` element for Customize/Inspect. */
  origin: 'page' | 'collection' | 'library' | 'canvas' | 'surface'
  /** Documents, each at the revision it was seen at, narrowed to a quote when text was selected. */
  sources: CanvasSource[]
  /** Records, each at the revision it was seen at. */
  records: RecordSource[]
  /** The pane whose editor a page action edits (notes/page/page-editors). */
  toolsKey?: string
  /** The editor's selection when the menu opened; the menu takes the focus from it. */
  selection?: SelectionTarget
  /** The selected text, for Copy and the formatting actions. */
  quote?: string
  /** The collection entry right-clicked, for Open and Move. */
  entry?: ObjectEntry
  /** The collection block's view, kept with the request so an answer knows its scope. */
  scope?: { collection: string; view: string }
  /** A canvas point, where a canvas result is placed. */
  at?: { x: number; y: number }
  /** The specific DOM element under the pointer or keyboard focus (for Customize this & Inspect). */
  domElement?: Element | null
}

export type ContextGroup = 'edit' | 'connect' | 'theorem' | 'appearance'

export const GROUP_LABEL: Record<ContextGroup, string> = {
  edit: 'Edit',
  connect: 'Connect',
  theorem: 'Work with Theorem',
  appearance: 'Appearance',
}

/** What a menu item does, given the request it was opened with. */
export type ContextActionEnv = {
  target: ContextTarget
  anchor: { x: number; y: number }
  /** Opens an object as its pane, beside the current one when asked (useOpenObject). */
  openObject: (
    target: Pick<ObjectEntry, 'ref' | 'documentId'> | string,
    beside?: boolean,
  ) => void
}

export type ContextAction = {
  /** Stable, namespaced id: `theorem.ask`, `ext.timeline.reschedule`. */
  id: string
  group: ContextGroup
  label: string
  icon?: ComponentType<{ className?: string }>
  /** Whether it is offered for this target; nothing unavailable is shown. */
  applies: (target: ContextTarget) => boolean
  /** Runs it. The menu has closed by then. */
  run?: (env: ContextActionEnv) => void | Promise<void>
  /**
   * Draws its own items in a submenu instead (Move to a board column): a
   * component, so it may read and write through hooks.
   */
  submenu?: ComponentType<{ env: ContextActionEnv; close: () => void }>
  /** Order inside its group; lower first. */
  order?: number
}

type Registry = { actions: ReadonlyMap<string, ContextAction> }

export const useContextActions = create<Registry>()(() => ({
  actions: new Map(),
}))

/** Install an action; returns its uninstall. A later install of the same id replaces it. */
export function registerContextAction(action: ContextAction) {
  useContextActions.setState((s) => {
    const actions = new Map(s.actions)
    actions.set(action.id, action)
    return { actions }
  })
  return () =>
    useContextActions.setState((s) => {
      if (s.actions.get(action.id) !== action) return s
      const actions = new Map(s.actions)
      actions.delete(action.id)
      return { actions }
    })
}

/** The actions offered for a target, by group in Edit, Connect, Theorem, Appearance order. */
export function actionsFor(
  actions: ReadonlyMap<string, ContextAction>,
  target: ContextTarget,
) {
  const groups: Record<ContextGroup, ContextAction[]> = {
    edit: [],
    connect: [],
    theorem: [],
    appearance: [],
  }
  for (const action of actions.values())
    if (action.applies(target)) groups[action.group].push(action)
  return (Object.keys(groups) as ContextGroup[])
    .map((group) => ({
      group,
      actions: groups[group].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    }))
    .filter((g) => g.actions.length)
}

export type ContextRequest = {
  anchor: { x: number; y: number }
  target: ContextTarget
  /** Where focus goes back to when the menu closes without an action that moves it. */
  restore: HTMLElement | null
}

type MenuState = {
  request: ContextRequest | undefined
  /** The last request's restore, kept past close: focus goes back there once the menu has gone. */
  restore: HTMLElement | null
  open: (request: ContextRequest) => void
  close: () => void
}

export const useContextMenu = create<MenuState>()((set) => ({
  request: undefined,
  restore: null,
  open: (request) => set({ request, restore: request.restore }),
  close: () => set({ request: undefined }),
}))

/** The point a keyboard-opened menu appears at: the caret, else the element's lower left. */
function keyboardAnchor(element: Element) {
  const selection = window.getSelection()
  if (selection?.rangeCount && element.contains(selection.anchorNode)) {
    const rect = selection.getRangeAt(0).getBoundingClientRect()
    if (rect.width || rect.height) return { x: rect.left, y: rect.bottom }
  }
  const rect = element.getBoundingClientRect()
  return { x: rect.left + 8, y: rect.bottom }
}

const isMenuKey = (event: KeyboardEvent) =>
  event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')

/**
 * The handlers a surface spreads onto its container. `resolve` names what is
 * under the event; when it names nothing, the browser's own menu stays.
 * A handled event goes no further, so an outer surface never opens a second.
 */
const BROWSER_MENU_TARGETS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href], img, video, audio'
const CONTROL_TARGETS = 'button, [role="button"], [role="menuitem"], [role="tab"]'

/**
 * Whether a right-click here belongs to the browser's own menu (W06: ordinary
 * text keeps it): a draft or field (spellcheck, paste), a link, media, a
 * selection to copy, or a run of text. A surface-wide handler such as
 * Customize this answers only the chrome around them.
 */
export function keepsBrowserMenu(element: Element): boolean {
  if (element.closest(BROWSER_MENU_TARGETS)) return true
  const selection =
    typeof window === 'undefined' ? null : window.getSelection()
  if (selection && !selection.isCollapsed && selection.toString().trim())
    return true
  if (element.closest(CONTROL_TARGETS)) return false
  for (const node of element.childNodes)
    if (node.nodeType === 3 && node.textContent?.trim()) return true
  return false
}

export function contextMenuHandlers(
  resolve: (element: Element) => ContextTarget | undefined,
) {
  const openFor = (
    element: Element,
    anchor: { x: number; y: number } | undefined,
  ) => {
    const target = resolve(element)
    if (!target) return false
    const active = document.activeElement
    useContextMenu.getState().open({
      anchor: anchor ?? keyboardAnchor(element),
      target: target.domElement !== undefined ? target : { ...target, domElement: element },
      restore: active instanceof HTMLElement ? active : null,
    })
    return true
  }
  return {
    onContextMenu: (event: MouseEvent) => {
      if (event.defaultPrevented) return
      // A menu key's own contextmenu event comes at 0,0 (or none on a Mac).
      const fromKey = event.button !== 2 && !event.clientX && !event.clientY
      if (
        !openFor(
          event.target as Element,
          fromKey ? undefined : { x: event.clientX, y: event.clientY },
        )
      )
        return
      event.preventDefault()
      event.stopPropagation()
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isMenuKey(event)) return
      if (!openFor(event.target as Element, undefined)) return
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
