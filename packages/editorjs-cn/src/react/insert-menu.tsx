import { Popover } from '@base-ui/react/popover'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import type { ActionDescriptor, CaretTarget } from '../controller/types.ts'
import { useActions, useEditorcn } from './context.tsx'
import { useMenuSlot } from './menu-slot.ts'

export interface InsertTriggerRange {
  readonly start: number
  readonly end: number
  /** Text of the focused input before the caret, so multi-char triggers like `![[` can inspect context. */
  readonly before: string
  readonly triggerStart: number
}

export interface InsertMenuItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly icon?: string
  readonly keywords?: readonly string[]
  /** Skip client-side query filtering when items are already server/index-ranked for the query. */
  readonly prefiltered?: boolean
  readonly onSelect: (
    caret: CaretTarget,
    range: InsertTriggerRange,
    /**
     * Where the typed trigger and query are now, for a pick that waits (a lookup) before it writes: the
     * person may have kept typing. Null when the caret has left the query.
     */
    live: () => { readonly caret: CaretTarget; readonly range: InsertTriggerRange } | null,
  ) => void | Promise<void>
}

interface Open {
  readonly query: string
  readonly caret: CaretTarget
  readonly start: number
  readonly before: string
  readonly triggerStart: number
}

export interface InsertMenuProps {
  /** Character(s) that open the menu (`/` for blocks, `@` for references, `[[` for links). */
  readonly trigger?: string
  /** Descriptor groups listed when `items` is omitted. */
  readonly groups?: readonly string[]
  /** Custom or dynamic items (for example live `[[` note links or `@` mentions and dates). */
  readonly items?:
    | readonly InsertMenuItem[]
    | ((query: string, caret: CaretTarget) => readonly InsertMenuItem[])
  /** Allow single spaces inside the query (for example `[[Project Plan` or `@next friday`). */
  readonly allowSpaces?: boolean
  /** Closing sequence that ends a query (for example `]]` for `[[` or `))` for `((`). */
  readonly closeSequence?: string
  /** Notified whenever the active query changes (or becomes `null` when closed). */
  readonly onQueryChange?: (query: string | null, caret: CaretTarget | null) => void
  readonly label?: string
  readonly emptyLabel?: string
  /** Labels contiguous runs of visible options without changing their order. */
  readonly sectionFor?: (id: string) => string
  /** Content below the listbox, shown when options are available. */
  readonly footer?: ReactNode
  /** When true, hide the popover instead of showing `emptyLabel` when zero options match. */
  readonly hideWhenEmpty?: boolean
  readonly maxQuery?: number
  /** Opens only in blocks whose kind holds this mark (a link menu where a link cannot be written). */
  readonly requiresMark?: string
  /**
   * Called when the person types the query out in full instead of picking: the closing sequence after it
   * (`]]`), or, with no closing sequence, a space after one word (`#tag `). The caret is just after it.
   */
  readonly onComplete?: (typed: {
    readonly query: string
    readonly caret: CaretTarget
    readonly range: InsertTriggerRange
  }) => void | Promise<void>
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

/** Whether the block at `caret` is one that can hold `mark`. */
function holdsMark(
  controller: { capabilityOf: (blockId: string) => { editable: boolean; marks?: readonly string[] } },
  caret: CaretTarget,
  mark: string,
): boolean {
  const capability = controller.capabilityOf(caret.at.blockId)
  return capability.editable && (capability.marks === undefined || capability.marks.includes(mark))
}

function matchesText(
  candidate: {
    readonly label: string
    readonly id: string
    readonly detail?: string
    readonly keywords?: readonly string[]
  },
  query: string,
): boolean {
  // Each word of the query is somewhere in the name, the id, the detail or the keywords: in any order.
  const words = query.toLocaleLowerCase().split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return true
  const texts = [
    candidate.label,
    candidate.id,
    ...(candidate.detail !== undefined ? [candidate.detail] : []),
    ...(candidate.keywords ?? []),
  ].map((text) => text.toLocaleLowerCase())
  return words.every((word) => texts.some((text) => text.includes(word)))
}

/** A one-character trigger (`#`, `@`) straight after `[[` or `((` is that link's own text, not a menu of its own. */
const insideLinkOpener = (before: string, index: number, trigger: string): boolean =>
  trigger.length === 1 && /^(\[\[|\(\()$/.test(before.slice(Math.max(0, index - 2), index))

function matchTrigger(
  before: string,
  trigger: string,
  options: {
    readonly allowSpaces: boolean
    readonly closeSequence?: string
    readonly maxQuery: number
  },
): { readonly query: string; readonly triggerStart: number } | null {
  const index = before.lastIndexOf(trigger)
  if (index < 0 || insideLinkOpener(before, index, trigger)) return null
  if (index > 0) {
    const prev = before[index - 1]!
    const boundary =
      trigger.length > 1 ? /[\s([!{]/.test(prev) : /[\s([{]/.test(prev)
    if (!boundary) return null
  }
  const query = before.slice(index + trigger.length)
  if (query.length > options.maxQuery) return null
  if (/[\r\n]/.test(query)) return null
  if (!options.allowSpaces && /\s/.test(query)) return null
  if (options.allowSpaces && /\s{2,}/.test(query)) return null
  if (
    options.closeSequence !== undefined &&
    query.includes(options.closeSequence)
  )
    return null
  return { query, triggerStart: index }
}

/**
 * The query typed out in full just before the caret: `[[Note]]` with its closing sequence, or `#tag ` with a
 * space. Its range ends at the caret, trailing space or closing sequence included.
 */
function completedQuery(
  before: string,
  trigger: string,
  closeSequence: string | undefined,
): { readonly query: string; readonly range: InsertTriggerRange } | null {
  const triggerStart = before.lastIndexOf(trigger)
  if (triggerStart < 0 || insideLinkOpener(before, triggerStart, trigger)) return null
  if (triggerStart > 0 && !(trigger.length > 1 ? /[\s([!{]/ : /[\s([{]/).test(before[triggerStart - 1]!)) {
    return null
  }
  const rest = before.slice(triggerStart + trigger.length)
  const query =
    closeSequence === undefined
      ? /^(\S+)\s$/.exec(rest)?.[1]
      : rest.endsWith(closeSequence) && !rest.slice(0, -closeSequence.length).includes(closeSequence)
        ? rest.slice(0, -closeSequence.length)
        : undefined
  if (query === undefined || query.trim() === '' || /[\r\n]/.test(query)) return null
  return { query, range: { start: triggerStart, end: before.length, before, triggerStart } }
}

type ResolvedOption = {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly icon?: string
  readonly select: (current: Open) => Promise<void>
}

/**
 * Typed insert & suggestion menu (donor slash command / mention menu, without TipTap suggestion state).
 *
 * Typing the trigger opens a list of descriptors or dynamic items at the caret. Focus stays in the editor:
 * arrow keys move the active option, Enter/Tab picks, Escape dismisses. Composition is never interpreted:
 * an IME's confirming Enter is left alone.
 */
export function InsertMenu({
  trigger = '/',
  groups = ['insert'],
  items,
  allowSpaces = false,
  closeSequence,
  onQueryChange,
  label,
  emptyLabel,
  sectionFor,
  footer,
  hideWhenEmpty = false,
  maxQuery = 32,
  requiresMark,
  onComplete,
}: InsertMenuProps) {
  const { controller, labels, icons, container, run } = useEditorcn()
  const [state, setState] = useState<Open | null>(null)
  const [active, setActive] = useState(0)
  const dismissedKey = useRef<string | null>(null)
  const completed = useRef<string | null>(null)
  const queryCallback = useRef(onQueryChange)
  useLayoutEffect(() => {
    queryCallback.current = onQueryChange
  })

  const listId = useId()
  const listbox = useRef<HTMLDivElement>(null)
  const optionId = (index: number) => `${listId}-option-${index}`
  const filter = useCallback(
    (action: ActionDescriptor) => groups.includes(action.group),
    [groups],
  )
  const all = useActions(filter)

  /**
   * The trigger and query before the caret. A menu of the editor's own blocks takes a space inside the query
   * (`/heading 2`) for as long as some block can still match it; a space after words nothing matches ends it.
   */
  const read = useCallback(
    (before: string) => {
      const blocks = items === undefined && !allowSpaces
      const matched = matchTrigger(before, trigger, { allowSpaces: allowSpaces || blocks, closeSequence, maxQuery })
      if (matched === null || !blocks || !/\s/.test(matched.query)) return matched
      return all.some((action) => action.enabled && matchesText(action, matched.query)) ? matched : null
    },
    [all, allowSpaces, closeSequence, items, maxQuery, trigger],
  )

  /** The query the person has now, when it is still the one `current` opened; null once the caret left it. */
  const liveQuery = useCallback(
    (current: Open) => {
      const caret = controller.captureSelection()
      const before = textBeforeCaret()
      if (caret?.kind !== 'caret' || before === null) return null
      if (caret.at.blockId !== current.caret.at.blockId) return null
      const matched = read(before)
      if (matched === null || matched.triggerStart !== current.triggerStart) return null
      return {
        caret,
        range: { start: current.start, end: caret.at.offset, before, triggerStart: current.triggerStart },
      }
    },
    [controller, read, trigger],
  )

  // One menu answers when several match the line; the others behave as if closed.
  const wins = useMenuSlot(
    controller,
    state === null ? null : state.triggerStart * 8 + Math.min(trigger.length, 7),
  )
  const shown = wins ? state : null

  const options = useMemo((): readonly ResolvedOption[] => {
    if (shown === null) return []
    if (items !== undefined) {
      const list =
        typeof items === 'function' ? items(shown.query, shown.caret) : items
      return list
        .filter((item) => item.prefiltered || matchesText(item, shown.query))
        .map((item) => ({
          id: item.id,
          label: item.label,
          detail: item.detail,
          icon: item.icon,
          select: async (current: Open) => {
            await item.onSelect(
              current.caret,
              {
                start: current.start,
                end: current.caret.at.offset,
                before: current.before,
                triggerStart: current.triggerStart,
              },
              () => liveQuery(current),
            )
          },
        }))
    }
    return all
      .filter((action) => action.enabled && matchesText(action, shown.query))
      .map((action) => ({
        id: action.id,
        label: action.label,
        icon: action.icon,
        select: async (current: Open) => {
          await run(action, current.caret, {
            trigger: { start: current.start, end: current.caret.at.offset },
          })
        },
      }))
  }, [all, items, liveQuery, run, shown])

  useEffect(() => {
    if (active >= options.length && options.length > 0) {
      setActive(0)
    }
  }, [active, options.length])

  useEffect(() => {
    queryCallback.current?.(
      shown === null ? null : shown.query,
      shown === null ? null : shown.caret,
    )
  }, [shown])

  const close = useCallback((rememberDismissed = false) => {
    setState((prev) => {
      if (rememberDismissed && prev !== null) {
        dismissedKey.current = `${prev.caret.at.blockId}:${prev.start}`
      }
      return null
    })
    setActive(0)
  }, [])

  const refresh = useCallback(() => {
    if (!controller.getState().editable) return close()
    const caret = controller.captureSelection()
    const before = textBeforeCaret()
    if (caret?.kind !== 'caret' || before === null) {
      dismissedKey.current = null
      return close()
    }
    if (requiresMark !== undefined && !holdsMark(controller, caret, requiresMark)) {
      dismissedKey.current = null
      return close()
    }
    const matched = read(before)
    if (matched === null) {
      dismissedKey.current = null
      const typed =
        onComplete === undefined ? null : completedQuery(before, trigger, closeSequence)
      // The same typed text is reported once, however many events see it before the menu has closed.
      const doneKey = `${caret.at.blockId}:${before}`
      if (typed !== null && completed.current !== doneKey) {
        completed.current = doneKey
        void onComplete?.({
          query: typed.query,
          caret,
          range: { ...typed.range, end: caret.at.offset },
        })
      }
      return close()
    }
    completed.current = null
    const { query, triggerStart } = matched
    const start = Math.max(0, caret.at.offset - query.length - trigger.length)
    const key = `${caret.at.blockId}:${start}`
    if (dismissedKey.current === key) return
    dismissedKey.current = null
    setState((previous) => {
      if (previous?.query !== query) setActive(0)
      return {
        query,
        caret,
        start,
        before,
        triggerStart,
      }
    })
  }, [close, closeSequence, controller, onComplete, read, requiresMark, trigger])

  const pick = useCallback(
    async (option: ResolvedOption) => {
      const current = state
      close()
      if (current === null) return
      await option.select(current)
    },
    [state, close],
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
    // Editor.js takes a `/` typed on an empty line: it puts the character in itself and fires no `input`,
    // so the key coming up is the one moment the menu can see it. A text key read twice is read the same.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== trigger.slice(-1)) return
      refresh()
    }
    root.addEventListener('input', onInput)
    root.addEventListener('keyup', onKeyUp)
    root.addEventListener('compositionend', refresh)
    document.addEventListener('selectionchange', onSelection)
    return () => {
      root.removeEventListener('input', onInput)
      root.removeEventListener('keyup', onKeyUp)
      root.removeEventListener('compositionend', refresh)
      document.removeEventListener('selectionchange', onSelection)
    }
  }, [controller, refresh, state, trigger])

  const visible = shown !== null && (!hideWhenEmpty || options.length > 0)

  useLayoutEffect(() => {
    if (!visible || sectionFor === undefined) return
    const list = listbox.current
    const option = list?.querySelector('.ec-option[data-active]')
    if (list === null || !option || list.clientHeight === 0) return
    const heading = option.previousElementSibling
    const bounds = option.getBoundingClientRect()
    const top = heading?.classList.contains('ec-menu-heading')
      ? heading.getBoundingClientRect().top
      : bounds.top
    const viewportTop = list.getBoundingClientRect().top + list.clientTop
    const viewportBottom = viewportTop + list.clientHeight

    // Scroll this list only. At the start of a section keep its label with the active option.
    if (top < viewportTop) {
      list.scrollTop += top - viewportTop
    } else if (bounds.bottom > viewportBottom) {
      list.scrollTop += Math.min(top - viewportTop, bounds.bottom - viewportBottom)
    }
  }, [active, options, sectionFor, visible])

  // The keys are read by one listener that stays on the editor: the menu is drawn again between two
  // listeners of one keydown (a host's handler flushes the page first), and a listener taken off and put
  // back in that gap is skipped for that key, so Enter would split the line instead of picking.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    keys.current = (event) => {
      if (!visible || event.isComposing || event.keyCode === 229) return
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
        const option = options[active]
        if (option === undefined) return
        event.preventDefault()
        event.stopPropagation()
        void pick(option)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close(true)
      }
    }
  })
  useEffect(() => {
    const root = controller.root
    if (root === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof Node && root.contains(target)) {
        const el = target instanceof Element ? target : target.parentElement
        if (el !== null) {
          const ownCodex = root.querySelector<HTMLElement>(':scope > .codex-editor')
          const nearestCodex = el.closest('.codex-editor')
          if (nearestCodex !== null && nearestCodex !== ownCodex && root.contains(nearestCodex)) return
          const nearestHolder = el.closest('.note-engine__holder')
          if (nearestHolder !== null && nearestHolder !== root && root.contains(nearestHolder)) return
          const ownEngine = root.closest('[data-note-engine]')
          const nearestEngine = el.closest('[data-note-engine]')
          if (nearestEngine !== null && nearestEngine !== ownEngine && root.contains(nearestEngine)) return
        }
      }
      keys.current(event)
    }
    // Capture, so Editor.js does not split the block on the Enter we consume.
    root.addEventListener('keydown', onKeyDown, true)
    return () => root.removeEventListener('keydown', onKeyDown, true)
  }, [controller])

  // Expose the active option to assistive technology on the focused input.
  const input = useRef<Element | null>(null)
  useEffect(() => {
    const selection = document.getSelection()
    const node = selection?.focusNode
    const element =
      node?.nodeType === 1 ? (node as Element) : node?.parentElement
    const current =
      !visible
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
        shown === null
          ? new DOMRect()
          : (controller.geometry(shown.caret) ?? new DOMRect()),
      ...(controller.root !== null && { contextElement: controller.root }),
    }),
    [controller, shown],
  )

  const sections: { label: string; start: number; end: number }[] = []
  if (sectionFor !== undefined) {
    for (const [index, option] of options.entries()) {
      const label = sectionFor(option.id)
      const previous = sections.at(-1)
      if (previous?.label === label) previous.end = index + 1
      else sections.push({ label, start: index, end: index + 1 })
    }
  }
  const optionElements = options.map((option, index) => (
    <div
      key={option.id}
      id={optionId(index)}
      role="option"
      aria-selected={index === active}
      className="ec-option"
      data-active={index === active ? '' : undefined}
      data-icon={option.icon}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={() => setActive(index)}
      onClick={() => void pick(option)}
    >
      {option.icon !== undefined && (
        <span className="ec-menu-icon" aria-hidden="true">
          {icons[option.icon]}
        </span>
      )}
      {option.icon === undefined && items === undefined && (
        <span className="ec-menu-icon" aria-hidden="true" />
      )}
      <span className="ec-menu-label">{option.label}</span>
      {option.detail !== undefined && (
        <span className="ec-menu-detail">{option.detail}</span>
      )}
    </div>
  ))

  return (
    <Popover.Root
      open={visible}
      modal={false}
      onOpenChange={(next) => (next ? null : close())}
    >
      <Popover.Portal container={container ?? undefined}>
        <Popover.Positioner
          className="ec-positioner"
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
            data-sectioned={sectionFor === undefined ? undefined : ''}
          >
            <div
              ref={listbox}
              id={listId}
              role="listbox"
              aria-label={label ?? labels.insertMenu}
              className="ec-listbox"
            >
              {options.length === 0 ? (
                <p className="ec-empty" role="presentation">
                  {emptyLabel ?? labels.insertEmpty}
                </p>
              ) : sectionFor === undefined ? (
                optionElements
              ) : (
                sections.map((section) => {
                  const headingId = `${listId}-section-${section.start}`
                  return (
                    <div role="group" aria-labelledby={headingId} key={headingId}>
                      <div id={headingId} className="ec-menu-heading">
                        {section.label}
                      </div>
                      {optionElements.slice(section.start, section.end)}
                    </div>
                  )
                })
              )}
            </div>
            {options.length > 0 && footer}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
