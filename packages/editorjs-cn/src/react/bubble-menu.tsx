import { Popover } from '@base-ui/react/popover'
import {
  Fragment,
  useEffect,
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
import { BlockTypeMenu } from './menus.tsx'
import { ToolbarSeparator, useRovingFocus } from './toolbar.tsx'

const coarsePointer = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

const keyOf = (target: SelectionTarget | null) => JSON.stringify(target)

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
  useRovingFocus(bar)

  const key = keyOf(selection)
  useEffect(() => {
    if (dismissedFor !== null && dismissedFor !== key) setDismissedFor(null)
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
        const first = bar.current?.querySelector<HTMLElement>(
          '[tabindex="0"], button',
        )
        if (first) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    root.addEventListener('keydown', onKeyDown)
    return () => root.removeEventListener('keydown', onKeyDown)
  }, [controller])

  const dismiss = () => {
    const target = controller.getState().selection
    setDismissedFor(keyOf(target))
    controller.focus(target)
  }

  const offered = useActions()
  const present = (section: string) =>
    section === 'link'
      ? offered.some((action) => action.id === 'link:set')
      : offered.some(
          (action) => action.group === section && action.id !== 'move:to',
        )

  const rendered = sections.filter(present).map((section) => {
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
            exclude={['move:to']}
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
            <div
              ref={bar}
              role="toolbar"
              aria-label={labels.selectionToolbar}
              className={['ec-toolbar', 'ec-bubble-toolbar', className]
                .filter(Boolean)
                .join(' ')}
              data-ec-roving=""
              {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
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
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
