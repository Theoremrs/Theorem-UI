import { Popover } from '@base-ui/react/popover'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import type { SelectionTarget } from '../controller/types.ts'
import { ActionGroupControls } from './control.tsx'
import {
  useActions,
  useEditorcn,
  useEditorState,
  useSelectionTarget,
} from './context.tsx'
import { LinkControl } from './link-control.tsx'
import { BlockTypeMenu, OverflowMenu } from './menus.tsx'
import { ToolbarRoot, ToolbarSeparator } from './toolbar.tsx'

const primaryMarks = ['mark:bold', 'mark:italic']

const coarsePointer = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

function selectionKey(target: SelectionTarget | null): string | null {
  if (target === null) return null
  if (target.kind !== 'range') return target.kind
  return JSON.stringify([
    target.documentId,
    target.unit,
    target.start.blockId,
    target.start.offset,
    target.end.blockId,
    target.end.offset,
  ])
}

export interface BubbleMenuProps {
  /** Sections in order. Defaults to block type, marks, link and references. */
  readonly sections?: readonly (
    'block' | 'mark' | 'link' | (string & Record<never, never>)
  )[]
  /** Extra controls rendered first (the donor's `bubbleMenuItems`). */
  readonly children?: ReactNode
  readonly className?: string
}

/**
 * Selection bubble (donor `BubbleMenu`, without ProseMirror plugin state).
 *
 * It opens for a text range in an editable surface, anchored to the range's
 * rectangle, and never takes focus on its own: typing continues in the editor.
 * Alt+F10 moves focus into it; Escape returns focus to the same selection and
 * keeps the bubble closed until the selection changes. On touch screens it
 * sits below the range so it does not cover the system selection menu.
 */
export function BubbleMenu({
  sections = ['block', 'mark', 'link', 'reference'],
  children,
  className,
}: BubbleMenuProps) {
  const { controller, labels, container } = useEditorcn()
  const editable = useEditorState((state) => state.editable)
  const selection = useSelectionTarget()
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const bar = useRef<HTMLDivElement>(null)

  const key = selectionKey(selection)
  useEffect(() => {
    // Focus restoration can temporarily clear the live selection or change its revision.
    if (key !== null && dismissedFor !== null && dismissedFor !== key) {
      setDismissedFor(null)
    }
  }, [dismissedFor, key])

  const open = editable && selection?.kind === 'range' && dismissedFor !== key

  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () =>
        controller.geometry(controller.getState().selection) ?? new DOMRect(),
      ...(controller.root !== null && { contextElement: controller.root }),
    }),
    [controller],
  )

  useEffect(() => {
    const root = controller.root
    if (root === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.altKey && event.key === 'F10') {
        const item =
          bar.current?.querySelector<HTMLElement>('button[tabindex="0"], [role="button"][tabindex="0"]') ??
          bar.current?.querySelector<HTMLElement>('button:not(:disabled)')
        if (item) {
          event.preventDefault()
          item.focus()
        }
      }
    }
    root.addEventListener('keydown', onKeyDown)
    return () => root.removeEventListener('keydown', onKeyDown)
  }, [controller])

  const dismiss = () => {
    setDismissedFor(key)
    controller.focus(controller.getState().selection ?? selection)
  }

  // A docked pane can be much narrower than its window. Keep the common
  // controls in reach and collect the remaining commands in one menu.
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    if (!open) return
    const host = container ?? document.documentElement
    const measure = () => {
      const width = Math.min(host.clientWidth || window.innerWidth, window.innerWidth)
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      setCompact(width < (coarsePointer() ? 46 : 36) * rem)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(host)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [open, container])

  const offered = useActions()
  const present = (section: string) =>
    section === 'link'
      ? offered.some((action) => action.id === 'link:set')
      : offered.some(
          (action) => action.group === section && action.id !== 'move:to',
        )

  const secondary = compact
    ? offered.filter((action) =>
        sections.includes(action.group) &&
        (action.group === 'reference' || (action.group === 'mark' && !primaryMarks.includes(action.id))) &&
        action.id !== 'move:to',
      )
    : []
  const visible = sections.filter((section) => {
    if (!compact) return present(section)
    if (section === 'reference') return false
    if (section === 'mark') return offered.some((action) => primaryMarks.includes(action.id))
    return present(section)
  })
  const rendered = visible.map((section) => {
    switch (section) {
      case 'block':
        return <BlockTypeMenu key="block" />
      case 'link':
        return <LinkControl key="link" />
      default:
        return (
          <ActionGroupControls
            key={section}
            group={section}
            exclude={['move:to', ...secondary.map((action) => action.id)]}
          />
        )
    }
  })

  return (
    <Popover.Root
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'escape-key') dismiss()
      }}
    >
      <Popover.Portal container={container ?? undefined}>
        <Popover.Positioner
          anchor={anchor}
          side={coarsePointer() ? 'bottom' : 'top'}
          align="center"
          sideOffset={8}
          collisionPadding={8}
          className="ec-bubble-positioner"
        >
          <Popover.Popup
            initialFocus={false}
            finalFocus={false}
            role="presentation"
            className="ec-bubble"
            data-editorcn-chrome=""
          >
            <ToolbarRoot
              ref={bar}
              aria-label={labels.selectionToolbar}
              className={['ec-toolbar', 'ec-bubble-toolbar', className]
                .filter(Boolean)
                .join(' ')}
              onKeyDownCapture={(event) => {
                if (
                  event.key === 'Escape' &&
                  !event.nativeEvent.isComposing &&
                  event.target instanceof Element &&
                  event.currentTarget.contains(event.target) &&
                  !event.target.closest('[aria-haspopup][aria-expanded="true"]')
                ) {
                  event.preventDefault()
                  event.stopPropagation()
                  dismiss()
                }
              }}
            >
              {children}
              {rendered.map((node, index) => (
                <Fragment key={index}>
                  {(index > 0 || children !== undefined) && (
                    <ToolbarSeparator />
                  )}
                  {node}
                </Fragment>
              ))}
              {secondary.length > 0 && (
                <>
                  <ToolbarSeparator />
                  <OverflowMenu
                    groups={sections.filter((section) => secondary.some((action) => action.group === section))}
                    exclude={primaryMarks}
                  />
                </>
              )}
            </ToolbarRoot>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
