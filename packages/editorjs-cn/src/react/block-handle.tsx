import { Menu } from '@base-ui/react/menu'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import type {
  ActionDescriptor,
  CaretTarget,
  ExecuteResult,
} from '../controller/types.ts'
import { useActions, useEditorcn, useEditorState, useMenuRun } from './context.tsx'
import { ControlButton } from './control.tsx'
import { format } from './labels.ts'
import { EDIT_LINK_EVENT } from './link-control.tsx'
import { MenuItems } from './menus.tsx'

const byGroup = (group: string) => (action: ActionDescriptor) =>
  action.group === group

/**
 * Announce where a moved block landed, once per move (Modern Web Guidance
 * dynamic-sort: one status message, not a live list).
 */
function useMoveAnnouncer() {
  const { controller, labels, announce } = useEditorcn()
  return useCallback(
    (blockId: string, result: ExecuteResult) => {
      if (result.status !== 'accepted') return
      const ids = controller.blockIds?.() ?? []
      const id = result.replacedBlocks?.[blockId] ?? blockId
      const position = ids.indexOf(id) + 1
      if (position > 0) {
        announce(format(labels.moved, { position, count: ids.length }))
      }
    },
    [controller, labels, announce],
  )
}

/**
 * Keyboard equivalents for offered actions with a shortcut (Mod+B, Alt+Shift+↑…).
 *
 * Shortcuts dispatch descriptors, so a profile that does not offer an action
 * leaves its keys to the editor. Composition keystrokes are never consumed.
 */
export function KeyboardShortcuts() {
  const { controller, run } = useEditorcn()
  const actions = useActions()
  const announceMove = useMoveAnnouncer()
  useEffect(() => {
    const root = controller.root
    if (root === null) return
    const mac = /Mac|iPhone|iPad/.test(navigator.platform)
    const matches = (event: KeyboardEvent, shortcut: string) => {
      const parts = shortcut.split('+')
      const key = parts[parts.length - 1]!
      const mod = parts.includes('Mod')
      if (mod !== (mac ? event.metaKey : event.ctrlKey)) return false
      if (parts.includes('Shift') !== event.shiftKey) return false
      if (parts.includes('Alt') !== event.altKey) return false
      return event.key.toLowerCase() === key.toLowerCase()
    }
    const isOwnTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node) || !root.contains(target)) return false
      const el = target instanceof Element ? target : target.parentElement
      if (el === null) return true
      const ownCodex = root.querySelector<HTMLElement>(':scope > .codex-editor')
      const nearestCodex = el.closest('.codex-editor')
      if (nearestCodex !== null && nearestCodex !== ownCodex && root.contains(nearestCodex)) return false
      const nearestHolder = el.closest('.note-engine__holder')
      if (nearestHolder !== null && nearestHolder !== root && root.contains(nearestHolder)) return false
      const ownEngine = root.closest('[data-note-engine]')
      const nearestEngine = el.closest('[data-note-engine]')
      if (nearestEngine !== null && nearestEngine !== ownEngine && root.contains(nearestEngine)) return false
      return true
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || !isOwnTarget(event.target)) return
      const action = actions.find(
        (candidate) =>
          candidate.shortcut !== undefined &&
          matches(event, candidate.shortcut),
      )
      if (action === undefined) return
      event.preventDefault()
      event.stopPropagation()
      if (!action.enabled) return
      if (action.id === 'link:set') {
        root.dispatchEvent(new CustomEvent(EDIT_LINK_EVENT, { cancelable: true }))
        return
      }
      const target = controller.getState().selection
      void run(action, target).then((result) => {
        const blockId = controller.getState().focusedBlockId
        if (action.effect === 'move' && blockId !== null)
          announceMove(blockId, result)
      })
    }
    root.addEventListener('keydown', onKeyDown, true)
    return () => root.removeEventListener('keydown', onKeyDown, true)
  }, [controller, actions, run, announceMove])
  return null
}

interface Placement {
  readonly blockId: string
  readonly top: number
  readonly left: number
}

/**
 * Block affordances (donor drag handle + add button).
 *
 * The handle follows the focused block, so it is reachable by keyboard and on
 * touch, and also follows the pointer where the controller can map elements to
 * blocks. It offers insertion, type change, move up/down and delete through
 * menus, and pointer drag through the grip; every path is the same `move`
 * action, so the block keeps its identity.
 */
