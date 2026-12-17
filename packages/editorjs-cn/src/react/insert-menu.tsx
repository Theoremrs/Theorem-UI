import { Popover } from '@base-ui/react/popover'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { ActionDescriptor, CaretTarget } from '../controller/types.ts'
import { useActions, useEditorcn } from './context.tsx'

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

interface Open {
  readonly query: string
  readonly caret: CaretTarget
  readonly start: number
}

export interface InsertMenuProps {
  /** Character that opens the menu (`/` for blocks, `@` for references). */
  readonly trigger?: string
  /** Descriptor groups listed. */
  readonly groups?: readonly string[]
  readonly label?: string
  readonly maxQuery?: number
}

function textBeforeCaret(): string | null {
  const selection = document.getSelection()
  if (
    selection === null ||
    selection.rangeCount === 0 ||
    !selection.isCollapsed
  )
    return null
  const focus = selection.focusNode
  const element =
    focus?.nodeType === 1 ? (focus as Element) : focus?.parentElement
  const input = element?.closest('[contenteditable="true"]')
  if (!input || !focus) return null
  const range = document.createRange()
  range.setStart(input, 0)
  range.setEnd(focus, selection.focusOffset)
  return range.toString()
}

function matches(action: ActionDescriptor, query: string): boolean {
  if (query === '') return true
  const needle = query.toLocaleLowerCase()
  return [action.label, action.id, ...(action.keywords ?? [])].some((text) =>
    text.toLocaleLowerCase().includes(needle),
  )
}

/**
 * Typed insert menu (donor slash command, without TipTap suggestion state).
 *
 * Typing the trigger at the start of a word opens a list of the controller's
 * insert descriptors at the caret. Focus stays in the editor: arrow keys move
 * the active option, Enter inserts, Escape closes. The insertion carries the
 * typed trigger's logical range so the owner removes it in the same gesture.
 * Composition is never interpreted: an IME's confirming Enter is left alone.
 */
export function InsertMenu({
  trigger = '/',
  groups = ['insert'],
  label,
  maxQuery = 32,
}: InsertMenuProps) {
  const { controller, labels, icons, container, run } = useEditorcn()
  const [state, setState] = useState<Open | null>(null)
  const [active, setActive] = useState(0)
  const listId = useId()
  const optionId = (index: number) => `${listId}-option-${index}`
  const filter = useCallback(
    (action: ActionDescriptor) => groups.includes(action.group),
    [groups],
  )
  const all = useActions(filter)
  const options = useMemo(
    () =>
      state === null
        ? []
        : all.filter(
            (action) => action.enabled && matches(action, state.query),
          ),
    [all, state],
  )
  const pattern = useMemo(
    () =>
      new RegExp(
        `(?:^|\\s)${escapeRegExp(trigger)}([^\\s${escapeRegExp(trigger)}]{0,${maxQuery}})$`,
        'u',
      ),
    [trigger, maxQuery],
  )

  const close = useCallback(() => {
    setState(null)
    setActive(0)
  }, [])

  const refresh = useCallback(() => {
    if (!controller.getState().editable) return close()
    const caret = controller.captureSelection()
    const before = textBeforeCaret()
    if (caret?.kind !== 'caret' || before === null) return close()
    const match = pattern.exec(before)
    if (match === null) return close()
    const query = match[1] ?? ''
    setState((previous) => {
      if (previous?.query !== query) setActive(0)
      return {
        query,
        caret,
        start: caret.at.offset - query.length - trigger.length,
      }
    })
  }, [controller, pattern, trigger, close])

  const pick = useCallback(
    async (action: ActionDescriptor) => {
      const current = state
      close()
      if (current === null) return
      await run(action, current.caret, {
        trigger: { start: current.start, end: current.caret.at.offset },
      })
    },
    [state, close, run],
  )

  useEffect(() => {
    const root = controller.root
    if (root === null) return
    const onInput = (event: Event) => {
      if ((event as InputEvent).isComposing) return
      refresh()
    }
    const onSelection = () => {
      if (state !== null) refresh()
    }
    root.addEventListener('input', onInput)
    root.addEventListener('compositionend', refresh)
    document.addEventListener('selectionchange', onSelection)
    return () => {
      root.removeEventListener('input', onInput)
      root.removeEventListener('compositionend', refresh)
      document.removeEventListener('selectionchange', onSelection)
    }
  }, [controller, refresh, state])

  useEffect(() => {
    const root = controller.root
    if (root === null || state === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (options.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActive((index) => (index + step + options.length) % options.length)
      } else if (
        event.key === 'Enter' ||
        (event.key === 'Tab' && options.length > 0)
      ) {
        const action = options[active]
        if (action === undefined) return
        event.preventDefault()
        event.stopPropagation()
        void pick(action)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    // Capture, so Editor.js does not split the block on the Enter we consume.
    root.addEventListener('keydown', onKeyDown, true)
    return () => root.removeEventListener('keydown', onKeyDown, true)
  }, [controller, state, options, active, pick, close])

  // Expose the active option to assistive technology on the focused input.
  const input = useRef<Element | null>(null)
  useEffect(() => {
    const selection = document.getSelection()
    const node = selection?.focusNode
    const element =
      node?.nodeType === 1 ? (node as Element) : node?.parentElement
    const current =
      state === null
        ? null
        : (element?.closest('[contenteditable="true"]') ?? null)
    if (input.current !== null && input.current !== current) {
      input.current.removeAttribute('aria-activedescendant')
      input.current.removeAttribute('aria-controls')
    }
    input.current = current
    if (current !== null) {
      current.setAttribute('aria-controls', listId)
      if (options.length > 0)
        current.setAttribute('aria-activedescendant', optionId(active))
      else current.removeAttribute('aria-activedescendant')
    }
  })

  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () =>
        state === null
          ? new DOMRect()
          : (controller.geometry(state.caret) ?? new DOMRect()),
      ...(controller.root !== null && { contextElement: controller.root }),
    }),
    [controller, state],
  )

  return (
    <Popover.Root
      open={state !== null}
      modal={false}
      onOpenChange={(next) => (next ? null : close())}
    >
      <Popover.Portal container={container ?? undefined}>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
        >
          <Popover.Popup
            initialFocus={false}
            finalFocus={false}
            role="presentation"
            className="ec-popover ec-insert-menu"
            data-editorcn-chrome=""
          >
            <div
              id={listId}
              role="listbox"
              aria-label={label ?? labels.insertMenu}
              className="ec-listbox"
            >
              {options.length === 0 ? (
                <p className="ec-empty" role="presentation">
                  {labels.insertEmpty}
                </p>
              ) : (
                options.map((action, index) => (
                  <div
                    key={action.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === active}
                    className="ec-option"
                    data-active={index === active ? '' : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => setActive(index)}
                    onClick={() => void pick(action)}
                  >
                    <span className="ec-menu-icon" aria-hidden="true">
                      {action.icon === undefined ? null : icons[action.icon]}
                    </span>
                    <span className="ec-menu-label">{action.label}</span>
                  </div>
                ))
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
