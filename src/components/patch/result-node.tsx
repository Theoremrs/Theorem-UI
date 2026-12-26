// SOURCING: @xyflow/react (NodeProps, Handle), lucide-react icons, the patch store.
// What a transformer made, as its own tile beside the transformer: one container holding the result
// and nothing else, drawn as a TouchDesigner viewer is (network.css), on the darkest
// ground and in the colour of what it holds. It can be moved, wired onward (a wire from
// the tile is a wire from the transformer), kept as an input of its own, or put away.
import { Handle, Position } from '@xyflow/react'
import type { NodeProps, Node as FlowNode } from '@xyflow/react'
import { Copy, X } from 'lucide-react'
import { memo } from 'react'
import { outHandle } from '@/lib/patch/connect'
import { previewKind } from '@/lib/patch/kinds'
import { familyOfItems, nodeName } from '@/lib/patch/look'
import { drawableModel } from '@/lib/patch/models'
import { readPart } from '@/lib/patch/part'
import {
  RESULT_IN,
  RESULT_IN_TOP,
  resultIdFor,
  resultItems,
} from '@/lib/patch/result'
import { humanize } from '@/lib/patch/schema'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { Item } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'
import { ItemPreview } from './item-preview'
import { ModelStand } from './model-stand'
import { useRunGoing } from './run-control'
import { MadePart } from './part-stand'
import { AddAfter, EdgeSockets, SOCKET } from './patch-node'
import { SaveToLibrary } from './save-to-library'

export type ResultFlowNode = FlowNode<
  { ownerId: string; ownerWidth: number; label: string },
  'result'
>

const isPicture = (item: Item) =>
  previewKind(item) === 'image' || previewKind(item) === 'video'

function Items({ items }: { items: ReadonlyArray<Item> }) {
  const alone = items.length === 1
  return (
    <ul className="flex flex-wrap items-start gap-1.5">
      {items.map((item, index) => (
        <li
          key={index}
          className={cn(
            'group/item relative',
            alone || !isPicture(item) ? 'w-full' : 'max-w-full',
          )}
        >
          <ItemPreview item={item} compact={!alone && isPicture(item)} />
          {isPicture(item) && <SaveToLibrary item={item} />}
        </li>
      ))}
    </ul>
  )
}

function ResultNodeView({ data, selected }: NodeProps<ResultFlowNode>) {
  const { ownerId } = data
  const actions = useCanvasActions()
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const owner = patch?.nodes.find((node) => node.id === ownerId)
  const spec = usePatch((state) =>
    owner ? state.specFor(owner.op) : undefined,
  )
  const status = usePatch((state) => state.view?.status[ownerId])
  const running = usePatch((state) => ownerId in state.running)
  const runGoing = useRunGoing(ownerId)
  const outputs = resultItems(status)
  if (!outputs) return null
  const ports = Object.entries(outputs).filter(([, items]) => items.length > 0)
  const everything = ports.flatMap(([, items]) => items)
  // Shown from before the last change upstream, or while a new one is being made.
  const old = status?.freshness !== 'current' || running
  // One part or 3D model, and nothing else: it stands on the ground, as an input holding it does.
  const lone = everything.length === 1 ? everything[0] : undefined
  const part = lone ? readPart(lone) : undefined
  const model = lone && !part ? drawableModel(lone) : undefined
  const bare = Boolean(owner && (part || model))
  const titleOf = (port: string) =>
    spec?.outputs.find((output) => output.name === port)?.title ||
    humanize(port)
  return (
    <div
      data-slot="result-node"
      data-node-id={ownerId}
      data-old={old || undefined}
      data-family={familyOfItems(everything)}
      data-selected={selected || undefined}
      data-bare={bare ? '' : undefined}
      className={cn(
        bare ? 'td-bare' : 'td-tile td-view p-2.5 pt-3',
        'group/node w-64',
      )}
    >
      <Handle
        type="target"
        id={RESULT_IN}
        position={Position.Left}
        isConnectable={false}
        className={cn(
          SOCKET,
          bare ? '!top-1/2' : '!top-4',
          'pointer-events-none opacity-0',
        )}
      />
      <Handle
        type="target"
        id={RESULT_IN_TOP}
        position={Position.Top}
        isConnectable={false}
        className={cn(SOCKET, '!left-6 pointer-events-none opacity-0')}
      />
      {owner && lone && part ? (
        <div className={cn('transition-opacity', old && 'opacity-55')}>
          <MadePart
            owner={owner}
            flowId={resultIdFor(ownerId)}
            item={lone}
            part={part}
          />
        </div>
      ) : owner && lone && model ? (
        <div className={cn('transition-opacity', old && 'opacity-55')}>
          <ModelStand
            node={owner}
            flowId={resultIdFor(ownerId)}
            item={lone}
            model={model}
            items={[lone]}
          />
        </div>
      ) : (
        <div
          className={cn(
            'flex flex-col gap-2 transition-opacity',
            old && 'opacity-55',
          )}
        >
          {ports.map(([port, items]) => (
            <div key={port} className="flex flex-col gap-1">
              {ports.length > 1 && (
                <span className="text-[10.5px] text-ink-faint tabular-nums">
                  {titleOf(port)}
                </span>
              )}
              <Items items={items} />
            </div>
          ))}
        </div>
      )}
      {old && !running && !runGoing && (
        <p className="flex items-center gap-1.5 pt-1.5 text-[11px] text-ink-faint">
          <span title="Something this was made from has changed since">
            Out of date
          </span>
          <button
            type="button"
            onClick={() => void store.getState().run(ownerId)}
            className="nodrag inline-flex min-h-9 items-center rounded px-3.5 text-ink-muted underline-offset-2 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            Update
          </button>
        </p>
      )}
      {actions && (
        <div className="absolute end-1 top-1.5 hidden gap-0.5 group-hover/node:flex focus-within:flex">
          <button
            type="button"
            aria-label="Keep a copy"
            title="Keep a copy as an input"
            onClick={() => actions.keep(ownerId, everything)}
            className="nodrag flex size-7 items-center justify-center rounded-md border border-separator bg-raised text-ink-muted hover:text-ink"
          >
            <Copy aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Put away"
            title="Put this away. The block keeps it and can show it again."
            onClick={() => actions.putResultAway(ownerId)}
            className="nodrag flex size-7 items-center justify-center rounded-md border border-separator bg-raised text-ink-muted hover:text-ink"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      )}
      <EdgeSockets
        side="out"
        ports={spec?.outputs ?? []}
        idFor={outHandle}
        named={false}
      />
      <AddAfter nodeId={ownerId} />
      {patch && owner && (
        // Not a node of its own, so not a name to change: whose result this is.
        <div className="td-under">
          <span className="td-state">from</span>
          <span className="td-name" style={{ cursor: 'default' }}>
            {nodeName(patch, owner, spec?.title || owner.op)}
          </span>
        </div>
      )}
    </div>
  )
}

export const ResultNode = memo(ResultNodeView)