export function BlockHandle() {
  const { controller, labels, icons, container } = useEditorcn()
  const { runFromMenu: run, onOpenChange, finalFocus } = useMenuRun()
  const editable = useEditorState((state) => state.editable)
  const focused = useEditorState((state) => state.focusedBlockId)
  const revision = useEditorState((state) => state.revision)
  const [hovered, setHovered] = useState<string | null>(null)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [openMenu, setOpenMenu] = useState<'add' | 'actions' | null>(null)
  const [drop, setDrop] = useState<{ index: number; top: number } | null>(null)
  const handle = useRef<HTMLDivElement>(null)
  const announceMove = useMoveAnnouncer()
  const blockId = openMenu !== null ? (placement?.blockId ?? null) : (hovered ?? focused)

  useEffect(() => {
    const root = controller.root
    if (root === null || controller.blockAt === undefined) return
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      const element = event.target as Element
      const id = controller.blockAt!(element)
      if (id !== null) setHovered(id)
    }
    const onLeave = (event: PointerEvent) => {
      const next = event.relatedTarget as Node | null
      if (next !== null && handle.current?.contains(next)) return
      setHovered(null)
    }
    root.addEventListener('pointermove', onMove)
    root.addEventListener('pointerleave', onLeave)
    return () => {
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
    }
  }, [controller])

  useLayoutEffect(() => {
    if (blockId === null) {
      setPlacement(null)
      return
    }
    const place = () => {
      const rect = controller.blockGeometry(blockId)
      if (rect === null) return setPlacement(null)
      const width = handle.current?.offsetWidth ?? 56
      // Inside a container the layer is drawn in the container's own coordinates, so an ancestor that
      // transforms or scrolls (a dock pane) cannot move it away from its block.
      const origin = container?.getBoundingClientRect()
      setPlacement({
        blockId,
        top: rect.top - (origin?.top ?? 0),
        // Never left of the editor itself: a narrow gutter makes the handle overlap its text instead.
        left: Math.max((origin?.left ?? 0) + 2, rect.left - width - 4) - (origin?.left ?? 0),
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [controller, blockId, revision, container])

  const caretIn = useCallback(
    (id: string): CaretTarget | null => {
      const selection = controller.getState().selection
      if (selection?.kind === 'caret' && selection.at.blockId === id)
        return selection
      const state = controller.getState()
      if (state.documentId === null) return null
      return {
        kind: 'caret',
        documentId: state.documentId,
        revision: state.revision,
        unit: 'utf16',
        at: { blockId: id, offset: 0 },
      }
    },
    [controller],
  )

  // Descriptors for the handle's block, which need not be the focused one.
  const forBlock = useMemo(
    () =>
      placement === null
        ? []
        : controller.describeActions(caretIn(placement.blockId)),
    // The revision and focus change whenever these descriptors can.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, caretIn, placement?.blockId, revision, focused, openMenu],
  )
  const insertActions = forBlock.filter(byGroup('insert'))
  const blockActions = forBlock.filter(byGroup('block'))
  const structure = forBlock.filter(
    (action) => action.group === 'structure' && action.id !== 'move:to',
  )

  const runOnBlock = useCallback(
    async (
      action: ActionDescriptor,
      args?: Readonly<Record<string, unknown>>,
    ) => {
      const id = placement?.blockId
      if (id === undefined) return
      const result = await run(action, caretIn(id), args)
      if (action.effect === 'move') announceMove(id, result)
    },
    [placement, caretIn, run, announceMove],
  )

  /* Pointer drag on the grip: same move action, one gesture, one move. */
  const dragFrom = useRef<{ id: string; y: number; started: boolean } | null>(
    null,
  )
  const suppressGripClick = useRef(false)
  const onGripDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (placement === null || event.button !== 0) return
    suppressGripClick.current = false
    dragFrom.current = {
      id: placement.blockId,
      y: event.clientY,
      started: false,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const dropIndexAt = (y: number) => {
    const ids = controller.blockIds?.() ?? []
    for (const [index, id] of ids.entries()) {
      const rect = controller.blockGeometry(id)
      if (rect !== null && y < rect.top + rect.height / 2) {
        return { index, top: rect.top }
      }
    }
    const last = ids[ids.length - 1]
    const rect = last === undefined ? null : controller.blockGeometry(last)
    return { index: ids.length, top: rect === null ? y : rect.bottom }
  }
  const onGripMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragFrom.current
    if (drag === null) return
    if (!drag.started && Math.abs(event.clientY - drag.y) < 4) return
    drag.started = true
    suppressGripClick.current = true
    setDrop(dropIndexAt(event.clientY))
  }
  const onGripUp = async (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragFrom.current
    dragFrom.current = null
    setDrop(null)
    if (drag === null || !drag.started) return
    event.preventDefault()
    const target = dropIndexAt(event.clientY)
    const ids = controller.blockIds?.() ?? []
    const from = ids.indexOf(drag.id)
    const to = target.index > from ? target.index - 1 : target.index
    if (from < 0 || to === from) return
    const move = controller
      .describeActions(caretIn(drag.id))
      .find((action) => action.id === 'move:to')
    if (move === undefined || !move.enabled) return
    const result = await run(move, caretIn(drag.id), { index: to })
    announceMove(drag.id, result)
  }

  if (!editable || placement === null) return null

  const changeMenu = (kind: 'add' | 'actions', open: boolean) => {
    onOpenChange(open)
    setOpenMenu((current) => open ? kind : current === kind ? null : current)
  }

  const layer = (
    <>
      <div
        ref={handle}
        className="ec-block-handle"
        {...(container !== null && { 'data-anchored': '' })}
        style={{ top: placement.top, left: placement.left }}
        data-editorcn-chrome=""
        onPointerLeave={(event) => {
          const next = event.relatedTarget as Node | null
          if (next === null || !controller.root?.contains(next))
            setHovered(null)
        }}
      >
        {insertActions.length > 0 && (
          <Menu.Root
            modal={false}
            open={openMenu === 'add'}
            onOpenChange={(open) => changeMenu('add', open)}
          >
            <Menu.Trigger
              render={
                <ControlButton
                  label={labels.addBlock}
                  icon={icons.plus}
                  aria-haspopup="menu"
                />
              }
            />
            <Menu.Portal container={container ?? undefined}>
              <Menu.Positioner
                className="ec-positioner"
                side="bottom"
                align="start"
                sideOffset={4}
                collisionPadding={8}
              >
                <Menu.Popup
                  finalFocus={finalFocus}
                  className="ec-popover ec-menu"
                  data-editorcn-chrome=""
                  aria-label={labels.addBlock}
                >
                  <MenuItems
                    actions={insertActions}
                    onPick={(action) => void runOnBlock(action)}
                  />
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
        <Menu.Root
          modal={false}
          open={openMenu === 'actions'}
          onOpenChange={(open) => changeMenu('actions', open)}
        >
          <Menu.Trigger
            onPointerDown={(event) => {
              onGripDown(event)
              if (dragFrom.current === null) return
              // Defer pointer activation to click so a drag can finish without opening a menu.
              event.preventDefault()
              event.preventBaseUIHandler()
            }}
            onMouseDown={(event) => {
              if (dragFrom.current !== null) event.preventBaseUIHandler()
            }}
            onClick={(event) => {
              if (suppressGripClick.current && event.detail > 0) {
                event.preventBaseUIHandler()
              }
              suppressGripClick.current = false
            }}
            render={
              <ControlButton
                label={labels.blockActions}
                icon={icons.grip}
                className="ec-grip"
                aria-haspopup="menu"
                aria-description={labels.dragHandle}
                onPointerMove={onGripMove}
                onPointerUp={(event) => void onGripUp(event)}
                onPointerCancel={() => {
                  dragFrom.current = null
                  suppressGripClick.current = false
                  setDrop(null)
                }}
              />
            }
          />
          <Menu.Portal container={container ?? undefined}>
            <Menu.Positioner
              className="ec-positioner"
              side="bottom"
              align="start"
              sideOffset={4}
              collisionPadding={8}
            >
              <Menu.Popup
                finalFocus={finalFocus}
                className="ec-popover ec-menu"
                data-editorcn-chrome=""
                aria-label={labels.blockActions}
              >
                {blockActions.length > 0 && (
                  <Menu.Group>
                    <Menu.GroupLabel className="ec-menu-heading">
                      {labels.turnInto}
                    </Menu.GroupLabel>
                    <MenuItems
                      actions={blockActions}
                      onPick={(action) => void runOnBlock(action)}
                    />
                  </Menu.Group>
                )}
                {blockActions.length > 0 && structure.length > 0 && (
                  <Menu.Separator className="ec-menu-separator" />
                )}
                <MenuItems
                  actions={structure}
                  onPick={(action) => void runOnBlock(action)}
                />
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      {drop !== null && (
        <div
          className="ec-drop-indicator"
          {...(container !== null && { 'data-anchored': '' })}
          style={{ top: drop.top - (container?.getBoundingClientRect().top ?? 0) }}
          aria-hidden="true"
        />
      )}
    </>
  )

  return createPortal(layer, container ?? document.body)
}
