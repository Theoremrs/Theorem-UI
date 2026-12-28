// SOURCING: @xyflow/react (the node's place, read from the canvas's store), lucide-react
// icons, the shared item intake hook. Where a 3D model stands on the canvas: a square
// with nothing drawn in it, because the model itself is drawn in the ground's layer
// (model-layer.tsx) at this square's place. The square is what a person takes hold of:
// drag it to move the model, drag the turn mark (or hold Option and drag the model) to
// turn it. How it is turned is kept in `node.ui.turn`.
import { useStore as useFlowStore } from '@xyflow/react'
import { Rotate3d, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { itemName } from '@/lib/patch/kinds'
import {
  placeModel,
  readTurn,
  removeModel,
  sameTurn,
  turned,
  useModelSpots,
} from '@/lib/patch/models'
import type { ModelFormat, ModelMark, Turn } from '@/lib/patch/models'
import { uiOf, uiWith } from '@/lib/patch/place'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { Item, Node } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { ItemPreview } from './item-preview'
import { useItemIntake } from './use-item-intake'

/** Pixels a press of an arrow key turns a model by, as a drag of that length would. */
const KEY_TURN = 26

const MARK =
  'nodrag nopan flex size-5 items-center justify-center rounded-md border border-separator bg-raised text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus'

export function ModelStand({
  node,
  item,
  model,
  items,
  onChange,
  spotKey,
  frame,
  marks,
  problem: shownProblem,
  empty,
  flowId = node.id,
}: {
  /** The node whose `ui` keeps how the model is turned. */
  node: Node
  item: Item
  model: { url: string; format: ModelFormat }
  /** Everything the node holds, so more can be dropped on it. */
  items: Array<Item>
  /** Absent for what a transformer made: nothing is dropped on it or removed from it. */
  onChange?: (next: Array<Item>) => void
  /** The name its spot is kept under, when the caller needs to find it (a part's marks). */
  spotKey?: string
  /** A part's framing radius, in its own millimetres (see ModelSpot). */
  frame?: number
  marks?: ReadonlyArray<ModelMark>
  /** Said where the model would be when there is none to show (a part's script failed). */
  problem?: string
  /** Said where the model would be when there is nothing yet to show (a part not yet made). */
  empty?: string
  /** The canvas node the model stands in, when it is not `node` (a transformer's result card). */
  flowId?: string
}) {
  const store = usePatchStore()
  const patchId = usePatch((state) => state.patchId)
  // What the model stands for: this node of this canvas.
  const object = patchId ? `patch:${patchId}#${node.id}` : undefined
  const ownKey = useId()
  const key = spotKey ?? ownKey
  const canvas = useFlowStore((state) => state.domNode)
  // The node's own place and width, as one value so a move of any other node is not
  // this one's business.
  const at = useFlowStore((state) => {
    const found = state.nodeLookup.get(flowId)
    if (!found) return ''
    const { x, y } = found.internals.positionAbsolute
    return `${x}:${y}:${found.measured.width ?? found.width ?? 0}`
  })
  const stored = uiOf(node).turn
  const kept = useMemo(() => readTurn(stored), [stored])
  // While it is being turned the model follows the hand; the canvas hears once, at the end.
  const [live, setLive] = useState<Turn | null>(null)
  const turn = live ?? kept
  const shown = useModelSpots((state) => state.shown[key])
  const { replace, busy, problem, over, dropHandlers } = useItemIntake(
    items,
    onChange ?? (() => {}),
  )

  useLayoutEffect(() => {
    // A part has no model until its first solid is made.
    if (!canvas || !at || !model.url) return
    const [x = 0, y = 0, size = 0] = at.split(':').map(Number)
    if (!size) return
    placeModel(key, {
      canvas,
      url: model.url,
      format: model.format,
      x,
      y,
      size,
      turn,
      frame,
      marks,
      object,
    })
  }, [key, canvas, at, model.url, model.format, turn, frame, marks, object])
  useEffect(() => () => removeModel(key), [key])

  const keep = (next: Turn | null) =>
    // How a model is turned is how it is shown, which is not something to undo.
    store.getState().edit(
      [
        {
          edit: 'set_ui',
          node_id: node.id,
          ui: uiWith(node, { turn: next ? [...next] : null }),
        },
      ],
      { record: false },
    )

  const drag = useRef<{ x: number; y: number; from: Turn } | null>(null)
  const begin = (event: PointerEvent<HTMLElement>) => {
    drag.current = { x: event.clientX, y: event.clientY, from: turn }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current
    if (!from) return
    setLive(turned(from.from, event.clientX - from.x, event.clientY - from.y))
  }
  const end = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current
    if (!from) return
    drag.current = null
    event.currentTarget.classList.remove('nodrag', 'nopan')
    const next = turned(
      from.from,
      event.clientX - from.x,
      event.clientY - from.y,
    )
    // The canvas takes an edit at once, so the kept turn is already this one when
    // the live one is let go.
    if (!sameTurn(next, kept)) keep(next)
    setLive(null)
  }
  const home = () => {
    setLive(null)
    if (stored !== undefined) keep(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_TURN, 0],
      ArrowRight: [KEY_TURN, 0],
      ArrowUp: [0, -KEY_TURN],
      ArrowDown: [0, KEY_TURN],
    }
    const step = by[event.key]
    if (!step && event.key !== 'Home') return
    // The canvas moves a node with these keys; on the turn mark they turn the model.
    event.preventDefault()
    event.stopPropagation()
    if (!step) return home()
    keep(turned(turn, step[0], step[1]))
  }

  const name = itemName(item)
  return (
    <div
      data-slot="model-stand"
      data-shown={shown ?? 'loading'}
      className={cn('td-stand', over && 'outline-2 outline-focus')}
      title={name}
      // Option held: the drag turns the model, and the canvas leaves the node where it is.
      onPointerDownCapture={(event) => {
        if (!event.altKey || event.button !== 0) return
        event.currentTarget.classList.add('nodrag', 'nopan')
        begin(event)
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      {...(onChange ? dropHandlers : {})}
    >
      <span className="sr-only">3D model: {name}</span>
      {shownProblem ? (
        <span role="alert" className="td-stand-note text-destructive">
          {shownProblem}
        </span>
      ) : empty ? (
        <span role="status" className="td-stand-note text-ink-muted">
          {empty}
        </span>
      ) : shown === undefined && (
        <span role="status" className="td-stand-note">
          {busy > 0 ? 'Adding…' : 'Loading…'}
        </span>
      )}
      {shown === 'failed' && !shownProblem && !empty && (
        <div className="td-stand-note flex-col gap-1">
          <ItemPreview item={item} compact />
          <span role="alert">This 3D model could not be shown here</span>
        </div>
      )}
      {problem && (
        <span role="alert" className="td-stand-note text-destructive">
          {problem}
        </span>
      )}
      <div className="absolute end-1 top-1 hidden gap-0.5 group-hover/node:flex focus-within:flex">
        <button
          type="button"
          aria-label="Turn the model"
          title="Drag to turn. Arrow keys turn it too; double-click or Home turns it back."
          className={cn(MARK, 'cursor-grab active:cursor-grabbing')}
          style={{ touchAction: 'none' }}
          onPointerDown={(event) => {
            if (event.button === 0) begin(event)
          }}
          onDoubleClick={home}
          onKeyDown={onKeyDown}
        >
          <Rotate3d aria-hidden="true" className="size-3" />
        </button>
        {onChange && (
          <button
            type="button"
            aria-label="Remove"
            title="Remove"
            onClick={() => replace(0, undefined)}
            className={MARK}
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        )}
      </div>
    </div>
  )
}
