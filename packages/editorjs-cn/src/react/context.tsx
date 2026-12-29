import { Tooltip } from '@base-ui/react/tooltip'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

import type {
  ActionDescriptor,
  EditorController,
  EditorState,
  ExecuteResult,
  SelectionTarget,
} from '../controller/types.ts'
import { DEFAULT_ICONS, type EditorcnIcons } from './icons.tsx'
import { DEFAULT_LABELS, type EditorcnLabels } from './labels.ts'

export type EditorcnVariant = 'default' | 'subtle' | 'compact'

export interface EditorcnContextValue {
  readonly controller: EditorController
  readonly labels: EditorcnLabels
  readonly icons: EditorcnIcons
  readonly variant: EditorcnVariant
  /** Where floating layers render; defaults to the document body. */
  readonly container: HTMLElement | null
  /** Write a short message to the shared status region. */
  announce(message: string): void
  /** Run an action against a target and announce refusals and conflicts. */
  run(
    action: ActionDescriptor | string,
    target: SelectionTarget | null,
    args?: Readonly<Record<string, unknown>>,
  ): Promise<ExecuteResult>
}

const EditorcnContext = createContext<EditorcnContextValue | null>(null)

export interface EditorcnProps {
  readonly controller: EditorController
  readonly children?: ReactNode
  readonly labels?: Partial<EditorcnLabels>
  readonly icons?: EditorcnIcons
  readonly variant?: EditorcnVariant
  readonly container?: HTMLElement | null
  readonly className?: string
}

/**
 * Root of every editing surface (composer, page, comment…).
 *
 * It renders no editor: the editor is mounted by its owner. It shares the
 * controller, labels and icons with the controls and owns one polite status
 * region for results that are not otherwise visible.
 */
export function Editorcn({
  controller,
  children,
  labels,
  icons,
  variant = 'default',
  container = null,
  className,
}: EditorcnProps) {
  const status = useRef<HTMLParagraphElement>(null)
  const announce = useCallback((message: string) => {
    const region = status.current
    if (region === null) return
    // Clear first so a repeated message is announced again.
    region.textContent = ''
    queueMicrotask(() => {
      region.textContent = message
    })
  }, [])

  const run = useCallback<EditorcnContextValue['run']>(
    async (action, target, args) => {
      const id = typeof action === 'string' ? action : action.id
      const result = await controller.execute({
        action: id,
        target,
        ...(args !== undefined && { args }),
      })
      if (result.status === 'refused' || result.status === 'conflict') {
        announce(result.message)
      }
      return result
    },
    [controller, announce],
  )

  const value = useMemo<EditorcnContextValue>(
    () => ({
      controller,
      labels: { ...DEFAULT_LABELS, ...labels },
      icons: { ...DEFAULT_ICONS, ...icons },
      variant,
      container,
      announce,
      run,
    }),
    [controller, labels, icons, variant, container, announce, run],
  )

  return (
    <EditorcnContext.Provider value={value}>
      <div
        className={['ec-root', className].filter(Boolean).join(' ')}
        data-variant={variant}
      >
        <Tooltip.Provider>{children}</Tooltip.Provider>
        <p ref={status} role="status" className="ec-visually-hidden" />
      </div>
    </EditorcnContext.Provider>
  )
}

export const useEditorcnContainer = () => useContext(EditorcnContext)?.container

export function useEditorcn(): EditorcnContextValue {
  const context = useContext(EditorcnContext)
  if (context === null) {
    throw new Error('Editorcn controls must be rendered inside <Editorcn>')
  }
  return context
}

/**
 * Subscribe to a slice of controller state.
 *
 * The component re-renders only when the selected slice changes under
 * `isEqual`, so a toolbar does not re-render for keystrokes that leave its
 * marks unchanged.
 */
export function useEditorState<T>(
  selector: (state: EditorState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const { controller } = useEditorcn()
  const cache = useRef<{ state: EditorState; value: T } | null>(null)
  const getSnapshot = () => {
    const state = controller.getState()
    const cached = cache.current
    if (cached !== null && cached.state === state) return cached.value
    const value = selector(state)
    if (cached !== null && isEqual(cached.value, value)) {
      cache.current = { state, value: cached.value }
      return cached.value
    }
    cache.current = { state, value }
    return value
  }
  return useSyncExternalStore(
    useCallback((notify) => controller.subscribe(() => notify()), [controller]),
    getSnapshot,
    getSnapshot,
  )
}

/**
 * Running an action chosen in a menu: when it is done the caret is back in the editor, in the place the action
 * left it (the block it moved, the one beside what it removed, the one it made). Without this the focus stays
 * on the menu's button, or on nothing once the block that held it is gone, and the next key goes to the page
 * body instead of the text. A menu closed without choosing keeps its own return of focus to its button.
 */
export function useMenuRun() {
  const { controller, run } = useEditorcn()
  const picked = useRef(false)
  const selection = useRef<SelectionTarget | null>(null)
  const runFromMenu = useCallback<EditorcnContextValue['run']>(
    async (action, target, args) => {
      picked.current = true
      const result = await run(action, target, args)
      // A reference command may open its own input (e.g. a margin note).
      // Do not pull focus back out of the newly opened surface.
      if (result.status === 'accepted' && typeof action !== 'string' && action.effect === 'reference')
        return result
      if (controller.root?.isConnected === true) {
        try {
          // Where the owner says the selection is, else where the action was aimed (the block it changed).
          controller.focus((result.status === 'accepted' ? result.selection : null) ?? target ?? undefined)
        } catch {
          // The action closed the editor (a block turned into a page of its own): nothing to give focus to.
        }
      }
      return result
    },
    [controller, run],
  )
  const onOpenChange = useCallback((open: boolean) => {
    if (!open) return
    picked.current = false
    selection.current = controller.getState().selection
  }, [controller])
  const finalFocus = useCallback(() => !picked.current, [])
  return { runFromMenu, onOpenChange, finalFocus, selection }
}

const actionsCache = new WeakMap<EditorState, readonly ActionDescriptor[]>()

function sameActions(
  a: readonly ActionDescriptor[],
  b: readonly ActionDescriptor[],
): boolean {
  if (a.length !== b.length) return false
  return a.every((action, index) => {
    const other = b[index]!
    return (
      action.id === other.id &&
      action.enabled === other.enabled &&
      action.pressed === other.pressed &&
      action.disabledReason === other.disabledReason &&
      action.label === other.label
    )
  })
}

/** Actions offered for the current selection, optionally filtered. */
export function useActions(
  filter?: (action: ActionDescriptor) => boolean,
): readonly ActionDescriptor[] {
  const { controller } = useEditorcn()
  const all = useEditorState((state) => {
    let actions = actionsCache.get(state)
    if (actions === undefined) {
      actions = controller.describeActions(state.selection)
      actionsCache.set(state, actions)
    }
    return actions
  }, sameActions)
  return useMemo(() => (filter ? all.filter(filter) : all), [all, filter])
}

export function useAction(id: string): ActionDescriptor | null {
  const filter = useCallback(
    (action: ActionDescriptor) => action.id === id,
    [id],
  )
  return useActions(filter)[0] ?? null
}

export function useSelectionTarget(): SelectionTarget | null {
  return useEditorState((state) => state.selection, sameJson)
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}
